import test from 'node:test';
import assert from 'node:assert/strict';
import {PAPERS, SECRETS, dav, computer, timers, settle, play, RecordSync, RM} from './record-server.mjs';

/* What goes between computers through the WebDAV server: made-up papers on made-up computers, and a server that follows
   Zotero's own rules for the folder (test/record-server.mjs). */
const MINUTE = 60000, DAY = 86400000;
async function two(options = {}) {
  const server = dav();
  const a = await computer(server, {library: PAPERS, first: 100, ...options, ...options.a}).start(), b = await computer(server, {library: PAPERS, first: 5000, ...options, ...options.b}).start();
  return {server, a, b};
}

test('two computers used in turn have the same reading time, and neither counts the other\'s twice', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 60.5); a.read('PAPER001', 3, 12.25); a.read('PAPER002', 1, 30, {pdf: 1});
  await a.run();
  server.pass(10 * MINUTE);
  await b.run();
  assert.equal(b.shown('PAPER001'), 72.75, 'what was read on the first is there on the second');
  b.read('PAPER001', 3, 7.75); b.read('PAPER003', 5, 40);
  await b.run(); await a.run();
  for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), 80.5); assert.equal(c.shown('PAPER002'), 30); assert.equal(c.shown('PAPER003'), 40); }
  const file = a.sync.row(a.Z.item('PAPER001')).f.PDF00001;
  assert.deepEqual(file, {p: {3: 7.75}, n: 20, i: 3, l: new Date(server.now).toISOString()}, 'page by page, and where the other left off');
  assert.equal(a.sync.row(a.Z.item('PAPER001')).l, new Date(server.now).toISOString(), 'and when');
  for (let i = 0; i < 4; i++) { await a.restart(); await b.restart(); await settle(a, b); }
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 80.5);
  assert.equal(a.runtime.cache.items['1:PAPER001'].seconds, 72.75, 'the store of each keeps its own');
  assert.equal(server.head(b.id).rows['u-PAPER001'].s, 7.75, 'and so does its file');
});

test('a run in which nothing changed sends nothing and reads nothing again', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'why?'); b.read('PAPER002', 0, 9);
  await settle(a, b);
  const from = server.asked.length, arrivals = a.arrivals;
  await a.run(); await b.run();
  assert.ok(server.since(from).length <= 6 && server.since(from).every(line => / 304$/.test(line)), server.since(from).join('\n'));
  assert.equal(a.arrivals, arrivals, 'and nothing is drawn again');
  // After a start the server's own word is read once, and nothing is sent for it.
  await a.restart(); const then = server.asked.length; await a.run();
  assert.ok(server.since(then).every(line => line.startsWith('GET')), server.since(then).join('\n'));
  // A server that names no versions is read each time, and still gets nothing.
  server.etags = false; await a.run(); const last = server.asked.length; await a.run();
  assert.ok(server.since(last).every(line => line.startsWith('GET')));
});

test('what was read goes up shortly after the reader has paused, and with a run every five minutes while reading goes on', async () => {
  const server = dav(), host = timers(server, () => a.sync.status().working), a = await computer(server, {library: PAPERS, timers: host}).start(), from = server.now;
  const sent = [], head = () => server.files.get(RecordSync.headName(a.id))?.at, read = async (page, times) => { for (let i = 0; i < times; i++) { a.read('PAPER001', page, 5); await host.pass(5000); } };
  const pass = async ms => { const end = server.now + ms; while (server.now < end) { await host.pass(1000); if (head() !== sent.at(-1)) sent.push(head()); } };
  await pass(30000); assert.deepEqual(sent.map(at => at - from), [25000], 'the first run, once Zotero has settled');
  // A minute of reading, and nobody at it for a while.
  await read(0, 12); await pass(4 * MINUTE);
  assert.equal(server.head(a.id).rows['u-PAPER001'].s, 60); assert.equal(sent.length, 2);
  assert.equal(sent[1] - from, 25000 + 2 * MINUTE, 'the last run was less than two minutes ago');
  const paused = server.now; await read(1, 12); await pass(4 * MINUTE);
  assert.equal(sent.length, 3); assert.equal(sent[2] - paused, 55000 + 20000, 'twenty seconds after the last of it');
  // Read without a pause for twelve minutes.
  const on = server.now; for (let i = 0; i < 144; i++) { await read(2, 1); if (head() !== sent.at(-1)) sent.push(head()); }
  const during = sent.slice(3).map(at => at - on); assert.ok(during.length >= 2 && during.length <= 3, String(during)); assert.ok(during.every((at, i) => i === 0 || at - during[i - 1] >= 5 * MINUTE - 5000));
  await pass(3 * MINUTE); assert.equal(server.head(a.id).rows['u-PAPER001'].s, 840);
  await a.stop(); const asked = server.asked.length; await host.pass(DAY); assert.equal(server.asked.length, asked, 'closed: nothing comes any more');
});

test('two computers used at the same time lose nothing: reading, questions, and each other in the list', async () => {
  for (let round = 0; round < 6; round++) {
    const {server, a, b} = await two();
    server.slow = true;
    a.read('PAPER001', 0, 10); b.read('PAPER001', 0, 20); b.read('PAPER002', 2, 5);
    await Promise.all([a.ask('PDF00001', 'from the first'), b.ask('PDF00001', 'from the second')]);
    await Promise.all([a.run(), b.run()]);
    a.read('PAPER001', 1, 1); b.read('PAPER001', 0, 2);
    await Promise.all([a.run(), b.run()]);
    await settle(a, b);
    for (const c of [a, b]) {
      assert.equal(c.shown('PAPER001'), 33); assert.equal(c.shown('PAPER002'), 5);
      assert.deepEqual(await c.questions('PDF00001'), ['from the first', 'from the second']);
    }
    assert.deepEqual(server.json(RecordSync.INDEX).computers.sort(), [a.id, b.id].sort());
  }
});

test('a question deleted on one computer goes on the other, which was away meanwhile and asked another', async () => {
  const {server, a, b} = await two();
  await a.ask('PDF00001', 'one'); server.pass(MINUTE); await a.ask('PDF00001', 'two'); server.pass(MINUTE);
  await settle(a, b);
  assert.deepEqual(await b.questions('PDF00001'), ['one', 'two']);
  await b.restart();
  server.pass(MINUTE); await a.drop('PDF00001', 'one'); await a.run();
  b.Z.offline = true;
  server.pass(MINUTE); await b.ask('PDF00001', 'three');
  assert.equal(await b.run(), false);
  assert.equal(b.sync.status().why, 'offline');
  b.Z.offline = false;
  await settle(b, a);
  for (const c of [a, b]) { assert.deepEqual(await c.questions('PDF00001'), ['two', 'three']); await c.restart(); assert.deepEqual(await c.questions('PDF00001'), ['two', 'three'], 'also after a start'); }
  // All of it deleted on the second goes on the first too.
  const session = await b.open('PDF00001'); session.data.chat.length = 0; await b.save(session); b.close(session);
  await settle(b, a);
  assert.deepEqual(await a.questions('PDF00001'), []);
  await settle(a, b);
  assert.deepEqual(await b.questions('PDF00001'), []);
});

