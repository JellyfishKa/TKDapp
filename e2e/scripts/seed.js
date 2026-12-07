// Deterministic seed for the disposable tkd_maestro database. Needs the backend running on BACKEND_PORT.
// Writes credentials to e2e/.env.e2e (gitignored) and ids to e2e/.state.json (gitignored).
// The current-lesson schedule is relative to "now" in E2E_TIMEZONE (the emulator's timezone), so «Идёт сейчас» always exists.
'use strict';
const fs = require('node:fs');
const { randomUUID, randomBytes } = require('node:crypto');
const { BACKEND_URL, DB_NAME, DEVICE_SERVER_URL, ENV_FILE, STATE_FILE, backendModule, pool } = require('./lib');

const bcrypt = backendModule('bcryptjs');
const TZ = process.env.E2E_TIMEZONE || 'Europe/Moscow';

async function api(p, { method = 'GET', token, body } = {}) {
  const r = await fetch(BACKEND_URL + p, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (r.status >= 300) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
}
const post = (p, token, body) => api(p, { method: 'POST', token, body });
/**
 * 0.8.7 sign-in from a device: a new device gets a challenge (202); the e2e backend keeps the «sent» email codes in
 * memory (E2E_MAIL_OUTBOX=true, NODE_ENV=test), so the code is read from GET /api/mobile/__test/mail and the device
 * becomes trusted. Returns the session ({ token, refreshToken, staff, device }).
 */
async function signInTrusted(email, password, deviceId = randomBytes(32).toString('hex')) {
  const device = { deviceId, platform: 'android', deviceName: 'e2e seed' };
  const answer = await post('/api/mobile/login', null, { email, password, ...device });
  if (!answer.challengeId) return answer;
  const mails = await api(`/api/mobile/__test/mail?to=${encodeURIComponent(email)}`);
  // Newest first; security notices (no code) may come in between.
  const code = (mails.mails.find(mail => mail.code) || {}).code;
  if (!code) throw new Error(`no sign-in code for ${email} in the e2e mail outbox`);
  return post('/api/mobile/login/verify', null, { challengeId: answer.challengeId, deviceId, method: 'email', code });
}
async function cmd(token, type, payload, baseVersion) {
  const res = await post('/api/mobile/commands', token, { commands: [{ id: randomUUID(), type, payload, ...(baseVersion === undefined ? {} : { baseVersion }) }] });
  const r = res.results[0];
  if (r.status !== 'applied') throw new Error(`${type}: ${JSON.stringify(r)}`);
  return r.entity;
}

/** Wall clock in the federation timezone: ISO weekday (0 = Monday), minutes since midnight, YYYY-MM-DD. */
function localNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map(p => [p.type, p.value]));
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
  return { weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute), day: `${parts.year}-${parts.month}-${parts.day}` };
}
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function main() {
  const db = pool();
  if ((await db.query('select current_database() d')).rows[0].d !== DB_NAME) throw new Error('wrong db');
  const pw = () => 'Mx-' + randomBytes(6).toString('hex');
  const accounts = {
    admin: { email: 'mx-admin@example.test', name: 'Анна Админова', role: 'federation_admin', password: pw() },
    leader: { email: 'mx-leader@example.test', name: 'Леонид Руководов', role: 'club_leader', password: pw() },
    coachA: { email: 'mx-coach-a@example.test', name: 'Алексей Тренеров', role: 'coach', password: pw() },
    coachB: { email: 'mx-coach-b@example.test', name: 'Борис Наставников', role: 'coach', password: pw() },
  };
  for (const a of Object.values(accounts)) {
    a.id = (await db.query('INSERT INTO staff_users(email,full_name,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id',
      [a.email, a.name, await bcrypt.hash(a.password, 6), a.role])).rows[0].id;
  }
  await db.query('UPDATE federation_settings SET site_prices_authoritative=true');
  const token = (await signInTrusted(accounts.admin.email, accounts.admin.password)).token;

  const club = await post('/api/mobile/clubs', token, { name: 'Клуб Сокол' });
  const hall1 = await post('/api/mobile/points', token, { clubId: club.id, name: 'Зал Центральный', address: 'ул. Ленина, 1' });
  const hall2 = await post('/api/mobile/points', token, { clubId: club.id, name: 'Зал Северный', address: 'пр. Мира, 15' });
  const g1 = await post('/api/mobile/groups', token, { pointId: hall1.id, name: 'Младшие' });
  const g2 = await post('/api/mobile/groups', token, { pointId: hall1.id, name: 'Старшие' });
  const g3 = await post('/api/mobile/groups', token, { pointId: hall2.id, name: 'Начинающие' });

  // Groups 1 and 2: a lesson in progress now (started ~30 / ~25 min ago, so «Младшие» is the first card). Group 3: other days only.
  const now = localNow();
  const start = Math.max(0, Math.floor((now.minutes - 30) / 5) * 5);
  const duration = Math.max(30, Math.min(150, 24 * 60 - 1 - start));
  const other = (now.weekday + 2) % 7;
  const schedules = [[g1, now.weekday, start, duration], [g1, other, 17 * 60 + 30, 90], [g2, now.weekday, start + 5, duration - 5], [g2, other, 19 * 60, 90],
    [g3, (now.weekday + 1) % 7, 11 * 60, 60], [g3, (now.weekday + 4) % 7, 11 * 60, 60]];
  for (const [g, weekday, s, d] of schedules) await post('/api/mobile/schedules', token, { groupId: g.id, weekday, startsTime: hhmm(s), durationMinutes: d });

  await post(`/api/mobile/staff/${accounts.leader.id}/clubs/${club.id}`, token, {});
  await post(`/api/mobile/staff/${accounts.coachA.id}/groups/${g1.id}`, token, {});
  await post(`/api/mobile/staff/${accounts.coachB.id}/groups/${g2.id}`, token, {});

  let phone = 1;
  const athleteIds = {};   // full name -> id, handed to the flows as testID suffixes (attendance-athlete-<id>, ...)
  const fam = async (group, point, rep, kids) => {
    const created = await cmd(token, 'family.create', { ...(group ? { groupId: group.id } : {}), ...(point ? { pointId: point.id } : {}),
      representativeName: rep, phone: `+7916111${String(phone++).padStart(4, '0')}`, athletes: kids.map(([fullName, birthDate]) => ({ fullName, birthDate })) });
    for (const a of created.athletes) athleteIds[a.full_name] = a.id;
    return created;
  };
  const ivanova = await fam(g1, hall1, 'Иванова Мария Петровна', [['Иванов Артём', '2018-03-12'], ['Иванова Софья', '2019-07-02']]);
  const petrov = await fam(g1, hall1, 'Петров Сергей', [['Петров Максим', '2017-11-20']]);
  const smirnova = await fam(g1, hall1, 'Смирнова Елена', [['Смирнов Даниил', '2018-01-05'], ['Смирнов Кирилл', '2017-06-30']]);
  await fam(g1, hall1, 'Орлова Нина', [['Орлов Фёдор', '2018-02-02'], ['Орлова Вера', '2019-04-04']]);
  await fam(g1, hall1, 'Соколов Олег', [['Соколов Марк', '2017-09-09']]);
  await fam(g1, hall1, 'Зайцева Ольга', [['Зайцев Илья', '2018-10-10']]);
  await fam(g1, hall1, 'Медведев Павел', [['Медведев Тихон', '2017-12-12']]);
  await fam(g1, hall1, 'Белова Дарья', [['Белова Ника', '2019-01-15']]);
  const kuznecov = await fam(g2, hall1, 'Кузнецов Андрей', [['Кузнецов Иван', '2013-02-14'], ['Кузнецова Алиса', '2014-09-09']]);
  await fam(g2, hall1, 'Попова Ольга', [['Попов Егор', '2012-05-21']]);
  const vasiliev = await fam(g2, hall1, 'Васильев Дмитрий', [['Васильев Тимур', '2013-12-01']]);
  const novikova = await fam(g3, hall2, 'Новикова Ирина', [['Новиков Лев', '2016-04-18'], ['Новикова Ева', '2017-08-08']]);
  // Two athletes with no hall and no group (the «Без группы» list), inserted like the backend integration test does.
  const volkova = (await db.query("INSERT INTO families(representative_name,phone,lookup_key,email) VALUES('Волкова Анна','+79161119999',$1,'volkova@example.test') RETURNING id", ['mx-' + randomUUID()])).rows[0];
  const unassigned = (await db.query("INSERT INTO athletes(family_id,full_name,birth_date) VALUES($1,'Волков Никита','2015-03-03'),($1,'Волкова Полина','2016-07-07') RETURNING id,full_name", [volkova.id])).rows;
  // Former member of group 1 (coach A must see him under «Ушли из ваших групп»).
  const lebedeva = await fam(g1, hall1, 'Лебедева Татьяна', [['Лебедев Роман', '2018-05-05']]);
  await db.query("UPDATE families SET email='lebedeva@example.test' WHERE id=$1", [lebedeva.family.id]);
  await db.query("UPDATE families SET email='ivanova@example.test', large_family=true WHERE id=$1", [ivanova.family.id]);
  const leaver = lebedeva.athletes[0];
  const inactive = vasiliev.athletes[0];
  await cmd(token, 'athlete.update', { athleteId: inactive.id, fullName: inactive.full_name, birthDate: '2013-12-01', status: 'inactive', inactiveFrom: addDays(now.day, -14), reason: 'Переезд в другой город' }, inactive.version);

  // Prices and charges. Large family (Ivanova, 2 active children): 3 500 ₽ − 750 ₽ = 2 750 ₽ each.
  const period = `${now.day.slice(0, 7)}-01`;
  for (const hall of [hall1, hall2]) await post('/api/mobile/prices', token, { pointId: hall.id, code: 'monthly_subscription', label: 'Абонемент на месяц', amountKopecks: 350000, effectiveFrom: '2026-01-01' });
  const charges = {};
  for (const a of [...ivanova.athletes, ...petrov.athletes, ...smirnova.athletes, leaver]) {
    charges[a.id] = await post('/api/mobile/charges', token, { athleteId: a.id, pointId: hall1.id, kind: 'monthly_subscription', periodStart: period });
  }
  await post('/api/mobile/charges', token, { athleteId: kuznecov.athletes[0].id, pointId: hall1.id, kind: 'monthly_subscription', periodStart: period });
  await post('/api/mobile/charges', token, { athleteId: novikova.athletes[0].id, pointId: hall2.id, kind: 'monthly_subscription', periodStart: period });

  // Website payment with two receipt lines (Ivanova family) and one for the leaver.
  const contract = (await db.query(`INSERT INTO payment_contracts(contract_number,athlete_name,athlete_birth_date,representative_name,phone,email,purpose,accepted_at,offer_version,status_token,request_key,family_id)
    VALUES('MX-0001','Иванов Артём','2018-03-12','Иванова Мария Петровна','+79161110001','ivanova@example.test','Абонемент на тренировки',NOW(),'1.0',$1,$2,$3) RETURNING id`,
  [randomUUID().replace(/-/g, ''), randomUUID(), ivanova.family.id])).rows[0];
  for (const a of ivanova.athletes) await db.query('INSERT INTO contract_athletes(contract_id,athlete_id) VALUES($1,$2)', [contract.id, a.id]);
  const paidAt = `${now.day.slice(0, 7)}-05T09:30:00`;
  const pay = (await db.query(`INSERT INTO payments(contract_id,yookassa_payment_id,amount,currency,status,purpose,paid_at) VALUES($1,$2,2750,'RUB','succeeded','Абонемент на тренировки',$3) RETURNING id`, [contract.id, 'mx-' + randomUUID(), paidAt])).rows[0];
  // Only Артём is paid on the website; Софья's discounted charge (2 750 ₽) stays open for «Принять оплату» (flow 09).
  for (const a of ivanova.athletes.slice(0, 1)) {
    await db.query(`INSERT INTO payment_line_items(payment_id,athlete_id,athlete_name,service_code,base_kopecks,discount_kopecks,total_kopecks,period_start,charge_id)
      VALUES($1,$2,$3,'monthly_subscription',350000,75000,275000,$4,$5)`, [pay.id, a.id, a.full_name, period, charges[a.id].id]);
  }
  const contract2 = (await db.query(`INSERT INTO payment_contracts(contract_number,athlete_name,athlete_birth_date,representative_name,phone,email,purpose,accepted_at,offer_version,status_token,request_key,family_id)
    VALUES('MX-0002','Лебедев Роман','2018-05-05','Лебедева Татьяна','+79161110016','lebedeva@example.test','Абонемент на тренировки',NOW(),'1.0',$1,$2,$3) RETURNING id`,
  [randomUUID().replace(/-/g, ''), randomUUID(), lebedeva.family.id])).rows[0];
  await db.query('INSERT INTO contract_athletes(contract_id,athlete_id) VALUES($1,$2)', [contract2.id, leaver.id]);
  const pay2 = (await db.query(`INSERT INTO payments(contract_id,yookassa_payment_id,amount,currency,status,purpose,paid_at) VALUES($1,$2,3500,'RUB','succeeded','Абонемент на тренировки',$3) RETURNING id`, [contract2.id, 'mx-' + randomUUID(), `${now.day.slice(0, 7)}-03T10:00:00`])).rows[0];
  await db.query(`INSERT INTO payment_line_items(payment_id,athlete_id,athlete_name,service_code,base_kopecks,total_kopecks,period_start,charge_id)
    VALUES($1,$2,$3,'monthly_subscription',350000,350000,$4,$5)`, [pay2.id, leaver.id, leaver.full_name, period, charges[leaver.id].id]);
  await cmd(token, 'groupMembership.upsert', { groupId: g1.id, athleteId: leaver.id, active: false }, 1);

  // Materialise lessons from the schedules (today .. +7 days) so the snapshot already contains them.
  await post('/api/mobile/lessons/from-schedule', token, { from: now.day, to: addDays(now.day, 7) });
  const lessonIds = Object.fromEntries((await db.query(`SELECT group_id, id FROM training_lessons
    WHERE (starts_at AT TIME ZONE $1)::date = $2::date AND kind='group'`, [TZ, now.day])).rows.map(r => [r.group_id, r.id]));

  const env = {
    E2E_SERVER_URL: DEVICE_SERVER_URL, E2E_PIN: '2468',
    E2E_ADMIN_EMAIL: accounts.admin.email, E2E_ADMIN_PASSWORD: accounts.admin.password,
    E2E_LEADER_EMAIL: accounts.leader.email, E2E_LEADER_PASSWORD: accounts.leader.password,
    E2E_COACH_A_EMAIL: accounts.coachA.email, E2E_COACH_A_PASSWORD: accounts.coachA.password,
    E2E_COACH_B_EMAIL: accounts.coachB.email, E2E_COACH_B_PASSWORD: accounts.coachB.password,
    // Ids for testIDs. Burst = the 10 athletes of «Младшие» tapped by flow 2 (the 11th, Белова Ника, stays unmarked); offline = 3 of «Старшие».
    E2E_HALL1: hall1.id, E2E_HALL2: hall2.id, E2E_G1: g1.id, E2E_G2: g2.id, E2E_G3: g3.id, E2E_COACH_B_ID: accounts.coachB.id,
    E2E_BURST_IDS: ['Иванов Артём', 'Иванова Софья', 'Петров Максим', 'Смирнов Даниил', 'Смирнов Кирилл', 'Орлов Фёдор', 'Орлова Вера', 'Соколов Марк', 'Зайцев Илья', 'Медведев Тихон'].map(n => athleteIds[n]).join(','),
    E2E_OFFLINE_IDS: ['Кузнецов Иван', 'Кузнецова Алиса', 'Попов Егор'].map(n => athleteIds[n]).join(','),
    E2E_VOLKOV_ID: unassigned[0].id, E2E_VOLKOVA_ID: unassigned[1].id,
    E2E_SOFIA_ID: ivanova.athletes[1].id, E2E_ARTEM_ID: ivanova.athletes[0].id,
  };
  fs.writeFileSync(ENV_FILE, '# Generated by e2e/scripts/seed.js for the local tkd_maestro database only. Do not commit.\n'
    + Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  const state = {
    timezone: TZ, day: now.day, lessonStart: hhmm(start),
    staff: Object.fromEntries(Object.entries(accounts).map(([k, a]) => [k, { id: a.id, name: a.name }])),
    club: club.id, hall1: hall1.id, hall2: hall2.id, g1: g1.id, g2: g2.id, g3: g3.id,
    lessons: { g1: lessonIds[g1.id], g2: lessonIds[g2.id] },
    leaver: leaver.id, inactive: inactive.id, unassigned: unassigned.map(r => r.id), largeFamily: ivanova.family.id,
    athletes: athleteIds, period,
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
  await db.end();
  console.log(`seed: ok (lesson ${state.lessonStart} ${TZ}, lessons ${JSON.stringify(state.lessons)})`);
}

if (require.main === module) main().catch(error => { console.error('seed failed:', error); process.exit(1); });
module.exports = { post, signInTrusted };
