/* Signing in to Google with the reader's own app, and the files the plugin keeps in their Drive (src/google-drive.js). Google
   is test/google-server.mjs's, and nothing here is a real account, app or file. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import GoogleDrive from '../src/google-drive.js';
import I18N from '../src/i18n.js';
import {google, reader, CLIENT, SECRET, WHO} from './google-server.mjs';
import {dav, timers, zotero} from './record-server.mjs';
const MINUTE = 60000, tick = () => new Promise(done => setImmediate(done)), calm = async (n = 30) => { for (let i = 0; i < n; i++) await tick(); };
const bytes = text => new TextEncoder().encode(text), PDF = {type: 'application/pdf'}, big = letter => letter.repeat(5 * 1024 * 1024 + 10);
I18N.use('ko-KR');

function computer(g = google(), {settings = {}, clock = null, selfCheck = false, ...rest} = {}) {
  const r = reader(g, rest), Z = zotero(dav(), {google: g}), changed = [];
  if (selfCheck) Z.Prefs.set('extensions.style-custom.selfCheck', true);
  Z.launchURL = address => r.opened.push(address);
  Object.assign(r.settings, settings);
  const runtime = {i18n: I18N, getSetting: key => r.settings[key], vault: r.vault, listen: r.listen, clock, googleChanged: () => changed.push(drive.word() + ' ' + drive.mark())};
  const drive = GoogleDrive.create({Zotero: Z, runtime, now: () => g.now});
  return {g, r, Z, drive, changed, runtime, again: () => GoogleDrive.create({Zotero: Z, runtime, now: () => g.now})};
}
async function signedIn(...how) { const c = computer(...how); await c.r.signIn(c.drive); return c; }
const why = async work => { try { await work; } catch (error) { return error.why ? error.why + ' ' + error.status : error.message; } return 'nothing'; };

test('signing in: the browser is sent to Google, comes back to this computer, and the account is known from then on', async () => {
  const {g, r, drive, changed, again} = computer();
  assert.deepEqual([drive.word(), drive.mark(), drive.summary()], ['off', '', '연결되어 있지 않습니다.']);
  assert.match(await drive.connect(), /^브라우저에서 구글 로그인을 마치세요/);
  const asked = new URL(r.opened[0]);
  assert.equal(asked.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file', 'nothing but the files it makes itself');
  assert.equal(drive.summary(), '브라우저에서 로그인하기를 기다리는 중입니다.');
  const shown = await r.browse();
  assert.equal(shown.status, 200); assert.match(shown.html, /<html lang="ko">[^]*구글 드라이브에 연결했습니다\.[^]*이 창을 닫고 Zotero로 돌아가세요\./);
  assert.ok(r.doors[0].closed, 'nobody listens any longer');
  assert.deepEqual([drive.word(), drive.mark(), drive.summary()], ['on', CLIENT + ' ' + WHO, `연결됨: ${WHO} · 남은 공간 15.0 GB`]);
  assert.deepEqual(changed, ['on ' + CLIENT + ' ' + WHO], 'what goes by way of the Drive is told once');
  // Zotero is started again.
  const from = g.asked.length, later = again();
  await later.remember();
  assert.deepEqual([later.word(), later.mark()], ['on', CLIENT + ' ' + WHO]); assert.equal(g.asked.length, from, 'nothing is asked before something is wanted');
  await later.line().list('pdf'); assert.deepEqual(g.since(from), ['TOKEN ', 'LIST pdf']);
});

test('neither the key, the code, the secret nor what is sent comes into the log', async () => {
  const c = await signedIn(), line = c.drive.line();
  await line.add('pdf', {name: 'A made-up paper.pdf', key: 'PDF00001', within: 'home'}, bytes('%PDF secret words'), PDF);
  c.g.expire(); await line.list('pdf');
  const log = c.Z.logged.join('\n'), code = new URL('http://x/?' + c.g.asked[0].address.split('?')[1]), keys = [SECRET, encodeURIComponent(SECRET), c.r.kept.token, encodeURIComponent(c.r.kept.token), 'ya29.', 'secret words', 'code_verifier', 'A made-up paper', WHO];
  assert.ok(code && c.g.asked.length > 4 && log.includes('HTTP POST'));
  for (const one of keys) assert.ok(!log.includes(one), one);
});

test('only the page that was opened is answered, and only once', async () => {
  const {g, r, drive} = computer();
  await drive.connect();
  const [door] = r.doors, good = new URL(g.browse(r.opened[0])), other = new URL(good);
  other.searchParams.set('state', 'made-up');
  for (const path of ['/favicon.ico', '/', '/?code=4%2Fstolen', '/?%E0%A4%A', other.pathname + other.search]) assert.equal((await door.answer(path)).status, 404, path);
  assert.ok(!door.closed && !g.asked.length, 'it goes on waiting for the right one');
  const twice = await Promise.all([door.answer(good.pathname + good.search), door.answer(good.pathname + good.search)]);
  assert.deepEqual(twice.map(one => one.status), [200, 200]); assert.equal(twice[0].html, twice[1].html);
  assert.equal(g.asked.filter(one => one.method === 'TOKEN').length, 1, 'the code is used once');
  assert.equal(drive.word(), 'on');
});

test('a second press begins anew, and the page of the first is no longer answered', async () => {
  const {g, r, drive} = computer();
  await drive.connect(); await drive.connect();
  const [one, two] = r.doors, old = new URL(g.browse(r.opened[0]));
  assert.ok(one.closed && !two.closed); assert.equal((await one.answer(old.pathname + old.search)).status, 404);
  assert.notEqual(new URL(r.opened[0]).searchParams.get('state'), new URL(r.opened[1]).searchParams.get('state'));
  assert.match((await r.browse()).html, /연결했습니다/);
});

test('what went wrong is said in the browser and in the settings', async t => {
  await t.test('nothing entered, or something else', async () => {
    for (const settings of [{googleClientId: ''}, {googleClientSecret: '  '}]) assert.equal(await why(computer(google(), {settings}).drive.connect()), 'Client ID와 Client Secret을 먼저 넣으세요.');
    const c = computer(google(), {settings: {googleClientId: 'made.up@example.test'}});
    assert.match(await why(c.drive.connect()), /^Client ID가 아닌 것 같습니다/); assert.deepEqual([c.r.opened, c.r.doors], [[], []]);
  });
  await t.test('pasted with the spaces around it', async () => { const c = computer(google(), {settings: {googleClientId: ` ${CLIENT}\n`, googleClientSecret: SECRET + ' '}}); await c.r.signIn(c.drive); assert.equal(c.drive.word(), 'on'); });
  await t.test('not allowed on Google\'s page', async () => {
    const c = computer(), shown = await c.r.signIn(c.drive, {deny: true});
    assert.match(shown.html, /연결하지 못했습니다[^]*허용하지 않아/); assert.equal(c.drive.summary(), '구글 화면에서 허용하지 않아 연결하지 않았습니다.');
    assert.equal(c.r.kept, null); await c.r.signIn(c.drive); assert.match(c.drive.summary(), /^연결됨/);
  });
  await t.test('a secret that is not the app\'s', async () => {
    const c = computer(google(), {secret: 'GOCSPX-another'}), shown = await c.r.signIn(c.drive);
    assert.match(shown.html, /빠진 글자가 없는지/); assert.match(c.drive.summary(), /^구글이 Client ID나 Client Secret을 받지 않았습니다/); assert.equal(c.drive.word(), 'off');
  });
  await t.test('the one permission left out', async () => { const g = google(); g.scope = 'openid'; const c = computer(g); await c.r.signIn(c.drive); assert.match(c.drive.summary(), /허락하지 않았습니다/); assert.equal(c.r.kept, null); });
  await t.test('Google does not answer', async () => { const c = computer(); c.g.fail = what => what === 'TOKEN' ? 'none' : undefined; await c.r.signIn(c.drive); assert.match(c.drive.summary(), /^구글이 답하지 않았습니다/); });
  await t.test('in English, when the plugin is', async () => { const c = computer(), {en} = (await import('../src/strings.js')).default; I18N.load(en); I18N.use('en-US'); try { assert.match((await c.r.signIn(c.drive)).html, /<html lang="en">/); } finally { I18N.use('ko-KR'); } });
});

test('nobody is waited for longer than ten minutes', async () => {
  const g = google(), clock = timers(g), c = computer(g, {clock});
  await c.drive.connect(); await clock.pass(9 * MINUTE); assert.ok(!c.r.doors[0].closed);
  await clock.pass(2 * MINUTE); assert.ok(c.r.doors[0].closed); assert.match(c.drive.summary(), /^로그인을 마치지 않아[^]*데스크톱 앱/);
  await c.r.signIn(c.drive); await clock.pass(30 * MINUTE); assert.match(c.drive.summary(), /^연결됨/, 'one that came back is done with');
});

test('with the Drive API not turned on the account is kept, and it goes on by itself once it is', async () => {
  const g = google(); g.enabled = false;
  const c = computer(g), shown = await c.r.signIn(c.drive);
  assert.match(shown.html, /로그인은 되었습니다[^]*2단계/); assert.equal(c.drive.word(), 'api'); assert.match(c.drive.summary(), /^Google Drive API가 아직 꺼져 있습니다/);
  assert.ok(c.r.kept.token);
  const from = g.asked.length; for (let i = 0; i < 20; i++) { c.drive.summary(); g.pass(1000); } await calm(); assert.ok(g.asked.length - from <= 1, 'not asked every second');
  g.enabled = true; c.changed.length = 0;
  g.pass(21000); c.drive.summary(); await calm();
  assert.deepEqual([c.drive.word(), c.drive.summary()], ['on', `연결됨: ${WHO} · 남은 공간 15.0 GB`]); assert.ok(c.changed.includes('on ' + CLIENT + ' ' + WHO));
});

test('a key that has run out is renewed once for all who wait, and one that was taken back ends the connection', async () => {
  const c = await signedIn(), {g, drive} = c, line = drive.line();
  let from = g.asked.length;
  g.pass(59.5 * MINUTE); await Promise.all([line.list('pdf'), line.list('head'), drive.line().list('paper')]);
  assert.equal(g.asked.slice(from).filter(one => one.method === 'TOKEN').length, 1);
  // Google lets go of one before its time.
  from = g.asked.length; g.expire(); await line.list('pdf'); assert.deepEqual(g.since(from), ['/drive/v3/files', 'TOKEN ', 'LIST pdf'].map(text => text.startsWith('/') ? 'GET ' + text : text));
  g.revoke();
  assert.equal(await why(line.list('pdf')), 'login 400'); assert.equal(drive.word(), 'off'); assert.match(drive.summary(), /^구글 로그인이 만료되었거나 취소되었습니다/);
  assert.equal(drive.mark(), CLIENT + ' ' + WHO, 'whose it was is still known');
  await c.r.signIn(drive); assert.equal(drive.word(), 'on'); await line.list('pdf');
});

test('another Client ID is another place, and disconnecting lets go of this computer\'s key alone', async () => {
  const g = google({apps: {[CLIENT]: SECRET, '99-other.apps.googleusercontent.com': 'GOCSPX-other'}}), a = await signedIn(g), b = await signedIn(g);
  a.r.settings.googleClientId = '99-other.apps.googleusercontent.com'; a.drive.apply();
  assert.deepEqual([a.drive.word(), a.drive.mark()], ['off', '']); assert.match(a.drive.summary(), /Client ID가 바뀌었습니다/);
  const from = g.asked.length; assert.equal(await why(a.drive.line().list('pdf')), 'off 0'); assert.equal(g.asked.length, from, 'nothing is asked');
  a.r.settings.googleClientId = CLIENT; a.drive.apply(); assert.equal(a.drive.word(), 'on');
  a.changed.length = 0; assert.match(await a.drive.disconnect(), /^이 컴퓨터의 연결을 끊었습니다/);
  assert.deepEqual([a.r.kept, a.drive.word(), a.changed], [null, 'off', ['off ']]); assert.match(a.drive.summary(), /^이 컴퓨터의 연결을 끊었습니다/, 'its button goes with the connection, and so the line says it');
  a.drive.apply(); assert.equal(a.drive.summary(), '연결되어 있지 않습니다.');
  assert.deepEqual(await b.drive.line().list('pdf'), [], 'the other computer goes on');
});

test('files: what was put there is found, changed, renamed and read by what it is, wherever it is moved to', async () => {
  const {g, drive} = await signedIn(), line = drive.line();
  const small = await line.add('pdf', {name: "it's \\ a paper.pdf", key: 'PDF00001', at: Date.UTC(2020, 1, 2, 3, 4, 5, 678), within: 'home'}, bytes('%PDF one'), PDF);
  const large = await line.add('pdf', {name: '큰 파일.pdf', key: 'PDF00002', within: 'home'}, new Blob([big('a')]), {...PDF, size: big('a').length});
  const head = await line.add('head', {name: 'zotelier-a.json', key: 'zotelier-a.json', within: 'records'}, bytes('{"a":1}'), {type: 'application/json'});
  const home = g.files.get([...g.files.values()].find(file => file.name === 'Zotelier').id), records = [...g.files.values()].find(file => file.name === 'zotelier-records');
  assert.deepEqual([home.parents, records.parents, g.files.get(small.id).parents, g.files.get(large.id).parents, g.files.get(head.id).parents], [[], [home.id], [home.id], [home.id], [records.id]]);
  assert.equal(g.all().filter(file => file.mimeType.endsWith('folder')).length, 2);
  assert.deepEqual({...small, id: 0, born: 0}, {id: 0, name: "it's \\ a paper.pdf", md5: createHash('md5').update('%PDF one').digest('hex'), size: 8, at: Date.UTC(2020, 1, 2, 3, 4, 5, 678), born: 0, key: 'PDF00001', past: ''});
  assert.equal(large.size, big('a').length);
  // The reader moves and renames what is there.
  Object.assign(home, {name: 'My papers', parents: ['elsewhere']}); g.files.get(small.id).name = 'renamed by hand.pdf'; g.files.get(small.id).parents = [];
  assert.deepEqual((await line.list('pdf')).map(file => [file.key, file.name]), [['PDF00001', 'renamed by hand.pdf'], ['PDF00002', '큰 파일.pdf']]);
  assert.deepEqual((await line.list('pdf', {key: 'PDF00002'})).map(file => file.id), [large.id]);
  g.pass(MINUTE); const next = await line.replace(small.id, {}, bytes('%PDF two'), PDF);
  assert.deepEqual([next.id, next.name, next.key, Math.round(next.at - g.now), g.files.get(small.id).bytes.toString()], [small.id, 'renamed by hand.pdf', 'PDF00001', 0, '%PDF two'], 'it has the time of now, by which the others find it');
  assert.equal((await line.replace(large.id, {}, new Blob([big('b')]), {...PDF, size: big('b').length})).id, large.id);
  assert.equal((await line.rename(small.id, 'new name.pdf')).name, 'new name.pdf'); assert.ok(next.md5 !== small.md5); assert.equal(Math.round(g.files.get(small.id).at), Math.round(next.at), 'a new name changes no time');
  assert.equal(new TextDecoder().decode(await line.read(small.id)), '%PDF two');
  const seen = [], blob = await line.read(large.id, {size: large.size, blob: true, progress: n => seen.push(n)}); assert.ok(blob instanceof Blob && blob.size === large.size && seen.length);
});

test('a large file has the time that a slow line needs', async () => {
  const c = await signedIn(), line = c.drive.line(), times = {}, request = c.Z.HTTP.request, body = big('a');
  c.Z.HTTP.request = (method, address, options) => { times[method + (/uploadType=resumable/.test(address) ? '' : ' it')] = options.timeout; return request(method, address, options); };
  const {id} = await line.add('pdf', {name: 'x.pdf', key: 'PDF00001', within: 'home'}, new Blob([body]), {...PDF, size: body.length}); await line.read(id, {size: body.length, blob: true});
  // (At ten thousand bytes in a second.)
  assert.ok(times['PUT'] >= body.length / 10 || times['PUT it'] >= body.length / 10, JSON.stringify(times)); assert.ok(times['GET it'] >= body.length / 10); assert.ok(times['POST'] <= MINUTE, 'what says that it comes has no more than any other');
});

test('a folder is made once, however many ask for it, and the older one counts where there are two', async () => {
  const g = google(), a = await signedIn(g), b = await signedIn(g), add = (c, key, within = 'home') => c.drive.line().add('pdf', {name: key + '.pdf', key, within}, bytes(key), PDF);
  await Promise.all([add(a, 'PDF00001'), add(a, 'PDF00002'), add(a, 'PDF00003', 'records')]);
  assert.equal(g.all('home').length, 1); assert.equal(g.all('records').length, 1);
  await add(b, 'PDF00004'); assert.equal(g.all('home').length, 1, 'another computer finds it');
  const [home] = g.all('home'); g.put({name: 'Zotelier', what: 'home', mimeType: home.mimeType, born: home.born - 1});
  g.pass(11 * MINUTE); const late = await add(a, 'PDF00005'); assert.equal(g.files.get(g.files.get(late.id).parents[0]).born, home.born - 1);
});

test('a folder that was deleted is made anew, and one that went to the bin is noticed', async () => {
  const c = await signedIn(), {g} = c, line = c.drive.line(), add = key => line.add('pdf', {name: key, key, within: 'home'}, bytes(key), PDF);
  await add('PDF00001'); g.files.delete(g.all('home')[0].id);
  await add('PDF00002'); assert.equal(g.all('home').length, 1); assert.deepEqual(g.files.get(g.of('PDF00002')[0].id).parents, [g.all('home')[0].id]);
  g.all('home')[0].trashed = true; g.pass(11 * MINUTE);
  await add('PDF00003'); assert.equal(g.of('PDF00003').length, 1, 'it is not put into the bin');
});

test('a long list comes in pages', async () => {
  const c = await signedIn(), {g} = c; g.page = 7;
  for (let i = 0; i < 30; i++) g.put({name: i + '.pdf', what: 'pdf', key: 'KEY' + i, text: 'x'});
  g.put({name: 'not made by this app.pdf', what: 'pdf', key: 'OTHER', text: 'x', client: 'someone else'});
  assert.equal(new Set((await c.drive.line().list('pdf')).map(file => file.key)).size, 30);
});

test('what Google has too much of is asked again, what failed on its side too, and a new file never twice', async () => {
  const c = await signedIn(), {g} = c, line = c.drive.line(), times = async (fault, what, work) => { let left = 2, from = g.asked.length; g.fail = one => one === what && left-- > 0 ? fault : undefined; const how = await why(work()); g.fail = null; return how + ' ' + g.asked.slice(from).filter(one => one.method === what).length; };
  const limit = {status: 403, body: {error: {code: 403, errors: [{reason: 'userRateLimitExceeded'}]}}};
  assert.equal(await times(429, 'LIST', () => line.list('pdf')), 'nothing 3'); assert.equal(await times(limit, 'LIST', () => line.list('pdf')), 'nothing 3'); assert.equal(await times(503, 'LIST', () => line.list('pdf')), 'nothing 3');
  const add = (key, n = 1) => line.add('pdf', {name: key, key, within: 'home'}, n > 1 ? new Blob([big('c')]) : bytes(key), {...PDF, size: n > 1 ? big('c').length : key.length});
  assert.equal(await times(limit, 'PUT', () => add('PDF00001')), 'nothing 3');
  for (const [key, n] of [['PDF00002', 1], ['PDF00003', 2]]) { assert.equal(await times(502, 'PUT', () => add(key, n)), 'server 502 1', 'it may be there after all'); assert.equal(g.of(key).length, 0); }
  let once = true; g.fail = what => what === 'PUT' && once ? (once = false, 'lost') : undefined; assert.equal(await why(add('PDF00004')), 'server 502'); assert.equal(g.of('PDF00004').length, 1);
  g.fail = null; assert.equal(await times(503, 'PUT', () => line.replace(g.of('PDF00001')[0].id, {}, bytes('again'), PDF)), 'nothing 3', 'one that is there can be written again');
  assert.equal(await times(503, 'MAKE', async () => { g.all('home').forEach(file => { file.trashed = true; }); g.pass(11 * MINUTE); await add('PDF00005'); }), 'server 503 1');
});

test('a full Drive, a file that is gone, and a network that is', async () => {
  const c = await signedIn(google({limit: 2e6})), {g, Z} = c, line = c.drive.line();
  assert.equal(await line.room(), 2e6); g.used = 1.5e6; assert.equal(await line.room(), 2e6, 'not asked for each time'); line.used(1000); assert.equal(await line.room(), 2e6 - 1000);
  assert.equal(await why(line.add('pdf', {name: 'x', key: 'PDF00001', within: 'home'}, bytes('x'.repeat(1e6)), PDF)), 'full 403'); assert.equal(c.drive.word(), 'on');
  g.pass(11 * MINUTE); assert.equal(await line.room(), 5e5);
  assert.equal(await why(line.read('nothing-there')), 'gone 404'); assert.equal(await why(line.read('nothing-there', {blob: true})), 'gone 404');
  Z.offline = true; assert.equal(await why(line.list('pdf')), 'offline 0'); assert.match(c.drive.summary(), /^연결됨/); Z.offline = false;
  g.fail = () => 'none'; assert.equal(await why(line.list('pdf')), 'server 0'); g.fail = null; await line.list('pdf');
  const none = await signedIn(google({limit: Infinity})); assert.equal(await none.drive.line().room(), Infinity); assert.equal(none.drive.summary(), '연결됨: ' + WHO);
});

test('one line can be ended without the others, and stopping ends all', async () => {
  const c = await signedIn(), {g, drive} = c, one = drive.line(), two = drive.line();
  const ends = [why(one.list('pdf')), why(two.list('pdf'))]; await tick(); one.cancel();
  assert.deepEqual(await Promise.all(ends), ['stopped 0', 'nothing']); assert.equal(await why(one.list('pdf')), 'nothing', 'it can be used again');
  await drive.connect(); const late = why(two.list('pdf')); drive.stop(); two.cancel();
  assert.equal(await late, 'stopped 0'); assert.ok(c.r.doors.at(-1).closed); assert.equal(await why(two.list('pdf')), 'stopped 0'); const from = g.asked.length; await calm(); assert.equal(g.asked.length, from);
});

test('until it is chosen nothing is read, opened or asked, and while the plugin checks itself neither', async () => {
  const c = computer(google(), {settings: {syncPlace: 'webdav'}}); let read = 0; c.r.vault.get = async () => { read++; return null; };
  c.drive.apply(); assert.equal(c.drive.summary(), ''); await calm(); assert.deepEqual([read, c.r.opened.length, c.r.doors.length, c.g.asked.length], [0, 0, 0, 0]);
  const quiet = computer(google(), {selfCheck: true}); quiet.r.kept = {client: CLIENT, token: 'x', who: WHO};
  assert.equal(await quiet.drive.connect(), ''); await quiet.drive.remember(); quiet.drive.summary(); await calm(); assert.deepEqual([quiet.drive.word(), quiet.r.opened.length, quiet.g.asked.length], ['off', 0, 0]);
});

test('the pages of the guide: the one for the API opens in the app\'s own project', () => {
  const {drive, r} = computer();
  drive.openPage('app'); drive.openPage('api'); r.settings.googleClientId = 'not yet'; drive.openPage('api'); drive.openPage('more');
  assert.deepEqual(r.opened, ['https://console.cloud.google.com/auth/overview/personal?clientType=desktop', 'https://console.cloud.google.com/apis/library/drive.googleapis.com?project=123456789012', 'https://console.cloud.google.com/apis/library/drive.googleapis.com', 'https://github.com/git-jiwon/zotero-plugins/blob/main/zotero-style-custom/docs/google-drive.md#' + encodeURIComponent('한국어')]);
  assert.match(readFileSync(new URL('../docs/google-drive.md', import.meta.url), 'utf8'), /^## 한국어$/m);
  I18N.use('en-US'); try { drive.openPage('more'); assert.match(r.opened.at(-1), /\/docs\/google-drive\.md$/); } finally { I18N.use('ko-KR'); }
  assert.deepEqual(['12-ab.apps.googleusercontent.com', '12.apps.googleusercontent.com', 'x-12.apps.googleusercontent.com', ''].map(GoogleDrive.project), ['12', '12', '', '']);
});

/* ---- what goes wrong on the way ---- */
const PAGE = {status: 200, response: bytes('<!doctype html><title>made up</title><p>This site is blocked.').buffer, getResponseHeader: () => null};
const no = (status, reason) => ({status, response: bytes(JSON.stringify({error: {code: status, errors: [{reason}]}})).buffer, getResponseHeader: () => null});
// Something else answers in place of Google: `instead(address, body)` gives the answer, or nothing.
function between(c, instead) { const own = c.Z.HTTP.request; c.Z.HTTP.request = async (method, address, options) => await instead(address, String(options.body || '')) || own(method, address, options); }
const DRIVE = 'https://www.googleapis.com/';

