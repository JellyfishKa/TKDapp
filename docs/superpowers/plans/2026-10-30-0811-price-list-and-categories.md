# Price list («Прайс») and copying tournament categories (0.8.11) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reference price list per club (federation items, club prices, «не продаём», subscriptions read-only) that also feeds the «Продажа экипировки» chips, and a one-tap copy of weight categories from another competition.

**Architecture:** Two new synced collections `priceItems` and `clubPrices` (TKDsite migration 041, snapshot + six queued commands in a new `services/priceList.js`, wired into `routes/mobile.js` like `services/coachAssignments.js`). In the app: pure rules in `src/prices/priceList.ts` (resolution club price → federation price → hidden, builders, offline projection), a thin `PriceListScreen`, and the sale screen reading choices from those rules. Category copy is app-only: the existing `event.category.create` is already idempotent on the server (an identical category is answered as applied without a row, under the per-event advisory lock and the unique index of migration 040), so the copy queues a batch of those commands and works offline.

**Tech Stack:** App: Expo 57 / RN 0.86 + react-native-web, TypeScript, vitest (`npm test`), `npx tsc --noEmit`. Server: Express + pg, jest with fake pools (`npx jest <file>` from `TKDsite/backend`).

**Spec:** `docs/superpowers/specs/2026-10-30-0811-price-list-and-categories-design.md`

## Global Constraints

- Work in branch `main` of both repos (`TKDapp`, `TKDsite`); no worktrees.
- Never touch production or real data; tests and manual checks use synthetic data only. No deploy in this plan (the server deploy follows the usual backed-up pattern, done separately at release).
- No change to subscription billing or money rules: `src/monthlyPayments.ts`, `services/chargeBalance.js`, `createCharge`, `monthly.payment`, `charge.settle`, `service_prices`, and the server's `equipment.sale` handler stay as they are. The price list never creates charges, bills or payment marks; its only money effect is pre-filling the amount on the sale screen.
- Money in kopecks (integers). A price is 1..2147483647 kopecks (the `equipment.sale` bound; `parseRubles` already refuses 0).
- Limits (server and app identical): item name 2..120 characters after trim and space collapse (= `ITEM_MAX` of `equipment.sale`, so an item name can be sold as is), section ≤ 60, note ≤ 200, reorder ≤ 500 ids.
- App and server rules mirror each other wherever both validate (limits, who may edit, idempotency); the server decides.
- Offline-first: the screen reads the synced snapshot; every edit is a queued command with an offline projection.
- Test first (ub-mode). App: `npm test` (never bare `vitest`) and `npx tsc --noEmit`. Server: `npx jest <file>` from `TKDsite/backend`.
- ITF terminology (добок, масоги, туль, гуп/дан, доянг) and plain Russian UI text.
- `git add` explicit paths only; never stage files another task owns.
- Version stays 0.8.x; the version bump is not part of this plan.

## Review Focus

- An item deleted by the administrator while a club leader, offline, set a price for it: the leader's `clubPrice.set` is refused «Позиция прайса не найдена» and nothing is written (Task 2).
- Copying twice, the second time while the first copy is still waiting to be sent: the second copy adds nothing (Task 6, through `projectPending`).
- Website age texts that are birth years («2012–2013 г.р.») must not become ages 2012–2013: skipped and listed (Task 6).
- An athlete with no club, or a club whose items are all «не продаём»: the sale screen falls back to today's fixed chips with no amount filled in (Task 5).
- Price typed as «3 500,50», «3500», «0», «-5»: the first two are 350050 / 350000 kopecks, the others are refused with the same text as the sale screen (Task 3).

---

### Task 1: Server — migration 041 and price snapshot

**Files:**
- Create: `TKDsite/backend/migrations/041_price_list.sql`
- Create: `TKDsite/backend/services/priceList.js` (snapshot part)
- Modify: `TKDsite/backend/migrate-mobile.js:23` (append `'041_price_list.sql'` to the list)
- Modify: `TKDsite/backend/routes/mobile.js:839-895` (`snapshot()` adds the two collections)
- Test: `TKDsite/backend/services/priceList.test.js`, `TKDsite/backend/routes/mobile.priceList.test.js`

**Interfaces:**
- Produces: `priceSnapshot(db, staff, clubIds: Array<string|number>) -> Promise<{ priceItems: Row[], clubPrices: Row[] }>`; rows `price_items {id,name,section,amount_kopecks,note,sort_order,version}` and `club_prices {id:'<club_id>:<item_id>',club_id,item_id,amount_kopecks,not_sold,version}`; snapshot collection names `priceItems`, `clubPrices`.

- [ ] **Step 1: Write the migration** (pattern of `029_schedule_exceptions.sql`: `BEGIN; SET LOCAL lock_timeout = '5s'; … COMMIT;`, additive, `IF NOT EXISTS`)

