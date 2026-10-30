// Recreates the disposable tkd_maestro database: init.sql + migrate-mobile.js + 018_large_family_discount.sql.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { BACKEND_DIR, DB_NAME, assertDisposable, pool, backendEnv } = require('./lib');

async function main() {
  assertDisposable(DB_NAME);
  const admin = pool('postgres');
  await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [DB_NAME]);
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
  await admin.query(`CREATE DATABASE ${DB_NAME}`);
  await admin.end();

  const db = pool();
  await db.query(fs.readFileSync(path.join(BACKEND_DIR, '..', 'init.sql'), 'utf8'));
  await db.end();
  execFileSync(process.execPath, ['migrate-mobile.js'], { cwd: BACKEND_DIR, env: backendEnv(), stdio: ['ignore', 'ignore', 'inherit'] });
  const db2 = pool();
  await db2.query(fs.readFileSync(path.join(BACKEND_DIR, 'migrations', '018_large_family_discount.sql'), 'utf8'));
  await db2.end();
  console.log(`db-reset: ${DB_NAME} recreated`);
}

main().catch(error => { console.error('db-reset failed:', error.message); process.exit(1); });
