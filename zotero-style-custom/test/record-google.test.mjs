/* The same records by way of the reader's own Google Drive (src/record-sync.js, direct, over src/google-drive.js). Made-up
   papers on made-up computers; Google is test/google-server.mjs's. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {PAPERS, DRIVE, dav, computer, timers, settle, play, RecordSync} from './record-server.mjs';
import {google, CLIENT, SECRET} from './google-server.mjs';
const MINUTE = 60000, DAY = 86400000, tick = () => new Promise(done => setImmediate(done)), calm = async (n = 40) => { for (let i = 0; i < n; i++) await tick(); };
const host = () => ({setTimeout: () => 0, clearTimeout() {}});
async function two(options = {}, g = google()) {
  const a = await computer(g, {library: PAPERS, google: g, first: 100, timers: host(), ...options}).start(), b = await computer(g, {library: PAPERS, google: g, first: 5000, timers: host(), ...options}).start();
  return {g, a, b};
}

test('two computers signed in with one app have the same reading time and the same questions, and WebDAV is not asked for', async () => {
  const {g, a, b} = await two();
  for (const c of [a, b]) { c.Z.mode = ''; c.Z.signedIn = false; }
  a.read('PAPER001', 0, 60.5); a.read('PAPER002', 1, 30, {pdf: 1}); await a.ask('PDF00001', 'why?'); await a.run();
  g.pass(10 * MINUTE); await b.run();
  assert.equal(b.shown('PAPER001'), 60.5); assert.deepEqual(await b.questions('PDF00001'), ['why?']);
  b.read('PAPER001', 3, 7.5); await b.ask('PDF00001', 'and then?'); await settle(b, a);
  for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), 68); assert.equal(c.shown('PAPER002'), 30); assert.deepEqual(await c.questions('PDF00001'), ['why?', 'and then?']); }
  for (let i = 0; i < 3; i++) { await a.restart(); await b.restart(); await settle(a, b); }
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 68, 'neither counts the other\'s twice');
  assert.deepEqual(g.names(), [RecordSync.headName(a.id), RecordSync.headName(b.id), RecordSync.paperName(a.id, 'u-PDF00001'), RecordSync.paperName(b.id, 'u-PDF00001')].sort(), 'each writes its own files, once, and there is no list two of them would write');
  const [home] = g.all('home'), [records] = g.all('records'); assert.ok(g.records().every(file => file.parents[0] === records.id) && records.parents[0] === home.id && g.all('home').length === 1);
  assert.ok([a, b].every(c => c.Z.logged.filter(line => line.startsWith('HTTP')).every(line => line.includes('.googleapis.com/')) && c.sync.status().where === 'google' && c.sync.status().others.n === 1));
  for (const c of [a, b]) for (const word of ['why?', 'PAPER001', SECRET, c.account.kept.token]) assert.ok(!c.Z.logged.join('\n').includes(word), word);
});

test('a run in which nothing changed asks once what is there, and no more', async () => {
  const {g, a, b} = await two();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'why?'); b.read('PAPER002', 0, 9); await settle(a, b);
  const from = g.asked.length, arrivals = a.arrivals;
  await a.run(); await b.run();
  assert.deepEqual(g.since(from), ['LIST head', 'LIST head']); assert.equal(a.arrivals, arrivals);
  // One of ten papers was changed on the other computer: that one file is read.
  await b.ask('PDF00001', 'and?'); await b.run(); const then = g.asked.length; await a.run();
  assert.deepEqual(g.since(then).filter(line => line.startsWith('GET')), ['GET ' + RecordSync.headName(b.id), 'GET ' + RecordSync.paperName(b.id, 'u-PDF00001')]);
  await a.restart(); const last = g.asked.length; await a.run(); assert.ok(g.since(last).every(line => /^(GET|LIST|TOKEN)/.test(line)), g.since(last).join('\n'));
});

test('without anybody signed in nothing is asked; signing in begins at once, and signing out ends it', async () => {
  const g = google(), clock = timers(g, () => a.sync.status().working), a = await computer(g, {library: PAPERS, google: g, timers: clock}).start(), b = await computer(g, {library: PAPERS, google: g, first: 5000, timers: host()}).start();
  const kept = a.account.kept; b.read('PAPER001', 1, 40); await settle(b);
  a.account.kept = null; await a.restart(); a.read('PAPER001', 0, 20);
  let from = g.asked.length;
  assert.equal(await a.run(), false); assert.equal(a.sync.status().why, 'google'); await clock.pass(5 * 60 * MINUTE);
  assert.deepEqual([g.asked.length, a.sync.status().why, a.shown('PAPER001')], [from, 'google', 20]);
  // The reader signs in, in the settings.
  await a.account.signIn(a.runtime.google); await calm(); await clock.pass(2000); await calm();
  assert.deepEqual([a.sync.status().why, a.shown('PAPER001')], ['', 60], 'within two seconds');
  await b.run(); assert.equal(b.shown('PAPER001'), 60);
  await a.runtime.google.disconnect(); await calm(); from = g.asked.length; a.read('PAPER001', 0, 1); await clock.pass(3 * 60 * MINUTE);
  assert.deepEqual([g.asked.length, a.sync.status().why, a.shown('PAPER001')], [from, 'google', 61], 'what is known of the others stands');
  assert.ok(kept && g.names().length === 2, 'and what is in the Drive stays there');
});

test('a login that is over, an API that is not turned on, a full Drive, and no network each have their word, and it goes on afterwards', async () => {
  const {g, a, b} = await two(google({limit: 2 ** 30}));
  a.read('PAPER001', 0, 60); await settle(a, b);
  g.enabled = false; assert.equal(await a.run(), false); assert.equal(a.sync.status().why, 'google'); assert.equal(a.runtime.google.word(), 'api'); g.enabled = true; await settle(a); assert.equal(a.runtime.google.word(), 'on');
  a.read('PAPER001', 0, 5); g.limit = 10; assert.equal(await a.run(), false); assert.equal(a.sync.status().why, 'full'); g.limit = 2 ** 30; await settle(a, b); assert.equal(b.shown('PAPER001'), 65);
  a.Z.offline = true; assert.equal(await a.run(), false); assert.equal(a.sync.status().why, 'offline'); a.Z.offline = false;
  g.fail = () => 'none'; assert.equal(await a.run(), false); assert.deepEqual([a.sync.status().why, a.sync.status().code], ['server', 0]);
  g.fail = () => 503; assert.equal(await a.run(), false); assert.deepEqual([a.sync.status().why, a.sync.status().code], ['server', 503]); g.fail = null;
  g.revoke(); a.read('PAPER001', 0, 1); assert.equal(await a.run(), false); assert.deepEqual([a.sync.status().why, a.runtime.google.word()], ['google', 'off']);
  await a.account.signIn(a.runtime.google); await calm(); await b.account.signIn(b.runtime.google); await calm(); await settle(a, b);
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 66);
});

test('of an upload that was said to have failed there is one file in the end, and of two the one written last counts', async () => {
  const {g, a, b} = await two(), head = RecordSync.headName(a.id || '');
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one');
  g.fail = method => method === 'PUT' ? 'lost' : undefined; await a.run(); g.fail = null; await settle(a, b);
  assert.equal(new Set(g.names()).size, g.names().length, g.names().join('\n')); assert.equal(b.shown('PAPER001'), 60); assert.deepEqual(await b.questions('PDF00001'), ['one']);
  // Two of one name all the same, of which the older says something else.
  const name = RecordSync.headName(a.id), real = g.of(name)[0]; g.put({name, what: 'head', key: name, text: JSON.stringify({...g.json(name), n: 1, rows: {}}), at: real.at - 1000, parents: real.parents});
  a.read('PAPER001', 0, 5); await settle(a, b); for (let i = 0; i < 2; i++) { await b.restart(); await settle(b); } assert.equal(b.shown('PAPER001'), 65); assert.equal(g.of(name).length, 2); assert.ok(head);
});

test('a list that is behind what was written does not make a second file', async () => {
  const {g, a, b} = await two(); g.lag = 3;
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); for (let i = 0; i < 3; i++) { a.read('PAPER001', 0, 1); await a.ask('PDF00001', 'again ' + i); await a.run(); }
  await settle(a, b); g.pass(DAY); await settle(a, b); assert.equal(new Set(g.names()).size, g.names().length); assert.equal(b.shown('PAPER001'), 63); assert.equal((await b.questions('PDF00001')).length, 4);
});

test('what the reader puts into the bin or moves about in the Drive', async () => {
  const {g, a, b} = await two();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); b.read('PAPER002', 0, 5); await settle(a, b);
  // Renamed and moved: nothing happens.
  for (const file of g.records()) { file.name = 'renamed ' + file.name; file.parents = ['elsewhere']; }
  const files = g.records().length; a.read('PAPER001', 0, 1); await settle(a, b); assert.equal(b.shown('PAPER001'), 61); assert.equal(g.records().length, files);
  // All of it in the bin, and the bin emptied: each sends its own again, into a folder that is there.
  g.clear(); g.pass(11 * MINUTE); a.read('PAPER001', 0, 1); await settle(a, b); assert.equal(b.shown('PAPER001'), 62); assert.equal(a.shown('PAPER002'), 5); assert.equal(g.records().length, files); assert.ok(g.all('records').length === 1);
  for (const [id, file] of [...g.files]) if (file.parents.length || file.trashed) g.files.delete(id);
  a.read('PAPER001', 0, 1); g.pass(11 * MINUTE); await settle(a, b); assert.equal(b.shown('PAPER001'), 63); assert.deepEqual(await b.questions('PDF00001'), ['one']);
});

test('from the server to the Drive, into a folder and back, and to another account: everything goes along and nothing counts twice', async () => {
  const g = google(), server = dav(), rest = {library: PAPERS, google: g, drives: [server], timers: host()};
  const a = await computer(g, rest).start(), b = await computer(g, {...rest, first: 5000}).start(), go = async (c, settings) => { Object.assign(c.settings, settings); c.sync.apply(); await calm(); };
  const same = async (seconds, questions) => { for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), seconds); assert.deepEqual(await c.questions('PDF00001'), questions); } };
  for (const c of [a, b]) await go(c, {syncPlace: 'folder', driveFolder: DRIVE});
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); b.read('PAPER001', 1, 30); await b.ask('PDF00001', 'two'); await settle(a, b); await same(90, ['one', 'two']); assert.equal(g.asked.length, 0);
  for (const c of [a, b]) await go(c, {syncPlace: 'google'});
  a.read('PAPER001', 0, 5); await settle(a, b); await same(95, ['one', 'two']); assert.equal(server.names().length, 4, 'what is in the folder stays there');
  await b.drop('PDF00001', 'two'); await settle(b, a); await same(95, ['one']);
  // Another account, in which there is nothing yet: the other computer is not there until it has come along.
  for (const c of [a, b]) { c.account.kept = null; await c.runtime.google.disconnect(); await c.account.signIn(c.runtime.google, {who: 'another@example.test'}); await calm(); }
  a.read('PAPER001', 0, 3); await settle(a, b); await same(98, ['one']); assert.equal(g.records().filter(file => file.who === 'another@example.test').length, 4);
  for (const c of [a, b]) await go(c, {syncPlace: 'folder'}); await settle(a, b); await same(98, ['one']);
  for (const c of [a, b]) await c.restart(); await settle(a, b); await same(98, ['one']); assert.equal(Object.keys(a.runtime.cache.sync.inherited).length, 0);
});

test('closing Zotero in the middle of a request ends it, and another Client ID is no reason to ask with the old key', async () => {
  const {g, a, b} = await two();
  a.read('PAPER001', 0, 60); const run = a.run(); for (let i = 0; i < 5; i++) await tick(); await a.stop(); assert.equal(await run, false); const from = g.asked.length; await calm(); assert.equal(g.asked.length, from);
  await a.start(); await settle(a, b); assert.equal(b.shown('PAPER001'), 60);
  b.settings.googleClientId = CLIENT.replace('madeup', 'other'); b.runtime.google.apply(); b.sync.apply(); await calm(); const then = g.asked.length; assert.equal(await b.run(), false); assert.deepEqual([b.sync.status().why, g.asked.length], ['google', then]);
});

test('a day has passed between any two: two hundred papers go in one run and come in one', async () => {
  const many = Array.from({length: 200}, (_, i) => ({key: 'MANY' + String(i).padStart(4, '0'), pdfs: ['FILE' + String(i).padStart(4, '0')]})), {g, a, b} = await two({library: many}); g.page = 50;
  for (const {key, pdfs: [pdf]} of many) { a.read(key, 0, 3); await a.ask(pdf, 'about ' + key); }
  assert.equal(await a.run(), true); g.pass(DAY); const from = g.asked.length; assert.equal(await b.run(), true);
  assert.equal(b.shown('MANY0123'), 3); assert.deepEqual(await b.questions('FILE0199'), ['about MANY0199']);
  assert.ok(g.since(from).filter(line => line.startsWith('LIST')).length <= 8, 'the list is asked for page by page, once');
});

test('wherever a run over the Drive is cut short, whenever Zotero falls over, and however often the data folder is copied, all end with the same and lose nothing', async () => {
  await Promise.all([1, 2, 3].map(async seed => assert.deepEqual(await play(seed, {google: true}), [], 'three computers, ' + seed)));
  await Promise.all([1, 2].map(async seed => assert.deepEqual(await play(seed, {google: true, computers: 1, most: 4}), [], 'copies of one, ' + seed)));
});

test('what goes into the bin while this computer writes is not written into the bin for good', async () => {
  const {g, a, b} = await two(); a.read('PAPER001', 0, 60); await settle(a, b);
  for (let i = 0; i < 3; i++) { a.read('PAPER001', 0, 1); g.pass(5 * MINUTE); await a.run(); }
  // All of it, a moment after it was written the last time. It was there for longer than Google may take to find it.
  g.clear(); a.read('PAPER001', 0, 1); await a.run(); assert.deepEqual(g.names(), [RecordSync.headName(a.id)]); await settle(b); assert.equal(b.shown('PAPER001'), 64);
});

test('a login that was put right is used at once, and of another place nothing is said that held for the one before', async () => {
  const g = google(), clock = timers(g, () => a.sync.status().working), a = await computer(g, {library: PAPERS, google: g, timers: clock}).start(), b = await computer(g, {library: PAPERS, google: g, first: 5000, timers: host()}).start();
  b.read('PAPER001', 1, 40); await settle(b); await clock.pass(MINUTE); await calm(); assert.equal(a.shown('PAPER001'), 40);
  // A secret with a letter missing: the same account, and the same place.
  a.settings.googleClientSecret = SECRET.slice(1); a.runtime.google.apply(); a.sync.apply(); await clock.pass(3 * 60 * MINUTE); await calm(); assert.equal(a.sync.status().why, 'google');
  b.read('PAPER001', 1, 2); await settle(b); a.settings.googleClientSecret = SECRET; a.runtime.google.apply(); a.sync.apply(); await clock.pass(2000); await calm(); assert.deepEqual([a.sync.status().why, a.shown('PAPER001')], ['', 42]);
  g.fail = () => 503; await a.run(); assert.deepEqual([a.sync.status().why, a.sync.status().code], ['server', 503]);
  a.settings.syncPlace = 'folder'; a.runtime.google.apply(); a.sync.apply(); await calm(); assert.deepEqual([a.sync.status().at, a.sync.status().why, a.sync.status().code, a.sync.status().left], [0, '', 0, 0]);
});

test('what the list shows of each paper is one file in the Drive, of a kind of its own, however often it is another one', async () => {
  const g = google(), a = await computer(g, {library: PAPERS, google: g, timers: timers(g, () => a.sync.status().working)}).start(), {pass} = a.runtime.clock, count = c => a.show('u-PAPER001', {c, at: '2030-01-01'}), named = () => g.head(a.id).figures === g.figures(a.id).t;
  count(1); await pass(30000);
  const [file] = g.all('figures'), [records] = g.all('records'); assert.deepEqual([file.name, file.properties, file.parents, named()], [RecordSync.figuresName(a.id), {zotelier: 'figures', key: RecordSync.figuresName(a.id)}, [records.id], true]);
  let from = g.asked.length; await pass(60 * MINUTE); assert.ok(!g.since(from).some(line => line.includes('figures')), 'nothing was changed, and what there is of it is not asked for');
  for (let c = 2; c < 6; c++) { count(c); await pass(10 * MINUTE); if (c === 3) await a.restart(); }
  await pass(30 * MINUTE); assert.deepEqual([g.all('figures').map(one => one.id), g.figures(a.id).items['u-PAPER001'].c, named()], [[file.id], 5, true]);
  // The reader puts it into the bin and asks for a run; another computer takes it for nothing of its own.
  file.trashed = true; await a.run(); assert.deepEqual([g.all('figures').length, g.figures(a.id).items['u-PAPER001'].c, named()], [1, 5, true]);
  const b = await computer(g, {library: PAPERS, google: g, first: 5000, timers: host()}).start(); from = g.asked.length; await b.run(); assert.ok(!g.since(from).some(line => line.includes('figures'))); assert.equal(b.sync.status().others.n, 1);
});

test('from the server to the Drive and back: what the list shows is at each place as it is now, without being asked for', async () => {
  const g = google(), server = dav(), a = await computer(server, {library: PAPERS, google: g, timers: timers(server, () => a.sync.status().working)}).start(), {pass} = a.runtime.clock, to = async place => { a.settings.syncPlace = place; a.sync.apply(); await calm(); await pass(5 * MINUTE); }, count = c => a.show('u-PAPER001', {c});
  await to('webdav'); count(1); await pass(20 * MINUTE); assert.equal(server.figures(a.id).items['u-PAPER001'].c, 1);
  await to('google'); assert.equal(g.figures(a.id).items['u-PAPER001'].c, 1); count(2); await pass(20 * MINUTE); assert.equal(g.figures(a.id).items['u-PAPER001'].c, 2);
  await to('webdav'); assert.deepEqual([server.figures(a.id).items['u-PAPER001'].c, server.head(a.id).figures], [2, server.figures(a.id).t]);
  // That the one place does not take it is nothing to the other.
  server.fail = (method, name) => method === 'PUT' && name === RecordSync.figuresName(a.id) ? 413 : undefined; count(3); await pass(3 * 60 * MINUTE); assert.deepEqual([server.figures(a.id).items['u-PAPER001'].c, a.sync.status().left], [2, 1]);
  await to('google'); assert.deepEqual([g.figures(a.id).items['u-PAPER001'].c, a.sync.status().left], [3, 0]);
});