```sql
CREATE TABLE IF NOT EXISTS price_items (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
    section TEXT CHECK (section IS NULL OR char_length(section) BETWEEN 1 AND 60),
    amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0),
    note TEXT CHECK (note IS NULL OR char_length(note) <= 200),
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    created_by BIGINT REFERENCES staff_users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by BIGINT REFERENCES staff_users(id), updated_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS club_prices (
    club_id BIGINT NOT NULL REFERENCES clubs(id),
    item_id BIGINT NOT NULL REFERENCES price_items(id) ON DELETE CASCADE,
    amount_kopecks INTEGER CHECK (amount_kopecks IS NULL OR amount_kopecks > 0),
    not_sold BOOLEAN NOT NULL DEFAULT false,
    version INTEGER NOT NULL DEFAULT 1,
    updated_by BIGINT REFERENCES staff_users(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (club_id, item_id),
    CHECK (not_sold = (amount_kopecks IS NULL))
);
```

Comment at the top: reference price list (0.8.11), never billed; a `club_prices` row is either the club's own price or «не продаём»; no row = the federation price.

- [ ] **Step 2: Write the failing tests**

`services/priceList.test.js` (fake db that throws on unexpected SQL, as `services/coachAssignments.test.js`):

```js
test('priceSnapshot: every role gets every item in order; club prices of the clubs in scope (administrator: all)', async () => {
    const db = fakeDb();
    const out = await priceSnapshot(db, COACH, ['3']);
    expect(out.priceItems.map(row => row.id)).toEqual(['5', '6']);           // ORDER BY sort_order,id
    const [sql, values] = db.calls('FROM club_prices')[0];
    expect(sql).toContain("$1::text='federation_admin' OR club_id=ANY($2::bigint[])");
    expect(values).toEqual(['coach', ['3']]);
    expect(out.clubPrices[0]).toEqual({ id: '3:5', club_id: '3', item_id: '5', amount_kopecks: 420000, not_sold: false, version: 1 });
});
```

`routes/mobile.priceList.test.js` (copy the `harness()` of `routes/mobile.schedule.test.js:24`):

```js
test('bootstrap and changes carry priceItems and clubPrices with fingerprints', async () => {
    // pool answers FROM price_items with [ITEM], FROM club_prices with [CLUB_PRICE], everything else []
    expect(boot.body.collections.priceItems).toEqual([ITEM]);
    expect(boot.body.collections.clubPrices).toEqual([CLUB_PRICE]);
    expect(h.calls('FROM club_prices')[0][1]).toEqual(['coach', ['3']]);   // the snapshot's clubs.rows ids
    expect(Object.keys(changes.body.fingerprints)).toEqual(expect.arrayContaining(['priceItems', 'clubPrices']));
});
```

- [ ] **Step 3: Run to verify they fail** — `npx jest services/priceList.test.js routes/mobile.priceList.test.js` → FAIL (`Cannot find module './priceList'` / `priceItems` undefined).

- [ ] **Step 4: Implement `priceSnapshot` in `services/priceList.js`; in `snapshot()` add `...(await priceList.priceSnapshot(db, staff, clubs.rows.map(row => row.id)))` to `collections`; append the migration to `migrate-mobile.js`.**

- [ ] **Step 5: Run the whole backend suite** — `npm test` from `TKDsite/backend` → PASS. Any fake pool that throws on the two new queries gets a plain `[]` answer for `FROM price_items` / `FROM club_prices`; no other test changes.

- [ ] **Step 6: Commit** (`TKDsite`): `git add backend/migrations/041_price_list.sql backend/services/priceList.js backend/services/priceList.test.js backend/routes/mobile.js backend/routes/mobile.priceList.test.js backend/migrate-mobile.js` + any fake-pool test files touched; `git commit -m "feat(0.8.11): price list tables and snapshot (migration 041)"`.

---

### Task 2: Server — price list commands with role checks

**Files:**
- Modify: `TKDsite/backend/services/priceList.js` (commands)
- Modify: `TKDsite/backend/routes/mobile.js:1180-1190` (dispatch next to `coachAssignments`)
- Modify: `TKDsite/backend/routes/mobile.scope.test.js` (source scan + `COMMAND_CASES` + one role test)
- Modify: `TKDapp/docs/testing/coverage-matrix.md` (S rows for the six commands)
- Test: `TKDsite/backend/services/priceList.test.js`