test('a file that is late, missing or cut off changes nothing, and is asked for again', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); await settle(a, b);
  const head = RecordSync.headName(a.id), paper = RecordSync.paperName(a.id, 'u-PDF00001'), whole = server.files.get(head).text;
  // The head is cut off on its way.
  a.read('PAPER001', 0, 5);
  server.fail = (method, name) => method === 'PUT' && name === head ? 'cut' : undefined;
  await a.run(); server.fail = null;
  assert.ok(server.files.get(head).text.length < whole.length);
  await b.run(); assert.equal(b.shown('PAPER001'), 60, 'what was read of it before stands');
  await b.restart(); await b.run(); assert.equal(b.shown('PAPER001'), 60, 'also after a start');
  await a.run(); await b.run(); assert.equal(b.shown('PAPER001'), 65, 'the computer whose file it is sees it and sends it again');
  // The head says there is more of the paper than its file has yet.
  const before = server.files.get(paper);
  server.pass(MINUTE); await a.ask('PDF00001', 'two'); await a.run();
  const late = server.files.get(paper);
  for (const is of [before, null, {...late, text: late.text.slice(0, -40)}]) {
    if (is) server.files.set(paper, {...is, tag: '"x' + Math.random() + '"'}); else server.files.delete(paper);
    await b.run();
    assert.deepEqual(await b.questions('PDF00001'), ['one']);
  }
  const from = server.asked.length; await b.run();
  assert.equal(server.since(from).filter(line => line.includes('PDF00001')).length, 0, 'not at every run');
  server.files.set(paper, late); server.pass(DAY);
  await b.run();
  assert.deepEqual(await b.questions('PDF00001'), ['one', 'two']);
  // The list is broken, then gone: every computer puts back what it knows.
  for (const text of ['<html>not found</html>', null, '{"v":1,"computers":"none"}', JSON.stringify({v: 1, computers: [a.id]})]) {
    if (text === null) server.files.delete(RecordSync.INDEX); else server.put(RecordSync.INDEX, text);
    await b.run();
    assert.deepEqual(server.json(RecordSync.INDEX).computers.sort(), [a.id, b.id].sort());
  }
});

test('a run that is cut short goes on where it was, and a server that was emptied is filled again', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 60);
  await a.ask('PDF00001', 'one'); await a.ask('PDF00002', 'two'); await a.ask('PDF00003', 'three');
  let puts = 0;
  for (const status of [503, 'lost']) for (let at = 1; at <= 5; at++) {
    puts = 0; server.fail = method => method === 'PUT' && ++puts >= at ? status : undefined;
    a.read('PAPER001', 0, 1);
    await a.run();
  }
  server.fail = null;
  assert.equal(a.runtime.cache.sync.inherited && Object.keys(a.runtime.cache.sync.inherited).length, 0, 'it knows its own file again, whichever arrived');
  await settle(a, b);
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 70);
  assert.deepEqual(await b.questions('PDF00003'), ['three']);
  b.read('PAPER001', 4, 30); await b.ask('PDF00003', 'four'); await settle(b, a);
  server.files.clear();
  await settle(a, b);
  const c = await computer(server, {library: PAPERS, first: 9000}).start();
  await settle(c, a, b);
  for (const one of [a, b, c]) { assert.equal(one.shown('PAPER001'), 100); assert.deepEqual(await one.questions('PDF00003'), ['three', 'four']); assert.deepEqual(await one.questions('PDF00002'), ['two']); }
});

test('one file the server refuses does not keep the others back', async () => {
  const {server, a, b} = await two();
  for (const pdf of ['PDF00001', 'PDF00002', 'PDF00003']) await a.ask(pdf, 'about ' + pdf);
  server.fail = (method, name) => method === 'PUT' && name.endsWith('u-PDF00001.json') ? 413 : undefined;
  assert.equal(await a.run(), false);
  assert.deepEqual([a.sync.status().why, a.sync.status().left], ['', 1]);
  await b.run();
  assert.deepEqual(await b.questions('PDF00003'), ['about PDF00003']);
  assert.deepEqual(await b.questions('PDF00001'), []);
  server.fail = null;
  await settle(a, b);
  assert.deepEqual(await b.questions('PDF00001'), ['about PDF00001']);
  // One that cannot be read does not keep the rest from being sent.
  await b.ask('PDF00002', 'more'); server.pass(MINUTE); await a.ask('PDF00001', 'again'); await b.run();
  server.fail = (method, name) => method === 'GET' && name === RecordSync.paperName(b.id, 'u-PDF00002') ? 500 : undefined;
  await a.run(); server.fail = null;
  assert.equal(a.sync.status().left, 1);
  await b.run();
  assert.deepEqual(await b.questions('PDF00001'), ['about PDF00001', 'again']);
});

test('a data folder copied to another computer, or back from an earlier day, counts once and goes on under a name of its own', async () => {
  const {server, a} = await two();
  a.read('PAPER001', 0, 100.123); a.read('PAPER002', 1, 33.5); await a.ask('PDF00001', 'one');
  await settle(a);
  a.read('PAPER003', 0, 3); await a.stop();
  const earlier = {...a.io.files.get('/data/style-custom.json')};
  // The folder is copied; both computers read on, on the same page too.
  const copy = await computer(server, {library: PAPERS, first: 100, files: a.io.files}).start(), id = a.id;
  await a.start();
  assert.equal(copy.id, id);
  server.pass(MINUTE);
  a.read('PAPER001', 0, 10); copy.read('PAPER001', 0, 20); copy.read('PAPER001', 7, 5); await a.ask('PDF00001', 'two'); await copy.ask('PDF00002', 'three');
  await settle(a, copy);
  assert.notEqual(a.id, copy.id);
  for (const c of [a, copy]) {
    assert.equal(c.shown('PAPER001'), 135.123); assert.equal(c.shown('PAPER002'), 33.5);
    assert.deepEqual(await c.questions('PDF00001'), ['one', 'two']); assert.deepEqual(await c.questions('PDF00002'), ['three']);
  }
  // The store of the first falls back to an earlier day; what was read since is on the server.
  await a.stop(); a.io.files.set('/data/style-custom.json', earlier); await a.start();
  assert.equal(a.runtime.cache.items['1:PAPER001'].seconds, 100.123);
  a.read('PAPER001', 0, 1);
  await settle(a, copy);
  for (const c of [a, copy]) { assert.equal(c.shown('PAPER001'), 136.123); assert.equal(c.shown('PAPER002'), 33.5); }
  // And it is lost altogether: nothing of it is missing.
  await a.stop(); a.io.files.delete('/data/style-custom.json'); await a.start();
  await settle(a, copy);
  for (const c of [a, copy]) { assert.equal(c.shown('PAPER001'), 136.123); assert.equal(c.shown('PAPER002'), 33.5); assert.equal(c.shown('PAPER003'), 3); }
});

test('a copy of the store made while Zotero was open, and brought back later, gives up the name and nothing that was sent since', async () => {
  // As the plugin itself does with its file of the day before when the one in use is damaged: Zotero was not started in between.
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 20.5); await a.ask('PDF00001', 'one'); await settle(a, b);
  await a.runtime.flush(); const copy = {...a.io.files.get('/data/style-custom.json')}, id = a.id;
  a.read('PAPER001', 0, 9); a.read('PAPER002', 3, 15.25); await a.ask('PDF00001', 'two'); await settle(a, b);
  await a.stop(); a.io.files.set('/data/style-custom.json', copy); await a.start();
  a.read('PAPER001', 1, 4);
  await settle(a, b);
  assert.notEqual(a.id, id);
  for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), 33.5); assert.equal(c.shown('PAPER002'), 15.25); assert.deepEqual(await c.questions('PDF00001'), ['one', 'two']); }
});

test('what was read while this was off, before the folder was copied or after, counts once', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 20.5); await settle(a, b);
  const turn = (c, on) => { c.settings.syncRecords = on; c.sync.apply(); };
  turn(a, false); a.read('PAPER001', 1, 11);
  // Zotero is started a few times while it is off; the folder is copied in between.
  await a.restart(); a.read('PAPER001', 2, 12); await a.stop();
  const copy = await computer(server, {library: PAPERS, first: 100, on: false, files: a.io.files}).start();
  await a.start(); a.read('PAPER001', 3, 13); await a.restart();
  copy.read('PAPER001', 3, 14); await copy.restart(); copy.read('PAPER001', 2, 15);
  turn(a, true); turn(copy, true);
  await settle(a, copy, b);
  for (const c of [a, copy, b]) assert.equal(c.shown('PAPER001'), 85.5);
});

