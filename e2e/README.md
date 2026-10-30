# TKDapp end-to-end tests (Maestro)

A repeatable on-device suite for the staff app: one command recreates a disposable database, seeds it, starts the
backend, the emulator and Metro if needed, runs every flow and prints pass/fail with durations.

```powershell
pwsh e2e/run.ps1                                     # whole suite (~20 min today, see "Timing")
pwsh e2e/run.ps1 -Flow flows/02_attendance_burst.yaml   # one or more flows
pwsh e2e/run.ps1 -Keep                               # leave emulator and Metro running for the next run
pwsh e2e/run.ps1 -Build                              # always rebuild the debug APK (gradlew assembleDebug) and adb install -r it
pwsh e2e/run.ps1 -Prepare                            # only boot + tame the emulator, wait until quiet, leave it running (no flows)
```

Exit code 0 = all flows passed. Artifacts of each run (Maestro screenshots / hierarchy of failures, JUnit report,
backend log, DB-check log) go to `e2e/artifacts/run-<timestamp>/` (gitignored).

## What it needs

| | |
|---|---|
| Maestro | `~/maestro/bin/maestro.bat` (2.11+), or set `MAESTRO` |
| Java | 17+ (21 is used here) |
| Android SDK | `%LOCALAPPDATA%\Android\Sdk`, or `ANDROID_SDK_ROOT` / `ANDROID_HOME` |
| AVD | `TKDapp_Pilot_API36` (override with `-Avd` or `E2E_AVD`); **4 GB RAM** (`hw.ramSize = 4096` in `~/.android/avd/TKDapp_Pilot_API36.avd/config.ini`; 2 GB swapped heavily). Cold-booted with `-no-snapshot` when no device is attached |
| App | debug build `android/app/build/outputs/apk/debug/app-debug.apk` (x86_64). Installed automatically if the device has no debuggable build of `ru.tkdapp.staff` (a release build is uninstalled first). `-Build` always runs `gradlew assembleDebug -PreactNativeArchitectures=x86_64` (the script sets ANDROID_HOME / ANDROID_SDK_ROOT; 30 min limit; log in `gradle.log`) and then `adb install -r`s the fresh APK (uninstall + install if the signature differs) |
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
* The same file carries the seeded ids used in testIDs: `E2E_HALL1/2`, `E2E_G1/2/3`, `E2E_COACH_B_ID`, `E2E_BURST_IDS`,
  `E2E_OFFLINE_IDS` (comma separated), `E2E_VOLKOV_ID`, `E2E_VOLKOVA_ID`.

## Emulator hygiene (test device only)

After every boot `run.ps1` prepares the device before the first flow:

* `pm disable-user --user 0` for `com.android.vending` (Play Store auto-updated WebView / apps right after a cold boot and
  killed the app under test) and `com.google.android.apps.photos`; `package_verifier_enable=0`, `verifier_verify_adb_installs=0`;
  window / transition / animator scale 0; stay awake, no screen timeout; the scheduled background dexopt job is cancelled.
* It then waits (max `-QuietMaxSeconds`, default 180) until no `dex2oat` is running and device CPU stays below 40 % for three
  samples in a row. The emulator's radio HAL alone burns one of four cores (~25 %), so 0 % is never reached.
* `pwsh e2e/run.ps1 -Prepare` does only this (boot, settings, wait, print `top` / RAM) and leaves the emulator running.
  Measured here (4 GB AVD, cold boot): device up after ~22 s, quiet 14-35 s later, ~2 GB RAM available, 10-340 MB swap used.
* Every adb / gradle call has a timeout. The cleanup (`finally`) kills Maestro's JVM, `services.js`, Metro (if the script started
  it), removes `adb reverse` and Maestro's device forward, and stops the emulator (if the script started it, without `-Keep` / `-Prepare`),
  also on Ctrl+C or when Maestro was killed. A hard kill of PowerShell itself cannot run it; the next run sweeps stale Maestro / services processes first.
* The emulator is started through WMI so it does not inherit the script's stdout pipe (otherwise a caller capturing the output hangs until the emulator exits).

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
  `assigned`, `deactivated`, `grants`, `monthlyPaid`, `equipmentSale` (athletes by full name). Results are logged to `services.log`.

### New-device sign-in (0.8.7)

A fresh install (and every `launchApp: clearState`) is a new device, so the server asks to confirm the sign-in. The
backend runs with `E2E_MAIL_OUTBOX=true` (and `NODE_ENV=test`): sign-in codes are not mailed but kept in memory and
read from `GET http://localhost:3919/api/mobile/__test/mail?to=<email>`. `subflows/sign_in.yaml` types the newest code
(`scripts/maestro/mail_code.js`) when «Подтвердите вход» appears; `seed.js` signs in the same way (`signInTrusted`).

### Seed (`scripts/seed.js`)

