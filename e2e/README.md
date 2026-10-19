# TKDapp end-to-end tests (Maestro)

A repeatable on-device suite for the staff app: one command recreates a disposable database, seeds it, starts the
backend, the emulator and Metro if needed, runs every flow and prints pass/fail with durations.

```powershell
pwsh e2e/run.ps1                                     # whole suite (~20 min today, see "Timing")
pwsh e2e/run.ps1 -Flow flows/02_attendance_burst.yaml   # one or more flows
pwsh e2e/run.ps1 -Keep                               # leave emulator and Metro running for the next run
pwsh e2e/run.ps1 -Build                              # build the debug APK first if it is missing
```

Exit code 0 = all flows passed. Artifacts of each run (Maestro screenshots / hierarchy of failures, JUnit report,
backend log, DB-check log) go to `e2e/artifacts/run-<timestamp>/` (gitignored).

## What it needs

| | |
|---|---|
| Maestro | `~/maestro/bin/maestro.bat` (2.11+), or set `MAESTRO` |
| Java | 17+ (21 is used here) |
| Android SDK | `%LOCALAPPDATA%\Android\Sdk`, or `ANDROID_SDK_ROOT` / `ANDROID_HOME` |
| AVD | `TKDapp_Pilot_API36` (override with `-Avd` or `E2E_AVD`); started with `-no-snapshot-save` when no device is attached |
| App | debug build `android/app/build/outputs/apk/debug/app-debug.apk` (x86_64). Installed automatically if the device has no debuggable build of `ru.tkdapp.staff` (a release build is uninstalled first) |
| Backend | `../TKDsite/backend` with `node_modules` (override with `TKD_BACKEND_DIR`); its `.env` is read **only** for `DB_USER` / `DB_PASSWORD` / `DB_PORT` |
| PostgreSQL | local server on `localhost` |

## Isolation and safety

* Database: always `tkd_maestro` (hard-coded guard in `scripts/lib.js`; every script refuses any other name). It is
  dropped and recreated on every run: `init.sql` + `node migrate-mobile.js` + `migrations/018_large_family_discount.sql`.
* Backend: port **3919**, `NODE_ENV=test`, `MOBILE_API_ENABLED=true`, `FAMILY_CONTRACTS_ENABLED=true`,
  `PAYMENT_PROVIDER=mock`, YooKassa / VK / SMTP keys blank, `MOBILE_TIMEZONE` = the emulator's timezone.
  Every other key from the dev `.env` is blanked, so no real credentials reach the test backend.
* The app reaches the backend at `http://10.0.2.2:3919` (typed as `HTTP://…`: Gboard auto-completes a typed `http:`
  to `https:`). It deliberately does **not** go through `adb reverse`, so airplane mode really cuts the app off.
* Credentials are generated on every run by `scripts/seed.js` into `e2e/.env.e2e` (gitignored) and passed to
  Maestro with `-e`. Flows contain no passwords.

## How it works

```
run.ps1
 ├─ emulator (if none attached) → debug APK (if needed) → Metro :8081 (if not running) → bundle check
 ├─ scripts/db-reset.js           recreate tkd_maestro
 ├─ scripts/services.js --seed    backend :3919 + seed + snapshot of all tables + assertion API on 127.0.0.1:3929
 └─ maestro test flows/           order from flows/config.yaml; JUnit report → summary table
```