test('a copied folder that was used for months before this was turned on there counts to the second, and is no burden to the store', async () => {
  const server = dav(), a = await computer(server, {library: PAPERS}).start();
  a.read('PAPER001', 1, 100.5); await settle(a); await a.restart(); await settle(a); await a.stop();
  const b = await computer(server, {library: PAPERS, files: a.io.files, on: false}).start(), pages = Array.from({length: 2000}, (_, page) => page); await a.start();
  for (let i = 0; i < 150; i++) for (const c of [b, a]) { server.pass(3600000); c.read('PAPER001', 1, 10); await c.restart(); if (c === a && i % 20 === 0) await a.run(); }
  b.settings.syncRecords = true; b.sync.apply(); await settle(b, a);
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 3100.5);
  // A long book, looked through at every start.
  const before = JSON.stringify(b.runtime.cache.sync).length;
  for (let i = 0; i < 30; i++) { for (const page of i ? [i] : pages) b.read('PAPER003', page, 1.25, {pages: 2000}); await b.restart(); }
  const {starts} = b.runtime.cache.sync; assert.ok(JSON.stringify(starts).length < 500000 && before < 100000, before + ' ' + JSON.stringify(starts).length);
  assert.ok(starts.length > 150 && starts.at(-2).was && !starts[0].was); await settle(b, a); for (const c of [a, b]) assert.equal(c.shown('PAPER003'), 2000 * 1.25 + 29 * 1.25);
});

test('a PDF deleted on one of two computers with one history, or a group left there, makes nothing count twice', async () => {
  const library = [...PAPERS, {library: 44, key: 'GROUP001', pdfs: ['GPDF0001']}], groups = {44: 7}, server = dav();
  const a = await computer(server, {library, groups, first: 100}).start();
  a.read('PAPER001', 0, 20.5); a.read('PAPER001', 1, 10.25); a.read('GROUP001', 2, 30.5, {of: 44}); await settle(a); await a.stop();
  const b = await computer(server, {library, groups, first: 100, files: a.io.files}).start(); await a.start();
  const away = b.Z.item('PDF00001'); b.Z.items.delete(away.id); b.Z.item('PAPER001').pdfs = [];
  b.read('PAPER001', 0, 5); a.read('PAPER001', 0, 7); b.read('GROUP001', 2, 4, {of: 44});
  await settle(b, a); b.Z.leave(44); await settle(b, a);
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 42.75);
  assert.equal(a.shown('GROUP001', 44), 34.5);
});

test('a folder copied before this was turned on is counted once', async () => {
  const server = dav(), a = await computer(server, {library: PAPERS, on: false}).start();
  a.read('PAPER001', 0, 100.123); a.read('PAPER001', 1, 51.257); a.read('PAPER002', 1, 33.503); await a.ask('PDF00001', 'one'); await a.stop();
  const b = await computer(server, {library: PAPERS, files: a.io.files}).start();
  await a.start(); a.settings.syncRecords = true; a.sync.apply();
  a.read('PAPER001', 2, 5); b.read('PAPER001', 3, 6);
  await settle(a, b);
  for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), 162.38); assert.equal(c.shown('PAPER002'), 33.503); assert.deepEqual(await c.questions('PDF00001'), ['one']); }
});

test('turned off, there is no request, no file and nothing new in the store; turned off again, the figures are its own', async () => {
  const server = dav(), a = await computer(server, {library: PAPERS, on: false}).start();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one');
  a.sync.read(); assert.equal(a.sync.rest('1:PAPER002', {seconds: 5}), null);
  assert.equal(await a.run(), false);
  await a.stop();
  assert.equal(server.asked.length, 0);
  assert.deepEqual([...a.io.files.keys()].sort(), ['/data/style-custom-reader/1-PDF00001.state.json', '/data/style-custom.json']);
  assert.ok(!('sync' in JSON.parse(a.io.files.get('/data/style-custom.json').text)));
  assert.ok(!('sync' in a.saved('PDF00001')));
  const b = await computer(server, {library: PAPERS}).start(); b.read('PAPER001', 1, 40); await b.run();
  await a.start(); a.settings.syncRecords = true; a.sync.apply();
  await settle(a, b); assert.equal(a.shown('PAPER001'), 100);
  const from = server.asked.length;
  a.settings.syncRecords = false; a.sync.apply(); await new Promise(done => setTimeout(done, 5));
  assert.equal(a.shown('PAPER001'), 60);
  a.read('PAPER001', 2, 1); await a.ask('PDF00001', 'two'); assert.equal(await a.run(), false);
  assert.equal(server.asked.length, from);
  assert.equal(b.shown('PAPER001'), 100, 'what was sent stays for the others');
  // On again: what was made meanwhile goes up, and nothing of it is taken for deleted or read twice.
  a.settings.syncRecords = true; a.sync.apply(); await settle(a, b);
  for (const c of [a, b]) { assert.equal(c.shown('PAPER001'), 101); assert.deepEqual(await c.questions('PDF00001'), ['one', 'two']); }
});

test('what was changed while this was off is not made later again and again by being looked at', async () => {
  const {server, a, b} = await two();
  const write = async (c, text) => { const session = await c.open('PDF00001'); session.data.quiz = {at: server.now, questions: [{q: text}]}; await c.save(session); c.close(session); };
  const quiz = async c => { const session = await c.open('PDF00001'); c.close(session); return session.data.quiz.questions[0].q; };
  await write(a, 'first'); await settle(a, b);
  a.settings.syncRecords = false; a.sync.apply(); server.pass(MINUTE); await write(a, 'second');
  a.settings.syncRecords = true; a.sync.apply(); server.pass(MINUTE); await settle(a, b);
  assert.equal(await quiz(b), 'second');
  server.pass(MINUTE); await write(b, 'third'); await b.run();
  // The first has not opened the paper since: its run looks at the old file once more, later than the second wrote.
  server.pass(MINUTE); await a.run(); await b.run();
  assert.equal(await quiz(b), 'third'); assert.equal(await quiz(a), 'third');
  await settle(a, b); assert.equal(await quiz(b), 'third');
});

test('Zotero\'s clearing of the folder passes over these files, which stand beside its own', async () => {
  const {server, a, b} = await two();
  server.put('PDF00001.zip', 'zip'); server.put('PDF00001.prop', '<properties/>'); server.put('GONE0001.zip', 'zip'); server.put('lastsync.txt', '');
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); await settle(a, b);
  const ours = server.names().filter(name => name.startsWith('zotelier-'));
  assert.equal(ours.length, 4, ours.join(' '));
  for (const name of ours) { assert.match(name, /^zotelier-(?:computers|[a-z0-9]{12}(?:-u-PDF00001)?)\.json$/); assert.doesNotMatch(name, /[/\\]|\.(?:zip|prop)$/); }
  server.pass(30 * DAY);
  assert.deepEqual(server.purge({has: key => !!a.Z.item(key)}).sort(), ['GONE0001.zip', 'lastsync.txt']);
  assert.deepEqual(server.names().filter(name => name.startsWith('zotelier-')), ours);
  assert.ok(server.files.has('PDF00001.zip'));
  await settle(a, b); assert.equal(b.shown('PAPER001'), 60);
});

