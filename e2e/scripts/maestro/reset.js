// Maestro runScript: restore the seeded server data (e2e/scripts/services.js must be running).
var r = http.post('http://127.0.0.1:3929/reset', { body: '' });
if (r.status !== 200) throw new Error('reset failed: HTTP ' + r.status + ' ' + r.body);