`scripts/services.js` serves a tiny HTTP API that the flows call from `runScript` (Maestro's JavaScript `http`):

* `POST /reset` – restores the seeded snapshot (TRUNCATE + reload + sequences, < 1 s). Every flow starts with it
  (via `subflows/login.yaml`) plus `launchApp: clearState`, so flows are independent and can run alone or in any order.
* `GET /check/<name>?…` – database assertions; polls up to 15 s so an in-flight sync does not fail the check.
  Checks: `attendance` (present rows, no extra rows, no duplicate commands), `conducted`, `athleteCreated`,
  `assigned`, `deactivated`, `grants`. Results are logged to `services.log`.

### Seed (`scripts/seed.js`)

Admin, club leader, coach A (group «Младшие»), coach B (group «Старшие»); one club, two halls, three groups.
«Младшие» and «Старшие» have a lesson **in progress now** (started ~30 / ~25 min before seeding, 2.5 h long, in the
emulator's timezone); «Начинающие» has lessons on other days. 20 athletes: 11 active in «Младшие», 1 former member of
«Младшие» (left the group, paid on the website), 3 active + 1 inactive (with reason) in «Старшие», 2 in «Начинающие»,
2 without hall and group. Large family (Иванова: 2 children) with discounted monthly charges
(3 500 ₽ − 750 ₽ = 2 750 ₽), an ordinary 2-child family discount (500 ₽), and website receipts (payment lines).

## Flows

| # | Flow | What it proves |
|---|---|---|
| 1 | `01_admin_login_pin` | Connect, sign in, create a PIN — the digits never appear in the view hierarchy; «Сегодня» shows the lesson in progress; relaunch → PIN unlock |
| 2 | `02_attendance_burst` | 10 taps without waits → «Отмечены 10 из 11», «Всё отправлено»; DB: 10 present rows, 10 commands, nothing else |
| 3 | `03_attendance_offline` | Airplane mode → 3 marks → «Не отправлено: 3», DB still empty → online, «Отправить сейчас» → DB 3 rows, 3 commands (no duplicates) |
| 4 | `04_trainer_mark_substitute` | Admin marks «Провёл другой тренер» → coach B; DB `conducted_by` = B, `conducted_substitute` = true |
| 5 | `05_athlete_wizard_and_assign` | Wizard (Cyrillic input) → new athlete + family in «Начинающие»; assign an unassigned athlete to hall + group; deactivate another with a reason; DB after each |
| 6 | `06_coach_scope` | «Выйти из аккаунта» → coach A: only «Младшие», no editing controls, former athlete under «Ушли из ваших групп», group-2 athlete not found by search |
| 7 | `07_staff_grant_revoke` | Admin grants coach B the whole «Зал Северный», revokes «Старшие» (confirm); DB grants |
| 8 | `08_payments_view` | «Оплаты»: discounted charge «3 500 ₽ · скидка 750 ₽ → 2 750 ₽», website receipt of the Ivanova family |

### Next

* **Payment registration** (cash / transfer from «Оплаты» and from the athlete card, offline queue, DB `manual_settlements`
  check, void with reason) — to be added once the payments feature that is being built now has landed.

## Writing flows: conventions and pitfalls

* Start every flow with `runFlow: subflows/login.yaml` (env `EMAIL` / `PASSWORD`); it resets the data and the app.
* Wait on text with `extendedWaitUntil`; no fixed sleeps. Use `runScript: ../scripts/maestro/check.js` with
  `CHECK` / `QUERY` for database assertions (ids by seed key: `g1`, `hall2`, `coachB`, …).
* **Screens pushed on the in-app stack are overlays: the tab screen below stays in the view hierarchy.** A text that
  exists on both (e.g. «Добавить спортсмена», hall/group chips of the «Спортсмены» tab) matches the hidden copy first.
  Either open the overlay from a tab without that text (we use «Сегодня»), match a unique accessibility label
  (`"Зал Северный, пр. Мира, 15"`), or use `index: 1` (overlay matches come last). testIDs would make this robust.
* Text fields expose their label twice (label text + input `accessibilityLabel`): `tapOn: {text: "<label>", index: 1}`.
* The PIN input's label carries the digit count: `"PIN, введено цифр: 4"`.
* Debug builds show a LogBox toast at the bottom («Open debugger to view warnings.»), e.g. when airplane mode drops
  the Expo dev-server socket. It can cover the last list row; `subflows/dismiss_logbox.yaml` closes it.
* In YAML double-quoted strings write regex escapes as `\\.`; or use single quotes: `'Отмечены 3 из 3\. Нажмите.*'`.
* Money is formatted with non-breaking spaces: match separators with `.`.

## Timing

Each flow starts from a clean app and signs in (≈35 s of each flow). See the latest `run-*/maestro.log` and the
summary table; measured numbers are in the agent report that introduced this suite.
