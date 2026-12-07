// Shared settings for the Maestro e2e harness. Everything here points at a disposable local database
// (tkd_maestro) and a local backend on port 3919. Nothing reads or writes production.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const E2E_DIR = path.resolve(__dirname, '..');
const APP_DIR = path.resolve(E2E_DIR, '..');
const BACKEND_DIR = path.resolve(process.env.TKD_BACKEND_DIR || path.join(APP_DIR, '..', 'TKDsite', 'backend'));
const DB_NAME = 'tkd_maestro';
const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT || 3919);
const ASSERT_PORT = Number(process.env.E2E_ASSERT_PORT || 3929);
const BACKEND_URL = `http://localhost:${BACKEND_PORT}`;
/** What the emulator types into «Адрес сайта федерации». 10.0.2.2 (not adb reverse) so airplane mode really cuts the app off.
 * Upper-case scheme on purpose: Gboard auto-completes a typed "http:" to "https:"; the app's URL parser lower-cases it. */
const DEVICE_SERVER_URL = process.env.E2E_DEVICE_SERVER_URL || `HTTP://10.0.2.2:${BACKEND_PORT}`;
const ENV_FILE = path.join(E2E_DIR, '.env.e2e');
const STATE_FILE = path.join(E2E_DIR, '.state.json');

function backendModule(name) { return require(path.join(BACKEND_DIR, 'node_modules', name)); }

/** Only the database login is taken from the backend's dev .env; every other key is blanked (no real API keys leak in). */
function dbLogin() {
  const dotenv = backendModule('dotenv');
  const file = dotenv.parse(fs.readFileSync(path.join(BACKEND_DIR, '.env')));
  return { file, user: file.DB_USER, password: file.DB_PASSWORD, host: 'localhost', port: Number(file.DB_PORT || 5432) };
}

function assertDisposable(name) {
  if (name !== DB_NAME) throw new Error(`Refusing to touch database "${name}": the e2e harness only uses ${DB_NAME}`);
}

function pool(database = DB_NAME) {
  if (database !== 'postgres') assertDisposable(database);
  const { Pool } = backendModule('pg');
  const { user, password, host, port } = dbLogin();
  return new Pool({ host, port, user, password, database, max: 4 });
}

function backendEnv(timezone) {
  const { file, user, password, host, port } = dbLogin();
  const env = { ...process.env };
  for (const key of Object.keys(file)) env[key] = '';
  Object.assign(env, {
    DB_USER: user, DB_PASSWORD: password, DB_HOST: host, DB_PORT: String(port), DB_NAME,
    NODE_ENV: 'test', PORT: String(BACKEND_PORT), MOBILE_API_ENABLED: 'true', FAMILY_CONTRACTS_ENABLED: 'true',
    MOBILE_TIMEZONE: timezone || process.env.E2E_TIMEZONE || 'Europe/Moscow',
    JWT_SECRET: 'maestro_access_secret_only_for_tests', JWT_REFRESH_SECRET: 'maestro_refresh_secret_only_for_tests',
    ADMIN_PASSWORD: 'maestro-admin-password', FRONTEND_URL: 'http://localhost:4173', SITE_URL: 'http://localhost:4173',
    USE_S3: 'false', PAYMENT_PROVIDER: 'mock', YOOKASSA_SHOP_ID: '', YOOKASSA_SECRET_KEY: '', YOOKASSA_WEBHOOK_SECRET: 'maestro-webhook-secret',
    RATE_LIMIT_MAX_REQUESTS: '100000', ADMIN_RATE_LIMIT_MAX_REQUESTS: '100000', ONBOARDING_RATE_LIMIT_MAX: '100000', REPEAT_PAYMENT_RATE_LIMIT_MAX: '100000',
    DOCUMENTS_MAIL_TRANSPORT: 'mock', E2E_MAIL_OUTBOX: 'true', VK_GROUP_TOKEN: '', VK_ACCESS_TOKEN: '', MOBILE_TEST_API: BACKEND_URL,
  });
  for (const key of ['MESSENGER_BOT_SECRET', 'TKDSITE_BOT_TELEGRAM_TEST_IDS', 'TKDSITE_BOT_VK_TEST_IDS']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function readState() { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }

module.exports = { E2E_DIR, APP_DIR, BACKEND_DIR, DB_NAME, BACKEND_PORT, ASSERT_PORT, BACKEND_URL, DEVICE_SERVER_URL, ENV_FILE, STATE_FILE,
  backendModule, dbLogin, assertDisposable, pool, backendEnv, readState };
