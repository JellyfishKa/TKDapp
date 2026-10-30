# 0.8.11 — club price list and copying tournament categories

Owner conversation 2026-10-30. Release 0.8.11 also carries the unreleased 0.8.10 changes (the owner skipped the 0.8.10 APKs), the local-database debt refactor and the dark-theme check; those are separate pieces of work and are not described here.

## Why

A coach is often asked by a parent how much the uniform (добок), the equipment or a tournament fee costs, and does not remember. Prices differ between clubs of one federation. Today the app knows only the four subscription codes that are billed (service_prices); it has no place for anything else.

Tournament weight/age categories come from the tournament regulations (положение), which only the federation head (and the chief judge) holds. They are almost the same from tournament to tournament (based on ЕВСК), but today they are typed in again for every tournament.

## Part 1. Price list («Прайс»)

### What it is
A reference list of what a club sells or charges for: subscription variants, uniform, equipment, tournament fees, attestation and so on. Each item: a name, an optional group (e.g. «Абонементы», «Форма и экипировка», «Турниры», «Прочее»), a price in rubles, an optional short note (e.g. «размеры 110–190»).

### Who does what (owner's decisions)
- The federation administrator keeps the federation list: adds, renames, reorders, removes items and sets the base price.
- Each club sets its own price for any item, because prices differ between clubs inside one federation. Where a club has not set its own price, the federation price is shown.
- The club leader edits their club's prices (the administrator can too). Coaches only look.
- A club can mark a federation item «не продаём» — it is then hidden for that club's coaches, so nobody quotes a price for something the club does not sell (my call, after the builder check: a third state per item × club besides «own price» and «federation price»).
- The price list is for looking up a price. It does not create charges, bills or payment marks. Payment for uniform, equipment and tournaments happens outside the app (cash or bank transfer) and the app must not track it.

### The existing «Продажа экипировки» (0.8.5) and tournament bills
Owner, after the builder check: the app's own record of a sale is internal to the app, and prices are entered into the app once and stay there. So:
- «Продажа экипировки» stays. Its item chips come from the price list (the viewer club's items that are not «не продаём»), and choosing an item fills in the club's price; the coach can still change the amount or type a free item. The sale is recorded exactly as today (equipment.sale, cash/transfer).
- Tournament bills per entry stay as they are.

### Non-goals / anti-goals
- No change to subscription billing: the four billed codes (monthly subscription etc.), their prices per hall and all money rules stay exactly as they are. Apart from pre-filling the amount on the sale screen, the price list never feeds into charge or remainder calculations.
- No selling, stock, sizes inventory or receipts.
- No per-coach prices.

### Where it lives in the app
- A «Прайс» row in «Ещё» → «Работа клуба», visible to every role. Opens a full screen: items grouped, each with the price for the viewer's club (and a small «цена федерации» mark when no club price is set). A coach of several clubs picks the club at the top (my call).
- Editing (administrator: items and base prices; club leader: their club's prices) is on the same screen, behind an «Изменить» button, as in other screens.
- Works offline like the rest of the app: read from the synced snapshot; edits are queued commands. Web version gets the same screen.

### Builder's calls
- Data shape: a federation-level item table and a club price table (item × club → price), synced as collections; commands for create/update/delete/reorder of items and set/clear of a club price. Money in kopecks as elsewhere.
- Whether the subscription prices already kept in service_prices are shown in the price list read-only (my suggestion: yes, as the «Абонементы» group, read from the existing prices, so the coach sees everything in one place) — they are not duplicated into the new tables.
- Exact wording of screens, empty state, limits on name/note length.

## Part 2. Copying tournament categories

### Owner's decisions
- Tournament categories are set only by the federation administrator. (Already so for federation tournaments on the server and in the app: event.category.* for a federation tournament is administrator-only. A club's own internal tournament keeps letting its club leader edit — my call, since no federation положение applies to it.)
- A ready-made federation set of categories by ЕВСК comes later, near 0.9: the owner will show sample category lists, and that set is designed then.

### What to build now
On the weight-categories panel of a tournament, for those who may edit it: «Скопировать категории с другого турнира» → pick one of the federation's earlier competitions that has categories → its categories (weight, sex, age from/to, name) are added to this tournament. Categories this tournament already has with the same weight + sex + ages are skipped, so copying twice adds nothing (idempotent). The copy is then edited as usual.

Older tournaments may carry categories made on the website (POST /events/:eventId/categories): they have no sex/age fields, only free-text `age_category`, and any discipline. My call: copy them too — sex empty; ages parsed from the text when it is a plain range («12-13», «12–13 лет», «до 11», «18+»); a row whose age text cannot be read, or that would collide with another copied row under the unique index, is skipped and the screen says how many were skipped and which. Nothing is dropped silently.

### Builder's calls
- Whether the copy is one server command or a batch of event.category.create commands (offline queue) — prefer whatever keeps the offline behaviour and the unique index (migration 040) happy.
- Order of the tournament list in the picker (newest first is my suggestion).

## Out of scope (owner)
- Team disciplines and traditional sparring have their own separate application; after 1.0, with a sample form.
- Custom disciplines: the discipline list is tied to the official draw-sheet columns; not now.
- Sections menu customisation: not enough feedback yet; revisit after the pilot.
- A chief-judge role: the chief judge is a regular coach for now.

## Constraints
- TKDapp (Expo/RN + web) and TKDsite backend (Express + pg) change together; new migration in TKDsite. Server deploy follows the usual backed-up pattern.
- Test first (ub-mode); synthetic data only.
- ITF terminology in all texts; plain wording.