Admin, club leader, coach A (group «Младшие»), coach B (group «Старшие»); one club, two halls, three groups.
«Младшие» and «Старшие» have a lesson **in progress now** (started ~30 / ~25 min before seeding, 2.5 h long, in the
emulator's timezone); «Начинающие» has lessons on other days. 20 athletes: 11 active in «Младшие», 1 former member of
«Младшие» (left the group, paid on the website), 3 active + 1 inactive (with reason) in «Старшие», 2 in «Начинающие»,
2 without hall and group. Large family (Иванова: 2 children) with discounted monthly charges
(3 500 ₽ − 750 ₽ = 2 750 ₽; Артём's month is paid on the website, Софья's is open), an ordinary 2-child family discount (500 ₽),
and website receipts (payment lines).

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
| 9 | `09_accept_monthly_payment` | Coach A, card of Иванова Софья → «Принять оплату»: 2 750 ₽ prefilled (large family), cash, confirm; DB `monthlyPaid`: one receipt `recorded_by` = coach A, charge paid; reopening shows «Абонемент за … оплачен» (no second payment) |
| 10 | `10_equipment_sale` | Coach A sells «Добок 140» to Иванов Артём, 3 500 ₽ cash; DB `equipmentSale`: charge `equipment` / source `sale`, no period, one receipt by coach A. Administrator (fresh app, same data) «Отменить продажу» with a reason → charge `cancelled`, receipt voided by the admin |
| 11 | `11_dark_theme` | Coach A: «Оформление» → «Тёмная» (radio state), the sign-out confirm dialog opens and is cancelled, athlete card; relaunch + PIN → «Тёмная» is still chosen. Colours are not asserted: screenshots `dark_theme_*` in the run's `maestro/` folder are for review |

### Dark theme by hand

A flow cannot switch the system theme. With the emulator up: `adb shell cmd uimode night yes` (and `no` to undo), app theme
«Как в системе»; then the other way round, system light and app «Тёмная». Check that native dialogs (e.g. «Выйти из аккаунта?»)
match the app's theme, not the system's. Screenshots: `adb exec-out screencap -p > shot.png`.

### Next

* Offline payment registration (airplane mode → «ждёт отправки» → sync, no duplicate receipt) and transfer payments.

## Writing flows: conventions and pitfalls

* Start every flow with `runFlow: subflows/login.yaml` (env `EMAIL` / `PASSWORD`); it resets the data and the app.
* Wait on text with `extendedWaitUntil`; no fixed sleeps. Use `runScript: ../scripts/maestro/check.js` with
  `CHECK` / `QUERY` for database assertions (ids by seed key: `g1`, `hall2`, `coachB`, …).
* **Screens pushed on the in-app stack are overlays: the tab screen below stays in the view hierarchy.** A text that
  exists on both (e.g. «Добавить спортсмена», hall/group chips of the «Спортсмены» tab) matches the hidden copy first.
  Either open the overlay from a tab without that text (we use «Сегодня»), match a unique accessibility label
  (`"Зал Северный, пр. Мира, 15"`), or use `index: 1` (overlay matches come last). **Prefer `id:` selectors**: the app sets
  `testID` on the controls the flows use (see below); the id is `resource-id` in the Android hierarchy.
* Text fields expose their label twice (label text + input `accessibilityLabel`): `tapOn: {text: "<label>", index: 1}`.
* The PIN input's label carries the digit count: `"PIN, введено цифр: 4"`.

### testIDs used by the flows

`server-url-input`, `server-url-continue`, `login-email`, `login-password`, `login-submit`, `pin-input`, `pin-submit`,
`nav-today|athletes|payments|events|more`, `more-staff`, `more-account`, `account-logout`, `account-send-logout`,
`today-add-athlete`, `today-unassigned`, `lesson-card-<groupId>-mark`, `attendance-athlete-<athleteId>`, `attendance-counter`,
`wizard-hall-<id>`, `wizard-group-<id>`, `wizard-submit`, `unassigned-assign-<id>`, `unassigned-open-<id>`,
`assign-hall-<id>`, `assign-group-<id>`, `assign-save`, `staff-member-<id>`, `staff-hall-<id>`, `staff-grant-hall`,
`staff-grant-group-<id>`, `staff-revoke-group-<id>`, `athlete-details-edit`, `athlete-details-save`, `athlete-status-active|inactive`,
`athlete-inactive-reason`, `sync-status-chip`, `equipment-sale-open` (card), `equipment-sale-open-tab` («Оплаты»), `equipment-athlete-search`,
`equipment-item|quantity|amount|note-input`, `equipment-method-cash|transfer`, `equipment-save`. The server address field uses the URL keyboard without autocorrect.
A component that renders an id more than once on screen (e.g. a Today lesson card of a group with two lessons) matches the first.
* Debug builds show a LogBox toast at the bottom («Open debugger to view warnings.»), e.g. when airplane mode drops
  the Expo dev-server socket. It can cover the last list row; `subflows/dismiss_logbox.yaml` closes it.
* In YAML double-quoted strings write regex escapes as `\\.`; or use single quotes: `'Отмечены 3 из 3\. Нажмите.*'`.
* Money is formatted with non-breaking spaces: match separators with `.`.

## Timing

Each flow starts from a clean app and signs in (≈35 s of each flow). See the latest `run-*/maestro.log` and the
summary table; measured numbers are in the agent report that introduced this suite.