test('a login that cannot be read is said to be so, looked for again some minutes later, and not lost', async () => {
  const c = await signedIn(), kept = c.r.kept, get = c.r.vault.get; let works = false, reads = 0;
  c.r.vault.get = async () => { reads++; if (!works) throw new Error('locked'); return get(); }; c.changed.length = 0;
  const later = c.again(); await later.remember();
  assert.deepEqual([later.word(), later.summary()], ['off', '저장해 둔 구글 로그인을 읽지 못했습니다. ‘구글에 연결하기’를 다시 누르세요.']);
  works = true; for (let i = 0; i < 9; i++) { c.g.pass(MINUTE); later.summary(); await calm(); } assert.equal(reads, 1, 'not every time somebody looks');
  c.g.pass(2 * MINUTE); later.summary(); await calm();
  assert.deepEqual([later.word(), reads, c.changed.length], ['on', 2, 1], 'what has waited for it is told'); assert.equal(c.r.kept, kept);
  // Signed in meanwhile, it is not looked for again.
  works = false; const third = c.again(); await third.remember(); await c.r.signIn(third); reads = 0; c.g.pass(60 * MINUTE); await third.remember(); assert.deepEqual([third.word(), reads], ['on', 0]);
});

test('what cannot be kept with the passwords, or taken away from them, is said, and leaves it as it was', async () => {
  const says = 'Zotero의 비밀번호 저장소에 쓰지 못했습니다. Zotero를 다시 시작한 뒤 다시 해 보세요.', c = computer(), set = c.r.vault.set; let works = false;
  c.r.vault.set = async one => { if (!works) throw new Error('locked'); return set(one); };
  const shown = await c.r.signIn(c.drive); await calm();
  assert.ok(shown.html.includes('연결하지 못했습니다') && shown.html.includes(says)); assert.deepEqual([c.drive.summary(), c.drive.word(), c.drive.mark(), c.changed], [says, 'off', '', []]);
  works = true; await c.r.signIn(c.drive); const {token} = c.r.kept; assert.equal(c.drive.word(), 'on');
  // One who is signed in stays so, whether they sign in anew or want to end it.
  works = false; c.changed.length = 0; await c.r.signIn(c.drive, {who: 'another@example.test'});
  assert.equal(c.drive.mark(), CLIENT + ' ' + WHO); await c.drive.line().list('pdf'); assert.equal(c.r.kept.token, token);
  assert.equal(await why(c.drive.disconnect()), says); assert.deepEqual([c.drive.word(), c.r.kept.token, c.changed], ['on', token, []]); await c.drive.line().list('pdf');
  // The name of the account alone is not worth a word.
  c.r.kept.who = ''; works = true; const later = c.again(); await later.remember(); works = false; await later.line().room(); assert.deepEqual([later.who(), c.r.kept.who], [WHO, '']);
});

