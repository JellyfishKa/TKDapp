# Roadmap after 0.2.0

Owner priorities (2026-10-19):
- **0.2.0 — real work starts:** attendance marking, viewing payments and registering payments (cash/transfer for subscriptions included).
- **0.3.0 — full athlete register («полная ведомость»):** every athlete with the data tournaments need; plus app update check via Google Drive.
- **0.4.0 — tournament applications:** filling and sending the draw sheet («лист для жеребьёвки») from the app.
- **Last:** parents, debts, reminders and VK/website integration (large; depends on website + VK work). RuStore publication postponed.

## Reference: draw sheet sample (ЛДЖ_ЧиП_ПО_2026)

Workbook with 3 sheets:
1. `список спортсменов` (what the coach fills): header block — competition name, venue, date, region (dropdown). Table from row 12, columns:
   | Col | Field | Values seen / rule |
   |---|---|---|
   | B | № | row number |
   | C | № паспорта | numeric id (sports passport / registry number) |
   | D | ФИО | full name with patronymic |
   | E | пол | м / ж; checked against patronymic ending (…ч → м, else ж) |
   | F | дата рождения | date ≥ 1955-01-01 (data validation) |
   | G | спорт квал | НЕТ, III/II/I разряд, КМС, МС, МСМК, ЗМС |
   | H | техн квал | 10 гуп … 1 гуп, 1 дан … (dan list in `настройки`) |
   | I | весовая категория | per tournament (e.g. 42, 55); empty if no sparring |
   | J–M | масоги, туль, сила, спец техн | «+» / «-» per discipline |
   | N | ведомство | e.g. СамФСО |
   | O | клуб | e.g. ФСО ФТ МФТ РМ |
   | P | тренер | coach full name |
   | Q | Проверка заполнения | formula: all required columns filled → «Всё хорошо» |
   | R | Проверка пола | compares E with patronymic rule |
2. `данные для программы` (formula-derived export for the draw software): ФИО, пол, дата рожд, спорт квал, техн квал, весовая кат, масоги, туль, сила, спец техн, ком сп, ком тул, ком сил, ком спц, традиц, судейство, регион, ФО (federal district from region lookup), ведомство, клуб, тренер.
3. `настройки` (hidden): dropdown sources — sex, +/-, gup/dan list, sport ranks, regions → federal districts, Russian first-name lists (gender check).

The judges' committee rejects sheets that are filled incorrectly — so the app must produce exactly this layout (best: fill the official template file, keep formulas/validation intact).

## 0.3.0 — athlete register + update check

1. **Athlete profile fields** (server + app, versioned, audited): patronymic split or full ФИО, sex, sports passport №, sport rank (разряд/звание) with date, technical grade (gup/dan) with date, «ведомство», weight (last measured) and weight-category helper, medical certificate / insurance expiry (optional), notes.
2. **Attestation history** (гуп/дан exams): date, from → to grade, examiner; current grade derived.
3. **Register screen («Ведомость»)**: table of athletes per club/hall/group with filters (grade, rank, age, sex, missing data), «что не заполнено» highlighting (same rules as the draw sheet), bulk edit, XLSX export.
4. **Bulk distribution** of website athletes to hall/group (mass select).
5. **App update check**: server-side config `{ latestVersion, minVersion, downloadUrl }` (admin sets the Google Drive link in the app or on the site); app checks on start/sync → «Доступна версия X. Скачать» opens the Drive link; below `minVersion` → blocking screen. Server answers old clients with a clear «обновите приложение» instead of generic rejections.
6. Crash/error reporting (self-hosted endpoint on tkdrm.ru or Sentry-compatible), schedule editing (change/disable/cancel lesson, holidays), monthly reports XLSX + coach payroll report.

## 0.4.0 — tournament applications

1. Tournament card: name, venue, dates, region, age/weight categories, disciplines offered (individual + team), deadline.
2. Coach selects athletes → per athlete disciplines (+/-), weight category (from weigh-in/last weight), team events; validation identical to the sheet (all required filled, sex vs patronymic, birth date range, grade/rank present).
3. Generate the draw sheet from the official template (fill `список спортсменов`, keep `данные для программы` formulas), share/send; keep submitted versions; club/federation aggregation.
4. Results import later (performances already exist).

## Later

Parents, debts and reminders, VK/website integration; RuStore; 152-ФЗ consent and access journal; incremental sync; per-federation launcher icon.