**Interfaces:**
- Consumes: tables of Task 1.
- Produces:
  - `COMMAND_TYPES = ['priceItem.create','priceItem.update','priceItem.delete','priceItem.reorder','clubPrice.set','clubPrice.clear']` (each literally written as `type === '<name>'` in the source: the scope meta-test scans for it).
  - `priceItemInput(p, current = null) -> { name, section: string|null, amountKopecks, note: string|null }` (throws `Error` with Russian text; an update keeps absent keys from `current`).
  - `executeCommand(db, staff, type, payload, baseVersion, deps) -> Promise<{ status, entity, serverVersion }>`, `deps = { allowedClub, change }`.
  - Payloads: `priceItem.create {name, section?, amountKopecks, note?}`; `priceItem.update {itemId, …same keys}` with `baseVersion`; `priceItem.delete {itemId}`; `priceItem.reorder {itemIds: number[]}`; `clubPrice.set {clubId, itemId, amountKopecks}` or `{clubId, itemId, notSold: true}`; `clubPrice.clear {clubId, itemId}`.
  - Errors: non-admin on `priceItem.*` → `Прайс федерации меняет администратор федерации`; coach on `clubPrice.*` → `Недостаточно прав`; leader outside the club → `Нет доступа к клубу`; missing item → `Позиция прайса не найдена`; missing club → `Клуб не найден`; name → `Укажите название: от 2 до 120 символов`; section → `Раздел — не длиннее 60 символов`; note → `Примечание — не длиннее 200 символов`; price → `Некорректная цена`; set with both or neither of amount/notSold → `Некорректная цена клуба`; reorder empty, > 500, duplicate or non-positive ids → `Некорректный порядок`.
  - Changes: `priceItems` id for every written item, `clubPrices` `'<club>:<item>'` for every written / deleted club price (delete of an item also records its cascaded club prices, read before the DELETE).

- [ ] **Step 1: Write the failing tests** in `services/priceList.test.js`:

```js
test('the six command types', () => expect(COMMAND_TYPES).toEqual([...six names in order]));
test('priceItemInput trims and collapses, empty section and note become null', () => {
    expect(priceItemInput({ name: '  Добок   детский ', section: ' Форма и экипировка ', amountKopecks: 350000, note: '' }))
        .toEqual({ name: 'Добок детский', section: 'Форма и экипировка', amountKopecks: 350000, note: null });
    // throws: name 'Д' and 'x'.repeat(121); section 'x'.repeat(61); note 'x'.repeat(201); amountKopecks 0, 1.5, '3500', 2147483648
});
test('only the administrator changes federation items; nothing is written for a coach or a leader');
test('create: sort order after the last item; the change is recorded', async () => {
    // INSERT values: ['Добок', 'Форма и экипировка', 350000, null, <next sort order>, 1 /*staff id*/]
    expect(result).toMatchObject({ status: 'applied', entity: { id: '5', name: 'Добок', version: 1 } });
    expect(d.change.mock.calls.map(call => call.slice(1))).toEqual([['priceItems', '5']]);
});
test('update with a stale base version is a conflict and writes nothing');
test('delete removes the item and its club prices; a repeated delete is applied without a write', async () => {
    expect(changes).toEqual([['clubPrices', '3:5'], ['priceItems', '5']]);
});
test('reorder sets sort_order 1..n in the given order; an unknown id or a duplicate is refused with no write');
test('clubPrice.set: the leader of the club sets a price, then «не продаём»; the same state again is applied', async () => {
    expect(first.entity).toMatchObject({ id: '3:5', club_id: '3', item_id: '5', amount_kopecks: 420000, not_sold: false });
    expect(second.entity).toMatchObject({ id: '3:5', amount_kopecks: null, not_sold: true });
});
test('clubPrice.set refusals: coach, leader of another club, deleted item (offline race), unknown club; no write');
test('clubPrice.clear deletes the row; without a row it is applied with removed: false');
```

In `routes/mobile.scope.test.js`: read `services/priceList.js` into `priceSource`, add `...[...priceSource.matchAll(/type === '((?:priceItem|clubPrice)\.[a-z]+)'/g)].map(match => match[1])` to `ALL_COMMANDS`, and add to `COMMAND_CASES`:

```js
'priceItem.create': { payload: { name: 'Добок', amountKopecks: 350000 } },
'priceItem.update': { payload: { itemId: 5, name: 'Добок' } },
'priceItem.delete': { payload: { itemId: 5 } },
'priceItem.reorder': { payload: { itemIds: [5] } },
'clubPrice.set': { payload: { clubId: 3, itemId: 5, amountKopecks: 420000 }, coachForbidden: true },
'clubPrice.clear': { payload: { clubId: 3, itemId: 5 }, coachForbidden: true },
```

plus `test.each(['coach','club_leader'])('priceItem.* is rejected for an in-scope %s', …)` expecting `{ status: 'rejected', error: 'Прайс федерации меняет администратор федерации' }` and no commit.

- [ ] **Step 2: Run to verify they fail** — `npx jest services/priceList.test.js routes/mobile.scope.test.js` → FAIL (`executeCommand is not a function`; meta-test lists the six types as unknown commands).

- [ ] **Step 3: Implement the commands in `services/priceList.js`** and dispatch in `execute()` of `routes/mobile.js`: `if (priceList.COMMAND_TYPES.includes(cmd.type)) return priceList.executeCommand(db, staff, cmd.type, p, cmd.baseVersion, { allowedClub, change });`. Check order in `clubPrice.*`: role, payload, `allowedClub`, club exists, item exists `FOR UPDATE`. `clubPrice.set` is `INSERT … ON CONFLICT (club_id,item_id) DO UPDATE … version=club_prices.version+1`, no base version (last write wins, like `coach.*`). `priceItem.update` is a conflict unless `baseVersion` equals the row's version (as `dayoff.update`).