test('of two that are written at once the later one is kept', async () => {
  const c = computer(), set = c.r.vault.set; let n = 0;
  c.r.vault.set = async one => { if (!n++) await calm(60); return set(one); };
  await c.drive.connect(); const back = c.r.browse(); while (!n) await tick();
  const end = c.drive.disconnect(); await Promise.all([back, end]);
  assert.deepEqual([c.r.kept, c.drive.word()], [null, 'off']);
});

test('ended in Zotero while the browser is coming back, nobody is signed in, and the browser says so', async t => {
  for (const at of ['token', 'about']) await t.test(at, async () => {
    const c = computer(); let open, held = new Promise(done => { open = done; }), come = 0;
    between(c, async address => { if (address.includes('/' + at)) { come++; await held; } });
    await c.drive.connect(); const back = c.r.browse(); while (!come) await tick();
    await c.drive.disconnect(); open(); const shown = await back; await calm();
    assert.match(shown.html, /연결하지 못했습니다[^]*Zotero에서 연결을 그만두었습니다/); assert.deepEqual([c.r.kept, c.drive.word(), c.drive.mark()], [null, 'off', '']); assert.match(c.drive.summary(), /^이 컴퓨터의 연결을 끊었습니다/);
  });
  await t.test('with another place chosen', async () => {
    const c = computer(); await c.drive.connect(); Object.assign(c.r.settings, {syncPlace: 'webdav'}); c.drive.apply(); assert.ok(c.r.doors[0].closed);
    // Before the browser was opened at all, too.
    Object.assign(c.r.settings, {syncPlace: 'google'}); c.drive.apply(); const going = c.drive.connect(); Object.assign(c.r.settings, {syncPlace: 'webdav'}); c.drive.apply(); assert.equal(await going, ''); assert.equal(c.r.opened.length, 1);
  });
});