test('no login, address, computer or record goes where it should not', async () => {
  const {server, a, b} = await two();
  a.Z.debug('— start —');
  const words = ['What does the made-up enzyme do?', 'It cuts made-up DNA'];
  await a.ask('PDF00001', ...words); a.read('PAPER001', 0, 60); await settle(a, b);
  server.fail = method => method === 'PUT' ? 500 : undefined; a.read('PAPER001', 0, 60); await a.run(); server.fail = null;
  a.Z.controller.error = Object.assign(new Error(`WebDAV verification error at https://${SECRETS[0]}@${SECRETS[3]}/`), {error: 'NO_PASSWORD'}); await a.run();
  // What Zotero writes of a request itself names its address; the plugin's own lines never do, and no line has the text.
  const mine = a.Z.logged.filter(line => line.startsWith('Zotelier:'));
  assert.ok(mine.length >= 2);
  for (const line of mine) for (const secret of SECRETS) assert.ok(!line.includes(secret), line);
  for (const line of a.Z.logged) { for (const text of words) assert.ok(!line.includes(text), line); assert.ok(!line.includes(SECRETS[1]) && !line.includes(SECRETS[2]), line); }
  for (const [name, {text}] of server.files) for (const secret of SECRETS) assert.ok(!name.includes(secret) && !text.includes(secret), name);
  for (const [path, {text}] of a.io.files) for (const secret of SECRETS) assert.ok(!path.includes(secret) && !text.includes(secret), path);
  assert.ok(!JSON.stringify(a.sync.status()).includes(SECRETS[0]));
});

test('why nothing was sent is said in a word', async () => {
  const why = async (change, want, code = 0) => {
    const server = dav(), c = await computer(server, {library: PAPERS}).start();
    c.read('PAPER001', 0, 5); change(c, server);
    assert.equal(await c.run(), false);
    assert.deepEqual([c.sync.status().why, c.sync.status().code], [want, code]);
    return {c, server};
  };
  await why(c => { c.Z.mode = 'zfs'; }, 'mode'); await why(c => { c.Z.signedIn = false; }, 'mode');
  await why(c => { c.Z.controller.verified = false; }, 'account');
  for (const error of ['NO_URL', 'NO_USERNAME', 'NO_PASSWORD', 'INVALID_URL']) await why(c => { c.Z.controller.error = Object.assign(new Error('x'), {error}); }, 'account');
  await why(c => { c.Z.controller.error = Object.assign(new Error('x'), {status: 401}); }, 'login', 401);
  // Zotero itself says only that the server could not be used.
  const unsaid = c => { c.Z.controller.error = new Error('An error occurred.'); };
  await why((c, server) => { unsaid(c); server.fail = () => 403; }, 'login', 403); await why((c, server) => { unsaid(c); server.fail = () => 500; }, 'server', 500);
  await why(c => { c.Z.offline = true; }, 'offline');
  await why((c, server) => { server.fail = () => 503; }, 'server', 503);
  const {c, server} = await why((c, server) => { server.fail = method => method === 'PUT' ? 507 : undefined; }, 'full', 507);
  server.fail = null;
  assert.equal(await c.run(), true); assert.equal(c.sync.status().why, '');
  await why(c => { c.runtime.flush = async () => { throw new Error('disk'); }; }, 'disk');
});

test('a group has another number on every computer, and what was read in one that was left still counts', async () => {
  const library = [...PAPERS, {library: 77, key: 'GROUP001', pdfs: ['GPDF0001']}];
  const {server, a, b} = await two({library, a: {groups: {77: 4}}, b: {groups: {12: 4, 77: 9}}});
  a.read('GROUP001', 0, 30, {of: 77}); b.read('GROUP001', 1, 12, {of: 77}); await a.ask('GPDF0001', 'in a group', undefined, {of: 77});
  a.runtime.cache.items['99:FEED0001'] = {seconds: 8};
  await settle(a, b);
  for (const c of [a, b]) { assert.equal(c.shown('GROUP001', 77), 42); assert.deepEqual(await c.questions('GPDF0001', {of: 77}), ['in a group']); }
  assert.deepEqual(Object.keys(server.head(a.id).rows), ['g77-GROUP001'], 'a feed is nobody\'s library');
  a.Z.leave(77); await a.restart(); a.read('PAPER001', 0, 1);
  // The store lets go of it some time later.
  assert.equal(a.sync.rest('4:GROUP001', a.runtime.cache.items['4:GROUP001']), null); delete a.runtime.cache.items['4:GROUP001'];
  await settle(a, b);
  assert.equal(b.shown('GROUP001', 77), 42); assert.deepEqual(await b.questions('GPDF0001', {of: 77}), ['in a group']);
});

test('what was read in a group that was left is not taken for another group\'s that has its number here now', async () => {
  const library = [...PAPERS, {library: 77, key: 'GROUP001', pdfs: ['GPDF0001']}];
  const {server, a, b} = await two({library, a: {groups: {77: 4}}, b: {groups: {77: 9}}});
  a.read('GROUP001', 0, 3000, {of: 77}); b.read('GROUP001', 1, 12, {of: 77}); await a.ask('GPDF0001', 'in a group', undefined, {of: 77}); await settle(a, b);
  a.Z.leave(77); a.Z.join(88, 4); a.Z.add({library: 88, key: 'OTHER001', pdfs: ['OPDF0001']});
  // Zotero was closed in between, or not; and what was kept of the files was lost, so that all of them are looked at again.
  a.read('OTHER001', 0, 5, {of: 88}); await a.run(); a.io.files.delete('/data/style-custom-sync/local.json'); await a.restart(); a.read('PAPER001', 0, 1); await settle(a, b);
  assert.deepEqual(Object.entries(server.head(a.id).rows).map(([ref, {s}]) => [ref, s]).sort(), [['g77-GROUP001', 3000], ['g88-OTHER001', 5], ['u-PAPER001', 1]]);
  assert.equal(b.shown('GROUP001', 77), 3012); assert.equal(a.runtime.cache.items['4:GROUP001'], undefined); assert.equal(a.runtime.cache.items['4:OTHER001'].seconds, 5);
  assert.equal(server.names().some(name => /g88-GPDF0001/.test(name)), false); assert.deepEqual(await b.questions('GPDF0001', {of: 77}), ['in a group']);
});

test('a preprint that was merged into its published paper brings along what every computer read of it', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 40.5); a.read('PAPER002', 0, 10.25); b.read('PAPER001', 2, 7); b.read('PAPER002', 1, 3);
  await settle(a, b);
  // Merged in Zotero on the first: the row moves there, and the sync of the library brings the merger to the second.
  for (const c of [a, b]) { c.Z.item('PAPER001').deleted = true; c.Z.item('PAPER002').replaces.push('http://zotero.org/users/7654321/items/PAPER001'); }
  const items = a.runtime.cache.items;
  items['1:PAPER002'].seconds += items['1:PAPER001'].seconds;
  for (const [id, bucket] of Object.entries(items['1:PAPER001'].readingAttachments)) items['1:PAPER002'].readingAttachments[id] = bucket;
  delete items['1:PAPER001'];
  await settle(a, b);
  for (const c of [a, b]) assert.equal(c.shown('PAPER002'), 60.75);
  // The second lets go of its row of the paper that is gone, but for what was read of it.
  const row = b.runtime.cache.items['1:PAPER001']; assert.equal(b.sync.rest('1:PAPER001', row), row); assert.equal(b.sync.rest('1:PAPER003', {remark: 'A memo.'}), null);
  assert.deepEqual(b.sync.rest('1:PAPER001', {...row, remark: 'A memo.'}), row);
  await settle(a, b);
  for (const c of [a, b]) assert.equal(c.shown('PAPER002'), 60.75);
  void server;
});

