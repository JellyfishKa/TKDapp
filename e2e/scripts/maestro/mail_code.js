// Maestro runScript: the newest sign-in code mailed to EMAIL (0.8.7 «Подтвердите вход»). The e2e backend keeps the
// mails in memory instead of sending them (E2E_MAIL_OUTBOX=true, NODE_ENV=test); the route answers 404 elsewhere.
var r = http.get('http://localhost:3919/api/mobile/__test/mail?to=' + encodeURIComponent(EMAIL));
if (r.status !== 200) throw new Error('mail outbox: HTTP ' + r.status + ' ' + r.body);
var mails = json(r.body).mails;
// Newest first; security notices (no code) may come in between.
var code = null;
for (var i = 0; i < mails.length && !code; i += 1) code = mails[i].code;
if (!code) throw new Error('no sign-in code for ' + EMAIL);
output.mailCode = code;