test('a browser that cannot be opened is no reason to wait for it', async () => {
  const c = computer(); c.Z.launchURL = () => { throw new Error('no browser'); };
  assert.equal(await why(c.drive.connect()), '브라우저를 열지 못했습니다. 이 컴퓨터의 기본 브라우저를 확인한 뒤 다시 누르세요.');
  assert.ok(c.r.doors[0].closed); assert.deepEqual([c.drive.stage(), c.drive.summary()], ['off', '연결되어 있지 않습니다.']);
});

test('signed in, and then refused by the Drive: the browser says the same as the settings', async () => {
  const c = computer(); let on = true; between(c, address => on && address.startsWith(DRIVE) ? no(403, 'domainPolicy') : null);
  const shown = await c.r.signIn(c.drive);
  assert.match(shown.html, /연결하지 못했습니다[^]*개인 계정으로 해 보세요/); assert.deepEqual([c.drive.word(), c.drive.stage()], ['off', 'off']); assert.match(c.drive.summary(), /허락하지 않았습니다/);
  // The administrator allows it: it is noticed by itself, and those who have waited are told.
  on = false; c.changed.length = 0; c.g.pass(11 * MINUTE); c.drive.summary(); await calm();
  assert.equal(c.drive.word(), 'on'); assert.match(c.drive.summary(), /^연결됨/); assert.ok(c.changed.length);
});