test('the older plugin\'s history, which both computers have from the same notes, is counted once', async () => {
  const {a, b} = await two({legacy: {PAPER001: {readingTime: {page: 9, data: {0: 50, 1: 25}}}}});
  for (const c of [a, b]) {
    const id = c.Z.item('PDF00001').id;
    c.runtime.cache.items['1:PAPER001'] = {seconds: 75, legacyReadingKey: 'old', readingAttachmentID: id, readingAttachments: {[id]: {pageTimes: {0: 50, 1: 25}, totalPages: 9}}};
  }
  a.read('PAPER001', 0, 5); b.read('PAPER001', 4, 10);
  await settle(a, b);
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 90);
});

test('a paper that is open gets what another computer made of it, and its own work goes up when it is left alone', async () => {
  const {server, a, b} = await two();
  await a.ask('PDF00001', 'one'); await settle(a, b);
  server.pass(5 * MINUTE);
  const open = await b.open('PDF00001');
  assert.equal(b.sync.complete(open.name), false, 'the server was not asked since it was opened');
  await a.ask('PDF00001', 'two'); await a.ask('PDF00002', 'other'); await a.run();
  b.told.length = 0;
  await b.run();
  assert.deepEqual(b.told[0], ['1-PDF00001'], 'the open one first');
  assert.equal(b.sync.complete(open.name), true);
  const took = await b.takeIn(open);
  assert.ok(took.changed && took.drawn.has('chat'));
  assert.deepEqual(open.data.chat.filter(message => message.role === 'user').map(message => message.content), ['one', 'two']);
  // Turned off, before its files were read or after: nothing comes into it, and nothing is waited for.
  await a.ask('PDF00001', 'three'); await settle(a, b);
  const come = await b.sync.papers(open.name), kept = JSON.stringify(open.data);
  b.settings.syncRecords = false; b.sync.apply();
  for (const one of [come, await b.sync.papers(open.name)]) { one.stamp(open.data); assert.equal(one.takeIn(open.data).changed, false); assert.equal(JSON.stringify(open.data), kept); }
  assert.equal(b.sync.complete(open.name), true);
  b.close(open);
});

test('what is deleted while this is off is deleted on the other computer too when it is on again, and nothing that is new there goes', async () => {
  const {server, a, b} = await two();
  for (const text of ['one', 'two', 'three']) await a.ask('PDF00001', text);
  await settle(a, b); assert.deepEqual(await b.questions('PDF00001'), ['one', 'two', 'three']);
  b.settings.syncRecords = false; b.sync.apply();
  const from = server.asked.length;
  await b.drop('PDF00001', 'two'); await b.restart(); await b.drop('PDF00001', 'three'); await b.ask('PDF00001', 'mine'); await a.ask('PDF00001', 'four'); await a.run();
  assert.deepEqual(await b.questions('PDF00001'), ['one', 'mine']); assert.deepEqual(server.since(from).filter(line => line.startsWith('PUT') && line.includes(b.id)), []);
  b.settings.syncRecords = true; b.sync.apply(); await settle(b, a);
  for (const c of [a, b]) assert.deepEqual((await c.questions('PDF00001')).sort(), ['four', 'mine', 'one']);
  // A computer that was never one of several keeps no record of any of it.
  const alone = await computer(server, {library: PAPERS, on: false}).start(); await alone.ask('PDF00001', 'x'); await alone.drop('PDF00001', 'x');
  assert.equal('sync' in alone.saved('PDF00001'), false); assert.equal(await alone.sync.papers('1-PDF00001'), null);
});

test('of a paper with more in it than one file holds, all but the translations goes', async () => {
  const {server, a, b} = await two(), open = await a.open('PDF00001');
  for (let i = 0; i < 15; i++) open.data.tr['ai|ko|' + i] = 'x'.repeat(1e6);
  open.data.note = {text: 'a note', at: server.now}; await a.save(open); a.close(open); await settle(a, b);
  const there = await b.open('PDF00001'); assert.equal(there.data.note.text, 'a note'); assert.deepEqual(there.data.tr, {}); b.close(there);
  assert.ok(server.files.get(RecordSync.paperName(a.id, 'u-PDF00001')).text.length < 1e5);
  // What is there is none the worse for it, and nothing is sent again for that.
  assert.equal(Object.keys((await a.open('PDF00001')).data.tr).length, 15); const from = server.asked.length; await a.run(); assert.deepEqual(server.since(from).filter(line => line.startsWith('PUT')), []);
});

test('a server that asks to be left alone is left alone until the next run, and a run ends where this is turned off', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 5); await settle(a, b);
  a.read('PAPER001', 0, 5); server.fail = () => 503; server.later = '600'; const from = server.asked.length;
  assert.equal(await a.run(), false); assert.deepEqual([a.sync.status().why, a.sync.status().code], ['server', 503]); assert.equal(server.asked.length, from + 1);
  server.fail = null; server.later = null; assert.equal(await a.run(), true); await b.run(); assert.equal(b.shown('PAPER001'), 10);
  // Zotero's own login, and any other request, can take as long as it likes: once this is off nobody waits for it.
  for (const [what, hang] of [['the login', c => { c.Z.controller.cacheCredentials = () => new Promise(() => {}); }], ['a request', (c, held) => { c.Z.HTTP.request = async () => { held.asked = true; return new Promise(() => {}); }; }]]) {
    const c = await computer(server, {library: PAPERS}).start(), held = {}, {cacheCredentials} = c.Z.controller, {request} = c.Z.HTTP; hang(c, held);
    const run = c.run(); for (let i = 0; i < 5; i++) await new Promise(done => setImmediate(done));
    c.settings.syncRecords = false; c.sync.apply(); assert.equal(await run, false, what); assert.deepEqual([c.sync.status().working, c.sync.status().why], [false, '']);
    Object.assign(c.Z.controller, {cacheCredentials}); c.Z.HTTP.request = request; c.settings.syncRecords = true; c.sync.apply(); assert.equal(await c.run(), true, what); await c.stop();
  }
});

test('an old copy of a file, or the whole folder from an earlier day, makes nothing count twice and nothing less', async () => {
  for (const how of ['one file, for one run', 'the folder, the copy first', 'the folder, the first computer first', 'what was kept here']) for (const sent of [true, false]) {
    const server = dav(), a = await computer(server, {library: PAPERS, first: 100}).start(); a.read('PAPER001', 0, 10.5); await a.run();
    const day = new Map([...server.files].map(([name, {text}]) => [name, text])), name = RecordSync.headName(a.id);
    // Read for a long time the day after, and the data folder is copied: the copy has the name, and the first one takes another.
    server.pass(DAY); await a.restart(); a.read('PAPER001', 0, 1000); if (sent) await a.run(); await a.stop();
    const b = await computer(server, {library: PAPERS, first: 100, files: a.io.files}).start(); b.read('PAPER003', 0, 5); await b.run(); await a.start(); a.read('PAPER002', 0, 7);
    if (how.startsWith('what')) {
      // Zotero falls over, or is closed, just as the first one has taken its new name.
      const old = a.id, {flush} = a.runtime, done = new Promise(reached => { a.runtime.flush = async function () { await flush.call(this); if (this.cache.sync.id !== old) { a.runtime.flush = () => new Promise(() => {}); reached(); } }; });
      a.run(); await done; a.sync.stop(); await a.start(); assert.notEqual(a.id, old);
    }
    await settle(a, b);
    if (how.startsWith('one')) { const now = server.files.get(name).text; server.put(name, day.get(name)); await a.run(); assert.equal(a.shown('PAPER001'), 1010.5); server.put(name, now); }
    if (how.startsWith('the')) { server.files.clear(); for (const [file, text] of day) server.put(file, text); for (const c of how.endsWith('copy first') ? [b, a, b] : [a, b, a]) await c.run(); }
    await settle(b, a); await a.restart(); await b.restart(); server.pass(DAY); await settle(a, b);
    const fresh = await computer(server, {library: PAPERS, first: 9000}).start(); await settle(fresh);
    for (const c of [a, b, fresh]) assert.deepEqual(['PAPER001', 'PAPER002', 'PAPER003'].map(key => c.shown(key)), [1010.5, 7, 5], how + (sent ? ', sent before' : ', not sent before'));
  }
});

