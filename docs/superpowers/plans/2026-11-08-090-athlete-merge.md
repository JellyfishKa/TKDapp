# Possible duplicates and merging athlete records (0.9.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app shows «Возможные дубли» (same surname, first name and birth date), lets the person merging pick the current data and merges the two records into one in a single server transaction. A double payment goes to the federation administrator for a check first.

**Architecture:** TKDsite migration 042 adds dismissals, a merge log (also holding pending reviews) and id tombstones. Pairs are computed live in every snapshot (`services/athleteDuplicates.js` → collection `athleteDuplicates`). «Это разные люди» is a queued command. The merge is online only: four REST routes (`routes/athleteMerge.js`, thin) call `services/athleteMerge.js`, split into load (SQL, locks), pure `previewOf` / `planMerge` and `applyMerge` (fixed SQL order). Queued commands still naming a removed athlete, charge or entry are re-pointed in `/commands` (`services/mergeTombstones.js`). In the app: pure rules in `src/athletes/duplicates.ts`, `mergeRules.ts` and `mergeView.ts`, plus thin screens (`DuplicatesScreen`, `AthleteMergeScreen`, `DuplicateNotice`).

**Tech Stack:** App: Expo 57 / RN + react-native-web, TypeScript, vitest (`npm test`), `npx tsc --noEmit`. Server: Express + pg, jest with fake pools (`npx jest <file>` from `TKDsite/backend`), one real-PostgreSQL scenario on the disposable local `tkd_maestro` database (no Docker).

**Spec:** `docs/superpowers/specs/2026-11-08-090-athlete-merge-design.md`

## Global Constraints

- Work on branch `main` of both repos (`D:\GitHub\TKDapp`, `C:\Users\Sergej\Documents\GitHub\TKDsite`). No worktrees.
- Migration number `042` (`backend/migrations/042_athlete_merge.sql`). `043` is reserved for the VK bot, which is built at the same time in the same checkout and its tasks alternate with these. Edits to the shared files (`routes/mobile.js`, `migrate-mobile.js`, `routes/mobile.scope.test.js`, `src/types.ts`, `src/offlineQueue.ts`, `src/screens/model.ts`) stay a few self-contained lines per task: one import, one dispatch or route line, one list entry, one label. Never reorder or reformat the neighbouring lines.
- Synthetic test data only. Never touch production or real data. No deploy and no version bump in this plan.
- Test first (ub-mode). While iterating, run focused tests only (`npx jest <files>` / `npm test -- <files>`). Run each full suite once per task, before its commit. One heavy job at a time: never run the app and server suites (or Docker) in parallel. The owner's laptop is weak.
- Matching rule (spec): same surname, first name and birth date. Patronymic is ignored. Case, extra spaces and «е»/«ё» do not matter. Both records need a birth date. First name must match exactly after normalisation (no diminutives). Active and inactive athletes are checked, anonymized ones never. Pairs are symmetric.
- A dismissed pair is dismissed for everyone. It stays dismissed unless the name or birth date of either record changes later.
- Merge: one server operation in one transaction. No undo. The removed record is deleted completely, with no hidden copy. Only the tombstone «old id → kept id» (no personal data) remains.
- Merging never needs a free place in the tariff (`services/license.js` is not called; the count is live).
- Anti-goals are hard rules: never lose a payment, a paid month, an attendance mark or a ПДн consent; never leave a half-done merge; a coach never sees or merges athletes outside their groups other than the website duplicate of their own athlete.
- Plain Russian UI, ITF terms (гуп/дан, туль, масоги, доянг).
- `git add` explicit paths only.

## Review Focus

- Migration 043 of the VK bot (same checkout) adds a table referencing `athletes` or `families`. The merge must not fail on a foreign key or silently drop those rows. A migration-scan meta-test fails until the new reference is handled (Task 2).
- The person taps «Объединить» twice, or the answer is lost and the app retries. The second request is answered «объединено» with the kept id, not «не найден» (Task 2).
- A statement fails halfway through a merge (for example a unique collision on an unforeseen row). Everything is rolled back, the answer reads «Объединение не выполнено, данные не изменены…», and the pair is still offered (Task 2).
- A cash payment taken offline for the removed athlete (or on its removed duplicate charge) reaches the server after the merge. It lands on the kept athlete or charge. If that month is already paid there, it is refused with the existing overpayment text in «Требуют решения». It is never dropped (Tasks 3 and 7).
- A coach sends hand-made ids: two athletes that do not match the rule, or their athlete plus another club's non-website athlete. The answer is 400 / 403 and nothing is written (Task 2).

---

### Task 1: Server — migration 042, pairs in the snapshot, «Это разные люди»

**Files:**
- Create: `TKDsite/backend/migrations/042_athlete_merge.sql`
- Create: `TKDsite/backend/services/athleteDuplicates.js`
- Modify: `TKDsite/backend/migrate-mobile.js:23` (append `'042_athlete_merge.sql'` to the list; if `'043_…'` is already there, insert 042 before it)
- Modify: `TKDsite/backend/routes/mobile.js` (one `require`; `snapshot()` around line 887 adds the collection; `execute()` around line 1129 gets one dispatch line)
- Modify: `TKDsite/backend/routes/mobile.scope.test.js` (source scan + one `COMMAND_CASES` row)
- Modify: `TKDapp/docs/testing/coverage-matrix.md` (section 8 «Доступ (S)»: row `SM1`)
- Test: `TKDsite/backend/services/athleteDuplicates.test.js`, `TKDsite/backend/routes/mobile.duplicates.test.js`

**Interfaces:**
- Produces (in `services/athleteDuplicates.js`):
  - `COMMAND_TYPES = ['athleteDuplicate.dismiss']` (written as `type === 'athleteDuplicate.dismiss'` in the source; the scope meta-test scans for it).
  - `normalizeName(text: unknown) -> string`: lower case (`ru-RU`), `ё`→`е`, trimmed, inner whitespace collapsed to one space.
  - `matchKey(row) -> string | null`: `'<surname>|<first name>|<YYYY-MM-DD>'`. Both `last_name` and `first_name` set → those two. Otherwise the first and second word of `full_name`. Returns null without a birth date, with fewer than two name words, or with `anonymized_at` set.
  - `findPairs(rows) -> Array<[string, string]>`: every 2-combination of rows sharing a key, ids as strings, lower id first, sorted.
  - `fingerprint(a, b) -> string`: sha256 hex of `full_name|last_name|first_name|birth_date` of both rows, ordered by id.
  - `reach(role, inScope: [boolean, boolean], free: [boolean, boolean]) -> { visible: boolean; canMerge: boolean }`. "free" = the family has a website contract and the athlete has no active group membership. The administrator gets both true. Otherwise `canMerge = (in0 && (in1 || free1)) || (in1 && (in0 || free0))`. Coach: `visible = canMerge`. Club leader: `visible = in0 || in1`.
  - `WEBSITE_SQL(alias)` = `EXISTS(SELECT 1 FROM payment_contracts pc WHERE pc.family_id=<alias>.family_id AND pc.accepted_at IS NOT NULL)`; `IN_GROUP_SQL(alias)` = `EXISTS(SELECT 1 FROM group_memberships gm WHERE gm.athlete_id=<alias>.id AND gm.active)` (also used by Task 2).
  - `duplicateSnapshot(db, staff, currentIds: string[]) -> Promise<PairRow[]>`. `PairRow = { id: '<low>:<high>', athlete_a, athlete_b, name_a, name_b, birth_date, website_a, website_b, club_a, club_b, can_merge, review_id, review_by, review_at, version: 1 }`. `currentIds` = the snapshot's `athleteIds` (athletes whose current data the staff member sees). In the app the rows become camelCase (`athleteA`, `nameA`, `canMerge`, `reviewId`…).
  - `executeCommand(db, staff, type, payload, deps: { allowedAthlete, change }) -> Promise<{ status, entity, serverVersion }>`. Payload `{ athleteIds: [number, number] }`.
- Tables of migration 042 (used by Tasks 2–4): `athlete_duplicate_dismissals`, `athlete_merges`, `athlete_merge_tombstones` (below).

- [ ] **Step 1: Write the migration** (pattern of `041_price_list.sql`: `BEGIN; SET LOCAL lock_timeout = '5s'; … COMMIT;`, additive, `IF NOT EXISTS`). Comment at the top: 0.9.0 possible duplicates and merging; pairs are computed live, these tables keep only decisions, the merge log and id tombstones (no personal data).

```sql
CREATE TABLE IF NOT EXISTS athlete_duplicate_dismissals (
    athlete_low BIGINT NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
    athlete_high BIGINT NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
    fingerprint CHAR(64) NOT NULL,
    dismissed_by BIGINT REFERENCES staff_users(id),
    dismissed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (athlete_low, athlete_high),
    CHECK (athlete_low < athlete_high)
);
-- One row per merge (status 'done') or merge waiting for the administrator (status 'review'); athlete ids without
-- foreign keys on purpose: the removed athlete no longer exists. choices/payments hold sides and ids, never values.
CREATE TABLE IF NOT EXISTS athlete_merges (
    id BIGSERIAL PRIMARY KEY,
    kept_id BIGINT NOT NULL,
    removed_id BIGINT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('review','done','cancelled')),
    choices JSONB NOT NULL,
    payments JSONB,
    requested_by BIGINT REFERENCES staff_users(id),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    merged_by BIGINT REFERENCES staff_users(id),
    merged_at TIMESTAMPTZ,
    CHECK (kept_id <> removed_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_athlete_merges_review_pair
    ON athlete_merges (LEAST(kept_id, removed_id), GREATEST(kept_id, removed_id)) WHERE status = 'review';
CREATE TABLE IF NOT EXISTS athlete_merge_tombstones (
    kind TEXT NOT NULL CHECK (kind IN ('athlete','charge','entry')),
    removed_id BIGINT NOT NULL,
    kept_id BIGINT NOT NULL,
    merge_id BIGINT NOT NULL REFERENCES athlete_merges(id),
    PRIMARY KEY (kind, removed_id)
);
CREATE INDEX IF NOT EXISTS idx_athlete_merge_tombstones_kept ON athlete_merge_tombstones (kind, kept_id);
CREATE INDEX IF NOT EXISTS idx_athletes_birth_date_live ON athletes (birth_date) WHERE anonymized_at IS NULL;
```

- [ ] **Step 2: Write the failing tests** — `services/athleteDuplicates.test.js` (fake db that throws on unexpected SQL, as `services/priceList.test.js`). Synthetic rows: 12 «Семенов Петр» 2015-04-03 (club «Сокол», in a group); 40 «Семёнов  Пётр Ильич» 2015-04-03 (website family, no group); 41 «семенов петр» 2015-04-03; 50 «Семенов Петя» 2015-04-03. Staff: `COACH = { id: 7, role: 'coach' }`, `ADMIN = { id: 1, role: 'federation_admin' }`.

