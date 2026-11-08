# 0.9.0 — editing and merging athlete records

Owner conversation 2026-11-08. Part of 0.9.0 together with the VK bot (separate design: `2026-11-08-090-vk-bot-design.md`); the two are built in parallel.

## Why

A coach enters a child in the app. Later a parent fills in the enrollment / payment form on the federation website, and the website creates a NEW family and a NEW athlete every time (`routes/payments.js` `createFamilyContract`: plain INSERTs, no search for an existing child). The club then has two records of one child: the coach's one with the history (groups, attendance, attestations, charges) and the parent's one with the contract, the website payment, the ПДн consent and the parent's contacts. The owner recognises such pairs by the surname and the data the parent typed.

## What is built

### 1. Possible-duplicate hint
- When a website application creates an athlete, the server looks for existing athletes with the same surname, first name and birth date. Patronymic is ignored; case, extra spaces and «е»/«ё» do not matter (my call). A match makes a "possible duplicate" pair.
- Pairs are shown in the app: a line «Возможные дубли: N» on «Спортсмены», and a notice on the athlete card of either record. Opening it leads to the merge screen.
- Who sees a pair: the federation administrator — all; a club leader — pairs where either record is in their club; a coach — pairs where either record is an athlete of their groups. The website record of such a pair is visible to that coach even though it has no group yet (owner: «давай подсказку»).
- A pair can be dismissed («Это разные люди»); a dismissed pair is not shown again (my call — siblings/namesakes happen).
- Existing records: pairs among athletes already in the database are found once when the feature arrives (same rule), so the owner's current duplicates show up too (my call).

### 2. Merge
- Who: federation administrator; club leader (records in their club); coach (an athlete of their groups and its website duplicate) — owner.
- Merge screen: the two records side by side. Fields that are equal or empty on one side are filled automatically. Where the values differ, the person merging picks the current one — owner: «если есть конфликт полей, то просит изменяющего выбрать, какое поле действительно актуально». Fields: full name parts, birth date, sex, profile fields (sports passport, sport rank, weight, medical/insurance dates, department), home hall, admin note, status.
- The record that stays is the more detailed one — owner. My call for "more detailed": the one with more history (attendance, charges/payments, attestations, tournament entries); ties → the older record. The other record is removed completely, no hidden copy — owner.
- Everything of the removed record moves to the kept one: group memberships and their periods, attendance, charges and payments, payment lines, website subscription months, attestations, tournament entries (with disciplines, results), ПДн consents, contract links, document checklist, equipment sales, guest visits, audit rows.
- Collisions (the same thing on both records) — owner: the person merging decides, as with fields:
  - a charge for the same month / kind / hall on both: pick which stays; the screen shows which one is paid (a paid one is preselected); the other is removed (never a paid one silently).
  - an entry to the same tournament on both: pick which stays.
  - attendance marks for the same lesson: resolved without asking, «был» wins over «не был» (my call, to keep the screen short).
  - the same group membership on both: kept once (open period wins).
  - the same attestation (grade + exam date) twice: kept once.
- Family: the website family's contract, ПДн consent, parent contacts and VK link move to the family of the kept record — owner («ок»). A family left without children disappears. If the two records are in the same family, nothing moves.
- History: the kept record gets an audit entry «объединён с записью с сайта: кто, когда, что выбрано» (my call).
- No undo — owner («Нет, не надо дубль оставлять»).
- Online only: merging is one server operation in one transaction; without internet the button is disabled with an explanation (my call: an irreversible multi-table change must not wait in the offline queue). Commands still queued offline that refer to the removed athlete are answered by the server as applied to the kept athlete (id remap) or rejected with a clear text — builder's call which, but nothing may be silently lost.
- License: the active-athlete count drops by one after a merge; merging never needs a free place.

### 3. Editing
Editing already exists (`athlete.update`, `athlete.profile.update`, admin and leader; coach — weight only) and stays as it is; the merge screen is the only new editing surface.

### 4. Settled after the builder check (my calls unless marked)
- Pairs are symmetric: any two athletes matching the rule form a pair, wherever they came from. «The website record» in the texts above means the one whose family has a website contract; visibility uses «either record».
- Families: when the two records are in different families, the removed record's family is merged INTO the kept record's family as a whole — its other children, contacts, contracts, ПДн consents, VK links and family-level charges all move — because it is the same real family entered twice. The emptied family is removed. (Pattern: the existing family merge in `services/familyRepository.js`.)
- Matching needs a birth date on both sides; first name exact after normalisation (no diminutives); active and inactive athletes are both checked; anonymized ones never.
- Dismissed pairs are dismissed for everyone and stay dismissed unless the name or birth date of either record changes later.
- After a merge the server keeps only a tombstone «old athlete id → kept id» (no personal data) so queued offline commands for the removed id are re-pointed; this is not a copy of the record.
- On the merge screen every differing field is preselected to the kept record's value and the person may switch it; nothing has to be clicked if the preselection is right. A coach sees both records in full on the merge screen of their pair only.
- The license count is computed live (`services/license.js`), nothing to update.
- **Paid on both records for the same month (a double payment)** — owner: «проверка от админа и возможное замещение/изменение». Such a merge is not finished by a coach or a leader on their own: it goes to the federation administrator for a check. The administrator sees both payments and decides: which payment covers that month, and what happens to the other one — moved to another unpaid month of the child, or left as an overpayment to sort out with the parent (refund outside the app). Only then the merge completes. A merge without a paid+paid collision completes at once, as above.

## Non-goals
- No automatic merging without a person confirming.
- No matching by phone or contract number (name + birth date only).
- No change to how the website creates records (it keeps inserting; the hint catches the duplicate afterwards).
- No merging of two families without athletes, and no family-only merge screen.

## Anti-goals
- Losing a payment, a paid month, an attendance mark or a ПДн consent in a merge.
- A coach seeing or merging athletes outside their groups other than the website duplicate of their own athlete.
- A half-done merge (some rows moved, some not).

## Constraints
- TKDapp (Expo/RN + web, offline-first) and TKDsite backend (Express + pg) change together; a new migration after 041.
- Unique keys that collide on re-pointing (from the 2026-11-08 code survey): `contract_athletes (contract_id, athlete_id)`, `group_memberships (group_id, athlete_id)` + open `group_membership_periods`, `training_attendance (lesson_id, athlete_id)`, `service_charges` period index `(athlete_id, kind, period_start, COALESCE(point_id,0))`, `tkd_event_entries (event_id, athlete_id)`, `contract_document_checklist (contract_id, athlete_id, kind)`.
- Soft references hold athlete ids/names in JSON/text (`contract_events` states, `payment_line_items.athlete_name`, `payment_receipt_assignments.before_lines`, `payment_contracts.athlete_name/birth_date`, `mobile_changes`, `mobile_commands`, the app's offline queue) — the builder decides which must be rewritten.
- Test first (ub-mode); synthetic data only; the owner's laptop: one heavy job at a time.
- Plain Russian UI, ITF terms.

## Left to the builder
Data shape of the pair list, the matching normalisation details, the merge command/endpoint, how the screen lays out on phone and web, the audit format, the migration.