- [ ] **Step 4: Run** — `npx jest services/priceList.test.js routes/mobile.scope.test.js` → PASS; then `npm test` → PASS.

- [ ] **Step 5: Add the six S rows to `TKDapp/docs/testing/coverage-matrix.md`** in the style of the existing command rows.

- [ ] **Step 6: Commit** both repos with explicit paths: `feat(0.8.11): price list commands (federation items, club prices, «не продаём»)`.

---

### Task 3: App — collections, price rules, builders, offline projection

**Files:**
- Modify: `src/types.ts:3,18` (add `'priceItems' | 'clubPrices'` to `CollectionName` and `COLLECTION_NAMES`)
- Create: `src/prices/priceList.ts`
- Modify: `src/offlineQueue.ts:1-10,~125` (import and branch for `priceItem.*` / `clubPrice.*`, like `dayoff.*`)
- Test: `src/prices/priceList.test.ts`

**Interfaces:**
- Consumes: Task 2 payloads and errors; snapshot rows camelCased by `normalizeRow` (`name, section, amountKopecks, note, sortOrder, version`; `clubId, itemId, amountKopecks, notSold`).
- Produces (all in `src/prices/priceList.ts`):
  - `type ResolvedPrice = { source: 'club' | 'federation'; amountKopecks: number } | { source: 'notSold' }`
  - `type PriceLine = { item: Entity; price: ResolvedPrice }`; `type PriceSection = { title: string; lines: PriceLine[] }`
  - `type SubscriptionLine = { key: string; title: string; hall: string | null; amountKopecks: number }`
  - `type PriceItemForm = { name: string; section: string; amount: string; note: string }`; `EMPTY_PRICE_ITEM`
  - `OTHER_SECTION = 'Прочее'`; `SUBSCRIPTIONS_SECTION = 'Абонементы'`; `PRICE_NAME_MAX = 120`, `PRICE_SECTION_MAX = 60`, `PRICE_NOTE_MAX = 200`
  - `priceClubs(collections: Collections): Entity[]` — live clubs (`live()` of `src/archive.ts`), by name (`localeCompare 'ru'`)
  - `resolvePrice(collections: Collections, item: Entity, clubId: string): ResolvedPrice`
  - `priceSections(collections: Collections, clubId: string, options: { withHidden: boolean }): PriceSection[]` — sections in order of their first item's `sortOrder` (then id); items without a section in «Прочее», always last; `withHidden: false` drops `notSold`
  - `subscriptionLines(collections: Collections, clubId: string, today: string): SubscriptionLine[]` — display only, standalone (does not import or change `monthlyPayments.ts`); `key` is `<code>` for a one-line code, `<code>:<hallId>` for a per-hall line
  - `canEditPriceItems(role: Role | string): boolean`; `canEditClubPrices(collections: Collections, role: Role | string, clubId: string): boolean` (admin: any club; leader: a club of `ownClubIds(collections, { role })` from `src/events/federationEvents.ts`; coach: never)
  - `priceItemProblem(form: PriceItemForm): string | null`
  - `buildPriceItemCreate(role, form): CommandDraft`; `buildPriceItemUpdate(role, item: Entity, form): CommandDraft` (draft `entity: item`, so the queued command carries its version); `buildPriceItemDelete(role, item): CommandDraft`; `buildPriceItemReorder(role, itemIds: Array<string|number>): CommandDraft`
  - `buildClubPriceSet(collections, role, clubId: string, item: Entity, amount: string): CommandDraft`; `buildClubPriceNotSold(collections, role, clubId, item): CommandDraft`; `buildClubPriceClear(collections, role, clubId, item): CommandDraft`
  - `projectPriceCommand(collections: Collections, command: Command, localId: string): Pick<Collections, 'priceItems' | 'clubPrices'>`
  - `CommandDraft` is the type of `src/athletes/athleteForm.ts:7`.

- [ ] **Step 1: Write the failing tests** (`src/prices/priceList.test.ts`, synthetic data: clubs 3 «Сокол» (halls 30 «Зал на Ленина», 31 «Зал на Мира»), 4 «Тигр» (hall 40), 9 archived; items 5 «Добок» 350000 «Форма и экипировка» note «размеры 110–190», 6 «Шлем» 250000 same section, 7 «Турнирный взнос» 150000 «Турниры», 8 «Аттестация на гуп» 100000 no section; club prices `3:5` 420000, `3:6` notSold)