```js
test('names: case, extra spaces and е/ё do not matter', () => {
    expect(normalizeName('  СЕМЁНОВ   Пётр ')).toBe('семенов петр');
});
test('match key: surname + first name + birth date; patronymic ignored; split fields win; no key without a birth date', () => {
    expect(matchKey({ full_name: 'Семёнов  Пётр Ильич', birth_date: '2015-04-03' })).toBe('семенов|петр|2015-04-03');
    expect(matchKey({ full_name: 'Петя', last_name: 'Семенов', first_name: 'Пётр', birth_date: '2015-04-03' })).toBe('семенов|петр|2015-04-03');
    expect(matchKey({ full_name: 'Семенов Петя', birth_date: '2015-04-03' })).toBe('семенов|петя|2015-04-03');
    expect(matchKey({ full_name: 'Семенов Петр', birth_date: null })).toBeNull();
    expect(matchKey({ full_name: 'Семенов', birth_date: '2015-04-03' })).toBeNull();
    expect(matchKey({ full_name: 'Семенов Петр', birth_date: '2015-04-03', anonymized_at: '2026-10-01T00:00:00Z' })).toBeNull();
});
test('pairs: every two records with one key (three records → three pairs); a diminutive is another name', () => {
    expect(findPairs([A40, A12, A41, A50])).toEqual([['12', '40'], ['12', '41'], ['40', '41']]);
});
test('fingerprint: same for either order, changes when a name or birth date changes', () => {
    expect(fingerprint(A12, A40)).toBe(fingerprint(A40, A12));
    expect(fingerprint(A12, { ...A40, full_name: 'Семёнов Пётр' })).not.toBe(fingerprint(A12, A40));
    expect(fingerprint(A12, { ...A40, birth_date: '2015-04-04' })).not.toBe(fingerprint(A12, A40));
});
test('who sees a pair and who may merge it', () => {
    expect(reach('federation_admin', [false, false], [false, false])).toEqual({ visible: true, canMerge: true });
    expect(reach('club_leader', [true, false], [false, false])).toEqual({ visible: true, canMerge: false });
    expect(reach('club_leader', [true, false], [false, true])).toEqual({ visible: true, canMerge: true });
    expect(reach('coach', [true, false], [false, true])).toEqual({ visible: true, canMerge: true });
    expect(reach('coach', [true, false], [false, false])).toEqual({ visible: false, canMerge: false });
    expect(reach('coach', [false, false], [true, true])).toEqual({ visible: false, canMerge: false });
});
test('snapshot: a coach gets the pair of his athlete and its website duplicate, with the merge allowed', async () => {
    // candidates (SQL contains "a.birth_date IN (SELECT birth_date FROM athletes" and "AS website", "AS in_group", "AS club_name"): [A12, A40];
    // FROM athlete_duplicate_dismissals: []; FROM athlete_merges m … status='review': []
    expect(await duplicateSnapshot(db, COACH, ['12'])).toEqual([{ id: '12:40', athlete_a: '12', athlete_b: '40',
        name_a: 'Семенов Петр', name_b: 'Семёнов  Пётр Ильич', birth_date: '2015-04-03', website_a: false, website_b: true,
        club_a: 'Сокол', club_b: null, can_merge: true, review_id: null, review_by: null, review_at: null, version: 1 }]);
});
test('snapshot: a dismissed pair is hidden; it is back once a name or birth date changed (stale fingerprint)');
test('snapshot: a pending review is attached (review_id, review_by = requester name, review_at)');
test('snapshot: a coach does not get a pair whose other record is another club\'s non-website athlete; the administrator gets every pair');
test('snapshot: without current athletes (outsider) no query is made; with fewer than two candidates only the candidates query runs');
test('dismiss: stores the pair with its fingerprint; the same pair again updates the row', async () => {
    // order: ids → allowedAthlete → SELECT … FROM athletes WHERE id=ANY … FOR UPDATE → match → review check → write
    const [sql, values] = db.calls('INSERT INTO athlete_duplicate_dismissals')[0];
    expect(sql).toContain('ON CONFLICT (athlete_low,athlete_high) DO UPDATE');
    expect(values).toEqual(['12', '40', fingerprint(A12, A40), 7]);
    expect(result).toEqual({ status: 'applied', entity: { id: '12:40', dismissed: true }, serverVersion: 1 });
    expect(deps.change.mock.calls.map(call => call.slice(1))).toEqual([['athleteDuplicates', '12:40']]);
});
test('dismiss refusals with no write: bad ids → «Некорректная пара»; neither record in scope → «Нет доступа к спортсмену»; a coach on another club\'s non-website record → «Нет доступа к спортсмену»; a pending review and not the administrator → «Объединение ждёт проверки администратора»');
test('dismiss: records that no longer match, or one id twice (after a merge) → applied without a write');
test('dismiss by the administrator of a pair under review cancels the review (UPDATE athlete_merges SET status=\'cancelled\')');
```

`routes/mobile.duplicates.test.js` (copy the `harness()` of `routes/mobile.priceList.test.js`; the pool also answers the candidates query with [A12, A40] and `FROM group_memberships WHERE group_id=ANY` with an active membership of 12):

```js
test('bootstrap and changes carry athleteDuplicates for the snapshot\'s current athletes', async () => {
    expect(boot.body.collections.athleteDuplicates.map(row => row.id)).toEqual(['12:40']);
    expect(Object.keys(changes.body.fingerprints)).toContain('athleteDuplicates');
});
```

In `routes/mobile.scope.test.js`: read `services/athleteDuplicates.js` into `duplicateSource`, add `...[...duplicateSource.matchAll(/type === '(athleteDuplicate\.[a-z]+)'/g)].map(match => match[1])` to `ALL_COMMANDS`, and add `'athleteDuplicate.dismiss': { payload: { athleteIds: [3, 5] } },` to `COMMAND_CASES` (an outsider has neither record in scope).

- [ ] **Step 3: Run to verify they fail.** Run `npx jest services/athleteDuplicates.test.js routes/mobile.duplicates.test.js routes/mobile.scope.test.js`. Expected: FAIL (`Cannot find module './athleteDuplicates'`; `athleteDuplicates` undefined; the meta-test lists no case for the new type).

- [ ] **Step 4: Implement `services/athleteDuplicates.js` and wire it.**
  - Candidates query: `id, family_id, full_name, last_name, first_name, to_char(birth_date,'YYYY-MM-DD') AS birth_date`, `WEBSITE_SQL('a') AS website`, `IN_GROUP_SQL('a') AS in_group` and `athleteClubName('a') AS club_name` (from `services/guestVisits.js`). Filter: `FROM athletes a WHERE a.anonymized_at IS NULL AND a.birth_date IN (SELECT birth_date FROM athletes WHERE anonymized_at IS NULL GROUP BY birth_date HAVING COUNT(*) > 1) ORDER BY a.id`.
  - The match itself is in JS (`matchKey`), so normalisation lives in one place.
  - A dismissal counts only while its stored fingerprint equals `fingerprint()` of the current rows.
  - `free = website && !in_group`. `inScope` = id in `currentIds`. The administrator is treated as in scope for everything.
  - Wiring in `routes/mobile.js`: `const duplicates = require('../services/athleteDuplicates');`. In `snapshot()`, after `pdConsentRows`: `const athleteDuplicates = await duplicates.duplicateSnapshot(db, staff, athleteIds.map(String));` and add `athleteDuplicates` to `collections`. In `execute()`, after the priceList line: `if (duplicates.COMMAND_TYPES.includes(cmd.type)) return duplicates.executeCommand(db,staff,cmd.type,p,{ allowedAthlete, change });`. Append the migration to `migrate-mobile.js`.

- [ ] **Step 5: Run focused, then the whole backend suite.** Run `npx jest services/athleteDuplicates.test.js routes/mobile.duplicates.test.js routes/mobile.scope.test.js`. Expected: PASS. Then run `npm test` from `TKDsite/backend`. Expected: PASS. Each fake pool that now throws `Unexpected query … birth_date IN (SELECT birth_date FROM athletes` gets `if (sql.includes('birth_date IN (SELECT birth_date FROM athletes')) return { rows: [], rowCount: 0 };`. No other test changes.

- [ ] **Step 6: Add row `SM1` to `docs/testing/coverage-matrix.md`.** Text: «`athleteDuplicate.dismiss`: пара видна и отклоняется только своим (тренер — свой спортсмен и его запись с сайта), чужой — отказ без записи; отклонённая пара снова видна после смены имени или даты рождения». Roles: A, L, C. Risk: M. Tests: the names above. Status: «✅ новое».

- [ ] **Step 7: Commit** (`TKDsite`). Stage explicit paths: the migration, `services/athleteDuplicates.js` and its test, `routes/mobile.js`, `routes/mobile.duplicates.test.js`, `routes/mobile.scope.test.js`, `migrate-mobile.js`, and any fake-pool test files touched. Message: `feat(0.9.0): possible duplicate pairs in the snapshot and «Это разные люди» (migration 042)`. Then commit `TKDapp` (`docs/testing/coverage-matrix.md`), message `docs(0.9.0): coverage row for duplicate dismissal`.

---

### Task 2: Server — merge preview and merge (fields, history, collisions, family)

**Files:**
- Create: `TKDsite/backend/services/athleteMerge.js`
- Create: `TKDsite/backend/routes/athleteMerge.js` (handlers `preview`, `merge`)
- Modify: `TKDsite/backend/routes/mobile.js` (3 lines before `router.use('/reports', …)`)
- Modify: `TKDsite/backend/services/mobileReports.js` (add `kindLabel` to its exports; nothing else)
- Modify: `TKDsite/backend/routes/mobile.scope.test.js` (2 `ROUTE_CASES` rows)
- Modify: `TKDapp/docs/testing/coverage-matrix.md` (rows `SM2`, `SM3`)
- Test: `TKDsite/backend/services/athleteMerge.test.js`, `TKDsite/backend/services/athleteMerge.references.test.js`, `TKDsite/backend/routes/athleteMerge.test.js`