test('a file that does not come, or a server out of reach, is not waited for', async () => {
  const {server, a, b} = await two();
  await a.ask('PDF00001', 'one'); await a.run();
  const open = await b.open('PDF00001');
  server.fail = (method, name) => method === 'GET' && name.endsWith('PDF00001.json') ? 404 : undefined;
  await b.run();
  assert.equal(b.sync.complete(open.name), true, 'asked for, and not there yet');
  server.fail = null; b.Z.offline = true;
  server.pass(5 * MINUTE);
  const later = await b.open('PDF00002');
  assert.equal(b.sync.complete(later.name), false);
  await b.run();
  assert.equal(b.sync.complete(later.name), true);
});

test('a lost file of the reader comes back, also when what was kept here of the server is lost with it', async () => {
  const {a, b} = await two();
  await a.ask('PDF00001', 'one'); await settle(a, b);
  a.io.files.delete(a.fileOf('PDF00001'));
  await settle(a, b);
  assert.deepEqual(await b.questions('PDF00001'), ['one'], 'nothing is taken for deleted');
  assert.deepEqual(await a.questions('PDF00001'), ['one']);
  await a.stop();
  for (const path of [...a.io.files.keys()]) if (path.includes('style-custom-sync') || path === a.fileOf('PDF00001')) a.io.files.delete(path);
  await a.start(); await settle(a, b);
  assert.deepEqual(await a.questions('PDF00001'), ['one']); assert.deepEqual(await b.questions('PDF00001'), ['one']);
});

test('wherever a run is cut short, whenever Zotero falls over, and however often the data folder is copied, all computers end with the same and lose nothing', async () => {
  await Promise.all([1, 2, 3].map(async seed => assert.deepEqual(await play(seed), [], 'three computers, ' + seed)));
  await Promise.all([1, 2, 3, 4].map(async seed => assert.deepEqual(await play(seed, {computers: 1, most: 4}), [], 'copies of one, ' + seed)));
});

test('an upload that was cut off although the server said it had it is sent again when another computer has said so', async () => {
  const {server, a, b} = await two();
  await a.ask('PDF00001', 'one'); await settle(a, b);
  const paper = RecordSync.paperName(a.id, 'u-PDF00001');
  server.pass(MINUTE); await a.ask('PDF00001', 'two');
  server.fail = (method, name) => method === 'PUT' && name === paper ? 'cut' : undefined; await a.run(); server.fail = null;
  await b.run(); assert.deepEqual(server.head(b.id).lacks, {}, 'it may be on its way');
  server.pass(20 * MINUTE); await b.run(); assert.deepEqual(server.head(b.id).lacks, {[paper]: server.head(a.id).ai['u-PDF00001']});
  const from = server.asked.length; await a.run(); await a.run();
  assert.equal(server.since(from).filter(line => line === 'PUT ' + paper).length, 1, 'once, and not at every run');
  server.pass(DAY); await b.run();
  assert.deepEqual(await b.questions('PDF00001'), ['one', 'two']); assert.deepEqual(server.head(b.id).lacks, {});
});

test('a server that is emptied after a data folder was copied has everything again, also for a computer that comes new', async () => {
  const {server, a} = await two();
  a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'one'); await settle(a); await a.stop();
  const copy = await computer(server, {library: PAPERS, first: 100, files: a.io.files}).start(); await a.start();
  server.pass(MINUTE); copy.read('PAPER001', 1, 7); await copy.ask('PDF00001', 'two'); await settle(a, copy);
  server.files.clear(); await settle(copy, a);
  const c = await computer(server, {library: PAPERS, first: 9000}).start(); await settle(c);
  assert.equal(c.shown('PAPER001'), 67); assert.deepEqual(await c.questions('PDF00001'), ['one', 'two']);
});

test('closing Zotero waits a moment at most for a login that nobody answers, and nothing is sent when it is answered later', async () => {
  const {server, a} = await two(), waits = [];
  a.read('PAPER001', 0, 60);
  let answer; a.Z.controller.cacheCredentials = () => new Promise(done => { answer = done; });
  a.runtime.clock = {setTimeout: (work, ms) => { waits.push(ms); setTimeout(work, 1); return 1; }, clearTimeout() {}};
  const turned = a.run(); while (!answer) await new Promise(done => setImmediate(done));
  await a.stop(); assert.deepEqual(waits, [1500]);
  answer(); assert.equal(await turned, false); assert.deepEqual(server.asked, []);
  // And where there is no clock any more it waits for nothing.
  const {a: b} = await two(); let other; b.Z.controller.cacheCredentials = () => new Promise(done => { other = done; });
  b.run(); while (!other) await new Promise(done => setImmediate(done));
  await b.stop();
});

test('a name that is another copy\'s from the day the server was emptied does not make one history count twice', async () => {
  const {server, a} = await two();
  a.read('PAPER001', 0, 100); await settle(a); await a.stop();
  // The folder goes to a second computer, and from there, with what was read on it and before it has a name of its own, to a third.
  const b = await computer(server, {library: PAPERS, first: 100, files: a.io.files}).start(); await a.start(); a.read('PAPER001', 0, 1); await a.run();
  b.read('PAPER001', 1, 10); b.read('PAPER002', 0, 7); await b.stop();
  const c = await computer(server, {library: PAPERS, first: 100, files: b.io.files}).start(); await b.start();
  await settle(b); assert.notEqual(b.id, a.id); assert.equal(c.id, a.id);
  server.files.clear(); await c.run();
  const d = await computer(server, {library: PAPERS, first: 9000}).start(); await b.run(); await d.run();
  assert.equal(d.shown('PAPER001'), 110, 'the first has not been back yet'); assert.equal(d.shown('PAPER002'), 7);
  c.read('PAPER001', 3, 2);
  await settle(a, b, c, d); assert.equal(new Set([a.id, b.id, c.id, d.id]).size, 4);
  for (const one of [a, b, c, d]) { assert.equal(one.shown('PAPER001'), 113); assert.equal(one.shown('PAPER002'), 7); }
});

test('a computer that is started many times and reads nothing keeps its name, and sends next to nothing', async () => {
  const {server, a, b} = await two();
  a.read('PAPER001', 0, 60); b.read('PAPER001', 1, 5); await settle(a, b);
  const ids = [a.id, b.id], from = server.asked.length;
  for (let i = 0; i < 2.5 * RM.MARKS; i++) { await a.restart(); await a.run(); if (i % 40 === 8) await b.run(); }
  assert.deepEqual([a.id, b.id], ids); assert.ok(server.head(a.id).starts.includes(server.head(b.id).compared[a.id]), 'the other knows it by a mark it still has');
  assert.ok(server.since(from).filter(line => line.startsWith('PUT')).length <= 10, server.since(from).filter(line => line.startsWith('PUT')).join());
  for (const c of [a, b]) assert.equal(c.shown('PAPER001'), 65);
});

