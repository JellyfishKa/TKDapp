// One process for the whole e2e run:
//   1. starts the TKDsite backend on BACKEND_PORT against tkd_maestro (child process, killed on exit);
//   2. with --seed: recreates nothing, but runs seed.js once the backend answers;
//   3. snapshots every table, then serves a tiny assertion API on 127.0.0.1:ASSERT_PORT for Maestro runScript:
//        POST /reset            -> restores the seeded snapshot (each flow starts from the same data)
//        GET  /check/<name>?... -> {ok, message} database assertions (see `checks` below)
//        GET  /health           -> {ok:true}
// Usage: node e2e/scripts/services.js [--seed]   (E2E_TIMEZONE = emulator timezone)
'use strict';
const http = require('node:http');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { ASSERT_PORT, BACKEND_DIR, BACKEND_URL, pool, backendEnv, readState } = require('./lib');

const TZ = process.env.E2E_TIMEZONE || 'Europe/Moscow';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

let backend;
function startBackend() {
  backend = spawn(process.execPath, ['server.js'], { cwd: BACKEND_DIR, env: backendEnv(TZ), stdio: ['ignore', 'pipe', 'pipe'] });
  const out = require('node:fs').createWriteStream(path.join(__dirname, '..', 'artifacts', 'backend.log'), { flags: 'w' });
  backend.stdout.pipe(out); backend.stderr.pipe(out);
  backend.on('exit', code => { log(`backend exited (${code})`); process.exit(1); });
}
async function waitHealthy(url, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`${url} did not answer within ${ms} ms`);
}