**Interfaces:**
- Consumes: Task 1 `matchKey`, `reach`, `WEBSITE_SQL`, `IN_GROUP_SQL`; tables of migration 042; `normalizeFamilyLookupKey` of `services/familyRepository.js`; `athleteProfile.profileColumns`.
- Produces (in `services/athleteMerge.js`):
  - `class MergeError extends Error { status: number }`.
  - `FIELDS`: an ordered list of `{ key, label, columns }`:
    - `fullName` «ФИО» `[full_name]`
    - `lastName` «Фамилия» `[last_name]`
    - `firstName` «Имя» `[first_name]`
    - `patronymic` «Отчество» `[patronymic]`
    - `birthDate` «Дата рождения» `[birth_date]`
    - `sex` «Пол» `[sex]`
    - `sportsPassportNo` «№ спортивного паспорта» `[sports_passport_no]`
    - `sportRank` «Спортивная квалификация» `[sport_rank, sport_rank_date]`
    - `weightKg` «Вес» `[weight_kg, weight_measured_on]`
    - `medicalValidUntil` «Медсправка до» `[medical_valid_until]`
    - `insuranceValidUntil` «Страховка до» `[insurance_valid_until]`
    - `department` «Ведомство» `[department]`
    - `homePointId` «Зал» `[home_point_id]`
    - `adminNote` «Заметка администратора» `[admin_note]`
    - `status` «Статус» `[status, inactive_from]`
  - `FAMILY_FIELDS`:
    - `representativeName` «Родитель» `[representative_name]`
    - `phone` «Телефон» `[phone]`
    - `email` «Эл. почта» `[email]`
  - `HANDLED_REFERENCES = { athletes: {...}, families: {...}, service_charges: {...}, tkd_event_entries: {...} }`, keyed `'table.column'`, value `{ how: 'move' | 'cascade' | 'set-null', optional?: true, note }`. `optional` marks a table that may be missing in the database: migration 043 of the VK bot (plan `docs/superpowers/plans/2026-11-08-090-vk-bot.md`, Task 1) drops `tkd_vk_message_log` and `tkd_guardian_link_codes` and adds `vk_outbox`, `tkd_late_entry_requests` and `vk_parent_messages`. Either order of the two features in the checkout must work.
    - athletes (all `move` except the two dismissal columns, which are `cascade`): `contract_athletes.athlete_id`, `payment_line_items.athlete_id`, `contract_events.athlete_id`, `contract_document_checklist.athlete_id`, `group_memberships.athlete_id`, `training_lessons.athlete_id`, `training_attendance.athlete_id`, `family_tariffs.athlete_id`, `service_charges.athlete_id`, `tkd_event_entries.athlete_id`, `group_membership_periods.athlete_id`, `athlete_grades.athlete_id`, `athlete_pd_consents.athlete_id`, `athlete_duplicate_dismissals.athlete_low`, `athlete_duplicate_dismissals.athlete_high`. Optional (043): `tkd_late_entry_requests.athlete_id` (move; when the kept athlete already has a pending request for the same event, the removed one's pending request is deleted first: `idx_late_entry_pending`) and `vk_parent_messages.athlete_id` (move; its `ON DELETE CASCADE` would otherwise delete parents' messages).
    - families (all `move`): `athletes.family_id`, `payment_contracts.family_id`, `contract_events.family_id`, `family_tariffs.family_id`, `service_charges.family_id`, `tkd_guardian_vk_links.family_id`. Optional: `tkd_guardian_link_codes.family_id` (dropped by 043), and from 043 `vk_outbox.family_id` and `vk_parent_messages.family_id`.
    - service_charges (all `move`): `payment_line_items.charge_id`, `manual_settlements.charge_id`. Optional: `tkd_vk_message_log.charge_id` (dropped by 043).
    - tkd_event_entries: `service_charges.event_entry_id` move, `tkd_event_performances.entry_id` cascade, `tkd_event_entry_disciplines.entry_id` cascade, `tkd_event_result_corrections.entry_id` cascade, `tkd_event_protocol_rows.entry_id` set-null. Optional moves: `tkd_vk_message_log.event_entry_id` (dropped by 043), and from 043 `vk_outbox.entry_id` and `tkd_late_entry_requests.entry_id`.
  - `OPTIONAL_TABLES = ['tkd_vk_message_log', 'tkd_guardian_link_codes', 'vk_outbox', 'tkd_late_entry_requests', 'vk_parent_messages']`.
  - `type Side = 'kept' | 'removed'`.
  - `MergeState`:
    - Top level: `{ keptId, removedId, pairId, athletes, families, counts, memberships, periods, attendance, charges, payments, entries, grades, contractLinks, checklist, siblings }`.
    - `athletes: { [id]: row }`: the athlete columns plus `created_at, active_from, website, in_group, club_name, hall_name`.
    - `families: { [id]: row }`; `counts: { [athleteId]: { attendance, charges, payments, grades, entries } }`.
    - `charges` rows: `id, athlete_id, kind, period_start, point_id, point_name, event_entry_id, event_id, status, source, amount_kopecks, paid_kopecks`.
    - `payments` rows: `ref: 'settlement:<id>' | 'line:<id>', charge_id, athlete_id, period_start, amount_kopecks, method, paid_on, recorded_by_name`. Covers non-voided settlements, succeeded website lines, and lines without a charge.
    - `entries` rows: `id, event_id, athlete_id, status, event_title, starts_on`.
    - `siblings` = other athletes of the removed record's family when the families differ.
  - `loadMergeState(db, ids: [string, string], options: { lock: boolean; keptId?: string }) -> Promise<MergeState>`:
    - With `lock`, it runs `SELECT … FROM athletes WHERE id=ANY($1::bigint[]) ORDER BY id FOR UPDATE`, then the families the same way.
    - It throws `MergeError` 404 «Спортсмен не найден», 400 «Данные спортсмена удалены по запросу: объединить нельзя» (anonymized) and 400 «Нельзя объединить запись с самой собой».
    - Kept = `options.keptId` when given. Otherwise it is `chooseKept`.
  - `chooseKept(rows: [row, row], counts: { [athleteId]: Partial<{ attendance, charges, payments, grades, entries }> }) -> string` (pure). It picks the record with more history (sum of the counts, missing = 0). Ties go to the earlier `created_at`, then the lower id.
  - Charge and collision labels: `<kind> · <monthText(period_start)> · <hall name>`. `<kind>` is `kindLabel(kind)` of `services/mobileReports.js`. `monthText` comes from `services/chargeBalance.js`. A part that is missing is left out. Example: «Абонемент · ноябрь 2026 · Зал на Ленина».
  - `previewOf(state, staff) -> MergePreview`. The JSON shape is shared with the app (Task 5); keep the names exactly.
    - Top level: `{ pairId, kept: MergeAthlete, removed: MergeAthlete, fields: MergeField[], familyFields: MergeField[], sameFamily, siblings, charges: ChargeCollision[], entries: EntryCollision[], attendanceBoth, doublePayments: DoublePayment[], canResolvePayments, review: null }`.
    - `MergeAthlete = { id, fullName, birthDate, clubName, website, version, history: { attendance, charges, payments, grades, entries } }`.
    - `MergeField = { key, label, kept: string | null, removed: string | null, choose: boolean }`. Values are display texts:
      - dates as `DD.MM.YYYY`; sex `мужской` / `женский`;
      - rank as «КМС с 01.06.2026»; weight as «42,5 кг · 01.10.2026»; hall as «<hall> (<club>)»;
      - status as «занимается» / «не занимается с DD.MM.YYYY».
    - `choose` = both raw values non-empty and different. It is always false for `adminNote`, and the `adminNote` row is left out for a coach.
    - `ChargeCollision = { key, label, kept: { id, amountKopecks, paidKopecks, cancelled }, removed: {…}, keep: Side, choose: boolean }`.
    - `EntryCollision = { key /* event id */, label /* «<title> · DD.MM.YYYY» */, kept: { id, status }, removed: { id, status }, keep: 'kept' }`.
    - `DoublePayment = { key, label, kept: PaymentLine[], removed: PaymentLine[], moveTargets: Array<{ chargeId, label }> }`, where `PaymentLine = { id: ref, label, amountKopecks }`, label like «Наличные 3 500 ₽ · 05.10.2026 · Тренер Иванова» or «Сайт 3 500 ₽ · 02.10.2026».
    - `canResolvePayments` = the staff member is the administrator.
  - `planMerge(state, request) -> MergePlan`. `request = { keptId, removedId, versions, fields?, charges?, entries? }`; absent choices take the preview defaults. `MergePlan`:
    - `keptId, removedId`;
    - `athlete: { [column]: value }` (only columns that change);
    - `family: { fromId, toId, columns } | null`;
    - `charges: { remove: Array<{ id, into }> }`; `entries: { remove: Array<{ id, into }> }`;
    - `attendance: { present: string[], guestOff: string[], drop: string[] }` (lesson ids);
    - `memberships: { activate: string[], drop: string[] }` (group ids);
    - `periods: { startEarlier: Array<{ id, startsAt }>, drop: string[] }`;
    - `grades: { drop: string[] }`;
    - `contractLinks: { update: Array<{ contractId, joinedAt, leftAt }>, drop: string[] }`;
    - `checklist: { drop: string[] }`;
    - `paymentMoves: []` (filled by Task 4);
    - `doublePaid: string[]`, `unresolved: string[]`;
    - `audit: { fields, charges, entries }` (sides chosen).
  - `applyMerge(db, staff, state, plan, deps: { change, mergeId?: string }) -> Promise<{ mergeId: string }>`.
  - `mergedInto(db, athleteId) -> Promise<{ keptId: string; mergeId: string } | null>`: from the athlete tombstone of that id.
  - `pendingReview(db, ids) -> Promise<row | null>`.
- Produces (in `routes/athleteMerge.js`): `module.exports = ({ allowedAthlete, change, service = require('../services/athleteMerge') }) => ({ preview, merge, review, resolve })` (`review` / `resolve` arrive in Task 4). Routes:
  - `GET /api/mobile/athlete-merge/preview?a=<id>&b=<id>` → 200 `MergePreview`.
  - `POST /api/mobile/athlete-merge` with body `request` → 200 `{ status: 'merged', keptId, mergeId }`.
  - Errors: `{ error }` with 400 / 403 / 404 / 409, and 500 «Объединение не выполнено, данные не изменены. Попробуйте ещё раз.».

Rules of `planMerge` (the tests below pin each one):
1. **Fields.** Equal values, or a value empty on one side, are filled automatically with the non-empty value. A differing field takes the chosen side, kept by default, with all of its `columns`. `adminNote` is never a choice: differing notes become `<kept>\n\n<removed>`, cut at 5000 characters. `active_from` becomes the earlier of the two. An unknown key → `MergeError` 400 «Неизвестное поле: <key>»; a value other than `kept`/`removed` → 400 «Некорректный выбор».
2. **Family fields** (only when the families differ): the same rule on `FAMILY_FIELDS` of both family rows. `lookup_key` is recomputed with `normalizeFamilyLookupKey`. `large_family` = either.
3. **Memberships.** For a group on both records, one membership is kept, active if either is active (`activate` when the kept one is inactive), and the removed one goes to `drop`. Periods: when both have an open period in a group, the kept one starts at the earlier `starts_at` (`startEarlier`) and the removed one is dropped. All other periods move.
4. **Attendance.** For a lesson on both records, the kept mark becomes present if either is present (`present`). It stops being a guest mark if the removed one was a member mark (`guestOff`). The removed mark is dropped.
5. **Charge collisions.** Key `charge:<kind>:<period_start>:<point_id|0>` for charges with `period_start` and `source <> 'event'`, cancelled ones included (the unique index counts them). Key `event:<event_id>:<kind>` for charges of entries colliding on one event.
   - A cancelled side loses automatically (`choose: false`).
   - Two open sides: `choose: true`, default = the paid one, else kept.
   - The losing charge goes to `charges.remove` with `into` = the winner. Every payment and VK log row of a removed charge moves to its `into` (voided settlements too), so a paid charge is never removed with its money.
   - Both sides paid (`paid_kopecks > 0`) → the key goes to `doublePaid`.
6. **Double payment by month.** Month key `month:<YYYY-MM-01>`. A month joins `doublePaid` when each record has money for that subscription month: payments of its `monthly_subscription` charges of the month, or website lines of the month without a charge.
   - `unresolved` = `doublePaid` (until Task 4 resolves them).
   - `moveTargets` of a key = open charges of the same kind (`monthly_subscription` for month keys) of either record with `paid_kopecks = 0`, not removed by the plan, of another period.