test('computers that had their history off one copy have it off the other, or off each other, when that one has the name from then on', async () => {
  for (const order of ['bacd', 'bcda', 'bdca', 'bdac']) {
    const {server, a} = await two(), copy = async from => { await from.stop(); const to = await computer(server, {library: PAPERS, first: 100, files: from.io.files}).start(); await from.start(); return to; };
    a.read('PAPER001', 0, 100); await settle(a);
    const b = await copy(a); // not in touch for a while
    a.read('PAPER001', 1, 13); await a.run();
    const c = await copy(a); a.read('PAPER001', 2, 1); await a.run(); await c.run(); c.read('PAPER001', 0, 4); await c.run();
    const d = await copy(c); c.read('PAPER001', 3, 2); await c.run(); await d.run();
    const all = {a, b, c, d}, name = a.id;
    assert.equal(new Set([a.id, c.id, d.id]).size, 3); assert.equal(d.shown('PAPER001'), 120);
    server.files.clear();
    for (const one of order) await all[one].run();
    assert.equal(b.id, name); assert.notEqual(a.id, name);
    await settle(...Object.values(all)); for (const one of 'abcd') assert.equal(all[one].shown('PAPER001'), 120, one + ' after ' + order);
  }
});

/* What the list shows of each paper (c.show) has a file of its own. `pass` lets time go by, and the runs come that nobody asked
   for; c.run() is one that the reader asks for. `sent`: what went up since the last time it was asked for. */
const SHOWN = {c: 12, at: '2030-01-01', f: [56.1, 2024, ''], a: ['Kim', 'A Made-up University', 'KR', 0, 1]};
async function showing(options = {}, server = dav()) {
  const a = await computer(server, {library: PAPERS, timers: timers(server, () => a.sync.status().working), ...options}).start(), host = a.runtime.clock;
  let from = server.asked.length;
  return {server, a, pass: host.pass, own: () => RecordSync.headName(a.id), file: () => RecordSync.figuresName(a.id),
    sent() { const list = server.since(from).filter(line => line.startsWith('PUT')).map(line => line.slice(4)); from = server.asked.length; return list; },
    // Whether the computer's own file names the one that is there.
    named: () => server.head(a.id).figures === server.figures(a.id).t && RM.hash(JSON.stringify({items: server.figures(a.id).items, journals: server.figures(a.id).journals})) === server.figures(a.id).t};
}

test('what the list shows of each paper has a file of its own, which is sent when it is another one, ten minutes apart or when the reader asks', async () => {
  const {server, a, pass, own, file, sent, named} = await showing(), count = c => a.show('u-PAPER001', {...SHOWN, c}), there = () => server.figures(a.id).items['u-PAPER001'].c;
  a.show('u-PAPER002', {c: null, at: '2029-12-30', f: null, a: null}); count(12); a.columns.means['name:made up notes'] = [2.5, '2029-12-30'];
  await pass(30000);
  assert.deepEqual(sent(), [own(), RecordSync.INDEX, file(), own()], 'it goes first, then what names it'); assert.ok(named());
  const {t, at, ...rest} = server.figures(a.id);
  assert.deepEqual(rest, {v: 1, id: a.id, items: {'u-PAPER001': SHOWN, 'u-PAPER002': {c: null, at: '2029-12-30', f: null, a: null}}, journals: {'name:made up notes': [2.5, '2029-12-30']}});
  assert.deepEqual([at, Object.keys(rest.items)], [new Date(server.now - 5000).toISOString(), ['u-PAPER001', 'u-PAPER002']]);
  await pass(60 * MINUTE); assert.deepEqual([sent(), a.looks], [[], 1], 'while nothing is written here nobody looks');
  count(13); await pass(5 * MINUTE); assert.deepEqual([sent(), a.looks, there()], [[file(), own()], 2, 13]);
  count(14); await pass(5 * MINUTE); assert.deepEqual([sent(), a.looks, there()], [[], 2, 13]); await pass(5 * MINUTE); assert.deepEqual([sent(), a.looks, there()], [[file(), own()], 3, 14]);
  // Something else was written: it is looked at, and is the same.
  a.changes++; await pass(10 * MINUTE); assert.deepEqual([sent(), a.looks], [[], 4]);
  count(15); await a.run(); assert.deepEqual([sent(), a.looks, there()], [[file(), own()], 5, 15], 'at once, when the reader asks'); await a.run(); assert.deepEqual([sent(), a.looks], [[], 6]);
  // After a start the file there is known for its own.
  await a.restart(); await pass(60 * MINUTE); assert.deepEqual([sent(), a.looks, named()], [[], 7, true]);
  // No other computer asks for it, and one whose list shows nothing has none.
  const b = await computer(server, {library: PAPERS, first: 5000}).start(), before = server.asked.length; await b.run(); await b.run();
  assert.ok(!server.since(before).some(line => line.includes('figures')) && !server.files.has(RecordSync.figuresName(b.id)) && server.head(b.id).figures === '');
  sent(); a.columns.items = {}; a.changes++; await pass(10 * MINUTE); assert.deepEqual([sent(), server.figures(a.id).items, named()], [[file(), own()], {}, true], 'all papers were deleted');
  a.settings.syncRecords = false; a.sync.apply(); count(16); const off = server.asked.length; await pass(DAY); assert.equal(server.asked.length, off);
});

test('a file of what the list shows that does not go, or is not there any more as it was sent, is sent again, and none is named that is not there', async () => {
  const {server, a, pass, own, file, sent, named} = await showing(), count = c => a.show('u-PAPER001', {...SHOWN, c}), there = () => server.figures(a.id).items['u-PAPER001'].c, fail = how => { server.fail = how && ((method, name) => method === 'PUT' && name === file() ? how : undefined); };
  fail(500); count(1); a.read('PAPER001', 0, 60); await a.ask('PDF00001', 'why?'); await pass(30000);
  assert.deepEqual([server.head(a.id).figures, server.head(a.id).rows['u-PAPER001'].s, server.names().includes(RecordSync.paperName(a.id, 'u-PDF00001')), a.sync.status().left], ['', 60, true, 1], 'the rest went');
  fail(null); await pass(5 * MINUTE); assert.ok(named()); assert.equal(there(), 1);
  // Later on the one before stands until the new one is there.
  fail(503); count(2); await pass(10 * MINUTE); assert.ok(named()); assert.equal(there(), 1); fail(null); await pass(5 * MINUTE); assert.ok(named()); assert.equal(there(), 2);
  // Kept although it is said to have failed, and half of it kept although it is said to have gone.
  fail('lost'); count(3); await pass(10 * MINUTE); assert.equal(there(), 3); fail(null); await pass(5 * MINUTE); assert.ok(named());
  fail('cut'); count(4); await pass(10 * MINUTE); assert.throws(there); fail(null); sent(); await pass(60 * MINUTE); assert.deepEqual(sent(), []); await a.run(); assert.deepEqual([sent(), there(), named()], [[file()], 4, true], 'the reader has asked');
  server.files.delete(file()); await a.run(); assert.deepEqual([sent(), there(), named()], [[file()], 4, true]);
  server.fail = (method, name) => method === 'GET' && name === file() ? 500 : undefined; await a.run(); assert.deepEqual([sent(), a.sync.status().left], [[], 1]); server.fail = null;
  // The server's folder is put back to an earlier day, or emptied.
  const day = new Map(server.files); count(5); await pass(10 * MINUTE); assert.equal(there(), 5); server.files.clear(); for (const [name, kept] of day) server.files.set(name, kept); assert.equal(there(), 4);
  await pass(5 * MINUTE); assert.ok(named()); assert.equal(there(), 5); server.clear(); await pass(5 * MINUTE); assert.ok(named()); assert.equal(there(), 5);
  // What cannot be gone through stays as it was sent.
  const {figuresShown} = a.runtime; a.runtime.figuresShown = async () => { throw new Error('made up'); }; sent(); count(6); await pass(10 * MINUTE); assert.deepEqual([sent(), there(), a.sync.status().left, a.sync.status().why], [[], 5, 0, '']); a.runtime.figuresShown = figuresShown; await pass(5 * MINUTE); assert.equal(there(), 6);
  assert.ok(own() && !a.Z.logged.join('\n').includes('Made-up University'));
});