test('a page that something in the network puts in the place of Google\'s answer is not taken for one', async () => {
  const c = await signedIn(), line = c.drive.line(); let what = DRIVE; between(c, address => what && address.startsWith(what) ? PAGE : null);
  for (const work of [() => line.list('pdf'), () => line.room(), () => line.add('pdf', {name: 'x', key: 'PDF00001', within: 'home'}, bytes('x'), PDF), () => line.rename('file-000001', 'x')]) { c.g.pass(11 * MINUTE); assert.equal(await why(work()), 'server 0'); }
  assert.equal(c.drive.word(), 'on'); assert.equal(c.g.all().length, 0);
  what = 'https://oauth2.googleapis.com/'; c.g.pass(60 * MINUTE); assert.equal(await why(line.list('pdf')), 'server 0'); assert.equal(c.drive.word(), 'on', 'nobody is signed out by it');
  what = ''; assert.deepEqual(await line.list('pdf'), []);
});

test('a refusal that was meant for the key or the secret of before does not end the connection of now', async () => {
  // Google takes the access back, and says so to a question from before the reader signed in anew.
  const c = await signedIn(), line = c.drive.line(); let open = null, held = null;
  between(c, async (address, body) => { if (held && body.includes('refresh_token=')) { const wait = held; held = null; const answer = await c.g.answer('POST', address, {headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body, responseType: 'arraybuffer'}); await wait; return answer; } });
  c.g.revoke(); held = new Promise(done => { open = done; }); const late = why(line.list('pdf')); while (held) await tick();
  await c.r.signIn(c.drive); assert.equal(c.drive.word(), 'on'); open();
  assert.equal(await late, 'nothing', 'it is asked again with what counts now'); assert.equal(c.drive.word(), 'on');
  // The secret was wrong, and is corrected while Google is asked with the wrong one.
  c.r.settings.googleClientSecret = 'GOCSPX-wrong'; c.drive.apply(); held = new Promise(done => { open = done; }); const wrong = why(line.list('pdf')); while (held) await tick();
  c.r.settings.googleClientSecret = SECRET; c.drive.apply(); open(); assert.equal(await wrong, 'nothing'); assert.equal(c.drive.word(), 'on');
  // Another app: what was asked for the one of before is not taken.
  c.g.expire(); c.g.pass(60 * MINUTE); held = new Promise(done => { open = done; }); const other = why(line.list('pdf')); while (held) await tick();
  c.r.settings.googleClientId = '99-other.apps.googleusercontent.com'; c.drive.apply(); open(); assert.equal(await other, 'off 0');
});