7. **Entries.** For an event on both records, the chosen entry stays (default kept). The other goes to `entries.remove` with `into` = the winner. Its disciplines, performances and corrections go with it (cascade); protocol rows become unmatched (set-null); its charges and VK log rows move to `into`.
8. **Grades.** The same `grade` + `exam_date` twice → kept once: the non-voided one, else the kept record's. The other goes to `grades.drop`.
9. **Contract links.** The same contract on both → one link: `joined_at` = the earlier one, `left_at` = null if either is null, else the later one. **Checklist:** the same `(contract_id, kind)` on both → the received one stays (kept's when both or neither are received); the other goes to `checklist.drop`.
10. **Family.** Different families → `family = { fromId: <removed family>, toId: <kept family>, columns }`. The same family → null.

Order of `applyMerge` (one statement per line). The UPDATEs are written `UPDATE <table> SET <column>=…` exactly; the references meta-test relies on this. Statements on an `OPTIONAL_TABLES` table run only when it is present.
0. `SELECT t AS name FROM unnest($1::text[]) t WHERE to_regclass(t) IS NOT NULL` with `OPTIONAL_TABLES` → the set of present optional tables.
1. With `deps.mergeId`: `UPDATE athlete_merges SET status='done',merged_by=$2,merged_at=now() WHERE id=$1`. Otherwise `INSERT INTO athlete_merges(kept_id,removed_id,status,choices,payments,requested_by,merged_by,merged_at) VALUES($1,$2,'done',$3,$4,$5,$5,now()) RETURNING id`.
2. `plan.paymentMoves` (Task 4), then for each `charges.remove`, in this order:
   - `UPDATE manual_settlements SET charge_id=…`;
   - `UPDATE payment_line_items SET charge_id=…`;
   - (optional) `DELETE FROM tkd_vk_message_log` rows that would collide on `idx_tkd_vk_daily_reminder`, then `UPDATE tkd_vk_message_log SET charge_id=…`;
   - `DELETE FROM service_charges WHERE id=ANY($1::bigint[])`.
3. For each `entries.remove`: `UPDATE service_charges SET event_entry_id=…`; (optional) `UPDATE tkd_vk_message_log SET event_entry_id=…`, `UPDATE vk_outbox SET entry_id=…`, `UPDATE tkd_late_entry_requests SET entry_id=…`; then `DELETE FROM tkd_event_entries WHERE id=ANY($1::bigint[])`.
4. Attendance: present / guestOff updates on the kept marks, `DELETE` of the dropped removed marks, then `UPDATE training_attendance SET athlete_id=$1 WHERE athlete_id=$2`.
5. Periods: startEarlier, drop, `UPDATE group_membership_periods SET athlete_id=…`. Then memberships: activate, drop, `UPDATE group_memberships SET athlete_id=…`. Periods go first so the membership trigger finds the open period already there.
6. Grades drop, then `UPDATE athlete_grades SET athlete_id=…`. Contract links update / drop, then `UPDATE contract_athletes SET athlete_id=…`. Checklist drop, then `UPDATE contract_document_checklist SET athlete_id=…`.
7. Bulk re-point of the removed id to the kept id, in this order: `training_lessons`, `service_charges` (`athlete_id`), `family_tariffs`, `tkd_event_entries`, `athlete_pd_consents`, `payment_line_items`, `contract_events`. (Optional) `DELETE FROM tkd_late_entry_requests` pending requests of the removed athlete for an event where the kept one has a pending request, then `UPDATE tkd_late_entry_requests SET athlete_id=…`, then `UPDATE vk_parent_messages SET athlete_id=…`. Then rewrite `payment_receipt_assignments.before_lines`: each line's `athleteId` removed → kept, and each `chargeId` of a removed charge → its `into`, so «отменить запись платежа» keeps working.
8. Family (when `plan.family`):
   - `UPDATE athletes SET family_id=…` (the siblings and the removed record);
   - `UPDATE payment_contracts SET family_id=…`, `UPDATE service_charges SET family_id=…`, `UPDATE family_tariffs SET family_id=…`, `UPDATE contract_events SET family_id=…`;
   - `DELETE FROM tkd_guardian_vk_links WHERE family_id=$1 AND vk_user_id IN (SELECT vk_user_id FROM tkd_guardian_vk_links WHERE family_id=$2)`. After 043 one VK id may be linked to both families, and the primary key is `(family_id, vk_user_id)`. Then `UPDATE tkd_guardian_vk_links SET family_id=…`;
   - (optional) `UPDATE tkd_guardian_link_codes SET family_id=…`, `UPDATE vk_outbox SET family_id=…`, `UPDATE vk_parent_messages SET family_id=…`;
   - `UPDATE families SET <columns>,updated_at=now() WHERE id=$1`.
9. `UPDATE athletes SET <plan.athlete columns>,updated_at=now() WHERE id=$1` on the kept row (the version trigger bumps it).
10. Tombstones:
    - first chain the older ones: `UPDATE athlete_merge_tombstones SET kept_id=… WHERE kind='athlete' AND kept_id=<removed>`, and the same for charge / entry ids being removed;
    - then `INSERT INTO athlete_merge_tombstones(kind,removed_id,kept_id,merge_id) SELECT unnest($2::text[]),unnest($3::bigint[]),unnest($4::bigint[]),$1`, values `[mergeId, kinds, removedIds, keptIds]`, athlete first, then charges, then entries.
11. `DELETE FROM athletes WHERE id=$1` (the removed record; its dismissals cascade). Then, when `plan.family`, `DELETE FROM families WHERE id=$1`.
12. Audit: `INSERT INTO contract_events(family_id,athlete_id,actor_subject,action,reason,before_state,after_state)` with:
    - action `'athlete.merged'`, actor `mobile:staff:<id>`;
    - reason «Объединён с записью № <removed>» plus « (с сайта)» for a website record;
    - `before_state` = the kept athlete's columns before the merge;
    - `after_state = { athlete: <kept columns after>, merge: { mergeId, removedAthleteId, removedFamilyId, website, choices: plan.audit, payments } }`, with no values of the removed record.
13. `change(db,'athletes',kept)`, `change(db,'athleteDuplicates',pairId)`.

Soft references left as history, on purpose: `payment_line_items.athlete_name`, `payment_contracts.athlete_name/athlete_birth_date`, `contract_events` states, `mobile_changes`, `mobile_commands`. The app's offline queue is handled by Task 3.

Route `merge` flow:
1. Validate ids (positive, distinct) → 400 «Некорректная пара».
2. `service.mergedInto(pool, removedId)?.keptId === keptId` and `allowedAthlete(kept)` → 200 `{ status: 'merged', keptId, mergeId }` (repeat of a finished merge).
3. Neither id `allowedAthlete` → 403 «Нет доступа к спортсмену» before any transaction.
4. `BEGIN`; `loadMergeState(..., { lock: true })`.
5. `matchKey` differs → 400 «Это не пара возможных дублей: фамилия, имя или дата рождения не совпадают».
6. `reach(...).canMerge` false → 403 «Вторая запись — спортсмен другого клуба: объединить их может администратор федерации».
7. `state.keptId !== request.keptId` or a version differs from `request.versions` → 409 «Данные изменились: откройте объединение заново».
8. `pendingReview` → 409 «Объединение уже ждёт проверки администратора».
9. `planMerge`; `unresolved` not empty → 409 «Оплата за один месяц есть на обеих записях: нужна проверка администратора» (Task 4 replaces this with the review).
10. `applyMerge`; `COMMIT`.

On a `MergeError` → `ROLLBACK` and its status. On any other error → `ROLLBACK`, `console.error`, 500 with the text above. `preview` runs steps 1, 3, 5 and 6 without a transaction or locks, and attaches `review` (Task 4).

- [ ] **Step 1: Write the failing tests** — `services/athleteMerge.test.js`, plain JS state builders. Synthetic data:
  - Kept 12 «Семенов Петр», family 2, hall 30 «Зал на Ленина» (club 3 «Сокол»), group 70 (inactive), created 2025-09-01.
  - Removed 40 «Семёнов Пётр Ильич», website family 9 with contract 501 and sibling 41; group 70 (active, open period from 2026-09-01).
  - Charges:
    - 100 (kept, monthly 2026-10-01, hall 30, paid 350000) vs 400 (removed, same key, unpaid);
    - 101 (kept, monthly 2026-11-01, hall 30, unpaid) vs 401 (removed, same key, paid by website line 9001);
    - 410 (event charge of removed entry 310, paid 150000).
  - Entries 300 (kept) / 310 (removed), both on event 50.
  - Attendance: lesson 800 kept absent / removed present; lesson 801 removed only.
  - Grade «8 гуп» 2026-05-20 on both (removed 6001); consent 7001 on removed.

```js
test('kept = more history; a tie goes to the older record', () => {
    expect(chooseKept([A12, A40], { 12: { attendance: 30 }, 40: { attendance: 2 } })).toBe('12');
    expect(chooseKept([{ ...A12, created_at: '2026-10-01' }, { ...A40, created_at: '2026-09-01' }], { 12: {}, 40: {} })).toBe('40');
});
test('fields: equal or empty are filled, differing ones take the chosen side with their companion columns', () => {
    const plan = planMerge(S, { ...REQUEST, fields: { patronymic: 'removed', weightKg: 'removed' } });
    expect(plan.athlete).toMatchObject({ patronymic: 'Ильич', weight_kg: 41.5, weight_measured_on: '2026-10-05' });
    expect(plan.athlete).not.toHaveProperty('full_name');                   // kept by default
    expect(() => planMerge(S, { ...REQUEST, fields: { shoeSize: 'kept' } })).toThrow('Неизвестное поле: shoeSize');
});
test('admin notes are joined, never chosen; a coach does not see the note row', () => {
    expect(planMerge(notes('Аллергия', 'Скидка многодетным'), REQUEST).athlete.admin_note).toBe('Аллергия\n\nСкидка многодетным');
    expect(previewOf(S, COACH).fields.map(f => f.key)).not.toContain('adminNote');
});
test('preview: defaults and collisions as the screen shows them', () => {
    const p = previewOf(S, ADMIN);
    expect([p.kept.id, p.removed.id, p.removed.website, p.sameFamily, p.siblings]).toEqual(['12', '40', true, false, 1]);
    expect(p.charges.map(c => [c.key, c.keep, c.choose])).toEqual([
        ['charge:monthly_subscription:2026-10-01:30', 'kept', true], ['charge:monthly_subscription:2026-11-01:30', 'removed', true]]);
    expect(p.entries.map(e => [e.key, e.keep])).toEqual([['50', 'kept']]);
    expect(p.attendanceBoth).toBe(1);
});
test('charges: the loser is removed into the winner, whose payments it never takes away', () => {
    expect(planMerge(S, REQUEST).charges.remove).toEqual([{ id: '400', into: '100' }, { id: '101', into: '401' }]);
    expect(planMerge(S, { ...REQUEST, charges: { 'charge:monthly_subscription:2026-10-01:30': 'removed' } }).charges.remove[0]).toEqual({ id: '100', into: '400' });
});
test('a cancelled charge loses without a choice');
test('paid on both for one month (cash on one, website line on the other) is a double payment, left unresolved', () => {
    expect(planMerge(doublePaid(), REQUEST)).toMatchObject({ doublePaid: ['month:2026-10-01'], unresolved: ['month:2026-10-01'] });
    expect(previewOf(doublePaid(), ADMIN).doublePayments[0]).toMatchObject({ key: 'month:2026-10-01',
        moveTargets: [{ chargeId: '101', label: 'Абонемент · ноябрь 2026 · Зал на Ленина' }] });
});
test('entries: the removed entry goes, its paid event charge moves to the kept entry', () => {
    expect(planMerge(S, REQUEST).entries.remove).toEqual([{ id: '310', into: '300' }]);
});
test('attendance «был» wins; the same group once (active); the earlier open period kept', () => {
    const plan = planMerge(S, REQUEST);
    expect(plan.attendance).toEqual({ present: ['800'], guestOff: [], drop: ['800'] });
    expect(plan.memberships).toEqual({ activate: ['70'], drop: ['70'] });
});
test('the same grade and exam date kept once; the same contract linked once with the earlier start');
test('families: different → the website family merges into the kept one with chosen contacts; the same family → nothing moves', () => {
    expect(planMerge(S, { ...REQUEST, fields: { phone: 'removed' } }).family).toEqual({ fromId: '9', toId: '2',
        columns: expect.objectContaining({ phone: '+79990002233', lookup_key: expect.any(String), large_family: false }) });
    expect(planMerge(sameFamily(), REQUEST).family).toBeNull();
});
test('applyMerge: fixed order; the removed athlete and family are deleted after everything moved; tombstones and audit', async () => {
    const db = recordingDb({ 'INSERT INTO athlete_merges': [{ id: '77' }] });
    await applyMerge(db, ADMIN, S, planMerge(S, REQUEST), { change: jest.fn() });
    const at = fragment => db.statements().findIndex(sql => sql.startsWith(fragment));
    expect(at('INSERT INTO athlete_merges')).toBe(0);
    expect(at('UPDATE manual_settlements SET charge_id')).toBeLessThan(at('DELETE FROM service_charges'));
    expect(at('DELETE FROM service_charges')).toBeLessThan(at('UPDATE service_charges SET athlete_id'));
    expect(at('DELETE FROM tkd_event_entries')).toBeLessThan(at('UPDATE tkd_event_entries SET athlete_id'));
    expect(at('UPDATE group_membership_periods SET athlete_id')).toBeLessThan(at('UPDATE group_memberships SET athlete_id'));
    expect(at('DELETE FROM athletes WHERE id=$1')).toBeGreaterThan(at('UPDATE athlete_pd_consents SET athlete_id'));
    expect(at('DELETE FROM families WHERE id=$1')).toBeGreaterThan(at('DELETE FROM athletes WHERE id=$1'));
    expect(db.calls('INSERT INTO athlete_merge_tombstones')[0][1]).toEqual(['77', ['athlete', 'charge', 'charge', 'entry'], ['40', '400', '101', '310'], ['12', '100', '401', '300']]);
    const audit = db.calls('INSERT INTO contract_events')[0][1];
    expect(audit.slice(1, 5)).toEqual(['12', 'mobile:staff:1', 'athlete.merged', 'Объединён с записью № 40 (с сайта)']);
    expect(JSON.parse(audit[6]).merge).toMatchObject({ mergeId: '77', removedAthleteId: '40', website: true });
    expect(audit[6]).not.toContain('Ильич');                               // no values of the removed record
});
test('applyMerge: every "move" reference is re-pointed by an UPDATE <table> SET <column>= (all optional tables present)', async () => {
    // the recording db answers the to_regclass query with every OPTIONAL_TABLES name
    for (const [ref, { how }] of Object.entries(Object.assign({}, ...Object.values(HANDLED_REFERENCES)))) {
        const [table, column] = ref.split('.');
        if (how === 'move') expect(db.statements().some(sql => sql.startsWith(`UPDATE ${table} SET ${column}=`))).toBe(true);
    }
});
test('applyMerge: with no optional table present (043 dropped the old VK tables, its new ones not yet there) no statement names one of them');
test('applyMerge: a VK id linked to both families stays linked once to the kept family');
test('loadMergeState locks both athletes in id order, then the families; anonymized → 400, missing → 404');
```

`services/athleteMerge.references.test.js`:

```js
test('every foreign key to athletes, families, service_charges and tkd_event_entries in the migrations is handled by the merge', () => {
    // parse backend/migrations/*.sql in name order; table = the last CREATE TABLE / ALTER TABLE seen at or before the line;
    // column = the word after "ADD COLUMN [IF NOT EXISTS]" or the first word of the line; target = REFERENCES <target>(id);
    // a later "DROP TABLE [IF EXISTS] <table>" removes that table's references again
    for (const target of ['athletes', 'families', 'service_charges', 'tkd_event_entries']) {
        const handled = HANDLED_REFERENCES[target];
        expect(found(target).filter(ref => !(ref in handled))).toEqual([]);                       // nothing unhandled
        expect(Object.keys(handled).filter(ref => !found(target).includes(ref) && !handled[ref].optional)).toEqual([]);
    }
    for (const ref of Object.keys(Object.assign({}, ...Object.values(HANDLED_REFERENCES))))
        if (Object.assign({}, ...Object.values(HANDLED_REFERENCES))[ref].optional) expect(OPTIONAL_TABLES).toContain(ref.split('.')[0]);
});
```

`routes/athleteMerge.test.js` (express app with `req.staff` set by a test middleware, a fake pool and connection, and a stub `service` whose `loadMergeState`, `applyMerge`, `mergedInto`, `pendingReview` are `jest.fn`; `previewOf`, `planMerge` and `MergeError` are the real ones):

```js
test('merge: applied in one transaction, answered with the kept id', async () => {
    expect(res.status).toBe(200); expect(res.body).toEqual({ status: 'merged', keptId: '12', mergeId: '77' });
    expect(statements(db)).toEqual(['BEGIN', 'COMMIT']);                    // loads and writes happen in the stub
});
test('a repeated merge (tombstone 40 → 12) is answered as merged without a transaction');
test('a coach with two athletes that do not match, or with another club\'s non-website athlete: 400 / 403, ROLLBACK, applyMerge not called');
test('stale versions or another kept record → 409 «Данные изменились: откройте объединение заново», nothing written');
test('a failure in the middle rolls everything back: 500 «Объединение не выполнено, данные не изменены. Попробуйте ещё раз.», no COMMIT', async () => {
    service.applyMerge.mockRejectedValue(Object.assign(new Error('duplicate key value'), { code: '23505' }));
    expect(statements(db)).toEqual(['BEGIN', 'ROLLBACK']);
});
test('a double payment is refused with 409 until the administrator check exists');
test('preview: full records of both for a coach of his pair; neither in scope → 403 with no query of athletes');
```

In `routes/mobile.scope.test.js`, `ROUTE_CASES`:

```js
'GET /athlete-merge/preview': { url: '/api/mobile/athlete-merge/preview?a=3&b=5', deny: ['coach', 'club_leader'] },
'POST /athlete-merge': { url: '/api/mobile/athlete-merge', body: { keptId: 3, removedId: 5, versions: { 3: 1, 5: 1 } }, deny: ['coach', 'club_leader'] },
```

- [ ] **Step 2: Run to verify they fail.** Run `npx jest services/athleteMerge.test.js services/athleteMerge.references.test.js routes/athleteMerge.test.js routes/mobile.scope.test.js`. Expected: FAIL (modules not found; the meta-test reports the two routes as unknown keys).

- [ ] **Step 3: Implement `services/athleteMerge.js` and `routes/athleteMerge.js`.** Follow the rules and order above. Wire them in `routes/mobile.js` before `router.use('/reports', …)`:

```js
// 0.9.0 merging athlete records (routes/athleteMerge.js): online only, one transaction per merge.
const athleteMerge = require('./athleteMerge')({ allowedAthlete, change });
router.get('/athlete-merge/preview', athleteMerge.preview);
router.post('/athlete-merge', athleteMerge.merge);
```

- [ ] **Step 4: Run focused, then the whole backend suite.** Run the four files → PASS. Then run `npm test` → PASS.

- [ ] **Step 5: Add rows `SM2` and `SM3` to the coverage matrix.**
  - `SM2`: «объединение: тренер — только свой спортсмен и его запись с сайта; несовпадающая пара или спортсмен другого клуба — отказ без записи».
  - `SM3`: «объединение целиком в одной транзакции: сбой посередине — ничего не изменено; повтор — «объединено»».

- [ ] **Step 6: Commit** both repos with explicit paths. Message: `feat(0.9.0): merge of two athlete records — fields, history, collisions, family`.

---

### Task 3: Server — queued commands of a removed record go to the kept one

**Files:**
- Create: `TKDsite/backend/services/mergeTombstones.js`
- Modify: `TKDsite/backend/routes/mobile.js:1651` (the `execute` call in `POST /commands`; one `require`)
- Modify: `TKDapp/docs/testing/coverage-matrix.md` (row `SM4`)
- Test: `TKDsite/backend/services/mergeTombstones.test.js`, `TKDsite/backend/routes/mobile.mergeRemap.test.js`

**Interfaces:**
- Consumes: table `athlete_merge_tombstones` (chained by Task 2, so `kept_id` is always final).
- Produces:
  - `referencedIds(cmd) -> { athlete: string[]; charge: string[]; entry: string[] }`:
    - athlete ids: `payload.athleteId`, `payload.athleteIds[]`, `payload.rows[].athleteId`, and `cmd.entityId` when `cmd.type` starts with `athlete.`;
    - charge ids: `payload.chargeId`;
    - entry ids: `payload.entryId`;
    - positive integers only.
  - `remapCommand(db, cmd) -> Promise<Command>`:
    - no ids → no query, the same object;
    - otherwise one `SELECT kind,removed_id,kept_id FROM athlete_merge_tombstones WHERE (kind='athlete' AND removed_id=ANY($1::bigint[])) OR (kind='charge' AND removed_id=ANY($2::bigint[])) OR (kind='entry' AND removed_id=ANY($3::bigint[]))`;
    - returns a copy with the matched ids replaced by `Number(kept_id)`;
    - rows without a matching `kind` / `removed_id` are ignored.
  - In `POST /commands`: `const result=await execute(db,req.staff,await mergeTombstones.remapCommand(db,cmd));`. It runs after the replay check, so a replay still answers the stored result and the payload hash stays the one of the original command.

- [ ] **Step 1: Write the failing tests:**

```js
test('ids a command names: athletes, charges, entries', () => {
    expect(referencedIds({ type: 'attendance.upsert', payload: { lessonId: 800, athleteId: 40 } })).toEqual({ athlete: ['40'], charge: [], entry: [] });
    expect(referencedIds({ type: 'receipt.assign', payload: { receiptId: 'line:5', rows: [{ athleteId: 40 }, { athleteId: 41 }] } }).athlete).toEqual(['40', '41']);
    expect(referencedIds({ type: 'athlete.update', entityId: 40, payload: {} }).athlete).toEqual(['40']);
    expect(referencedIds({ type: 'charge.settle', payload: { chargeId: 400 } }).charge).toEqual(['400']);
    expect(referencedIds({ type: 'event.entry.withdraw', payload: { entryId: 310 } }).entry).toEqual(['310']);
});
test('no ids → no query and the same command', async () => {
    const cmd = { type: 'lesson.create', payload: { groupId: 7 } };
    expect(await remapCommand(db, cmd)).toBe(cmd); expect(db.query).not.toHaveBeenCalled();
});
test('a removed athlete, charge or entry is replaced by the kept one; other ids stay', async () => {
    // tombstones: athlete 40 → 12, charge 400 → 100
    expect((await remapCommand(db, { type: 'monthly.payment', payload: { athleteId: 40, periodStart: '2026-10-01', amountKopecks: 350000, method: 'cash' } })).payload.athleteId).toBe(12);
    expect((await remapCommand(db, { type: 'charge.settle', payload: { chargeId: 400, amountKopecks: 1000 } })).payload.chargeId).toBe(100);
    expect((await remapCommand(db, { type: 'receipt.assign', payload: { rows: [{ athleteId: 40 }, { athleteId: 41 }] } })).payload.rows.map(r => r.athleteId)).toEqual([12, 41]);
});
```

`routes/mobile.mergeRemap.test.js` (harness of `routes/mobile.priceList.test.js` with a connecting pool; tombstone athlete 40 → 12; the lesson and its membership belong to 12):

```js
test('an attendance mark queued offline for the removed athlete is applied to the kept one', async () => {
    const result = await send('attendance.upsert', { lessonId: 800, athleteId: 40, present: true }, 0);
    expect(result.status).toBe('applied');
    expect(calls('INSERT INTO training_attendance')[0][1].slice(0, 2)).toEqual([800, 12]);
});
test('the stored command keeps the original payload hash, so a replay answers the stored result');
```

- [ ] **Step 2: Run to verify they fail.** Run `npx jest services/mergeTombstones.test.js routes/mobile.mergeRemap.test.js` → FAIL.
- [ ] **Step 3: Implement `services/mergeTombstones.js` and the one-line change in `POST /commands`** (plus `const mergeTombstones = require('../services/mergeTombstones');`).
- [ ] **Step 4: Run focused, then `npm test`.** Expected: PASS. Each fake pool that now throws on `FROM athlete_merge_tombstones` gets `if (sql.includes('FROM athlete_merge_tombstones')) return { rows: [], rowCount: 0 };`. No other test changes; `mobile.scope.test.js` needs none, because its default row has no `removed_id`.
- [ ] **Step 5: Add row `SM4`.** Text: «команды из очереди телефона с id удалённой записи (спортсмен, счёт, заявка) применяются к оставшейся; повтор — сохранённый ответ».
- [ ] **Step 6: Commit** both repos. Message: `feat(0.9.0): queued commands of a merged record go to the kept record`.

---

### Task 4: Server — double payment: the administrator checks before the merge completes

**Files:**
- Modify: `TKDsite/backend/services/athleteMerge.js` (`applyPaymentResolutions`, `createReview`, `previewOf` gets `review`)
- Modify: `TKDsite/backend/routes/athleteMerge.js` (`merge` creates the review; `review`, `resolve`)
- Modify: `TKDsite/backend/routes/mobile.js` (2 route lines under the Task 2 ones)
- Modify: `TKDsite/backend/routes/mobile.scope.test.js` (2 `ROUTE_CASES` rows)
- Modify: `TKDapp/docs/testing/coverage-matrix.md` (row `SM5`)
- Test: `TKDsite/backend/services/athleteMerge.test.js`, `TKDsite/backend/routes/athleteMerge.test.js`

**Interfaces:**
- Consumes: Task 2 `MergeState`, `planMerge`, `applyMerge`, `previewOf`, `pendingReview`.
- Produces:
  - `type PaymentResolution = { covering: Side; other: 'overpayment' | { moveToChargeId: string } }`; `request.payments?: { [doublePaidKey]: PaymentResolution }`.
  - `applyPaymentResolutions(state, plan, payments) -> MergePlan` (pure). It fills `plan.paymentMoves: Array<{ ref, toChargeId: string | null, periodStart: string | null }>`, adjusts `plan.charges.remove` and empties `plan.unresolved`.
    - Errors (`MergeError` 400): a key not in `doublePaid` → «Нет такой двойной оплаты: <key>»; a key left out → «Укажите, как поступить с двойной оплатой»; a target not among `moveTargets` → «Перенести можно только на неоплаченный месяц этого спортсмена».
  - `createReview(db, staff, state, request) -> Promise<{ mergeId: string }>`: `INSERT INTO athlete_merges(kept_id,removed_id,status,choices,requested_by) VALUES($1,$2,'review',$3,$4) RETURNING id`, `choices = { fields, charges, entries }`, then `change(db,'athleteDuplicates',pairId)`.
  - `previewOf(...).review = { mergeId, requestedBy: <name>, requestedAt, choices } | null`.
  - Routes:
    - `GET /api/mobile/athlete-merge/reviews/:mergeId` → 200 `MergePreview` (with `review`).
    - `POST /api/mobile/athlete-merge/reviews/:mergeId` with body `{ payments }` → 200 `{ status: 'merged', keptId, mergeId }`.
    - Both are administrator only: 403 «Проверку двойной оплаты проводит администратор федерации». A missing review → 404 «Объединение не найдено»; a review not in `review` status → 409 «Объединение уже завершено или отменено».
  - `POST /api/mobile/athlete-merge` with unresolved double payments:
    - a coach or club leader → `createReview`, then 200 `{ status: 'review', mergeId }`;
    - the administrator without `payments` covering them → 400 «Укажите, как поступить с двойной оплатой»;
    - the administrator with them → merged at once.

Rules of `applyPaymentResolutions`, per key:
1. The "other" side is the one not `covering`.
2. Its money for the key:
   - for `month:M`: settlements and lines of its `monthly_subscription` charges of M, plus its lines of M without a charge;
   - for a charge key: the payments of its charge.
3. The covering charge:
   - for a charge key: the covering side's charge;
   - for `month:M`: the covering side's monthly charge of M in the collision hall, else its only monthly charge of M, else null.
4. When both sides have a charge for the key (or a same-hall collision in M), `charges.remove` for that key becomes `{ id: <other side's charge>, into: <covering charge> }`. This replaces the Task 2 choice.
5. Where the other side's money goes:
   - `{ moveToChargeId }`: every payment of the other side → `{ ref, toChargeId: target, periodStart: target.period_start }`;
   - `'overpayment'`: every payment of the other side → `{ ref, toChargeId: <covering charge>, periodStart: M }` when a covering charge exists; otherwise no move. The money stays on the athlete's month, overpaid, and is refunded outside the app.
6. `applyMerge` runs `paymentMoves` first:
   - `UPDATE manual_settlements SET charge_id=$2 WHERE id=$1`;
   - `UPDATE payment_line_items SET charge_id=$2,period_start=COALESCE($3::date,period_start) WHERE id=$1`.

Resolve flow:
1. `BEGIN`; `SELECT … FROM athlete_merges WHERE id=$1 FOR UPDATE`; status check.
2. `loadMergeState(db, [kept, removed], { lock: true, keptId: stored.kept_id })`. If an athlete is missing (merged or deleted meanwhile) → `UPDATE athlete_merges SET status='cancelled' WHERE id=$1`, `COMMIT`, 409 «Записи уже изменились: объединение отменено».
3. `planMerge(state, { keptId, removedId, ...stored.choices })`. Stored keys that no longer exist are ignored; new keys take defaults.
4. `applyPaymentResolutions`, then `applyMerge(..., { mergeId: stored.id })`, `COMMIT`.

- [ ] **Step 1: Write the failing tests** (state `doublePaid()` of Task 2: cash settlement 5 of 350000 on kept charge 100 for 2026-10; website line 9002 of 350000 on removed 40 for 2026-10 without a charge; unpaid kept charge 101 for 2026-11):

```js
test('move: the website payment covers nothing in October, it pays the unpaid November', () => {
    const plan = applyPaymentResolutions(doublePaid(), planMerge(doublePaid(), REQUEST),
        { 'month:2026-10-01': { covering: 'kept', other: { moveToChargeId: '101' } } });
    expect(plan.paymentMoves).toEqual([{ ref: 'line:9002', toChargeId: '101', periodStart: '2026-11-01' }]);
    expect(plan.unresolved).toEqual([]);
});
test('overpayment: the website payment stays on October, linked to the kept October charge', () => {
    const s = doublePaid();
    expect(applyPaymentResolutions(s, planMerge(s, REQUEST), { 'month:2026-10-01': { covering: 'kept', other: 'overpayment' } }).paymentMoves)
        .toEqual([{ ref: 'line:9002', toChargeId: '100', periodStart: '2026-10-01' }]);
});
test('covering = removed on a same-hall collision: the kept charge is removed into the removed one, cash moves with the choice');
test('refusals: an unknown key, a missing key, a paid or foreign target month');
test('money is never lost: the sum of payments of both records before equals the sum after (all refs still point to a live charge or month)');
```

In `routes/athleteMerge.test.js`:

```js
test('a coach\'s merge with a double payment becomes a review: nothing else is written', async () => {
    expect(res.body).toEqual({ status: 'review', mergeId: '78' });
    expect(service.applyMerge).not.toHaveBeenCalled();
    expect(statements(db)).toEqual(['BEGIN', 'COMMIT']);
});
test('a second merge of the pair while the review waits → 409 «Объединение уже ждёт проверки администратора»');
test('the administrator resolves the review: the merge completes with the stored choices and his decision');
test('review routes refuse a coach and a club leader with 403; a finished review → 409; a review whose record is gone is cancelled → 409');
```

`ROUTE_CASES` rows:

```js
'GET /athlete-merge/reviews/:mergeId': { url: '/api/mobile/athlete-merge/reviews/8', admin: true },
'POST /athlete-merge/reviews/:mergeId': { url: '/api/mobile/athlete-merge/reviews/8', body: { payments: {} }, admin: true },
```

- [ ] **Step 2: Run to verify they fail.** Run `npx jest services/athleteMerge.test.js routes/athleteMerge.test.js routes/mobile.scope.test.js` → FAIL.
- [ ] **Step 3: Implement.** Add the routes in `routes/mobile.js` under the Task 2 lines: `router.get('/athlete-merge/reviews/:mergeId', athleteMerge.review);` and `router.post('/athlete-merge/reviews/:mergeId', athleteMerge.resolve);`. In `merge`, replace the Task 2 409 for `unresolved` with the flow above. Remove the Task 2 test «a double payment is refused with 409…»; the new review test takes its place.
- [ ] **Step 4: Run focused, then `npm test`** → PASS.
- [ ] **Step 5: Add row `SM5`.** Text: «оплата за один месяц на обеих записях: тренер/руководитель — только на проверку администратору; решает и завершает только администратор (перенос на неоплаченный месяц или переплата)».
- [ ] **Step 6: Commit** both repos. Message: `feat(0.9.0): double payment in a merge goes to the administrator for a check`.

---

### Task 5: App — the pairs collection, dismissing offline, merge rules and API

**Files:**
- Modify: `src/types.ts:3,18` (add `'athleteDuplicates'` to `CollectionName` and `COLLECTION_NAMES`, at the end)
- Create: `src/athletes/duplicates.ts`, `src/athletes/mergeRules.ts`
- Modify: `src/offlineQueue.ts` (one import, one branch after the `priceItem.` branch)
- Modify: `src/screens/model.ts` (one `commandLabel` entry under `// 0.9.0`)
- Modify: `src/api.ts` (four functions at the end)
- Create (test fixtures shared with Task 6): `src/athletes/mergeFixtures.ts` (`pair(id)`, the pairs collection `c`, `PREVIEW`, `PREVIEW2`)
- Test: `src/athletes/duplicates.test.ts`, `src/athletes/mergeRules.test.ts`, `src/api.test.ts`

**Interfaces:**
- Consumes:
  - Task 1 pair rows, camelCased by `normalizeRow`: `athleteA, athleteB, nameA, nameB, birthDate, websiteA, websiteB, clubA, clubB, canMerge, reviewId, reviewBy, reviewAt`.
  - Task 2 / 4 JSON (`MergePreview`, results, errors).
- Produces (`src/athletes/duplicates.ts`):
  - `type DuplicatePair = { id: string; ids: [string, string]; names: [string, string]; birthDate: string; website: [boolean, boolean]; clubs: [string | null, string | null]; canMerge: boolean; review: { id: string; by: string | null; at: string | null } | null }`.
  - `duplicatePairs(collections: Collections): DuplicatePair[]`: pairs under review first, then by `names[0]` (`localeCompare 'ru'`).
  - `pairsOfAthlete(collections, athleteId: unknown): DuplicatePair[]`; `duplicateCounts(collections): { total: number; review: number }`.
  - `otherSide(pair, athleteId: unknown): { id: string; name: string; website: boolean; club: string | null }`.
  - `buildDuplicateDismiss(pair: DuplicatePair, role: Role | string): CommandDraft` → `{ ok: true, type: 'athleteDuplicate.dismiss', payload: { athleteIds: [Number(ids[0]), Number(ids[1])] } }`. A pair under review and a role other than the administrator → `{ ok: false, error: 'Объединение ждёт проверки администратора.' }`.
  - `projectDuplicateCommand(collections: Collections, command: Command): Pick<Collections, 'athleteDuplicates'>`: the dismissed pair leaves the list.
- Produces (`src/athletes/mergeRules.ts`):
  - Types mirroring Task 2 / 4 exactly: `Side`, `MergeAthlete`, `MergeField`, `ChargeCollision`, `EntryCollision`, `PaymentLine`, `DoublePayment`, `MergeReview`, `MergePreview`, `PaymentResolution`.
  - `MergeChoices = { fields: Record<string, Side>; charges: Record<string, Side>; entries: Record<string, Side> }`.
  - `MergeRequest = { keptId; removedId; versions: Record<string, number>; fields; charges; entries; payments?: Record<string, PaymentResolution> }`.
  - `MergeResult = { status: 'merged'; keptId: string; mergeId: string } | { status: 'review'; mergeId: string }`.
  - `MERGE_OFFLINE = 'Объединение работает только при подключении к интернету. Подключитесь и откройте экран снова.'`
  - `initialChoices(preview: MergePreview): MergeChoices`: `review.choices` when present; otherwise `'kept'` for every `choose` field, `keep` for every collision.
  - `initialResolutions(preview): Record<string, PaymentResolution>`: `{ covering: 'kept', other: 'overpayment' }` per double payment.
  - `resolutionProblem(preview, resolutions): string | null`: a key left out → `'Решите, как поступить с двойной оплатой.'`; a move without a target → `'Выберите месяц, на который перенести оплату.'`.
  - `mergeRequest(preview, choices, resolutions?): MergeRequest`: `payments` only when `preview.canResolvePayments`.
  - `mergeSummary(preview: MergePreview): string` (confirm text):

```
Останется: <kept.fullName>.
Будет удалена: <removed.fullName>[ (с сайта)].
Перейдёт: посещений <n>, оплат <n>, аттестаций <n>, турниров <n>.
Отменить объединение будет нельзя.
```

    Each count comes from `removed.history`.
  - `mergeOutcome(result: MergeResult): string`. Merged: `'Записи объединены.'`. Review: `'Оплата за один месяц есть на обеих записях. Объединение отправлено администратору федерации на проверку.'`
  - `mergeLoadProblem(error: unknown): { offline: boolean; message: string }`: via `describeProblem(error, MERGE_OFFLINE)`.
- Produces (`src/api.ts`, using the private `request`):
  - `fetchMergePreview(base, token, a: string, b: string): Promise<MergePreview>` (GET `/api/mobile/athlete-merge/preview?a=…&b=…`);
  - `submitMerge(base, token, body: MergeRequest): Promise<MergeResult>`;
  - `fetchMergeReview(base, token, mergeId: string): Promise<MergePreview>`;
  - `resolveMergeReview(base, token, mergeId: string, payments: Record<string, PaymentResolution>): Promise<MergeResult>`.
- `commandLabel('athleteDuplicate.dismiss')` = `'Отметка «Это разные люди»'`.

- [ ] **Step 1: Write the failing tests.** Synthetic rows: pair `12:40` (Семенов Петр / Семёнов Пётр Ильич, 2015-04-03, website on 40, club «Сокол» on 12, canMerge true); pair `15:44` under review by «Тренер Иванова».

```ts
it('pairs: under review first, then by name; per athlete; counts', () => {
  expect(duplicatePairs(c).map(p => p.id)).toEqual(['15:44', '12:40']);
  expect(pairsOfAthlete(c, 40).map(p => p.id)).toEqual(['12:40']);
  expect(duplicateCounts(c)).toEqual({ total: 2, review: 1 });
  expect(otherSide(pair('12:40'), '12')).toEqual({ id: '40', name: 'Семёнов Пётр Ильич', website: true, club: null });
});
it('dismiss: a queued command; offline the pair disappears at once', () => {
  expect(buildDuplicateDismiss(pair('12:40'), 'coach')).toEqual({ ok: true, type: 'athleteDuplicate.dismiss', payload: { athleteIds: [12, 40] } });
  expect(buildDuplicateDismiss(pair('15:44'), 'coach')).toEqual({ ok: false, error: 'Объединение ждёт проверки администратора.' });
  const projected = projectPending(c, [{ id: 'u1', type: 'athleteDuplicate.dismiss', payload: { athleteIds: [12, 40] } }]);
  expect(duplicatePairs(projected).map(p => p.id)).toEqual(['15:44']);
});
it('label of the queued command', () => expect(commandLabel('athleteDuplicate.dismiss')).toBe('Отметка «Это разные люди»'));
```

`mergeRules.test.ts` (a `PREVIEW` literal in the Task 2 shape: kept 12 «Семенов Петр» version 3; removed 40 «Семёнов Пётр Ильич» version 1, `website: true`, `history: { attendance: 4, charges: 2, payments: 1, grades: 1, entries: 1 }`; patronymic differs; two charge collisions; one entry collision; no double payment; `PREVIEW2` with double payment `month:2026-10-01` and `moveTargets` `[{ chargeId: '101', … }]`, `canResolvePayments: true`):

```ts
it('nothing to click when the preselection is right', () => {
  expect(initialChoices(PREVIEW)).toEqual({ fields: { patronymic: 'kept' }, charges: { 'charge:monthly_subscription:2026-10-01:30': 'kept',
    'charge:monthly_subscription:2026-11-01:30': 'removed' }, entries: { '50': 'kept' } });
});
it('request carries versions; payments only for the administrator', () => {
  expect(mergeRequest(PREVIEW, initialChoices(PREVIEW))).toEqual({ keptId: '12', removedId: '40', versions: { '12': 3, '40': 1 },
    fields: { patronymic: 'kept' }, charges: expect.any(Object), entries: { '50': 'kept' } });
  expect(mergeRequest(PREVIEW2, initialChoices(PREVIEW2), { 'month:2026-10-01': { covering: 'kept', other: { moveToChargeId: '101' } } }).payments)
    .toEqual({ 'month:2026-10-01': { covering: 'kept', other: { moveToChargeId: '101' } } });
});
it('double payment decisions are checked', () => {
  expect(resolutionProblem(PREVIEW2, {})).toBe('Решите, как поступить с двойной оплатой.');
  expect(resolutionProblem(PREVIEW2, { 'month:2026-10-01': { covering: 'kept', other: { moveToChargeId: '' } } })).toBe('Выберите месяц, на который перенести оплату.');
  expect(resolutionProblem(PREVIEW2, initialResolutions(PREVIEW2))).toBeNull();
});
it('confirm text and outcome', () => {
  expect(mergeSummary(PREVIEW)).toBe('Останется: Семенов Петр.\nБудет удалена: Семёнов Пётр Ильич (с сайта).\nПерейдёт: посещений 4, оплат 1, аттестаций 1, турниров 1.\nОтменить объединение будет нельзя.');
  expect(mergeOutcome({ status: 'review', mergeId: '78' })).toBe('Оплата за один месяц есть на обеих записях. Объединение отправлено администратору федерации на проверку.');
});
it('no connection → the online-only text; a server refusal → its own text', () => {
  expect(mergeLoadProblem(new TypeError('Network request failed'))).toEqual({ offline: true, message: MERGE_OFFLINE });
  expect(mergeLoadProblem(Object.assign(new Error('Нет доступа к спортсмену'), { status: 403 }))).toEqual({ offline: false, message: 'Нет доступа к спортсмену' });
});
```

`api.test.ts`, with the existing fetch mock: `fetchMergePreview('https://x', 't', '12', '40')` requests `https://x/api/mobile/athlete-merge/preview?a=12&b=40` with `Authorization: Bearer t`. `submitMerge` POSTs the JSON body to `/api/mobile/athlete-merge`.

- [ ] **Step 2: Run to verify they fail.** Run `npm test -- src/athletes/duplicates.test.ts src/athletes/mergeRules.test.ts src/api.test.ts` → FAIL (modules not found).
- [ ] **Step 3: Implement.** Add the collection; create `duplicates.ts` and `mergeRules.ts`. Add the `offlineQueue.ts` branch: `else if (command.type === 'athleteDuplicate.dismiss') Object.assign(projected, projectDuplicateCommand(projected, command));`. Add the label and the API functions.
- [ ] **Step 4: Run** `npm test` → PASS, then `npx tsc --noEmit` → no errors.
- [ ] **Step 5: Commit.** Run `git add src/types.ts src/athletes/duplicates.ts src/athletes/duplicates.test.ts src/athletes/mergeRules.ts src/athletes/mergeRules.test.ts src/athletes/mergeFixtures.ts src/offlineQueue.ts src/screens/model.ts src/api.ts src/api.test.ts`. Message: `feat(0.9.0): duplicate pairs, offline dismissal and merge rules in the app`.

---

### Task 6: App — «Возможные дубли», the card notice and the merge screen

**Files:**
- Create: `src/athletes/mergeView.ts`, `src/athletes/DuplicatesScreen.tsx`, `src/athletes/AthleteMergeScreen.tsx`, `src/athletes/DuplicateNotice.tsx`
- Modify: `src/athletes/index.ts` (export the two screens)
- Modify: `src/navigation.tsx` (two routes with doc comments + two usage lines in the header comment)
- Modify: `src/shell/routes.tsx` (two screen entries; both names into `selfScrollingRoutes`)
- Modify: `src/shell/tabs.tsx:47` (`onOpenDuplicates`)
- Modify: `src/screens/AthletesScreen.tsx` (the «Возможные дубли» row, for every role)
- Modify: `src/athletes/AthleteCard.tsx` (one line: `<DuplicateNotice collections={collections} athleteId={athlete.id} />` right after the header)
- Test: `src/athletes/mergeView.test.ts`

**Interfaces:**
- Consumes: Task 5 (`duplicatePairs`, `pairsOfAthlete`, `otherSide`, `buildDuplicateDismiss`, `duplicateCounts`, the merge rules and API functions); `callWithSession` of `src/security/session.ts`; `useCommandRunner`, `confirmAction` of `src/athletes/athleteUi.tsx`; `useNavigation`.
- Produces:
  - Routes: `| { name: 'duplicates' }` and `| { name: 'athleteMerge'; pairId: string; reviewId?: string }`.
  - `duplicatesRow(counts: { total: number; review: number }): { title: string; subtitle: string } | null`: null at 0. Title `Возможные дубли: <total>`. Subtitle `Сравнить и объединить записи одного спортсмена`, with ` · ждут проверки: <review>` appended when review > 0.
  - `cardNotice(pair: DuplicatePair, athleteId: unknown): { title: string; detail: string; action: string | null }`.
    - Title: `Возможный дубль: «<other name>»` plus `, запись с сайта` when the other is a website record.
    - Detail: `Та же фамилия, имя и дата рождения.`. When `!canMerge`, ` Объединить может администратор федерации.` is appended.
    - Action: `'Сравнить'`, or null when `!canMerge`. A pair under review gets the detail `Объединение ждёт проверки администратора.`
  - `type MergeScreenView = { canSubmit: boolean; submitLabel: string; paymentMode: 'none' | 'review' | 'resolve'; notice: string | null }`.
  - `mergeScreenView(preview: MergePreview | null, state: { loading: boolean; problem: { offline: boolean; message: string } | null; busy: boolean }, resolutions: Record<string, PaymentResolution>): MergeScreenView`:
    - `paymentMode` is `'none'` without double payments, `'resolve'` when `canResolvePayments`, and `'review'` otherwise.
    - `submitLabel` is `'Объединить'`; in `'review'` mode it is `'Отправить на проверку администратору'`.
    - `canSubmit` is false while loading or busy, with a problem, without a preview, or with a `resolutionProblem`.
    - `notice`: the problem message. In review mode: `Оплата за <labels joined with ", "> есть на обеих записях. Объединение завершит администратор федерации после проверки.`

Screen content (copy is exact):
- **«Возможные дубли»** (`DuplicatesScreen`, testID `duplicates-screen`):
  - Title «Возможные дубли». Purpose «Записи с одинаковыми фамилией, именем и датой рождения. Сравните и объедините, если это один человек.»
  - Empty state: `Empty` «Возможных дублей нет» / «Новые появятся здесь сами, например после оформления на сайте.».
  - Each pair shows both names, the birth date, «с сайта» for a website record, the club, and «Ждёт проверки администратора · <reviewBy>» for a pair under review.
  - Buttons: «Сравнить и объединить» (testID `duplicate-open-<pairId>`, when `canMerge`; for the administrator on a pair under review: «Проверить оплату» with `reviewId`).
  - «Это разные люди» (testID `duplicate-dismiss-<pairId>`) asks `confirmAction('Это разные люди?', 'Подсказка больше не появится, пока не изменятся имя или дата рождения одной из записей.', 'Да, разные', …)` and runs `buildDuplicateDismiss`. This works offline (queued).
- **Row on «Спортсмены»**: `Row icon="warning" testID="athletes-duplicates"` from `duplicatesRow`. Shown to every role when the count > 0; it opens `duplicates`.
- **Card notice**: `DuplicateNotice` renders one `Notice tone="warning"` per pair of the athlete from `cardNotice`. Its action opens `athleteMerge`.
- **Merge screen** (`AthleteMergeScreen`, testID `merge-screen`):
  - Title «Объединение записей». Purpose «Это один и тот же спортсмен? Выберите верные данные: вторая запись будет удалена, вся её история перейдёт в первую.»
  - Loading: `fetchMergePreview` (or `fetchMergeReview` with `reviewId`) through `callWithSession`. A failure shows `mergeLoadProblem`'s message and the button stays disabled.
  - Two headings: «Останется: <kept.fullName>» with «история: посещений n, оплат n, аттестаций n, турниров n», and «Будет удалена: <removed.fullName>[ · с сайта]» with its history.
  - Field rows: one row per `fields` / `familyFields` item. A row with `choose` has `Chips` with two items (the kept text and the removed text). Other rows show the value that stays as plain text. On phone and on web it is the same single column; the chips wrap. No separate web layout.
  - Sections, shown only when they have items:
    - «Счета за один и тот же месяц»: per collision, chips «<amount> · оплачено <paid>» / «<amount> · не оплачено»; a cancelled side shows «отменён» and no chips.
    - «Заявки на один турнир».
    - «Посещения»: «Отметки на одних и тех же занятиях: <n>. Останется «был», если он отмечен хотя бы в одной записи.»
    - «Семья», when `!sameFamily`: «Семья с сайта объединится с семьёй первой записи: договор, согласие на обработку данных, контакты родителей и привязка VK перейдут к ней.» plus « Другие дети этой семьи: <siblings>.» when > 0.
    - «Двойная оплата»: in `'resolve'` mode, per key, «Какая оплата закрывает <label>» (chips over the kept / removed payment lines) and «Что сделать с другой оплатой» (chips «Перенести на другой месяц» / «Оставить переплатой (вернуть родителю вне приложения)»; for a move, chips of `moveTargets`).
  - Button (testID `merge-submit`, label from `mergeScreenView`): `confirmAction('Объединить записи?', mergeSummary(preview), 'Объединить', …)`, then `submitMerge` (or `resolveMergeReview`). Then `onDone(result)`.
  - The route calls `refresh(data)`, `nav.back()`, and for `merged` also `nav.navigate({ name: 'athlete', athleteId: result.keptId })`. Afterwards `showAlert('Готово', mergeOutcome(result))`.

- [ ] **Step 1: Write the failing tests** (`src/athletes/mergeView.test.ts`). Import `pair()` and `PREVIEW2` from `src/athletes/mergeFixtures.ts` (Task 5); `READY = { loading: false, problem: null, busy: false }`.

```ts
it('row on «Спортсмены»: hidden at zero, counts reviews', () => {
  expect(duplicatesRow({ total: 0, review: 0 })).toBeNull();
  expect(duplicatesRow({ total: 2, review: 1 })).toEqual({ title: 'Возможные дубли: 2', subtitle: 'Сравнить и объединить записи одного спортсмена · ждут проверки: 1' });
});
it('card notice names the other record; without the right to merge there is no button', () => {
  expect(cardNotice(pair('12:40'), '12')).toEqual({ title: 'Возможный дубль: «Семёнов Пётр Ильич», запись с сайта', detail: 'Та же фамилия, имя и дата рождения.', action: 'Сравнить' });
  expect(cardNotice({ ...pair('12:40'), canMerge: false }, '40').action).toBeNull();
});
it('merge button: disabled offline and while loading; review mode for a coach with a double payment; resolve mode needs decisions', () => {
  expect(mergeScreenView(null, { loading: false, problem: { offline: true, message: MERGE_OFFLINE }, busy: false }, {}))
    .toEqual({ canSubmit: false, submitLabel: 'Объединить', paymentMode: 'none', notice: MERGE_OFFLINE });
  expect(mergeScreenView({ ...PREVIEW2, canResolvePayments: false }, READY, {})).toMatchObject({ canSubmit: true, paymentMode: 'review', submitLabel: 'Отправить на проверку администратору' });
  expect(mergeScreenView(PREVIEW2, READY, {}).canSubmit).toBe(false);
  expect(mergeScreenView(PREVIEW2, READY, initialResolutions(PREVIEW2)).canSubmit).toBe(true);
});
```

- [ ] **Step 2: Run to verify they fail.** Run `npm test -- src/athletes/mergeView.test.ts` → FAIL.
- [ ] **Step 3: Implement `mergeView.ts`, the three components, the routes, the row and the card line.** Commands go through `useCommandRunner(onCommand)`; styles via `useUi` / `makeStyles`; no new colours.
- [ ] **Step 4: Run** `npm test` → PASS, then `npx tsc --noEmit` → no errors.
- [ ] **Step 5: Commit.** Stage explicit paths. Message: `feat(0.9.0): «Возможные дубли», card notice and the merge screen`.

---

### Task 7: Whole-feature check — real PostgreSQL, suites, web build

**Files:**
- Create: `TKDsite/backend/integration/mobile-postgres-merge.js` (pattern of `integration/mobile-postgres-gaps.js`: own fresh rows with a suffix, `api()`, `send()`, `assert`)
- Fixes only otherwise.

- [ ] **Step 1: Write the scenario.** Through the API, with SQL inserts only for the website side, as `mobile-postgres.js` does for website payments:
  1. An administrator, club, hall, group and coach. A coach's athlete with attendance, an October cash `monthly.payment` and an entry.
  2. A website family (contract accepted, ПДн via the offer, a November website line without a charge, a VK link, a sibling) for «семёнов  пётр» with the same birth date.
  3. Assert: the coach's bootstrap has the pair, and `preview` shows the website record in full.
  4. Queue (send after the merge) an `attendance.upsert` with the removed id.
  5. Merge: the removed athlete and website family are gone; the sibling, contract, VK link and consent are on the kept family / athlete; the attendance count is the sum minus the lessons on both.
  6. Money invariant: the sum of non-voided settlements plus succeeded lines of the two athletes before equals the sum of the kept athlete after.
  7. The queued mark is applied to the kept athlete. A repeated `POST /athlete-merge` answers `merged`.
  8. A second pair with October paid on both: the coach gets `{ status: 'review' }`. The administrator resolves «перенести на ноябрь»; the line now pays the November charge, and the money invariant holds.
  9. A queued `monthly.payment` for the removed id of an already paid month is refused with the overpayment text.

- [ ] **Step 2: Run it alone, without Docker** (the owner's laptop is weak; nothing else may be running). Use the disposable local database `tkd_maestro` of the e2e harness (its scripts refuse any other database name):
  - From `TKDapp`: `TKD_BACKEND_DIR=C:/Users/Sergej/Documents/GitHub/TKDsite/backend node e2e/scripts/db-reset.js` (recreates `tkd_maestro` with every migration, including 042).
  - Run the scenario against it with the database login taken the way `e2e/scripts/lib.js` `backendEnv()` builds it (DB_NAME=`tkd_maestro`, DB_USER/DB_PASSWORD/DB_PORT from `TKDsite/backend/.env`, every other key blank), e.g. a one-line wrapper that spawns `node integration/mobile-postgres-merge.js` in `TKDsite/backend` with `backendEnv()`. Expected: exit 0 and the final «PostgreSQL merge scenario passed» line.
- [ ] **Step 3: Server suite.** From `TKDsite/backend`, run `npm test` → all pass. Run `grep -c "042_athlete_merge.sql" migrate-mobile.js` → `1`.
- [ ] **Step 4: App suites.** Run `npm test` → all pass, then `npx tsc --noEmit` → no errors.
- [ ] **Step 5: Web build.** Run `npm run web:export` → exit 0, `dist/web/index.html` exists, and no Metro error about `src/athletes/*`.
- [ ] **Step 6: Copy check.** Run `grep -nE "'[A-Za-z][a-z]+ [a-z]+'" src/athletes/DuplicatesScreen.tsx src/athletes/AthleteMergeScreen.tsx src/athletes/DuplicateNotice.tsx` → none. User-visible server texts in `services/athleteMerge.js` and `routes/athleteMerge.js` are Russian.
- [ ] **Step 7: Commit** the scenario and any fixes in both repos with explicit paths (`test(0.9.0): merge scenario on a real PostgreSQL`), then push both repos (owner's standing rule: commit and push regularly on `main`).