// ---- snapshot / restore ---------------------------------------------------------------------------------------
const db = pool();
let snapshot = null;
async function takeSnapshot() {
  const tables = (await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1")).rows.map(r => r.tablename);
  const data = {};
  for (const t of tables) data[t] = (await db.query(`SELECT COALESCE(json_agg(x), '[]'::json) AS rows FROM "${t}" x`)).rows[0].rows;
  const sequences = (await db.query("SELECT sequencename, last_value FROM pg_sequences WHERE schemaname='public'")).rows;
  snapshot = { tables, data, sequences };
  log(`snapshot: ${tables.length} tables, ${Object.values(data).reduce((n, r) => n + r.length, 0)} rows`);
}
let restoring = Promise.resolve();
function restore() {
  restoring = restoring.then(async () => {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'"); // no FK checks / triggers while reloading
      await client.query(`TRUNCATE ${snapshot.tables.map(t => `"${t}"`).join(',')}`);
      for (const t of snapshot.tables) {
        if (snapshot.data[t].length) await client.query(`INSERT INTO "${t}" SELECT * FROM json_populate_recordset(NULL::"${t}", $1::json)`, [JSON.stringify(snapshot.data[t])]);
      }
      for (const s of snapshot.sequences) {
        if (s.last_value === null) await client.query('SELECT setval($1, 1, false)', [s.sequencename]);
        else await client.query('SELECT setval($1, $2, true)', [s.sequencename, s.last_value]);
      }
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  });
  return restoring;
}

// ---- database assertions --------------------------------------------------------------------------------------
const one = async (sql, args) => (await db.query(sql, args)).rows[0];
const lessonId = (state, q) => state.lessons[q.lesson || 'g1'];
const checks = {
  /** ?lesson=g1&present=10 : exactly N present rows for that lesson, no other rows, no duplicate attendance commands. */
  async attendance(state, q) {
    const id = lessonId(state, q);
    const r = await one(`SELECT count(*) FILTER (WHERE present)::int AS present, count(*)::int AS total,
      count(DISTINCT athlete_id)::int AS athletes FROM training_attendance WHERE lesson_id=$1`, [id]);
    const cmds = await one(`SELECT count(*)::int AS n FROM mobile_commands WHERE type='attendance.upsert'`);
    const want = Number(q.present);
    const ok = r.present === want && r.total === want && r.athletes === want && cmds.n === want;
    return { ok, message: `lesson ${id}: present=${r.present} rows=${r.total} distinct=${r.athletes} attendance commands=${cmds.n} (want ${want})` };
  },
  /** ?lesson=g1&by=coachB : lesson conducted by that staff member as a substitute. */
  async conducted(state, q) {
    const id = lessonId(state, q);
    const r = await one('SELECT conducted_by, conducted_substitute FROM training_lessons WHERE id=$1', [id]);
    const want = state.staff[q.by].id;
    const ok = String(r.conducted_by) === String(want) && r.conducted_substitute === (q.substitute !== 'false');
    return { ok, message: `lesson ${id}: conducted_by=${r.conducted_by} substitute=${r.conducted_substitute} (want ${want}, ${q.substitute !== 'false'})` };
  },
  /** ?name=...&group=g1 : athlete created by the wizard, active, member of the group. */
  async athleteCreated(state, q) {
    const r = await one(`SELECT a.id, a.status, a.home_point_id, f.representative_name, f.phone,
      bool_or(m.group_id=$2 AND m.active) AS in_group FROM athletes a JOIN families f ON f.id=a.family_id
      LEFT JOIN group_memberships m ON m.athlete_id=a.id WHERE a.full_name=$1 GROUP BY a.id, f.id`, [q.name, state[q.group || 'g1']]);
    const ok = !!r && r.status === 'active' && r.in_group === true;
    return { ok, message: r ? `athlete ${r.id}: status=${r.status} in_group=${r.in_group} family=${r.representative_name} ${r.phone}` : `athlete "${q.name}" not found` };
  },
  /** ?athlete=0&hall=hall2&group=g3 : unassigned athlete #i now has that hall and an active membership in that group. */
  async assigned(state, q) {
    const id = state.unassigned[Number(q.athlete || 0)];
    const r = await one(`SELECT a.home_point_id, bool_or(m.group_id=$2 AND m.active) AS in_group FROM athletes a
      LEFT JOIN group_memberships m ON m.athlete_id=a.id WHERE a.id=$1 GROUP BY a.id`, [id, state[q.group]]);
    const ok = String(r.home_point_id) === String(state[q.hall]) && r.in_group === true;
    return { ok, message: `athlete ${id}: home_point_id=${r.home_point_id} (want ${state[q.hall]}) in_group=${r.in_group}` };
  },
  /** ?name=...&reason=... : athlete inactive with that audit reason. */
  async deactivated(state, q) {
    const r = await one(`SELECT a.id, a.status, a.inactive_from, e.reason FROM athletes a
      LEFT JOIN contract_events e ON e.athlete_id=a.id AND e.action='athlete.deactivated' WHERE a.full_name=$1 ORDER BY e.id DESC NULLS LAST LIMIT 1`, [q.name]);
    const ok = !!r && r.status === 'inactive' && r.reason === q.reason;
    return { ok, message: r ? `athlete ${r.id}: status=${r.status} inactive_from=${r.inactive_from} reason=${r.reason}` : `athlete "${q.name}" not found` };
  },
  /** ?staff=coachB&has=g1,g2,g3&not=g2 : group grants of a staff member. */
  async grants(state, q) {
    const id = state.staff[q.staff].id;
    const rows = (await db.query('SELECT group_id FROM staff_group_grants WHERE staff_id=$1 ORDER BY 1', [id])).rows.map(r => String(r.group_id));
    const has = (q.has ? q.has.split(',') : []).map(k => String(state[k]));
    const not = (q.not ? q.not.split(',') : []).map(k => String(state[k]));
    const ok = has.every(g => rows.includes(g)) && not.every(g => !rows.includes(g));
    return { ok, message: `staff ${id} groups=[${rows}] want has=[${has}] not=[${not}]` };
  },
  /** ?athlete=Иванова Софья&by=coachA&amount=275000&method=cash : exactly one live cash/transfer receipt for the
   *  athlete's monthly charge of the seeded period, recorded by that staff member, and the charge is fully paid. */
  async monthlyPaid(state, q) {
    const athleteId = state.athletes[q.athlete];
    const charges = (await db.query(`SELECT c.id, c.amount_kopecks, c.status,
        COALESCE((SELECT sum(amount_kopecks) FROM manual_settlements s WHERE s.charge_id=c.id AND s.voided_at IS NULL), 0)::int AS paid
      FROM service_charges c WHERE c.athlete_id=$1 AND c.kind='monthly_subscription' AND c.period_start=$2`, [athleteId, state.period])).rows;
    const rows = (await db.query(`SELECT s.amount_kopecks, s.method, s.recorded_by FROM manual_settlements s JOIN service_charges c ON c.id=s.charge_id
      WHERE c.athlete_id=$1 AND s.voided_at IS NULL`, [athleteId])).rows;
    const by = String(state.staff[q.by].id);
    const c = charges[0];
    const ok = charges.length === 1 && c.status === 'open' && c.paid >= c.amount_kopecks && rows.length === 1
      && String(rows[0].recorded_by) === by && rows[0].amount_kopecks === Number(q.amount) && rows[0].method === (q.method || 'cash');
    return { ok, message: `athlete ${athleteId}: charges=${JSON.stringify(charges)} settlements=${JSON.stringify(rows)} (want 1 by ${by}, ${q.amount} ${q.method || 'cash'})` };
  },
  /** ?athlete=Иванов Артём&item=Добок 140&amount=350000&by=coachA&state=paid|cancelled&reason=... : one equipment sale
   *  (kind equipment, source sale, no period) with its receipt; `cancelled` = charge cancelled and receipt voided with the reason. */
  async equipmentSale(state, q) {
    const athleteId = state.athletes[q.athlete];
    const rows = (await db.query(`SELECT c.id, c.kind, c.source, c.status, c.period_start, c.amount_kopecks, c.price_snapshot,
        s.amount_kopecks AS settled, s.method, s.recorded_by, s.voided_at, s.voided_by, s.void_reason
      FROM service_charges c LEFT JOIN manual_settlements s ON s.charge_id=c.id WHERE c.athlete_id=$1 AND c.source='sale'`, [athleteId])).rows;
    const r = rows[0];
    const by = String(state.staff[q.by].id);
    const want = q.state || 'paid';
    let ok = rows.length === 1 && r.kind === 'equipment' && r.period_start === null && r.amount_kopecks === Number(q.amount)
      && r.settled === Number(q.amount) && r.method === (q.method || 'cash') && String(r.recorded_by) === by
      && JSON.stringify(r.price_snapshot || {}).includes(q.item);
    if (ok && want === 'paid') ok = r.status === 'open' && r.voided_at === null;
    if (ok && want === 'cancelled') ok = r.status === 'cancelled' && r.voided_at !== null && r.void_reason === q.reason
      && (!q.voidedBy || String(r.voided_by) === String(state.staff[q.voidedBy].id));
    return { ok, message: `athlete ${athleteId}: sales=${JSON.stringify(rows)} (want 1 ${want}, ${q.item} ${q.amount} by ${by})` };
  },
};

function json(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/health') return json(res, 200, { ok: true });
    if (url.pathname === '/reset' && req.method === 'POST') { await restore(); log('reset'); return json(res, 200, { ok: true }); }
    const m = url.pathname.match(/^\/check\/(\w+)$/);
    if (m && checks[m[1]]) {
      const q = Object.fromEntries(url.searchParams); const until = Date.now() + Math.min(Number(q.wait) || 0, 30000);
      let result = await checks[m[1]](readState(), q);
      while (!result.ok && Date.now() < until) { await new Promise(r => setTimeout(r, 500)); result = await checks[m[1]](readState(), q); }
      log(`check ${m[1]} ${decodeURIComponent(url.search)}: ${result.ok ? 'OK' : 'FAIL'} ${result.message}`);
      return json(res, 200, result);
    }
    json(res, 404, { ok: false, message: `unknown ${url.pathname}` });
  } catch (error) { log('error', error); json(res, 500, { ok: false, message: String(error.message || error) }); }
});

async function main() {
  require('node:fs').mkdirSync(path.join(__dirname, '..', 'artifacts'), { recursive: true });
  startBackend();
  await waitHealthy(`${BACKEND_URL}/health`);
  log(`backend up on ${BACKEND_URL} (tz ${TZ})`);
  if (process.argv.includes('--seed')) execFileSync(process.execPath, [path.join(__dirname, 'seed.js')], { stdio: 'inherit', env: { ...process.env, E2E_TIMEZONE: TZ } });
  await takeSnapshot();
  server.listen(ASSERT_PORT, '127.0.0.1', () => log(`assertion API on http://127.0.0.1:${ASSERT_PORT} (ready)`));
}
function shutdown() { try { backend?.kill(); } catch { /* gone */ } process.exit(0); }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
process.on('exit', () => { try { backend?.kill(); } catch { /* gone */ } });
main().catch(error => { console.error(error); try { backend?.kill(); } catch { /* gone */ } process.exit(1); });