test('a key that Google has given a moment ago and does not take is no login that is over', async () => {
  const c = await signedIn(), line = c.drive.line(); let on = true; between(c, address => on && address.startsWith(DRIVE) ? no(401, 'authError') : null);
  const from = c.g.asked.length; assert.equal(await why(line.list('pdf')), 'server 401'); assert.deepEqual([c.drive.word(), c.g.since(from)], ['on', ['TOKEN ']], 'renewed once');
  on = false; await line.list('pdf');
  // And of many who are refused at once, one renews it.
  const then = c.g.asked.length; c.g.expire(); await Promise.all(Array.from({length: 6}, () => line.list('pdf'))); assert.equal(c.g.asked.slice(then).filter(one => one.method === 'TOKEN').length, 1);
});

test('a secret that was wrong: said, asked about again from time to time, and at once when another is entered', async () => {
  const c = await signedIn(); c.r.settings.googleClientSecret = 'GOCSPX-wrong'; c.drive.apply(); c.drive.summary(); await calm();
  assert.equal(c.drive.word(), 'off'); assert.match(c.drive.summary(), /^구글이 Client ID나 Client Secret을 받지 않았습니다/);
  let from = c.g.asked.length; for (let i = 0; i < 9; i++) { c.g.pass(MINUTE); c.drive.summary(); await calm(); } assert.equal(c.g.asked.length, from);
  c.changed.length = 0; c.r.settings.googleClientSecret = SECRET; c.drive.apply(); c.drive.summary(); await calm(); assert.match(c.drive.summary(), /^연결됨/);
  // Google turns the app off, and on again.
  let off = true; between(c, address => off && address.includes('/token') ? {...no(401, ''), response: bytes('{"error":"disabled_client","error_description":"The OAuth client was disabled."}').buffer} : null);
  c.g.pass(70 * MINUTE); c.drive.summary(); await calm(); assert.equal(c.drive.word(), 'off'); c.changed.length = 0;
  off = false; c.g.pass(11 * MINUTE); c.drive.summary(); await calm(); assert.deepEqual([c.drive.word(), c.changed.length], ['on', 1]);
});

