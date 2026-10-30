# Device verification (0.8.7)

Goal: a new phone or browser cannot sign in with the password alone. The person confirms the sign-in with a second
factor: a code sent by email, a code from an authenticator app (Google Authenticator, Яндекс Ключ, any TOTP app),
or approval on an already trusted device in the TKDapp app. Owner decision, 2026-10-27. Stays a 0.8.x release.

## Terms

- **Device**: one app install or one browser profile. The app creates a random `deviceId` (32 random bytes, hex) on
  first launch and keeps it in secure storage (localStorage on web). It survives sign-out; it is regenerated only when
  the app data is deleted. The server stores only `sha256(deviceId)`.
- **Trusted device**: a device that passed a second factor for this account and is not revoked.
- **Session**: the refresh token issued to a trusted device. Every token carries the server-side device row id (`did`).

## Server (TKDsite backend)

### Migration 038_staff_devices.sql

- `staff_devices`: id uuid pk, staff_id → staff_users, device_hash text, platform text ('android'|'ios'|'web'),
  name text (e.g. «Chrome, Windows», «Android 14»), created_at, trusted_at, last_seen_at, last_ip inet,
  revoked_at, revoked_reason; unique (staff_id, device_hash).
- `staff_login_challenges`: id uuid pk, staff_id, device_hash, platform, name, ip, created_at, expires_at (10 min),
  email_code_hash, email_sent_at, attempts int, status ('pending'|'approved'|'denied'|'used'|'expired'),
  approved_by_device uuid null, decided_at.
- `staff_totp`: staff_id pk, secret_enc text (AES-256-GCM with a key derived from `TOTP_ENCRYPTION_KEY` or, if
  unset, from `JWT_SECRET` via HKDF), enabled_at, last_used_step bigint (no reuse of the same 30-second code).
- `staff_users.failed_logins int default 0`, `staff_users.locked_until timestamptz`.
- Grandfathering: no rows are created by the migration (see «Existing sessions» below).

### Endpoints (`/api/mobile`)

- `POST /login {email, password, deviceId, platform, deviceName}`
  - wrong password → 401 as today; count `failed_logins`; at 5 failures lock for 15 minutes (429 «Слишком много
    попыток, попробуйте через 15 минут») and from then on require a second factor even on a trusted device until a
    successful sign-in.
  - no `deviceId` (old app builds) → 426 «Обновите приложение, чтобы войти» (refresh of existing sessions keeps working).
  - trusted, not revoked device, and the device was seen within the trust window (android/ios 180 days, web 14 days)
    and no lock flag → tokens as today plus `did` in both tokens; update last_seen.
  - otherwise → 202 `{challengeId, methods: ['email', 'totp'?, 'app'?], emailHint: 's***@bk.ru', expiresInSeconds}`:
    create a challenge, send the email code (6 digits, `crypto.randomInt`), `totp` only if enabled,
    `app` only if the account has at least one other trusted, not revoked device seen within 30 days.
- `POST /login/verify {challengeId, deviceId, method: 'email'|'totp', code}` → tokens + device becomes trusted.
  5 wrong codes per challenge → challenge expires. The deviceId must match the challenge's device_hash.
- `POST /login/status {challengeId, deviceId}` → `{status}`; when `approved` it returns tokens once (status → used).
  Used by the new device to poll while waiting for approval in the app (every 3 s, client side).
- `POST /login/resend {challengeId, deviceId}` → resend the email code, at most once per 60 s, 5 per challenge.
- Authenticated (trusted device):
  - `GET /devices` → list of the account's devices (name, platform, created, last seen, trusted, current, revoked).
  - `POST /devices/:id/revoke` (own devices; federation_admin may revoke any staff member's devices of his federation
    via `staffId` param — optional, only if trivial) and `POST /devices/revoke-others`.
  - `GET /login-requests` → pending challenges of this account that allow `app` (device name, platform, ip, created).
  - `POST /login-requests/:id {decision: 'approve'|'deny'}`.
  - `POST /totp/setup` → `{secret (base32), otpauthUrl}` (issuer = federation/site name, account = email); not yet
    enabled. `POST /totp/enable {code}`; `POST /totp/disable {code}` (TOTP or email code).
- Every login, verification, approval/denial, revoke, TOTP change → an audit log row (reuse the existing audit
  table if one fits; otherwise a simple `staff_security_events`).

### Tokens and revocation

- Access token (7d today) → keep 7d on android/ios but add `did`; for web 1 hour is enough (the app refreshes).
- `mobileAuth` checks that `did` exists, belongs to the staff member and is not revoked (cache the result in memory
  for 60 s). Tokens without `did` are accepted only during grandfathering (below).
- `/refresh`: requires `did` (or grandfathering), checks the device is not revoked, applies the web 14-day idle limit,
  updates `last_seen_at`, issues new tokens with the same `did`.
- Revoking a device makes its tokens fail within ≤60 s.

### Existing sessions (grandfathering)

Pilot users already signed in on Android must not be kicked out. A refresh token without `did` that is otherwise
valid: on `/refresh` create a trusted device row for (staff, platform from the request or 'android',
device_hash from `deviceId` in the body if the new app sends it, else a random placeholder) and issue tokens with
`did`. Access tokens without `did` keep working until they expire (≤7 days). After 2026-12-01 tokens without `did`
are refused (a constant, easy to move).

### Email

Use the SMTP settings already configured (`DOCUMENTS_MAIL_*`, see services/documentDelivery.js). Subject
«Код для входа в TKDapp: 123456». Body: code, device name, approximate time (federation timezone), «Если это не вы,
смените пароль и сообщите руководителю». Never put the code in logs. In tests, mock the transport.

## App (TKDapp)

- `deviceId` in secure store (`tkdapp.device.id`), created on first launch, kept on sign-out and on the web wipe.
- Login: on 202 show «Подтвердите вход» with the available methods:
  - «Код из письма» (6-digit field, «Отправить ещё раз» after 60 s, hint `s***@bk.ru`);
  - «Код из приложения-аутентификатора» (if `totp`);
  - «Подтвердить на другом устройстве» (if `app`): waiting state, polls `/login/status` every 3 s, «Отмена».
- On a trusted device: on app start / resume / every sync, `GET /login-requests`; if any is pending show a modal:
  «Вход в ваш аккаунт с нового устройства: Chrome, Windows · 15:02. Это вы?» → «Да, это я» / «Нет, это не я»
  (deny + advice to change the password). Real push notifications (FCM/RuStore) are a later step.
- «Аккаунт» → «Безопасность»: devices list (current marked, «Выйти на этом устройстве», «Выйти на всех других»),
  authenticator setup: show the key, a QR code (otpauth URL) on PC, and on a phone an «Открыть в приложении-
  аутентификаторе» button (otpauth:// link) plus the key to copy; confirm with a code; disable.
- 426 → message «Обновите приложение, чтобы войти» with the update link (Android) / reload (web).
- If a request returns 401 «Устройство отключено» → sign out locally (web: wipe) with that message.
- Texts are platform-neutral («на этом устройстве»).

## Tests

Backend: unit/integration tests for every branch (trusted fast path, challenge by email, TOTP incl. reuse and
±1 step window, app approval/denial, resend limits, lockout, revoke + cached auth, web idle limit, grandfathering,
old client 426). App: unit tests for the login state machine and the approval modal logic; Chromium e2e on the local
stand for: new browser → email code (read it from the mocked mail outbox or a test hook on the e2e backend only) →
trusted; approve from a second session; revoke.