```ts
it('club price, then federation price, then hidden', () => {
  expect(resolvePrice(c, item(5), '3')).toEqual({ source: 'club', amountKopecks: 420000 });
  expect(resolvePrice(c, item(5), '4')).toEqual({ source: 'federation', amountKopecks: 350000 });
  expect(resolvePrice(c, item(6), '3')).toEqual({ source: 'notSold' });
});
it('sections in item order, «Прочее» last, hidden only for editors', () => {
  expect(priceSections(c, '3', { withHidden: false }).map(s => [s.title, s.lines.map(l => l.item.id)]))
    .toEqual([['Форма и экипировка', [5]], ['Турниры', [7]], ['Прочее', [8]]]);
  expect(priceSections(c, '3', { withHidden: true })[0].lines.map(l => l.item.id)).toEqual([5, 6]);
});
it('clubs to pick: live ones by name', () => expect(priceClubs(c).map(x => x.id)).toEqual([3, 4]));
it('subscriptions per club from the hall prices in force today; one line when every hall pays the same', () => {
  // prices: monthly 300000 federation-wide from 2026-09-01; monthly 320000 hall 31 from 2026-09-01;
  //         monthly 340000 hall 31 from 2026-12-01 (future); single_group_lesson 50000 federation-wide
  expect(subscriptionLines(c, '3', '2026-10-30')).toEqual([
    { key: 'monthly_subscription:30', title: 'Абонемент', hall: 'Зал на Ленина', amountKopecks: 300000 },
    { key: 'monthly_subscription:31', title: 'Абонемент', hall: 'Зал на Мира', amountKopecks: 320000 },
    { key: 'single_group_lesson', title: 'Разовое занятие', hall: null, amountKopecks: 50000 },
  ]);
  expect(subscriptionLines(c, '4', '2026-10-30').map(l => [l.title, l.hall, l.amountKopecks]))
    .toEqual([['Абонемент', null, 300000], ['Разовое занятие', null, 50000]]);
});
it('who edits: administrator items and any club; leader own clubs; coach nothing');
it('item form checks mirror the server', () => {
  // '' name → 'Укажите название: от 2 до 120 символов.'; 61-char section → 'Раздел — не длиннее 60 символов.';
  // 201-char note → 'Примечание — не длиннее 200 символов.'; amount '0', '-5', 'abc' → 'Укажите цену в рублях, например 3500.'
});
it('builders', () => {
  expect(buildPriceItemCreate('federation_admin', { name: ' Добок ', section: '', amount: '3 500,50', note: '' }))
    .toEqual({ ok: true, type: 'priceItem.create', payload: { name: 'Добок', section: null, amountKopecks: 350050, note: null } });
  expect(buildPriceItemCreate('club_leader', form)).toEqual({ ok: false, error: 'Прайс федерации меняет администратор федерации.' });
  expect(buildClubPriceSet(c, 'club_leader', '3', item(7), '1 600')).toMatchObject({ ok: true, type: 'clubPrice.set', payload: { clubId: 3, itemId: 7, amountKopecks: 160000 } });
  expect(buildClubPriceNotSold(c, 'club_leader', '3', item(7))).toMatchObject({ payload: { clubId: 3, itemId: 7, notSold: true } });
  expect(buildClubPriceClear(c, 'club_leader', '3', item(5))).toMatchObject({ type: 'clubPrice.clear', payload: { clubId: 3, itemId: 5 } });
  expect(buildClubPriceSet(c, 'coach', '3', item(7), '1600')).toEqual({ ok: false, error: 'Цены клуба меняет руководитель клуба.' });
  expect(buildClubPriceSet(c, 'club_leader', '3', { id: 'local:x', name: 'Пояс' }, '500'))
    .toEqual({ ok: false, error: 'Позиция ещё не отправлена на сервер. Дождитесь отправки и повторите.' });
  expect(buildPriceItemReorder('federation_admin', ['6', '5', '7', '8'])).toMatchObject({ payload: { itemIds: [6, 5, 7, 8] } });
});
it('offline: create, «не продаём», delete and reorder show at once (projectPending)', () => {
  // create → last line of its section with pendingSync; clubPrice.set notSold → item gone from withHidden:false;
  // delete → item and its club prices gone; reorder ['7','5','6','8'] → sections order Турниры, Форма и экипировка, Прочее
});
```

