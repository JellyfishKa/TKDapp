// Maestro runScript: database assertion via e2e/scripts/services.js. Env: CHECK (name), QUERY (url query, ids by seed key).
// The server polls for up to 15 s, so a sync that is still in flight does not fail the check.
var r = http.get('http://127.0.0.1:3929/check/' + CHECK + '?wait=15000&' + (typeof QUERY === 'undefined' ? '' : QUERY));
var result = json(r.body);
output.check = result.message;
console.log('DB check ' + CHECK + ': ' + result.message);
if (!result.ok) throw new Error('DB check ' + CHECK + ' failed: ' + result.message);