test('what the settings show of it, step by step', async () => {
  const g = google(), clock = timers(g), c = computer(g, {clock});
  assert.equal(c.drive.stage(), 'off'); await c.drive.connect(); assert.deepEqual([c.drive.stage(), c.drive.word()], ['waits', 'off']);
  await clock.pass(11 * MINUTE); assert.equal(c.drive.stage(), 'off'); g.enabled = false; await c.r.signIn(c.drive); assert.equal(c.drive.stage(), 'api');
  g.enabled = true; g.pass(21000); c.drive.summary(); await calm(); assert.equal(c.drive.stage(), 'on'); await c.drive.disconnect(); assert.equal(c.drive.stage(), 'off');
});

test('a file can say what came before it a hundred times and more, in words of its own', async () => {
  const c = await signedIn(), line = c.drive.line(), past = n => Array.from({length: n}, (_, i) => createHash('md5').update(String(i)).digest('hex').slice(0, 8)).join(' ');
  // (test/google-server.mjs takes no property that is longer than Google's are.)
  const {id} = await line.add('pdf', {name: 'x.pdf', key: 'PDF00001', past: past(1), within: 'home'}, bytes('one'), PDF);
  for (const n of [12, 13, 25, 120]) { const {past: now} = await line.replace(id, {past: past(n)}, bytes('v' + n), PDF); assert.equal(now, past(n)); assert.equal((await line.list('pdf'))[0].past, past(n)); }
  const {properties} = c.g.files.get(id); assert.ok(Object.keys(properties).length <= 30); assert.equal(properties.past.split(' ').length, 12);
});

/* ---- Zotero's own ----
   Its password store, as Gecko has it: with the functions of Zotero 11, or those of before. */
function passwords({old = false} = {}) {
  const s = {all: [], fail: '', log: []}, can = what => { if (s.fail === what) throw new Error('locked'); };
  const at = one => { const i = s.all.findIndex(has => has.username === one.username && has.password === one.password); assert.ok(i >= 0, 'one that is there'); return i; };
  const change = (one, next) => { can('write'); s.all[at(one)] = {...next}; s.log.push('change'); }, remove = one => { can('write'); s.all.splice(at(one), 1); s.log.push('remove'); };
  s.logins = {
    async searchLoginsAsync(match) { await tick(); can('read'); return s.all.filter(one => one.origin === match.origin && one.httpRealm === match.httpRealm).map(one => ({...one})); },
    async addLoginAsync(one) { await tick(); can('write'); s.all.push({...one}); s.log.push('add'); },
    ...(old ? {modifyLogin: change, removeLogin: remove} : {modifyLoginAsync: async (...how) => { await tick(); change(...how); }, removeLoginAsync: async one => { await tick(); remove(one); }})
  };
  return s;
}
async function inZotero(given, work) {
  const names = ['Services', 'Components'], was = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  names.forEach(name => Object.defineProperty(globalThis, name, {value: given[name], configurable: true, writable: true}));
  try { await work(); } finally { names.forEach((name, i) => { delete globalThis[name]; if (was[i]) Object.defineProperty(globalThis, name, was[i]); }); }
}
const LOGIN = {classes: {'@mozilla.org/login-manager/loginInfo;1': {createInstance: () => ({init(origin, action, httpRealm, username, password) { Object.assign(this, {origin, httpRealm, username, password}); }})}}, interfaces: {}};