- [ ] **Step 2: Run** — `npm test -- src/prices/priceList.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement** the collections, `src/prices/priceList.ts`, and the `offlineQueue.ts` branch (`Object.assign(projected, projectPriceCommand(projected, command, localIdFor(command.id)))`). Amount parsing uses `parseRubles` from `src/monthlyPayments.ts` (import only, no change). Subscription lines: per code in the order of `serviceLabels` (`monthly_subscription`, `annual_membership`, `single_group_lesson`, `individual_lesson`), per live hall of the club the hall's own price in force on `today` (latest `effectiveFrom ≤ today`) else the federation-wide one; prices ≤ 0 ignored; all halls equal → one line with `hall: null`.
- [ ] **Step 4: Run** — `npm test` → PASS; `npx tsc --noEmit` → no errors.
- [ ] **Step 5: Commit** — `git add src/types.ts src/prices/priceList.ts src/prices/priceList.test.ts src/offlineQueue.ts`; `feat(0.8.11): price list rules and offline commands`.

---

### Task 4: App — «Прайс» screen, route and «Ещё» row

**Files:**
- Create: `src/prices/priceListView.ts`, `src/prices/PriceListScreen.tsx`
- Modify: `src/navigation.tsx:~56` (`| { name: 'priceList' }` with a one-line doc comment, and a usage line in the header comment)
- Modify: `src/shell/routes.tsx` (import + `priceList: (_route, { data, accent, add, nav }) => <PriceListScreen collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onBack={nav.back} />`)
- Modify: `src/screens/MoreScreen.tsx:26-36` (row for every role in «Работа клуба», after «Отчёты для федерации»)
- Test: `src/prices/priceListView.test.ts`

**Interfaces:**
- Consumes: Task 3 functions.
- Produces: `type PriceListView = { clubs: Entity[]; clubId: string; showPicker: boolean; canEditItems: boolean; canEditClub: boolean; sections: PriceSection[]; subscriptions: SubscriptionLine[]; empty: boolean }`; `priceListView(collections: Collections, role: Role, pickedClubId: string, today: string): PriceListView` — `clubId` = picked when it is one of `clubs`, else the first; `sections` use `withHidden: canEditClub`; `empty` = no sections and no subscriptions.

- [ ] **Step 1: Write the failing tests** (`src/prices/priceListView.test.ts`):

```ts
it('a coach of two clubs picks the club; hidden items are not shown; nothing to edit', () => {
  const v = priceListView(coachData, 'coach', '', '2026-10-30');
  expect([v.showPicker, v.clubId, v.canEditItems, v.canEditClub]).toEqual([true, '3', false, false]);
  expect(v.sections.flatMap(s => s.lines.map(l => l.item.id))).not.toContain(6);
  expect(priceListView(coachData, 'coach', '4', '2026-10-30').clubId).toBe('4');
  expect(priceListView(coachData, 'coach', '99', '2026-10-30').clubId).toBe('3');
});
it('a leader of one club: no picker, edits the club, sees «не продаём» items');
it('the administrator edits items and any club');
it('empty when there are no items and no subscription prices');
```

- [ ] **Step 2: Run** — `npm test -- src/prices/priceListView.test.ts` → FAIL.
- [ ] **Step 3: Implement `priceListView`, the screen, route and row.** Copy (exact):
  - «Ещё» row: `testID="more-price-list"`, icon `list`, title «Прайс», subtitle «Цены клуба: абонементы, форма, экипировка, турниры».
  - Header: title «Прайс», purpose «Цены вашего клуба — чтобы точно ответить родителям». Help under the list: «Прайс — только справка: оплату здесь не принимают.»
  - Club picker (`Chips`, label «Клуб») only when `showPicker`.
  - Each line: name, note in small text, price `moneyKopecks`; a small «цена федерации» mark when `source === 'federation'`; «не продаём» mark for hidden lines (editors only).
  - «Абонементы» section first, read-only, lines `title` + `hall`; footnote «Цены абонементов задаются в настройках залов; здесь — для справки.»
  - Empty: `Empty` «Прайс пока пуст» / detail for the administrator «Добавьте позиции: добок, экипировка, турнирные взносы.», for others «Администратор федерации ещё не заполнил прайс.»
  - «Изменить» / «Готово» button (as other screens) when `canEditItems || canEditClub`. In edit mode: the administrator gets «+ Позиция» and per item a form (`Field`s «Название», «Раздел» with hint «Например: Форма и экипировка, Турниры, Прочее», «Цена федерации, ₽», «Примечание» with hint «Например: размеры 110–190»), «Сохранить», «Удалить позицию» (`confirmAction`), «Выше» / «Ниже» (send `buildPriceItemReorder` with the whole new order); a club editor gets per item «Цена клуба, ₽» + «Сохранить», «Как у федерации» (clear, shown when a club row exists), «Не продаём» / «Продаём» (the latter clears).
  - Commands go through `useCommandRunner(onCommand)` of `src/athletes/athleteUi.tsx`; pending rows show « · ждёт отправки». Styles via `makeStyles`.
- [ ] **Step 4: Run** — `npm test` → PASS; `npx tsc --noEmit` → no errors.
- [ ] **Step 5: Commit** — explicit paths; `feat(0.8.11): «Прайс» screen in «Ещё»`.

---

### Task 5: App — sale screen takes items and prices from the price list

**Files:**
- Modify: `src/prices/priceList.ts` (add `saleItemChoices`)
- Modify: `src/screens/EquipmentSaleScreen.tsx:78-88` (chips from `saleItemChoices`; choosing one fills item and amount)
- Test: `src/prices/priceList.test.ts`

**Interfaces:**
- Consumes: `resolvePrice`, `athleteClubIds(collections, athleteId)` of `src/events/entryRules.ts:108`, `equipmentChips` of `src/equipmentSales.ts`.
- Produces: `type SaleChoice = { value: string; label: string; item: string; amountKopecks: number | null }`; `saleItemChoices(collections: Collections, athleteId: unknown): SaleChoice[]` — club = first of `athleteClubIds`; items of that club that are not `notSold`, in list order, `value` `price:<id>`, `label` `<name> · <moneyKopecks(price)>`; no club or no visible item → `equipmentChips` as `{ value: label, label, item: label, amountKopecks: null }`.

- [ ] **Step 1: Write the failing tests**:

```ts
it('sale chips: the athlete\'s club items with the club price, «не продаём» left out', () => {
  // athlete 11 in group 70 of hall 30 (club 3)
  expect(saleItemChoices(c, 11).map(x => [x.value, x.item, x.amountKopecks]))
    .toEqual([['price:5', 'Добок', 420000], ['price:7', 'Турнирный взнос', 150000], ['price:8', 'Аттестация на гуп', 100000]]);
});
it('no club, or nothing visible: today\'s fixed chips without an amount', () => {
  expect(saleItemChoices(c, 12 /* no group, no hall */)).toEqual(equipmentChips.map(l => ({ value: l, label: l, item: l, amountKopecks: null })));
  expect(saleItemChoices(allHidden, 11)[0]).toMatchObject({ item: 'Добок', amountKopecks: null });
});
```

- [ ] **Step 2: Run** — `npm test -- src/prices/priceList.test.ts` → FAIL.
- [ ] **Step 3: Implement**; in the screen the chip value is the choice `value`; choosing sets `item` to `choice.item` and, when `amountKopecks` is not null, `amount` to `kopecksToInput(amountKopecks)`; the item and amount fields stay editable and a typed free item still works; the chip shows selected while `item` equals its `item`. `buildEquipmentSale` and the `equipment.sale` payload are unchanged.
- [ ] **Step 4: Run** — `npm test` → PASS (including `src/equipmentSales.test.ts` unchanged); `npx tsc --noEmit` → no errors.
- [ ] **Step 5: Commit** — `feat(0.8.11): sale chips and prices from the price list`.

---

### Task 6: App — copy weight categories from another competition

**Files:**
- Create: `src/events/categoryCopy.ts`
- Modify: `src/events/categoryRules.ts` (export `refusal` as `categoryRefusal`; `projectCategoryCommand` create uses `asText(p.name).trim() || categoryName(...)`, as the server)
- Modify: `src/events/WeightCategoriesPanel.tsx` (copy button, source picker, result notice)
- Test: `src/events/categoryCopy.test.ts`, `src/events/categoryRules.test.ts`

**Interfaces:**
- Consumes: `eventCategories`, `categoryTitle`, `categoryRefusal`, `projectPending` (tests), server `event.category.create {eventId, weightCategory, sex, ageFrom, ageTo, name}` (unchanged; identical category answered as applied without a row).
- Produces:
  - `parseAgeText(text: string): { ageFrom: number | null; ageTo: number | null } | null`
  - `copySources(collections: Collections, eventId: unknown): Array<{ event: Entity; count: number }>` — other, non-local competitions (`type === 'competition'`) with ≥ 1 category row of any discipline, newest `startsOn` first, then higher id
  - `type SkippedCategory = { title: string; reason: string }`
  - `type CopyPlan = { ok: true; drafts: CommandDraft[]; existing: number; skipped: SkippedCategory[] } | { ok: false; error: string }`
  - `planCategoryCopy(collections: Collections, sourceEventId: unknown, target: Entity | undefined, role: Role | string): CopyPlan`
  - `copySummary(plan: { drafts: unknown[]; existing: number; skipped: SkippedCategory[] }): string`

Rules of `planCategoryCopy`: refuse with `categoryRefusal(role, target)`; source = target → «Выберите другой турнир.». For every source row (id order): discipline other than `sparring` → skipped «не масоги»; no weight → «нет весовой категории»; weight > 32 → «слишком длинная весовая категория»; ages from `sex/ageFrom/ageTo` when any is set, otherwise from `parseAgeText(ageCategory)` (null → «возраст не распознан: «<text>»»); key weight (trim, collapse spaces) + sex + ageFrom + ageTo: already among `eventCategories(target)` → counted in `existing`; same key as an earlier row of this copy → «повторяет другую категорию»; otherwise a draft `event.category.create` with `name` = source name trimmed when 1..255 characters, else omitted. Skipped `title` = `categoryTitle(row)`.

`parseAgeText` accepts only (trimmed, any of `-`, `–`, `—`, optional «лет» / «год» / «года»): `''` → both null; `N-M`; `до N`; `N+`; `от N`; `N` (→ N..N); each number 3..99 and from ≤ to, else null.

- [ ] **Step 1: Write the failing tests**:

```ts
it('age text: plain ranges only', () => {
  expect(parseAgeText('')).toEqual({ ageFrom: null, ageTo: null });
  expect(parseAgeText('12-13')).toEqual({ ageFrom: 12, ageTo: 13 });
  expect(parseAgeText('12–13 лет')).toEqual({ ageFrom: 12, ageTo: 13 });
  expect(parseAgeText('до 11')).toEqual({ ageFrom: null, ageTo: 11 });
  expect(parseAgeText('18+')).toEqual({ ageFrom: 18, ageTo: null });
  expect(parseAgeText('от 16 лет')).toEqual({ ageFrom: 16, ageTo: null });
  expect(parseAgeText('12 лет')).toEqual({ ageFrom: 12, ageTo: 12 });
  for (const text of ['2012–2013 г.р.', 'юниоры', '14-12', '2-5']) expect(parseAgeText(text)).toBeNull();
});
it('sources: other competitions with categories, newest first', () => {
  // events 1 (2025-03-01, website rows), 2 (2026-04-01, app rows), 3 camp, 4 competition without categories, 7 target
  expect(copySources(c, 7).map(s => [s.event.id, s.count])).toEqual([[2, 3], [1, 4]]);
});
it('website rows: ages from the text, sex empty, unreadable / other discipline / duplicate rows listed', () => {
  const plan = planCategoryCopy(c, 1, event7, 'federation_admin');
  expect(plan.ok && plan.drafts.map(d => d.ok && d.payload)).toEqual([
    { eventId: 7, weightCategory: '-42 кг', sex: null, ageFrom: 12, ageTo: 13, name: 'Юноши 12-13 -42' }]);
  expect(plan.ok && plan.skipped).toEqual([
    { title: 'Юниоры -60', reason: 'возраст не распознан: «юниоры»' },
    { title: 'Туль 1 дан', reason: 'не масоги' },
    { title: 'Дубль', reason: 'повторяет другую категорию' }]);
});
it('app rows: those the tournament has are counted, not sent');
it('copying again, even while the first copy waits to be sent, adds nothing', () => {
  const first = planCategoryCopy(c, 2, event7, 'federation_admin');
  const queued = projectPending(c, commandsOf(first));          // commands with fixed uuids
  const again = planCategoryCopy(queued, 2, event7, 'federation_admin');
  expect(again).toMatchObject({ ok: true, drafts: [], existing: 3 });
});
it('refusals: a leader on a federation tournament; the same tournament as the source', () => {
  // 'Категории турнира федерации меняет администратор федерации.' / 'Выберите другой турнир.'
});
it('summary text', () => expect(copySummary({ drafts: [1], existing: 0, skipped: [a, b, c] })).toBe('Добавлено: 1. Уже были: 0. Пропущено: 3.'));
```

In `categoryRules.test.ts`: `projectCategoryCommand` of a create with `name: 'Юноши 12-13 -42'` keeps that name (`categoryTitle` returns it).

- [ ] **Step 2: Run** — `npm test -- src/events/categoryCopy.test.ts src/events/categoryRules.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Panel, editors only (`canEditCategories`): button «Скопировать категории с другого турнира» (`testID="category-copy"`, `kind="outline"`); it opens a list of `copySources` (title, `date(startsOn)`, «категорий: N»); picking one asks `confirmAction('Скопировать категории?', '<copySummary of the plan> <skipped list: «title» — reason, one per line>', 'Скопировать', …)` then `run(plan.drafts)`; afterwards a `Notice` with `copySummary` and the skipped list; when `drafts` is empty: `Notice` «Все категории этого турнира уже есть — ничего не добавлено.» (plus the skipped list when there is one). No sources: «Нет других соревнований с категориями.»
- [ ] **Step 4: Run** — `npm test` → PASS; `npx tsc --noEmit` → no errors. Server side needs no change; confirm with `npx jest services/events.v040.test.js` → PASS.
- [ ] **Step 5: Commit** — `feat(0.8.11): copy weight categories from another competition`.

---

### Task 7: Whole-feature check and web build

**Files:** none new (fixes only, if a check fails).

- [ ] **Step 1: App** — `npm test` → all pass; `npx tsc --noEmit` → no errors.
- [ ] **Step 2: Server** — from `TKDsite/backend`: `npm test` → all pass; `grep -c "041_price_list.sql" migrate-mobile.js` → `1`.
- [ ] **Step 3: Web build** — `npm run web:export` → exit 0, `dist/web/index.html` exists, no Metro error about `src/prices/*`.
- [ ] **Step 4: Copy check** — grep the new files for Latin service codes or English words in user-visible strings (`grep -nE "'[A-Za-z][a-z]+ [a-z]+'" src/prices/*.tsx src/events/WeightCategoriesPanel.tsx`) → none; ITF words as in Global Constraints.
- [ ] **Step 5: Commit** any fixes; push both repos (owner's standing rule: commit and push regularly on `main`).