test('what the list shows goes last: without room or an answer for it, reading and AI records go and come as ever', async () => {
  const {server, a, pass, own, file, sent} = await showing(), b = await computer(server, {library: PAPERS, first: 5000}).start(), {answer} = server, paper = pdf => RecordSync.paperName(a.id, 'u-' + pdf);
  let c = 0;
  const round = async pdf => { a.show('u-PAPER001', {...SHOWN, c: ++c}); a.read('PAPER001', 0, 60); await a.ask(pdf, 'mine of ' + pdf); await b.ask(pdf, 'theirs of ' + pdf); await b.run(); };
  await round('PDF00001'); await a.run(); assert.deepEqual(sent().filter(name => name.includes(a.id)), [own(), paper('PDF00001'), own(), file(), own()]);
  // No room is left but for what is small.
  server.fail = (method, name) => method === 'PUT' && name === file() ? 507 : undefined; await round('PDF00002'); await pass(11 * MINUTE); await b.run();
  for (const one of [a, b]) assert.deepEqual([(await one.questions('PDF00002')).sort(), one.shown('PAPER001')], [['mine of PDF00002', 'theirs of PDF00002'], 120]);
  const {why, left, at} = a.sync.status(); assert.deepEqual([why, left, at > server.now - 6 * MINUTE], ['', 1, true]); server.fail = null; await pass(60 * MINUTE); assert.equal(a.sync.status().left, 0);
  // While it is on its way, and no end of it in sight, all the rest is at both ends.
  let then = null; server.answer = async (method, name, options) => { if (method === 'PUT' && name === file()) { then ||= [a.sync.complete('1-PDF00003'), (await a.questions('PDF00003')).sort(), server.head(a.id).ai['u-PDF00003'] === server.paper(a.id, 'u-PDF00003').t, server.head(a.id).rows['u-PAPER001'].s, a.sync.status().step]; server.pass(2 * MINUTE); throw new Error('timeout'); } return answer(method, name, options); };
  await round('PDF00003'); await pass(15 * MINUTE); assert.deepEqual(then, [true, ['mine of PDF00003', 'theirs of PDF00003'], true, 180, null]); assert.deepEqual([a.sync.status().why, a.sync.status().left], ['', 1]);
});

test('a place that does not take the file of what the list shows is sent it less and less often, until it takes it, the reader asks, or there is another place', async () => {
  const {server, a, pass, file, named} = await showing(), tries = () => server.asked.filter(one => one.method === 'PUT' && one.name === file()).length, at = async (...times) => { const list = []; for (const minutes of times) { await pass(minutes * MINUTE); list.push(tries()); } return list; }, refuse = () => { server.fail = (method, name) => method === 'PUT' && name === file() ? 413 : undefined; };
  refuse(); a.show('u-PAPER001', SHOWN); await pass(30000); assert.deepEqual([tries(), a.sync.status().left], [1, 1]);
  assert.deepEqual(await at(5, 5, 5, 15, 5, 35, 5, 75, 5), [2, 2, 3, 3, 4, 4, 5, 5, 6], 'after 5, 10, 20, 40 and 80 minutes'); assert.deepEqual([a.looks, a.sync.status().left, a.sync.status().why], [6, 1, ''], 'nor are the papers gone through in between');
  assert.deepEqual([(await at(24 * 60 - 155))[0], (await at(3 * 24 * 60))[0]], [9, 12], 'nine times on the first day, and once a day in the end');
  await a.run(); assert.equal(tries(), 13); assert.deepEqual(await at(5, 5, 5), [14, 14, 15], 'the reader has asked');
  a.settings.syncRecords = false; a.sync.apply(); a.settings.syncRecords = true; a.sync.apply(); await pass(30000); assert.equal(tries(), 16, 'turned on again');
  server.fail = null; await pass(5 * MINUTE); assert.deepEqual([tries(), named(), a.sync.status().left], [17, true, 0]); await pass(DAY); assert.equal(tries(), 17);
  refuse(); a.show('u-PAPER001', {...SHOWN, c: 13}); assert.deepEqual(await at(5, 5, 5, 5), [18, 19, 19, 20], 'from five minutes on again');
});

test('of a library that Zotero has not read since its start there is what was sent of it before, and of one that is gone there is nothing', async () => {
  const {server, a, pass, named} = await showing({library: [...PAPERS, {library: 77, key: 'GROUP001'}], groups: {77: 9}}), there = () => server.figures(a.id), only = (items, means, unread) => { Object.assign(a.columns, {items, means, unread}); a.changes++; };
  only({}, {}, [1, 9]); await pass(60 * MINUTE); assert.ok(!server.files.has(RecordSync.figuresName(a.id)), 'nothing is known yet');
  only({'u-PAPER001': SHOWN, 'u-PAPER002': {c: 1}, 'g77-GROUP001': {c: 7}}, {'name:one': [1, '2030-01-01'], 'name:two': [2, '2030-01-01']}, []); await pass(10 * MINUTE);
  await a.restart(); only({'u-PAPER001': SHOWN}, {'name:one': [1.5, '2030-01-02']}, [9]); await pass(30000);
  assert.deepEqual([there().items, there().journals, named()], [{'g77-GROUP001': {c: 7}, 'u-PAPER001': SHOWN}, {'name:one': [1.5, '2030-01-02'], 'name:two': [2, '2030-01-01']}, true]);
  only({'u-PAPER001': SHOWN}, {'name:one': [1.5, '2030-01-02']}, []); a.Z.leave(77); await pass(10 * MINUTE); assert.deepEqual([there().items, there().journals], [{'u-PAPER001': SHOWN}, {'name:one': [1.5, '2030-01-02']}]);
  // What was kept here of the file is gone: there is no more than what is read.
  only({}, {}, [1]); a.io.files.delete('/data/style-custom-sync/' + RecordSync.figuresName(a.id)); await pass(10 * MINUTE); assert.deepEqual([there().items, named()], [{}, true]);
});

test('a copied data folder has a file of its own for what its list shows, and a name that is given up takes none along', async () => {
  const {server, a, pass, named} = await showing(); a.show('u-PAPER001', SHOWN); await pass(30000); await a.stop();
  const b = await showing({files: a.io.files}, server), on = async () => { for (let i = 0; i < 4; i++) { await b.pass(5 * MINUTE); await pass(5 * MINUTE); } }; await a.start();
  // The lists of both show the same, and then the one shows something else. Until one of them has something to say they go by one name.
  b.a.show('u-PAPER001', SHOWN); b.a.read('PAPER002', 0, 5); await on(); assert.notEqual(a.id, b.a.id); assert.ok(named() && b.named());
  b.a.show('u-PAPER001', {...SHOWN, c: 99}); await on(); assert.deepEqual([server.figures(a.id).items['u-PAPER001'].c, server.figures(b.a.id).items['u-PAPER001'].c, named(), b.named()], [12, 99, true, true]);
});

test('of a computer\'s own file the tag of that one is read, and what is no tag is none', async () => {
  const {server, a} = await showing(); await a.run();
  const head = figures => RM.head({...server.head(a.id), figures}, a.id).figures;
  assert.deepEqual(['1a2b', 'x'.repeat(50), undefined, null, 5, {}, ['1a2b']].map(head), ['1a2b', 'x'.repeat(40), '', '', '', '', '']);
});