test('with Zotero\'s passwords there is one login, and the one before stays until the next is in its place', async t => {
  const one = {client: CLIENT, token: 'made-up-key', who: WHO}, two = {client: '99-other.apps.googleusercontent.com', token: 'another', who: ''};
  for (const old of [false, true]) await t.test(old ? 'Zotero 9 and 10' : 'Zotero 11', async () => {
    const s = passwords({old}), safe = GoogleDrive.vault({}); s.all.push({origin: 'chrome://zotero', httpRealm: 'Zotero Web API', username: 'made up', password: 'not ours'});
    await inZotero({Services: {logins: s.logins}, Components: LOGIN}, async () => {
      assert.equal(await safe.get(), null); await safe.set(one); assert.deepEqual(await safe.get(), one);
      await safe.set(two); assert.deepEqual([await safe.get(), s.all.length, s.log], [two, 2, ['add', 'change']]);
      s.fail = 'write'; await assert.rejects(safe.set(one)); await assert.rejects(safe.set(null)); s.fail = ''; assert.deepEqual(await safe.get(), two);
      s.fail = 'read'; await assert.rejects(safe.get()); s.fail = '';
      // More of them than one, as an earlier fault may have left: one is enough.
      s.all.push({...s.all.at(-1), username: CLIENT}); await safe.set(one); assert.deepEqual([await safe.get(), s.all.length], [one, 2]);
      await safe.set(null); await safe.set(null); assert.deepEqual([await safe.get(), s.all.map(has => has.password)], [null, ['not ours']]);
    });
  });
  await t.test('locked with a key of the system\'s where there is one', async () => {
    const s = passwords(), keys = {available: true, works: true, isEncrypted: text => text.startsWith('locked:'), async encrypt(text) { if (!this.works) throw new Error('no key'); return 'locked:' + Buffer.from(text).toString('base64'); }, async decrypt(text) { if (!this.works) throw new Error('no key'); return Buffer.from(text.slice(7), 'base64').toString(); }}, safe = GoogleDrive.vault({OSKeyStore: keys});
    await inZotero({Services: {logins: s.logins}, Components: LOGIN}, async () => {
      await safe.set(one); assert.ok(s.all[0].password.startsWith('locked:') && !s.all[0].password.includes('made-up-key')); assert.deepEqual(await safe.get(), one);
      // Without that key it is no secret that is lost, and it is not taken for none either.
      keys.works = false; await assert.rejects(safe.get());
      // What had to be kept as it is gets locked when it is next read.
      await safe.set(two); assert.ok(s.all[0].password.includes('another')); assert.deepEqual(await safe.get(), two); assert.ok(s.all[0].password.includes('another'));
      keys.works = true; assert.deepEqual(await safe.get(), two); assert.ok(s.all[0].password.startsWith('locked:')); const {length} = s.log; assert.deepEqual(await safe.get(), two); assert.equal(s.log.length, length, 'once');
    });
  });
});

test('the address the browser comes back to: of this computer alone, in pieces or whole, and its answer comes though the door closes', async () => {
  const made = {}, lines = [];
  const socket = {port: 51234, init(...how) { made.init = how; }, asyncListen(one) { made.on = one; }, close() { made.closed = true; }};
  const classes = {
    '@mozilla.org/network/server-socket;1': {createInstance: () => socket},
    '@mozilla.org/scriptableinputstream;1': {createInstance: () => ({init(input) { this.input = input; }, read(n) { return this.input.take(n); }})},
    '@mozilla.org/binaryoutputstream;1': {createInstance: () => ({setOutputStream(output) { this.output = output; }, writeByteArray(all) { assert.ok(Array.isArray(all)); if (this.output.closed) throw new Error('closed'); this.output.text += Buffer.from(all).toString(); }})}
  };
  // The browser's side: `say` is what it writes, `output.text` what it gets.
  const line = () => {
    const one = {held: '', waiting: null, output: {text: '', closed: false, close() { this.closed = true; }}}, wake = () => { const w = one.waiting; if (w && (one.held || one.gone)) { one.waiting = null; w.onInputStreamReady(); } };
    const input = {QueryInterface: () => input, asyncWait(w) { one.waiting = w; }, available() { if (one.gone) throw new Error('closed'); return one.held.length; }, take(n) { const text = one.held.slice(0, n); one.held = one.held.slice(n); return text; }, close() { one.gone = true; }};
    Object.assign(one, {say(text) { one.held += text; wake(); }, leave() { one.gone = true; wake(); }, openInputStream: () => input, openOutputStream: () => one.output}); lines.push(one); made.on.onSocketAccepted(null, one); return one;
  };
  await inZotero({Services: {tm: {mainThread: {}}}, Components: {classes, interfaces: {nsITransport: {OPEN_BLOCKING: 1}}}}, async () => {
    let open; const held = new Promise(done => { open = done; }), asked = [];
    const door = GoogleDrive.listen(path => { asked.push(path); return path === '/slow' ? held.then(() => ({status: 200, html: '가나다'})) : path === '/?good' ? {status: 200, html: '<p>가나다</p>'} : path === '/bad' ? Promise.reject(new Error('made up')) : {status: 404}; });
    assert.deepEqual([door.port, made.init], [51234, [-1, true, -1]], 'any free port, and for this computer alone');
    const REST = ' HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n', whole = line(); whole.say('GET /?good' + REST); await calm();
    assert.match(whole.output.text, /^HTTP\/1\.1 200 OK\r\nContent-Type: text\/html; charset=utf-8\r\nContent-Length: 16\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n<p>가나다<\/p>$/); assert.ok(whole.output.closed);
    const parts = line(); for (const letter of 'GET /?good' + REST) parts.say(letter); await calm(); assert.match(parts.output.text, /^HTTP\/1\.1 200/);
    for (const [text, says] of [['GET /favicon.ico' + REST, /^HTTP\/1\.1 404/], ['POST /?good' + REST, /^HTTP\/1\.1 400/], ['x'.repeat(40000), /^HTTP\/1\.1 400/], ['GET /bad' + REST, /^$/]]) { const other = line(); other.say(text); await calm(); assert.match(other.output.text, says, text.slice(0, 20)); assert.ok(other.output.closed); }
    assert.deepEqual(asked, ['/?good', '/?good', '/favicon.ico', '/bad']);
    // One that says nothing is cut off with the door, and one that has asked, or has begun to, gets its answer.
    const silent = line(), slow = line(), half = line(), gone = line(); slow.say('GET /slow' + REST); half.say('GET /?go'); gone.leave(); await calm(); assert.ok(gone.output.closed && !slow.output.closed);
    door.close(); assert.ok(made.closed && silent.output.closed && !slow.output.closed && !half.output.closed);
    half.say('od' + REST); open(); await calm(); assert.match(slow.output.text, /^HTTP\/1\.1 200[^]*가나다$/); assert.match(half.output.text, /^HTTP\/1\.1 200/); assert.ok(lines.every(one => one.output.closed));
  });
});
