/* The same records through a folder that another app carries between the computers, such as Google Drive's (src/record-sync.js,
   shared). Made-up papers on made-up computers; the folder is test/record-server.mjs's. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {PAPERS, DRIVE, dav, computer, timers, settle, play, RecordSync} from './record-server.mjs';
const MINUTE = 60000, DAY = 86400000, tick = () => new Promise(done => setImmediate(done));
async function two(options = {}) {
  const server = dav();
  const a = await computer(server, {library: PAPERS, folder: true, first: 100, ...options}).start(), b = await computer(server, {library: PAPERS, folder: true, first: 5000, ...options}).start();
  return {server, a, b};
}

test('two computers with one folder have the same reading time and the same questions, and WebDAV is not asked for', async () => {
  const {server, a, b} = await two();
  for (const c of [a, b]) { c.Z.mode = ''; c.Z.signedIn = false; }
  a.read('PAPER001', 0, 60.5); a.read('PAPER002', 1, 30, {pdf: 1}); await a.ask('PDF00001', 'why?'); await a.run();
  server.pass(10 * MINUTE); await b.run();
  assert.equal(b.shown('PAPER001'), 60.5); assert.deepEqual(await b.questions('PDF00001'), ['why?']);
  b.read('PAPER001', 3, 7.5); await b.ask('PDF00001', 'and then?'); await settle(b, a);
  for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), 68); assert.equal(c.shown('PAPER002'), 30); assert.deepEqual(await c.questions('PDF00001'), ['why?', 'and then?']); }
  for (let i = 0; i < 3; i++) { await a.restart(); await b.restart(); await settle(a, b); }
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 68, 'neither counts the other\'s twice');
  assert.deepEqual(server.names(), [RecordSync.headName(a.id), RecordSync.headName(b.id), RecordSync.paperName(a.id, 'u-PDF00001'), RecordSync.paperName(b.id, 'u-PDF00001')].sort(), 'each writes its own files, and there is no list two of them would write');
  assert.ok([a, b].every(c => c.Z.logged.every(line => !line.startsWith('HTTP')) && c.sync.status().where === 'folder' && c.sync.status().others.n === 1));
});

test('a run in which nothing changed writes nothing into the folder and reads nothing out of it', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'why?'); b.read('PAPER002', 0, 9); await settle(a, b);
  const from = server.asked.length, arrivals = a.arrivals;
  await a.run(); await b.run();
  assert.deepEqual(server.since(from), [], 'the time and the size of a file say that it is the one known');
  assert.equal(a.arrivals, arrivals);
  await a.restart(); const then = server.asked.length; await a.run();
  assert.ok(server.since(then).every(line => line.startsWith('GET')), server.since(then).join('\n'));
});

test('what the list shows of each paper has its file in the folder too, which is not taken for a computer\'s', async () => {
  const {server, a, b} = await two(); a.show('u-PAPER001', {c: 12, at: '2030-01-01'}); await settle(a, b);
  const file = RecordSync.figuresName(a.id); assert.ok(server.files.has(file) && server.head(a.id).figures === server.figures(a.id).t); assert.deepEqual([a, b].map(c => c.sync.status().others.n), [1, 1]);
  // Its second copy, one that is cut off, and one that the app has taken away.
  server.put(file.replace('.json', ' (1).json'), server.files.get(file).text); server.put(file, '{"v":1,'); await settle(a, b); assert.equal(server.head(a.id).figures, server.figures(a.id).t);
  server.files.delete(file); await settle(a, b); assert.deepEqual([server.figures(a.id).items, a.sync.status().others.n], [{'u-PAPER001': {c: 12, at: '2030-01-01'}}, 1]);
});

test('while the folder is not there nothing is lost and it is asked for as often as before; it goes on once it is back', async () => {
  const server = dav(), host = timers(server, () => a.sync.status().working), a = await computer(server, {library: PAPERS, folder: true, timers: host}).start(), b = await computer(server, {library: PAPERS, folder: true, first: 5000}).start();
  b.read('PAPER001', 1, 40); await settle(b, a);
  server.away.add(a); a.read('PAPER001', 0, 20); await a.ask('PDF00001', 'offline?');
  assert.equal(await a.run(), false);
  assert.deepEqual([a.sync.status().why, a.sync.status().code, a.sync.status().left], ['folder', 0, 0]);
  assert.equal(a.shown('PAPER001'), 60, 'what is known of the others stands');
  const made = server.names().length;
  await a.restart(); for (let i = 0; i < 20; i++) await tick(); assert.equal(a.shown('PAPER001'), 60, 'also after a start');
  await host.pass(3 * 60 * MINUTE); assert.equal(server.names().length, made, 'no folder of the kind is made elsewhere'); assert.equal(a.sync.status().why, 'folder');
  server.away.delete(a);
  await host.pass(6 * MINUTE);
  assert.deepEqual([a.sync.status().why, server.now - a.sync.status().at < 6 * MINUTE], ['', true], 'five minutes later at the most, however long it was away');
  await b.run(); assert.equal(b.shown('PAPER001'), 60); assert.deepEqual(await b.questions('PDF00001'), ['offline?']);
});

test('a folder that goes away in the middle of a run, a full disk and a file that is not there yet change nothing', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); await settle(a, b);
  const head = RecordSync.headName(a.id), paper = RecordSync.paperName(a.id, 'u-PDF00001');
  // No room for anything.
  server.fail = method => method === 'PUT' ? 507 : undefined;
  b.read('PAPER001', 2, 5); assert.equal(await b.run(), false); assert.equal(b.sync.status().why, 'place');
  server.fail = null; await settle(b, a); assert.equal(a.shown('PAPER001'), 65);
  // The other computer's files have not been brought yet: read later, and what is known of them stands.
  a.read('PAPER001', 0, 10); await a.ask('PDF00001', 'two'); await a.run();
  server.fail = (method, name) => method === 'GET' && [head, paper].includes(name) ? 1 : undefined;
  assert.equal(await b.run(), false, 'not all of it went'); assert.deepEqual([b.sync.status().why, b.sync.status().left > 0], ['', true]);
  assert.equal(b.shown('PAPER001'), 65); assert.deepEqual(await b.questions('PDF00001'), ['one']);
  server.fail = (method, name) => method === 'GET' && name === paper ? 1 : undefined;
  await b.run(); assert.equal(b.shown('PAPER001'), 75); assert.deepEqual(await b.questions('PDF00001'), ['one']);
  server.fail = null; server.pass(DAY); await settle(b, a); assert.deepEqual(await b.questions('PDF00001'), ['one', 'two']);
  // This computer's own file cannot be read: it is not written over unseen.
  await a.restart(); const was = server.files.get(head).text; a.read('PAPER001', 0, 1);
  server.fail = (method, name) => method === 'GET' && name === head ? 1 : undefined;
  assert.equal(await a.run(), false); assert.equal(a.sync.status().why, 'place'); assert.equal(server.files.get(head).text, was);
  server.fail = null; await settle(a, b); assert.equal(b.shown('PAPER001'), 76);
  // Gone between two files.
  let puts = 0; a.read('PAPER003', 0, 3); await a.ask('PDF00003', 'three'); await a.ask('PDF00002', 'four');
  server.fail = method => { if (method === 'PUT' && ++puts === 2) server.away.add(a); return undefined; };
  assert.equal(await a.run(), false); assert.equal(a.sync.status().why, 'folder');
  server.fail = null; server.away.clear(); await settle(a, b);
  assert.equal(b.shown('PAPER003'), 3); assert.deepEqual([await b.questions('PDF00003'), await b.questions('PDF00002')], [['three'], ['four']]);
});

test('what else lies in the folder is passed over: an app\'s second copy of a file, files of other names, one that was cut off', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 60); await settle(a, b);
  const head = server.files.get(RecordSync.headName(a.id)).text;
  for (const name of [`zotelier-${a.id} (1).json`, `zotelier-${a.id}.json.tmp`, 'desktop.ini', '.DS_Store', 'notes.txt', 'zotelier-computers.json', `zotelier-${'z'.repeat(13)}.json`]) server.put(name, head);
  server.put(RecordSync.headName('cutoffcutoff'), head.slice(0, 90));
  await settle(a, b);
  for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), 60); assert.equal(c.sync.status().others.n, 1); }
  assert.equal(server.files.get('notes.txt').text, head, 'and left as it is');
});

test('from the server to a folder, to another folder and back: everything goes along and nothing counts twice', async () => {
  const server = dav(), first = dav(), second = Object.assign(dav(), {folder: '/other/Papers'}), rest = {library: PAPERS, drives: [first, second]};
  const host = {setTimeout: () => 0, clearTimeout() {}}, a = await computer(server, {...rest, timers: host}).start(), b = await computer(server, {...rest, first: 5000, timers: host}).start();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); b.read('PAPER001', 1, 30); await b.ask('PDF00001', 'two'); await settle(a, b);
  const go = async (c, settings) => { Object.assign(c.settings, settings); c.sync.apply(); await tick(); };
  const same = async (seconds, questions) => { for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), seconds); assert.deepEqual(await c.questions('PDF00001'), questions); } };
  // One of them has moved: each goes on for itself, and shows what it has.
  await go(a, {syncPlace: 'folder', driveFolder: DRIVE}); a.read('PAPER001', 0, 5); await a.run(); assert.equal(server.head(a.id).rows['u-PAPER001'].s, 60);
  b.read('PAPER001', 1, 2); await b.run(); assert.equal(a.shown('PAPER001'), 95); assert.equal(b.shown('PAPER001'), 92);
  await go(b, {syncPlace: 'folder', driveFolder: DRIVE}); await settle(b, a); await same(97, ['one', 'two']);
  assert.equal(first.names().length, 4); assert.equal(server.names().length, 5, 'what is on the server stays there');
  await a.ask('PDF00001', 'three'); await b.drop('PDF00001', 'two'); await settle(a, b); await same(97, ['one', 'three']);
  for (const c of [a, b]) await go(c, {driveFolder: '/other/Papers'});
  a.read('PAPER001', 0, 3); await settle(a, b); await same(100, ['one', 'three']);
  // Back to the server, where the files of the first day still are.
  for (const c of [a, b]) await go(c, {syncPlace: 'webdav'});
  await settle(a, b); await same(100, ['one', 'three']);
  for (const c of [a, b]) { await c.restart(); } await settle(a, b); await same(100, ['one', 'three']);
  assert.equal(Object.keys(a.runtime.cache.sync.inherited).length, 0, 'no store is taken for a copy of another');
});

test('a place that is changed in the middle of a run ends it there and begins again in the new one', async () => {
  const server = dav(), first = dav(), host = timers(server, () => a.sync.status().working), a = await computer(server, {library: PAPERS, drives: [first], timers: host}).start();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); await a.ask('PDF00002', 'two');
  let once = true;
  server.fail = method => { if (method === 'PUT' && once) { once = false; Object.assign(a.settings, {syncPlace: 'folder', driveFolder: DRIVE}); a.sync.apply(); } return undefined; };
  await a.run(); await tick(); await host.pass(5000);
  assert.ok(server.names().length < 4 && first.names().length === 3, 'the rest is in the folder, and all of it: ' + first.names().join(' '));
  assert.equal(a.sync.status().why, ''); assert.equal(first.head(a.id).rows['u-PAPER001'].s, 60);
});

test('a data folder that was copied goes on in the folder under a name of its own', async () => {
  const {server, a} = await two();
  a.read('PAPER001', 0, 60); await a.run(); await a.stop();
  const c = await computer(server, {library: PAPERS, folder: true, first: 100, files: a.io.files}).start(); await a.start();
  assert.equal(c.id, a.id);
  a.read('PAPER001', 0, 5); c.read('PAPER001', 0, 7); await settle(a, c);
  assert.notEqual(c.id, a.id); for (const one of [a, c]) assert.equal(one.shown('PAPER001'), 72);
});

test('wherever a run over the folder is cut short, whenever Zotero falls over, and however often the data folder is copied, all end with the same and lose nothing', async () => {
  await Promise.all([1, 2].map(async seed => assert.deepEqual(await play(seed, {folder: true}), [], 'three computers, ' + seed)));
  await Promise.all([1, 2, 3].map(async seed => assert.deepEqual(await play(seed, {folder: true, computers: 1, most: 4}), [], 'copies of one, ' + seed)));
});
