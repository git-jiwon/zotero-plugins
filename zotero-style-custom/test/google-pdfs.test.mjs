/* PDFs in the reader's Google Drive (src/google-pdfs.js): what goes up and comes down, what is left alone, and how Zotero is
   told. The library is test/pdf-library.mjs, and the Google test/google-server.mjs. Every key, name and word is made up. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {google, CLIENT} from './google-server.mjs';
import {desk, files} from './pdf-library.mjs';
import {timers} from './record-server.mjs';

const MINUTE = 60000, HOUR = 60 * MINUTE, MB = 2 ** 20, md5 = text => createHash('md5').update(text).digest('hex');
const inDrive = g => Object.fromEntries(g.all('pdf').map(file => [file.properties.key, file.bytes.toString()]));
const within = (d, key) => d.fs.in(d.Z.Attachments.getStorageDirectory(d.item(key)).path);
const count = (g, from, ...methods) => g.asked.slice(from).filter(one => methods.includes(one.method)).length;
/* Two computers of one reader, with the same papers in their libraries. The first has the PDFs `keys`, the second has none.
   They have the time together: what comes due is done on both. */
async function two(g, keys, {second = {}, first = {}} = {}) {
  const clock = timers(g), a = await desk(g, {timers: clock, start: false, ...first}), b = await desk(g, {timers: clock, start: false, first: 500, ...second});
  for (const key of keys) { await a.paper('OF' + key); await a.pdf(key, {parent: 'OF' + key}); await b.paper('OF' + key); await b.pdf(key, {parent: 'OF' + key, text: null}); }
  return {a, b};
}

test('PDFs go up, and come down on the other computer', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002', 'PDF00003']);
  for (const key of ['PDF00001', 'PDF00002']) b.item(key).attachmentSyncState = 'to_download';
  a.begin();
  assert.equal(a.pdfs.summary(), '구글 드라이브에 연결되면 시작합니다.');
  await a.pass(59000); assert.equal(g.asked.length, 0);
  await a.pass(1000);
  assert.deepEqual(inDrive(g), {PDF00001: '%PDF of PDF00001', PDF00002: '%PDF of PDF00002', PDF00003: '%PDF of PDF00003'});
  const [file] = g.of('PDF00001'), home = g.files.get(file.parents[0]);
  assert.deepEqual([file.name, file.at, home.name, home.parents, g.all().length], ['PDF00001.pdf', 5000, 'Zotelier', [], 4]);
  assert.match(a.pdfs.summary(), /^마지막 동기화: 2030-01-01 00:01 · 구글 드라이브에 있는 PDF 3개\(1 MB\)$/);
  assert.deepEqual([a.ledger().files.PDF00001, file.properties], [{m: 5000, s: 16, l: md5('%PDF of PDF00001'), h: md5('%PDF of PDF00001'), n: 'PDF00001.pdf'}, {zotelier: 'pdf', key: 'PDF00001', past: md5('%PDF of PDF00001').slice(0, 8)}]);
  b.begin(); await b.pass(MINUTE);
  for (const key of ['PDF00001', 'PDF00002', 'PDF00003']) assert.deepEqual([b.text(key), b.at(key), b.fs.in(b.Z.DataDirectory.dir).filter(name => name.includes(key))], ['%PDF of ' + key, 5000, [`storage/${key}/${key}.pdf`]]);
  // Zotero is told as by a download of its own, and has nothing to get any longer.
  assert.deepEqual([b.item('PDF00001').attachmentSyncState, b.item('PDF00003').attachmentSyncState, b.item('PDF00001').attachmentSyncedHash], [0, 0, null]);
  const id = b.item('PDF00001').id; assert.ok(b.item('PDF00001').looked);
  assert.ok(b.Z.Notifier.told.some(one => one.join() === ['download', 'file', id].join())); assert.ok(b.Z.Notifier.told.some(([event, type]) => event === 'redraw' && type === 'item'));
  assert.deepEqual([b.Z.Sync.shown[0][1], b.Z.Sync.shown.at(-1)[1]], [0, false]);
  // From then on one question now and then is all, and nothing is read from the disk.
  const from = g.asked.length, read = a.fs.asked.length;
  await a.pass(HOUR);
  assert.ok(count(g, from, 'LIST') <= 14 && count(g, from, 'LIST') >= 10, String(count(g, from, 'LIST'))); assert.equal(count(g, from, 'PUT', 'GET', 'MAKE', 'NAME'), 0);
  assert.equal(a.fs.asked.slice(read).filter(([what]) => what !== 'write').length, 0);
  // All of it again after some hours: nothing is read but the times and sizes.
  await a.pass(6 * HOUR);
  assert.equal(count(g, from, 'PUT', 'GET'), 0); assert.deepEqual([...new Set(a.fs.asked.slice(read).map(([what]) => what))], ['stat']);
  assert.deepEqual([...a.Z.logged, ...b.Z.logged], []);
});

test('only the PDFs that Zotero keeps in the reader\'s own library', async () => {
  const g = google(), a = await desk(g, {start: false});
  await a.pdf('PDFALONE'); await a.pdf('PDFIMPOR', {linkMode: 0});
  await a.linked('PDFLINKD', '/home/reader/x.pdf'); a.fs.put('/home/reader/x.pdf', 'linked');
  await a.pdf('PDFGROUP', {libraryID: 5}); await a.pdf('PDFBINNED', {deleted: true}); await a.pdf('WEBPAGES', {contentType: 'text/html', name: 'page.html'});
  await a.paper('BINNED01', {deleted: true}); await a.pdf('PDFOFBIN', {parent: 'BINNED01'});
  await a.pdf('PDFEMPTY', {text: ''}); await a.pdf('PDFNOTHE', {text: null});
  a.begin(); await a.pass(MINUTE);
  assert.deepEqual(Object.keys(inDrive(g)).sort(), ['PDFALONE', 'PDFIMPOR']);
  // One taken from the bin again is found with the next look at all of it.
  a.item('PDFBINNED').deleted = false; await a.item('PDFBINNED').saveTx(); await a.run();
  assert.ok(inDrive(g).PDFBINNED); assert.deepEqual(a.Z.logged, []);
});

test('a new PDF goes up soon, and comes with the other computer\'s next look', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001']);
  a.begin(); b.begin(); await a.pass(2 * MINUTE);
  await a.paper('OFNEWONE', {}, {told: true}); await a.pdf('NEWONE01', {parent: 'OFNEWONE'}, {told: true});
  await a.pass(15000); assert.equal(inDrive(g).NEWONE01, undefined);
  await a.pass(6000); assert.equal(inDrive(g).NEWONE01, '%PDF of NEWONE01');
  // Here the paper comes with Zotero's own sync, and the file from the Drive.
  await b.paper('OFNEWONE', {}, {told: true}); await b.pdf('NEWONE01', {parent: 'OFNEWONE', text: null}, {told: true});
  const from = g.asked.length;
  await b.pass(21000); assert.equal(b.text('NEWONE01'), '%PDF of NEWONE01');
  assert.equal(count(g, from, 'PUT'), 0);
  // The file in the Drive before the paper here, too.
  await a.pdf('NEWONE02', {}, {told: true}); await a.pass(21000); assert.ok(inDrive(g).NEWONE02);
  await b.pass(11 * MINUTE); await b.pdf('NEWONE02', {text: null}, {told: true}); await b.pass(21000);
  assert.equal(b.text('NEWONE02'), '%PDF of NEWONE02');
  // And one that comes to the Drive later than the paper.
  await b.pdf('NEWONE03', {text: null}, {told: true}); await b.pass(MINUTE); await a.pdf('NEWONE03', {}, {told: true}); await b.pass(11 * MINUTE);
  assert.equal(b.text('NEWONE03'), '%PDF of NEWONE03');
});

test('with PDFs brought when they are opened, each comes before Zotero looks for it', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002'], {second: {mode: 'open'}});
  a.begin(); await a.pass(MINUTE); b.begin(); await b.pass(2 * MINUTE);
  assert.deepEqual([b.text('PDF00001'), count(g, 0, 'GET')], [null, 0]);
  assert.match(b.pdfs.summary(), /이 컴퓨터에 없는 2개는 열 때 받습니다\./);
  assert.ok(b.pdfs.has(b.item('PDF00001'))); assert.ok(!b.pdfs.has(null));
  const from = g.asked.length, event = {type: 'click'};
  assert.equal(await b.open('PDF00001', event, false, {location: {pageIndex: 3}}), 'opened');
  assert.deepEqual(b.win.opened, [{key: 'PDF00001', here: true, its: true, more: [event, false, {location: {pageIndex: 3}}]}]);
  assert.deepEqual([g.since(from), b.runtime.said, b.text('PDF00001')], [['GET PDF00001'], ['구글 드라이브에서 PDF를 받는 중입니다.'], '%PDF of PDF00001']);
  // What is here is opened at once, and nobody is asked.
  await b.open('PDF00001'); assert.equal(g.since(from).length, 1); assert.equal(b.runtime.said.length, 1);
  assert.match(b.pdfs.summary(), /없는 1개는 열 때/);
  // A later version comes by itself, for a PDF that is here.
  a.change('PDF00001', '%PDF with a mark'); await a.run(); await b.run();
  assert.deepEqual([b.text('PDF00001'), b.text('PDF00002')], ['%PDF with a mark', null]);
  // One that is opened while it is on its way comes once.
  const [x, y] = [b.open('PDF00002'), b.open('PDF00002')]; await Promise.all([x, y]);
  assert.equal(count(g, from, 'GET'), 3); assert.deepEqual(b.win.opened.slice(-2).map(one => one.here), [true, true]);
});

test('a PDF that was not known to be in the Drive is asked for when it is opened', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002'], {second: {mode: 'open'}});
  b.begin(); await b.pass(MINUTE); a.begin(); await a.pdfs.run();
  const from = g.asked.length;
  await b.open('PDF00001'); assert.equal(b.win.opened[0].here, true); assert.deepEqual(g.since(from), ['LIST pdf PDF00001', 'GET PDF00001']);
  // Where it is not there either, Zotero says what it says.
  for (const file of g.of('PDF00002')) file.trashed = true;
  await b.open('PDF00002'); assert.deepEqual([b.win.opened[1].here, b.runtime.said.length], [false, 1]);
  // And where Google does not answer, the reader is told why it does not come: once, though it is asked for twice where src/library.js has it brought before Zotero opens it.
  g.pass(5000); g.fail = method => method === 'LIST' ? 'none' : null; await b.pdfs.fetch(b.win, [b.item('PDF00002').id]); await b.open('PDF00002');
  assert.deepEqual([b.win.opened[2].here, b.runtime.said.slice(1)], [false, ['! 구글 드라이브에서 PDF를 받지 못했습니다. 구글이 답하지 않았습니다. 잠시 뒤에 다시 해 보세요.']]);
  g.pass(5000); await b.open('PDF00002'); assert.equal(b.runtime.said.length, 3, 'asked for again some seconds later, it is tried again');
  // Before the first look, right after Zotero was started, too.
  g.fail = null; const c = await desk(g, {mode: 'open', first: 900}); await c.pdf('PDF00001', {text: null});
  await c.open('PDF00001'); assert.equal(c.win.opened[0].here, true);
  // An attachment of another kind, or a file of the disk, is none of its business.
  const n = g.asked.length; await c.linked('PDFLINKD', '/home/reader/gone.pdf'); await c.open('PDFLINKD'); await c.pdf('PDFGROUP', {libraryID: 5, text: null}); await c.win.ZoteroPane.viewAttachment([...c.Z.items.values()].at(-1).id);
  assert.equal(g.asked.length, n); assert.equal(c.win.opened.length, 3);
});

test('a PDF that was changed on one side goes to the other', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002']);
  a.begin(); b.begin(); await a.pass(12 * MINUTE); assert.equal(b.text('PDF00001'), '%PDF of PDF00001');
  const [{id}] = g.of('PDF00001');
  a.change('PDF00001', '%PDF with highlights'); await a.run();
  assert.deepEqual([g.of('PDF00001').length, g.of('PDF00001')[0].id, inDrive(g).PDF00001], [1, id, '%PDF with highlights']);
  // Not while it is open there: what is being read stays.
  b.runtime.reading.add(b.item('PDF00001').id);
  assert.match(await b.run(), /1개 파일은 다음에 다시 시도합니다\./); assert.equal(b.text('PDF00001'), '%PDF of PDF00001');
  b.runtime.reading.clear(); await b.pass(11 * MINUTE);
  assert.deepEqual([b.text('PDF00001'), b.at('PDF00001')], ['%PDF with highlights', Math.floor(g.of('PDF00001')[0].at)]);
  // The other way, and nothing goes round in circles.
  b.change('PDF00002', '%PDF from the second'); await b.run(); await a.run();
  assert.equal(a.text('PDF00002'), '%PDF from the second');
  const from = g.asked.length; await a.run(); await b.run(); await a.pass(7 * HOUR); assert.equal(count(g, from, 'PUT', 'GET', 'NAME'), 0);
  // Saved again with nothing changed in it: the time is another one, and that is all.
  a.change('PDF00001', a.text('PDF00001')); await a.run(); assert.equal(count(g, from, 'PUT'), 0);
  assert.deepEqual([...a.Z.logged, ...b.Z.logged], []);
});

test('one that was changed on both sides is left alone on both', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002']);
  a.begin(); b.begin(); await a.pass(12 * MINUTE);
  b.change('PDF00001', '%PDF the second way'); a.change('PDF00001', '%PDF the first way'); await a.run();
  assert.match(await b.run(), /양쪽에서 서로 다르게 바뀐 1개는 그대로 두었습니다\(PDF00001\.pdf\)\./);
  assert.deepEqual([b.text('PDF00001'), inDrive(g).PDF00001], ['%PDF the second way', '%PDF the first way']);
  // With the one in the Drive gone, the one here is as good as any.
  for (const file of g.of('PDF00001')) file.trashed = true;
  assert.doesNotMatch(await b.run(), /서로 다르게/); assert.equal(inDrive(g).PDF00001, '%PDF the second way');
  // Two that were different from the start are as well.
  const c = await desk(g, {first: 900, start: false}); await c.pdf('PDF00002', {text: '%PDF of somebody else', at: 9000}); c.begin();
  assert.match(await c.run(), /양쪽에서 서로 다르게 바뀐 1개/); assert.deepEqual([c.text('PDF00002'), inDrive(g).PDF00002], ['%PDF of somebody else', '%PDF of PDF00002']);
  // And the same file under another time is the same file.
  const e = await desk(g, {first: 1300, start: false}); await e.pdf('PDF00002', {at: 7777}); e.begin(); const from = g.asked.length;
  assert.doesNotMatch(await e.run(), /서로 다르게/); assert.equal(count(g, from, 'PUT', 'GET'), 0);
});

test('a file that gets another name here has it in the Drive, too', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002']);
  a.begin(); b.begin(); await a.pass(12 * MINUTE);
  const rename = async (d, key, name) => { const from = d.path(key), item = d.item(key); d.fs.put(d.storage(key, name), d.text(key), d.at(key)); d.fs.all.delete(from); item.attachmentPath = 'storage:' + name; await item.saveTx(); };
  await rename(a, 'PDF00001', 'Kim 2030.pdf'); await a.run();
  assert.equal(g.of('PDF00001')[0].name, 'Kim 2030.pdf'); await rename(b, 'PDF00001', 'Kim 2030.pdf');
  const from = g.asked.length; await b.run(); await a.run(); assert.equal(count(g, from, 'NAME', 'PUT', 'GET'), 0);
  // Changed as well: one request for both.
  await rename(a, 'PDF00002', 'Lee 2029.pdf'); a.change('PDF00002', '%PDF changed'); await a.run();
  assert.deepEqual([g.of('PDF00002')[0].name, count(g, from, 'NAME'), count(g, from, 'PUT')], ['Lee 2029.pdf', 0, 1]);
  // The reader may call it what they like in the Drive.
  g.of('PDF00001')[0].name = 'my own name.pdf'; await a.run(); await b.run(); assert.equal(g.of('PDF00001')[0].name, 'my own name.pdf');
  // A name that this computer does not take becomes one that it does, and Zotero knows.
  const w = await desk(g, {windows: true, first: 900, start: false}); await w.pdf('PDF00001', {name: 'Why? A: B.pdf', text: null}); w.begin(); await w.run();
  assert.deepEqual([w.item('PDF00001').attachmentFilename, w.text('PDF00001')], ['Why A B.pdf', '%PDF of PDF00001']); assert.deepEqual(w.Z.logged, []);
});

test('a PDF that gets another name before its turn is taken for what it is then', async () => {
  const g = google(), a = await desk(g, {start: false}), keys = Array.from({length: 12}, (_, i) => 'PDF000' + (10 + i)); for (const key of keys) await a.pdf(key); a.begin(); await a.pass(12 * MINUTE);
  for (const key of keys) a.change(key, '%PDF changed ' + key);
  // The reader corrects a title while the list is worked off, and Zotero gives the file its new name.
  let n = 0; g.fail = (method, name) => {
    if (method === 'PUT' && ++n === 1) for (const key of keys) if (key !== name) { const from = a.path(key); a.item(key).attachmentPath = 'storage:' + key + ' new.pdf'; a.fs.put(a.path(key), a.fs.file(from).text, g.now); a.fs.all.delete(from); }
    return null;
  };
  await a.run(); await a.pass(11 * MINUTE);
  for (const key of keys) assert.deepEqual([a.text(key), inDrive(g)[key], within(a, key)], ['%PDF changed ' + key, '%PDF changed ' + key, [a.item(key).attachmentFilename]]);
  assert.equal(g.all('pdf').filter(file => / new\.pdf$/.test(file.name)).length, 11); assert.deepEqual(a.Z.logged, []);
});

test('what is written to a PDF the moment after it came is seen', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001']); for (const d of [a, b]) d.begin(); await a.pass(12 * MINUTE); a.change('PDF00001', '%PDF from the first'); await a.run();
  const {move} = b.fs; let once = true; b.fs.move = async (from, to, ...more) => { await move(from, to, ...more); if (once && /PDF00001\.pdf$/.test(to)) { once = false; b.change('PDF00001', '%PDF and of the second', g.now + 1); } };
  await b.run(); assert.equal(b.text('PDF00001'), '%PDF and of the second'); await b.run(); await a.pass(11 * MINUTE); assert.deepEqual([inDrive(g).PDF00001, a.text('PDF00001')], ['%PDF and of the second', '%PDF and of the second']);
});

test('what goes up is whole, whatever is written to the PDF meanwhile', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002'], {second: {windows: true}}); await a.pdf('LARGEONE', {text: '1'.repeat(5 * MB)}); await b.pdf('LARGEONE', {text: null});
  // While it is on its way ...
  let n = 0; g.fail = (method, name) => { if (method === 'PUT' && ['LARGEONE', 'PDF00001'].includes(name) && ++n < 3) a.change(name, a.text(name).replace(/^./, '2') + '2', g.now + 1); return null; };
  a.begin(); await a.pass(MINUTE); assert.deepEqual([inDrive(g).PDF00001, inDrive(g).LARGEONE.length, new Set(inDrive(g).LARGEONE).size], ['%PDF of PDF00001', 5 * MB, 1]);
  await a.run(); assert.deepEqual([inDrive(g).PDF00001, inDrive(g).LARGEONE], [a.text('PDF00001'), a.text('LARGEONE')]);
  // ... and while the copy is made that goes up: that one waits for the next round.
  const {copy} = a.fs; let once = true; a.fs.copy = async (from, to) => { if (once) { once = false; a.change('PDF00002', '%PDF changed', g.now + 1); } return copy(from, to); };
  a.change('PDF00002', '%PDF chang'); assert.match(await a.run(), /1개 파일은 다음에 다시/); assert.equal(inDrive(g).PDF00002, '%PDF of PDF00002'); await a.pass(11 * MINUTE); assert.equal(inDrive(g).PDF00002, '%PDF changed');
  // One that something else has come of in the Drive goes up once more, and the good one here stays.
  n = 0; g.fail = method => method === 'PUT' && ++n === 1 ? 'cut' : null; a.change('PDF00002', '%PDF changed again'); await a.run(); assert.deepEqual([inDrive(g).PDF00002, a.text('PDF00002')], ['%PDF chan', '%PDF changed again']);
  await a.pass(11 * MINUTE); assert.deepEqual([inDrive(g).PDF00002, a.text('PDF00002')], ['%PDF changed again', '%PDF changed again']);
  // Nobody can tell where the answer was not heard, either: then it stays as well.
  const {answer} = g; let first = true; g.fail = null; a.change('PDF00002', '%PDF changed for good');
  g.answer = async (method, address, ...more) => { const put = first && method === 'PATCH'; if (put) { first = false; g.fail = what => what === 'PUT' ? 'cut' : null; } const said = await answer(method, address, ...more); if (!put) return said; g.fail = null; return {status: 0, response: null, getResponseHeader: () => null}; };
  await a.run(); await a.pass(7 * HOUR); assert.equal(a.text('PDF00002'), '%PDF changed for good'); assert.match(a.pdfs.summary(), /서로 다르게 바뀐 1개/);
  // Nothing stays where the copies were.
  b.begin(); await b.run(); assert.deepEqual([a, b].map(d => d.fs.in(d.Z.getTempDirectory().path)), [[], []]);
});

test('what is opened is looked at every time, and the rest every few hours', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002']); for (const d of [a, b]) d.begin(); await a.pass(12 * MINUTE);
  await a.open('PDF00001'); a.pdfs.opened([a.item('PDF00001').id, 987654]); const from = a.fs.asked.length; await a.pass(HOUR);
  assert.deepEqual([...new Set(a.fs.asked.slice(from).filter(([what]) => what !== 'write').map(one => one.join(' ')))], ['stat ' + a.path('PDF00001')]);
  for (const key of ['PDF00001', 'PDF00002']) a.change(key, '%PDF with highlights'); await a.pass(11 * MINUTE); assert.deepEqual(inDrive(g), {PDF00001: '%PDF with highlights', PDF00002: '%PDF of PDF00002'});
  await b.pass(11 * MINUTE); assert.equal(b.text('PDF00001'), '%PDF with highlights'); await a.pass(6 * HOUR); assert.equal(b.text('PDF00002'), '%PDF with highlights');
});

test('what was changed goes before what was never there', async () => {
  const g = google(), a = await desk(g, {start: false}), order = []; await a.pdf('CHANGED1', {added: '2020-01-01 00:00:00'}); a.begin(); await a.pass(MINUTE);
  for (let i = 10; i < 40; i++) await a.pdf('PDF000' + i, i < 20 ? {} : {added: '2020-01-01 00:00:00'}); a.change('CHANGED1', '%PDF with highlights'); g.fail = (method, name) => { if (method === 'PUT') order.push(name); return null; }; await a.run();
  assert.deepEqual([order.length, order[0], order.slice(1, 11).sort()], [31, 'CHANGED1', Array.from({length: 10}, (_, i) => 'PDF000' + (10 + i))]);
});

test('much that goes up from here hides nothing that comes from there', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001']), many = Array.from({length: 70}, (_, i) => 'PDF001' + (10 + i)); for (const d of [a, b]) d.begin(); await a.pass(12 * MINUTE);
  await b.pdf('FROMTHER'); await a.pdf('FROMTHER', {text: null}); b.change('PDF00001', '%PDF of last year', g.now - 400 * 24 * HOUR);
  // While many go up here, the other computer sends a new one, and a change that was made long before.
  let there = null, n = 0; g.fail = (method, name) => { if (method === 'LIST') n++; if (method === 'PUT' && name.startsWith('PDF001')) { g.pass(100); there ||= b.pdfs.run(); } return null; };
  for (const key of many) await a.pdf(key, {}, {told: true}); await a.pass(21000); await there; assert.equal(g.all('pdf').length, 72); assert.equal(a.text('FROMTHER'), null);
  await a.pass(11 * MINUTE); assert.deepEqual([a.text('PDF00001'), a.text('FROMTHER')], ['%PDF of last year', '%PDF of FROMTHER']);
  // Then one short question at a time is all again.
  await b.end(); await a.pass(21 * MINUTE); n = 0; await a.pass(HOUR); assert.ok(n <= 7, String(n));
});

test('what cannot be put in its place is not brought again and again', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002'], {second: {windows: true}}); for (const d of [a, b]) d.begin(); await a.pass(12 * MINUTE); b.pdfs.opened([b.item('PDF00001').id]);
  b.fs.fail = (what, path) => what === 'move' && /PDF00001\.pdf$/.test(path) ? Object.assign(new Error('NS_ERROR_FILE_ACCESS_DENIED'), {name: 'NotAllowedError'}) : null;
  for (const key of ['PDF00001', 'PDF00002']) a.change(key, '%PDF with highlights'); await a.run(); const from = g.asked.length, at = []; for (let i = 0; i < 300; i++) { const n = count(g, from, 'GET'); await b.pass(MINUTE); if (count(g, from, 'GET') > n) at.push(i); }
  assert.ok(at.length >= 4 && at.length <= 6, at.join()); assert.ok(at.at(-1) - at.at(-2) > 60, at.join()); assert.equal(b.text('PDF00002'), '%PDF with highlights');
  // The reader asks for it: then it is tried at once.
  b.fs.fail = null; await b.run(); assert.equal(b.text('PDF00001'), '%PDF with highlights'); assert.doesNotMatch(b.pdfs.summary(), /다시 시도/);
});

test('one that was changed in the Drive since it was last asked opens as it is now', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001'], {second: {mode: 'open'}}); for (const d of [a, b]) d.begin(); await a.pass(12 * MINUTE); a.change('PDF00001', '%PDF with highlights'); await a.run();
  await b.open('PDF00001'); assert.deepEqual([b.win.opened[0].here, b.text('PDF00001'), b.runtime.said], [true, '%PDF with highlights', ['구글 드라이브에서 PDF를 받는 중입니다.']]);
});

test('what Zotero\'s own server has is in step with it', async () => {
  const g = google(), {a, b} = await two(g, ['SAMEFILE', 'OTHERONE', 'NOTTHERE', 'FORCED01', 'NOTSYNCD']), states = {SAMEFILE: 1, OTHERONE: 1, NOTTHERE: 1, FORCED01: 4, NOTSYNCD: 1};
  a.begin(); await a.pass(MINUTE);
  b.Z.Prefs.set('sync.storage.enabled', true);
  for (const [key, state] of Object.entries(states)) b.item(key).attachmentSyncState = state;
  b.Z.Sync.server.set('SAMEFILE', {text: '%PDF of SAMEFILE', mtime: 4321000000000}); b.Z.Sync.server.set('OTHERONE', {text: '%PDF later', mtime: 1900000000}); b.Z.Sync.server.set('FORCED01', {text: '%PDF of FORCED01', mtime: 1900000000});
  b.item('NOTSYNCD').d.version = 0;
  b.begin(); await b.pass(MINUTE);
  const is = key => { const item = b.item(key); return [b.text(key), item.attachmentSyncState, item.attachmentSyncedModificationTime, item.attachmentSyncedHash]; };
  // The very same: as if Zotero had got it from there. Its time is the server's, or Zotero would take it for changed.
  assert.deepEqual(is('SAMEFILE'), ['%PDF of SAMEFILE', 2, 4321000000000, md5('%PDF of SAMEFILE')]); assert.equal(b.at('SAMEFILE'), 4321000000000);
  assert.deepEqual(is('FORCED01'), ['%PDF of FORCED01', 2, 1900000000000, md5('%PDF of FORCED01')]);
  // Another one: Zotero brings it.
  assert.deepEqual(is('OTHERONE'), [null, 1, null, null]);
  // None there: Zotero has one to send now, and does not look for it where it is not.
  assert.deepEqual([is('NOTTHERE'), is('NOTSYNCD')], [['%PDF of NOTTHERE', 0, null, null], ['%PDF of NOTSYNCD', 0, null, null]]);
  // To the reader who opens it nothing is said that is not so.
  await b.open('OTHERONE'); assert.deepEqual([b.win.opened[0].here, b.runtime.said], [false, []]);
  // A later one that the Drive has, of one that is here as Zotero's server has it.
  a.change('SAMEFILE', '%PDF with a note'); await a.run(); await b.run();
  assert.deepEqual(is('SAMEFILE'), ['%PDF with a note', 2, 4321000000000, md5('%PDF of SAMEFILE')]);
  // An earlier version on Zotero's server is no reason to wait, whatever Zotero was to get from there, and is to be replaced by the later one.
  await b.pdf('BEHIND01', {text: null}); await a.pdf('BEHIND01'); a.Z.Sync.server.set('BEHIND01', {text: '%PDF of BEHIND01', mtime: 1900000000000}); await a.run(); a.change('BEHIND01', '%PDF later than that'); await a.run();
  for (const [key, state] of [['BEHIND01', 1], ['SAMEFILE', 4]]) { b.item(key).attachmentSyncState = state; } b.Z.Sync.server.set('BEHIND01', {text: '%PDF of BEHIND01', mtime: 1900000000000});
  await a.pass(11 * MINUTE); a.change('SAMEFILE', '%PDF with two notes'); await a.run(); await b.run();
  assert.deepEqual([is('BEHIND01'), is('SAMEFILE')], [['%PDF later than that', 0, 1900000000000, md5('%PDF of BEHIND01')], ['%PDF with two notes', 0, 4321000000000, md5('%PDF of SAMEFILE')]]);
  // With Zotero's syncing of files off, what its server has is no reason to wait.
  b.Z.Prefs.set('sync.storage.enabled', false); await b.run(); assert.equal(b.text('OTHERONE'), '%PDF of OTHERONE');
  assert.deepEqual([...a.Z.logged, ...b.Z.logged], []);
});

test('where Zotero can bring a PDF itself, Google\'s silence is not the reader\'s matter', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002'], {second: {mode: 'open'}});
  a.begin(); await a.pass(MINUTE); b.Z.Prefs.set('sync.storage.enabled', true); b.Z.Sync.server.set('PDF00001', {text: '%PDF of PDF00001', mtime: 1900000000000});
  // Not asked for where Zotero has it and the Drive is not known to.
  b.begin(); const from = g.asked.length; await b.open('PDF00001'); assert.deepEqual([g.since(from).filter(one => one.startsWith('LIST')), b.runtime.said], [[], []]);
  await b.pass(MINUTE); g.fail = () => 500; await b.open('PDF00001');
  assert.deepEqual(b.runtime.said, ['구글 드라이브에서 PDF를 받는 중입니다.']); assert.equal(b.win.opened.length, 2);
});

test('a Drive is not filled to the last byte', async () => {
  const g = google({limit: 600 * MB}), a = await desk(g, {start: false});
  g.used = 100 * MB - 50;
  await a.pdf('SMALLONE', {text: 'x'.repeat(40)}); await a.pdf('TOOLARGE', {text: 'y'.repeat(60)}); a.begin(); await a.pass(MINUTE);
  assert.deepEqual(Object.keys(inDrive(g)), ['SMALLONE']); assert.match(a.pdfs.summary(), /남은 공간이 적어 1개는 올리지 않았습니다\./);
  // Once there is room it goes up with the next look at all of it. What is there comes down in any case.
  g.used = 0; await a.pass(HOUR); assert.equal(inDrive(g).TOOLARGE, undefined); await a.pass(6 * HOUR); assert.ok(inDrive(g).TOOLARGE);
  g.used = 599 * MB; const b = await desk(g, {first: 500, start: false}); await b.pdf('SMALLONE', {text: null}); b.begin(); await b.pass(MINUTE); assert.equal(b.text('SMALLONE'), 'x'.repeat(40));
  // Google's own word for it is heard, too.
  const full = google(), c = await desk(full, {start: false}); await c.pdf('PDF00001'); await c.pdf('PDF00002');
  full.fail = method => method === 'PUT' ? {status: 403, body: {error: {errors: [{reason: 'storageQuotaExceeded'}]}}} : null; c.begin(); await c.pass(MINUTE);
  assert.match(c.pdfs.summary(), /남은 공간이 적어 2개는/); assert.deepEqual(c.Z.logged, []);
});

test('a large PDF goes up from the disk and comes down in pieces', async () => {
  const g = google(), {a, b} = await two(g, []), text = 'L'.repeat(9 * MB);
  await a.pdf('LARGEONE', {text}); await b.pdf('LARGEONE', {text: null});
  a.begin(); await a.pass(MINUTE);
  assert.deepEqual([g.of('LARGEONE')[0].bytes.length, count(g, 0, 'BEGIN'), a.fs.asked.some(([what, path]) => what === 'read' && path.includes('LARGEONE'))], [9 * MB, 1, false]);
  b.begin(); await b.pass(MINUTE);
  assert.equal(b.text('LARGEONE'), text); assert.equal(b.fs.asked.filter(([what, path]) => what === 'write' && path.endsWith('.zotelier.part')).length, 2);
});

test('what does not arrive as it was sent is not put in place', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002']);
  a.begin(); await a.pass(MINUTE);
  g.fail = (method, name) => method === 'GET' && name === 'PDF00001' ? {status: 200, body: Buffer.from('%PDF damaged')} : null;
  b.begin(); await b.pass(MINUTE);
  assert.deepEqual([b.text('PDF00001'), b.text('PDF00002'), within(b, 'PDF00001')], [null, '%PDF of PDF00002', []]);
  assert.match(b.pdfs.summary(), /1개 파일은 다음에 다시/); assert.equal(b.Z.logged.length, 1);
  g.fail = null; await b.pass(11 * MINUTE); assert.equal(b.text('PDF00001'), '%PDF of PDF00001');
  // Zotero, or the reader, was faster: theirs stays.
  await a.pdf('PDF00003', {}, {told: true}); await a.pass(21000); await b.pdf('PDF00003', {text: null}, {told: true});
  g.fail = (method, name) => { if (method === 'GET' && name === 'PDF00003') b.change('PDF00003', '%PDF put there meanwhile'); return null; };
  await b.pass(21000); assert.equal(b.text('PDF00003'), '%PDF put there meanwhile');
  // And one that was thrown away meanwhile does not come back.
  await a.pdf('PDF00004', {}, {told: true}); g.fail = null; await a.pass(21000); await b.pdf('PDF00004', {text: null}, {told: true});
  g.fail = (method, name) => { if (method === 'GET' && name === 'PDF00004') b.item('PDF00004').d.deleted = true; return null; };
  await b.pass(21000); assert.deepEqual(within(b, 'PDF00004'), []);
});

test('a file that something reads just then is waited for, and what happens to it meanwhile counts', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002', 'PDF00003']), held = () => Object.assign(new Error('NS_ERROR_FILE_ACCESS_DENIED'), {name: 'NotAllowedError'});
  a.begin(); b.begin(); await a.pass(12 * MINUTE); const tried = [];
  // The one that is here is held for a moment: by a virus scanner, or while Zotero looks for its words.
  b.fs.fail = (what, path) => { if (what !== 'move' || !/PDF00001.*pdf$/.test(path)) return null; tried.push(path); return tried.length < 4 ? held() : null; };
  a.change('PDF00001', '%PDF with highlights'); await a.run(); await b.run();
  assert.deepEqual([tried.length, b.text('PDF00001'), b.at('PDF00001')], [4, '%PDF with highlights', a.at('PDF00001')]); assert.deepEqual(b.Z.logged, []); assert.doesNotMatch(b.pdfs.summary(), /다시 시도/);
  // Changed here while it is waited for: that one stays, and neither is lost.
  b.fs.fail = (what, path) => { if (what !== 'move' || !/PDF00002.*pdf$/.test(path)) return null; b.change('PDF00002', '%PDF from here', g.now + 5); return held(); };
  a.change('PDF00002', '%PDF from there'); await a.run(); await b.run(); b.fs.fail = null; await b.run();
  assert.deepEqual([b.text('PDF00002'), inDrive(g).PDF00002], ['%PDF from here', '%PDF from there']); assert.match(b.pdfs.summary(), /서로 다르게 바뀐 1개/);
  // Held for long: it is left as it is, with nothing beside it, and comes with one of the next looks.
  b.fs.fail = (what, path) => what === 'move' && /PDF00003.*pdf$/.test(path) ? held() : null; a.change('PDF00003', '%PDF, later'); await a.run();
  assert.match(await b.run(), /1개 파일은 다음에 다시 시도합니다\./); assert.deepEqual([b.text('PDF00003'), within(b, 'PDF00003')], ['%PDF of PDF00003', ['PDF00003.pdf']]);
  b.fs.fail = null; await b.pass(11 * MINUTE); assert.equal(b.text('PDF00003'), '%PDF, later');
});

test('another PDF is not held up by one that cannot be sent, and a server that fails is left alone', async () => {
  const g = google(), a = await desk(g, {start: false}), keys = Array.from({length: 8}, (_, i) => 'PDF0000' + i);
  for (const key of keys) await a.pdf(key);
  g.fail = (method, name) => method === 'PUT' && name === 'PDF00003' ? 500 : null; a.begin(); await a.pass(MINUTE);
  assert.deepEqual(Object.keys(inDrive(g)).sort(), keys.filter(key => key !== 'PDF00003')); assert.match(a.pdfs.summary(), /1개 파일은 다음에 다시/);
  g.fail = null; await a.pass(11 * MINUTE); assert.equal(Object.keys(inDrive(g)).length, 8);
  // All fail: three are tried, and then it waits, longer each time.
  const sick = google(), b = await desk(sick, {start: false}); for (const key of keys) await b.pdf(key);
  sick.fail = method => method === 'PUT' ? 400 : null; b.begin(); await b.pass(MINUTE);
  assert.equal(count(sick, 0, 'PUT'), 3); assert.match(b.pdfs.summary(), /^구글 드라이브가 요청을 받지 않았습니다\(HTTP 400\)\. 나중에 다시 시도합니다\./);
  const at = []; for (let i = 0; i < 160; i++) { const n = count(sick, 0, 'PUT'); await b.pass(MINUTE); if (count(sick, 0, 'PUT') > n) at.push(i); }
  assert.deepEqual(at, [9, 29, 69, 129].map(n => n)); sick.fail = null; await b.pass(HOUR); assert.equal(Object.keys(inDrive(sick)).length, 8);
  // A file of this computer that cannot be read is no reason to leave the others.
  const c = await desk(google(), {start: false}); for (const key of keys) await c.pdf(key);
  c.fs.fail = (what, path) => what === 'read' && !/PDF00007/.test(path) && /\.pdf$/.test(path) ? Object.assign(new Error('locked'), {name: 'NotAllowedError'}) : null; c.begin(); await c.pass(MINUTE);
  assert.deepEqual(Object.keys(inDrive(c.g)), ['PDF00007']); assert.match(c.pdfs.summary(), /7개 파일은 다음에 다시/);
  // A disk that takes nothing is.
  const e = await desk(g, {start: false, first: 700}); for (const key of keys) await e.pdf(key, {text: null});
  e.fs.fail = (what, path) => what === 'write' && /part$/.test(path) ? new Error('disk full') : null; e.begin(); const from = g.asked.length; await e.pass(MINUTE);
  assert.equal(count(g, from, 'GET'), 3); assert.match(e.pdfs.summary(), /^이 컴퓨터의 파일을 읽거나 쓰지 못했습니다\. 나중에 다시 시도합니다\./);
});

test('without the network it waits, and goes on when it is there', async () => {
  const g = google(), a = await desk(g, {start: false}); await a.pdf('PDF00001');
  a.Z.offline = true; a.begin(); await a.pass(MINUTE); assert.match(a.pdfs.summary(), /^인터넷에 연결되어 있지 않습니다\./);
  a.Z.offline = false; await a.pass(11 * MINUTE); assert.ok(inDrive(g).PDF00001); assert.match(a.pdfs.summary(), /^마지막 동기화/);
});

test('it stops where it can be taken up again', async () => {
  const g = google(), {a, b} = await two(g, Array.from({length: 6}, (_, i) => 'PDF0000' + i));
  let n = 0; g.fail = method => { if (method === 'PUT' && ++n === 3) setImmediate(() => a.end()); return null; };
  a.begin(); await a.pass(MINUTE); const sent = g.all('pdf').length, from = g.asked.length;
  assert.ok(sent >= 2 && sent <= 3, String(sent)); await a.pass(HOUR); assert.equal(g.asked.length, from); assert.equal(Object.keys(a.ledger().files).length, sent === 3 && a.ledger().files[g.all('pdf')[2].properties.key] ? 3 : 2);
  // The window opens its attachments as it did before.
  assert.equal(a.win.ZoteroPane.viewAttachment.name, 'viewAttachment');
  g.fail = null; a.begin(); await a.pass(MINUTE); assert.deepEqual([g.all('pdf').length, new Set(g.all('pdf').map(file => file.properties.key)).size], [6, 6]);
  // While one comes down: nothing half is left.
  n = 0; g.fail = method => { if (method === 'GET' && ++n === 2) { setImmediate(() => b.end()); } return null; };
  b.begin(); await b.pass(MINUTE); assert.ok(!b.fs.in(b.Z.DataDirectory.dir).some(name => name.includes('.part'))); assert.deepEqual([...a.Z.logged, ...b.Z.logged], []);
});

test('while it is off nothing is asked, read or changed', async () => {
  for (const settings of [{googlePDFs: 'off'}, {syncPlace: 'webdav'}, {syncPlace: 'folder'}]) {
    const g = google(), a = await desk(g, {settings, start: false}), was = a.win.ZoteroPane.viewAttachment; let read = 0;
    const get = a.account.vault.get; a.account.vault.get = () => { read++; return get(); };
    await a.pdf('PDF00001'); await a.pdf('PDF00002', {text: null}); a.begin(); const from = a.fs.asked.length; await a.pdf('PDF00003', {text: null}, {told: true}); await a.pass(8 * HOUR); await a.open('PDF00002');
    assert.deepEqual([g.asked.length, a.fs.asked.length - from, read, a.win.ZoteroPane.viewAttachment === was, a.pdfs.summary(), a.ledger()], [0, 0, 0, true, '꺼져 있습니다.', null]);
    assert.ok(!a.pdfs.has(a.item('PDF00002')));
  }
  // Turned on it begins at once, and turned off it ends at once.
  const g = google(), a = await desk(g, {mode: 'off', start: false}); for (let i = 0; i < 6; i++) await a.pdf('PDF0000' + i); a.begin();
  await a.set({googlePDFs: 'all'}); assert.notEqual(a.win.ZoteroPane.viewAttachment.name, 'viewAttachment'); await a.pass(2000); assert.equal(g.all('pdf').length, 6);
  const more = google(), b = await desk(more, {start: false}); for (let i = 0; i < 6; i++) await b.pdf('PDF0000' + i);
  let n = 0; more.fail = method => { if (method === 'PUT' && ++n === 2) setImmediate(() => b.set({googlePDFs: 'off'})); return null; }; b.begin(); await b.pass(HOUR);
  assert.ok(more.all('pdf').length <= 2); assert.deepEqual([b.pdfs.summary(), b.win.ZoteroPane.viewAttachment.name], ['꺼져 있습니다.', 'viewAttachment']);
  // While the plugin checks itself, either.
  const c = await desk(g, {start: false}); c.Z.Prefs.set('extensions.style-custom.selfCheck', true); const from = g.asked.length; c.begin(); await c.pdfs.run(); await c.pass(HOUR); assert.equal(g.asked.length, from);
});

test('nobody is signed in: it begins when somebody is', async () => {
  const g = google(), a = await desk(g, {signedIn: false, start: false}); await a.pdf('PDF00001'); a.begin(); await a.pass(HOUR);
  assert.deepEqual([g.asked.length, a.pdfs.summary()], [0, '구글 드라이브에 연결되면 시작합니다.']);
  await a.account.signIn(a.runtime.google); await a.calm(); await a.pass(2000); assert.ok(inDrive(g).PDF00001);
  // The access is taken back: whether that stands is asked once an hour, and nothing is lost.
  g.revoke(); await a.pdf('PDF00002', {}, {told: true}); await a.pass(HOUR); const from = g.asked.length; await a.pass(8 * HOUR);
  assert.deepEqual([g.since(from), a.pdfs.summary(), a.pdfs.wrong()], [Array(8).fill('TOKEN '), '구글 드라이브에 연결되면 시작합니다.', true]);
  await a.account.signIn(a.runtime.google); await a.calm(); await a.pass(2000); assert.ok(inDrive(g).PDF00002); assert.equal(g.all('pdf').length, 2); assert.equal(a.pdfs.wrong(), false);
});

test('what Google refuses for a while it takes afterwards, without anybody doing something about it', async () => {
  for (const [status, reason, says] of [[403, 'domainPolicy', /^구글 드라이브에 연결되면/], [401, 'authError', /^구글 드라이브가 요청을 받지 않았습니다\(HTTP 401\)/], [400, 'badRequest', /\(HTTP 400\)/]]) {
    const g = google(), a = await desk(g, {start: false}); await a.pdf('PDF00001'); a.begin(); await a.pass(12 * MINUTE); assert.ok(inDrive(g).PDF00001);
    g.fail = method => method === 'TOKEN' ? null : {status, body: {error: {code: status, errors: [{reason}]}}};
    await a.pdf('PDF00002', {}, {told: true}); await a.pass(40 * MINUTE); assert.match(a.pdfs.summary(), says); assert.equal(a.pdfs.wrong(), true);
    g.fail = null; await a.pass(HOUR + MINUTE); assert.ok(inDrive(g).PDF00002, reason); assert.match(a.pdfs.summary(), /^마지막 동기화/); assert.equal(a.pdfs.wrong(), false);
  }
});

test('a page that something in the network shows in Google\'s place is no Drive with nothing in it', async () => {
  const g = google(), a = await desk(g, {start: false}); for (const key of ['PDF00001', 'PDF00002']) await a.pdf(key); a.begin(); await a.pass(2 * MINUTE);
  const own = a.Z.HTTP.request, page = {status: 200, response: new TextEncoder().encode('<title>blocked</title>').buffer, getResponseHeader: () => null}; let on = true;
  a.Z.HTTP.request = (method, address, options) => on && address.startsWith('https://www.googleapis.com/') ? Promise.resolve(page) : own(method, address, options);
  a.change('PDF00001', '%PDF with notes'); await a.run(); await a.pass(HOUR);
  assert.match(a.pdfs.summary(), /^구글 드라이브가 답하지 않았습니다\. 나중에 다시 시도합니다\. · 구글 드라이브에 있는 PDF 2개/);
  on = false; const from = g.asked.length; await a.pass(2 * HOUR); assert.deepEqual([inDrive(g).PDF00001, count(g, from, 'PUT'), g.all('pdf').length], ['%PDF with notes', 1, 2]);
});

test('two computers that begin together send each PDF once, or nearly so', async () => {
  const g = google(), clock = timers(g), keys = Array.from({length: 40}, (_, i) => 'PDF000' + (10 + i)), all = [];
  g.slow = true;
  for (const first of [100, 500]) { const d = await desk(g, {timers: clock, start: false, first}); for (const key of keys) await d.pdf(key); all.push(d); }
  for (const d of all) d.begin(); await all[0].pass(2 * MINUTE);
  const sent = g.all('pdf').length; assert.ok(sent >= 40 && sent < 52, String(sent));
  // Of two the older counts on both, and with that they are in step.
  const from = g.asked.length; for (const d of all) await d.run(); assert.equal(count(g, from, 'PUT', 'GET', 'NAME'), 0);
  const [key] = [...keys].sort((a, b) => g.of(b).length - g.of(a).length), [older] = g.of(key).sort((a, b) => a.born - b.born || (a.id < b.id ? -1 : 1));
  await all[0].pass(11 * MINUTE); all[0].change(key, '%PDF changed'); await all[0].run(); await all[1].run(); assert.deepEqual([all[1].text(key), older.bytes.toString()], ['%PDF changed', '%PDF changed']);
});

test('of two that were changed and sent in the same moment none is written over the other', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001']); a.begin(); b.begin(); await a.pass(23 * MINUTE); assert.equal(b.text('PDF00001'), '%PDF of PDF00001');
  a.change('PDF00001', '%PDF changed here'); g.pass(5); b.change('PDF00001', '%PDF changed there, too');
  // Both have asked, and have been told of the version from before, when the first one sends.
  let other = null; g.fail = method => { if (method === 'PUT' && !other) other = b.pdfs.run(); return null; };
  const start = a.pdfs.run(); await start; await other; await a.pass(12 * MINUTE); await a.run(); await b.run();
  assert.deepEqual([a.text('PDF00001'), b.text('PDF00001')], ['%PDF changed here', '%PDF changed there, too']);
  assert.ok([a, b].some(d => /서로 다르게 바뀐 1개/.test(d.pdfs.summary())));
});

test('a later version is known by what it came after', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001']); a.begin(); await a.pass(MINUTE); b.begin(); await b.pass(MINUTE); await b.end();
  // Three times while the other computer is off.
  for (const text of ['%PDF 2', '%PDF 3', '%PDF 4']) { await a.pass(11 * MINUTE); a.change('PDF00001', text); await a.run(); }
  assert.equal(g.of('PDF00001')[0].properties.past.split(' ').length, 4); b.begin(); await b.run(); assert.equal(b.text('PDF00001'), '%PDF 4');
  // Changed in the Drive itself, by another app or by hand.
  const [file] = g.of('PDF00001'); file.bytes = Buffer.from('%PDF marked on a tablet'); file.at = g.now; await a.pass(11 * MINUTE); await a.run(); await b.run();
  assert.deepEqual([a.text('PDF00001'), b.text('PDF00001')], ['%PDF marked on a tablet', '%PDF marked on a tablet']);
  a.change('PDF00001', '%PDF and here again'); await a.run(); await b.run(); assert.equal(b.text('PDF00001'), '%PDF and here again');
  // However often it is changed, what is noted of it stays short.
  for (let i = 0; i < 15; i++) { await a.pass(11 * MINUTE); a.change('PDF00001', '%PDF time ' + i); await a.run(); } assert.equal(g.of('PDF00001')[0].properties.past.length, 12 * 9 - 1);
  // And Zotero's own sync may have brought it before.
  await b.end(); b.change('PDF00001', '%PDF time 14'); await a.pass(11 * MINUTE); a.change('PDF00001', '%PDF the last'); await a.run(); b.begin(); await b.run(); assert.equal(b.text('PDF00001'), '%PDF the last');
  assert.deepEqual([...a.Z.logged, ...b.Z.logged], []);
});

test('a computer that was away for many versions of a PDF gets the latest', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002']); a.begin(); b.begin(); await a.pass(12 * MINUTE); assert.equal(b.text('PDF00002'), '%PDF of PDF00002'); await b.end();
  for (let i = 1; i <= 50; i++) { a.change('PDF00001', '%PDF with ' + i + ' notes'); await a.run(); }
  b.begin(); await b.pass(2 * MINUTE); assert.equal(b.text('PDF00001'), '%PDF with 50 notes'); assert.doesNotMatch(b.pdfs.summary(), /서로 다르게/);
  // And what it changes then comes after all of them.
  b.change('PDF00001', '%PDF with one of b\'s'); await b.run(); await a.run(); assert.equal(a.text('PDF00001'), '%PDF with one of b\'s'); assert.equal(g.of('PDF00001').length, 1);
});

test('an earlier version that is put back here does not go up for a later one', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002', 'PDF00003']), both = [a, b]; for (const d of both) d.begin(); await a.pass(12 * MINUTE);
  const was = new Map(both.map(d => [d, d.at('PDF00001')]));
  for (const key of ['PDF00001', 'PDF00002', 'PDF00003']) a.change(key, '%PDF with highlights'); await a.run(); await b.run(); assert.equal(b.text('PDF00001'), '%PDF with highlights');
  // With the time it had: by Zotero's own sync, whose server has no room for the later one, or from a backup. Here or there, it is the later one that stays.
  for (const d of both) { await a.pass(11 * MINUTE); d.change('PDF00001', '%PDF of PDF00001', was.get(d)); await d.run(); assert.deepEqual([d.text('PDF00001'), inDrive(g).PDF00001], ['%PDF with highlights', '%PDF with highlights']); }
  // Zotero tells of what it has brought, and that is looked at soon: the reader goes on with the later one.
  b.change('PDF00001', '%PDF of PDF00001', was.get(b)); b.pdfs.arrived([b.item('PDF00001').id]); await b.pass(21000); assert.equal(b.text('PDF00001'), '%PDF with highlights');
  // With a later time than the Drive's, as after a new name, nobody can tell what the reader wants. Neither is lost, and they are told.
  b.change('PDF00002', '%PDF of PDF00002'); assert.match(await b.run(), /서로 다르게 바뀐 1개는 그대로 두었습니다\(PDF00002\.pdf\)\./); assert.deepEqual([b.text('PDF00002'), inDrive(g).PDF00002], ['%PDF of PDF00002', '%PDF with highlights']);
  b.change('PDF00002', '%PDF, and on with this one'); assert.doesNotMatch(await b.run(), /서로 다르게/); await a.run(); assert.equal(a.text('PDF00002'), '%PDF, and on with this one');
  // A computer that has an earlier one and has never looked gets the later one, whatever the time.
  const c = await desk(g, {first: 900, start: false}); await c.pdf('PDF00003', {at: g.now + 5}); c.begin(); await c.run(); assert.equal(c.text('PDF00003'), '%PDF with highlights');
  assert.deepEqual([...a.Z.logged, ...b.Z.logged, ...c.Z.logged], []);
});

test('two different files sent for one PDF in the same moment both stay', async () => {
  const g = google(), {a, b} = await two(g, []); await a.pdf('PDF00001', {text: '%PDF one'}); await b.pdf('PDF00001', {text: '%PDF two'});
  a.begin(); await a.pass(MINUTE); const [one] = g.of('PDF00001');
  // (As if the first had not been there yet when the second looked.)
  one.trashed = true; b.begin(); await b.pass(MINUTE); one.trashed = false; assert.equal(g.of('PDF00001').length, 2);
  await b.pass(12 * MINUTE); assert.match(await b.run(), /서로 다르게 바뀐 1개/); await a.run();
  assert.deepEqual([a.text('PDF00001'), b.text('PDF00001')], ['%PDF one', '%PDF two']);
});

test('what was put there just now may take a while to be found', async () => {
  const g = google(); g.lag = 3; const a = await desk(g, {start: false}); await a.pdf('PDF00001'); await a.pdf('PDF00002');
  a.begin(); await a.pass(MINUTE); await a.run(); a.change('PDF00001', '%PDF changed'); await a.run(); await a.run(); await a.pass(12 * MINUTE); await a.run();
  assert.deepEqual([g.all('pdf').length, inDrive(g).PDF00001], [2, '%PDF changed']);
});

test('what is gone from the Drive goes up again, and nothing is deleted there', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002', 'PDF00003']);
  a.begin(); await a.pass(MINUTE); for (const file of g.all()) file.trashed = true;
  await a.pass(11 * MINUTE); assert.equal(g.all('pdf').length, 0); await a.run(); assert.equal(g.all('pdf').length, 3); assert.equal(g.all('home').length, 1); await a.pass(11 * MINUTE);
  // Between two looks: the one that is asked for is not there any longer, and the rest comes.
  g.files.delete(g.of('PDF00002')[0].id); b.begin();
  g.fail = (method, name) => { if (method === 'GET' && name === 'PDF00001') for (const file of g.of('PDF00003')) g.files.delete(file.id); return null; };
  await b.pass(MINUTE); await b.pass(12 * MINUTE); assert.deepEqual([b.text('PDF00001'), b.text('PDF00002')], ['%PDF of PDF00001', null]);
  // A PDF that is deleted in Zotero stays there.
  g.fail = null; a.item('PDF00001').deleted = true; await a.item('PDF00001').saveTx(); await a.run(); assert.equal(g.of('PDF00001').length, 1);
  // One that changed here after its file there was deleted is a new one.
  await a.pass(11 * MINUTE); for (const file of g.of('PDF00003')) g.files.delete(file.id); await a.run(); await a.pass(11 * MINUTE); a.change('PDF00003', '%PDF changed'); const [{id}] = g.of('PDF00003'); g.files.delete(id);
  await a.pass(12 * MINUTE); await a.run(); assert.deepEqual([g.of('PDF00003').length, inDrive(g).PDF00003], [1, '%PDF changed']); assert.deepEqual(b.Z.logged, []);
});

test('an empty file in the Drive is not brought, and gets what belongs in it', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001']), file = g.put({name: 'PDF00001.pdf', what: 'pdf', key: 'PDF00001', text: ''});
  b.begin(); await b.pass(MINUTE); assert.equal(b.text('PDF00001'), null); a.begin(); await a.pass(MINUTE); await b.run();
  assert.deepEqual([g.of('PDF00001').map(one => one.id), b.text('PDF00001')], [[file.id], '%PDF of PDF00001']);
});

test('another account is another place', async () => {
  const g = google(), a = await desk(g, {start: false}); await a.pdf('PDF00001'); a.begin(); await a.pass(MINUTE);
  await a.account.signIn(a.runtime.google, {who: 'other@example.test'}); await a.calm(); a.change('PDF00001', '%PDF changed'); await a.pass(3000);
  assert.deepEqual(g.all('pdf').map(file => [file.who, file.bytes.toString()]), [['made.up@example.test', '%PDF of PDF00001'], ['other@example.test', '%PDF changed']]);
  assert.equal(a.ledger().at, CLIENT + ' other@example.test');
  // Back in the first: what it has is older, but nobody can tell, for what both had is not known any longer.
  await a.account.signIn(a.runtime.google); await a.calm(); await a.pass(3000); assert.match(a.pdfs.summary(), /서로 다르게 바뀐 1개/);
});

test('it waits while Zotero syncs', async () => {
  const g = google(), a = await desk(g, {start: false}); await a.pdf('PDF00001'); a.Z.Sync.Runner.syncInProgress = true; a.begin();
  let waits = 0; const delay = a.Z.Promise.delay; a.Z.Promise.delay = ms => { if (ms === 2000 && ++waits === 30) a.Z.Sync.Runner.syncInProgress = false; return delay(ms); };
  await a.pass(MINUTE); assert.ok(waits >= 30); assert.ok(inDrive(g).PDF00001);
});

test('a new PDF does not wait for all the old ones', async () => {
  const g = google(), a = await desk(g, {start: false}), order = []; for (let i = 10; i < 40; i++) await a.pdf('PDF000' + i, {added: '2020-01-01 00:00:00'}); await a.pdf('RECENT01');
  g.fail = (method, name) => { if (method === 'PUT') { order.push(name); g.pass(MINUTE); } return null; };
  a.begin(); await a.pass(MINUTE + 1000); assert.equal(order[0], 'RECENT01'); const n = order.length; assert.ok(n >= 5 && n < 31, String(n));
  assert.match(a.pdfs.summary(), /마지막 동기화|올리는 중/);
  await a.pdf('NEWONE01', {}, {told: true}); await a.pass(8 * MINUTE); const at = order.indexOf('NEWONE01'); assert.ok(at > 0 && at <= n + 6, at + ' after ' + n);
  await a.pass(2 * HOUR); assert.deepEqual([order.length, new Set(order).size], [32, 32]);
});

test('the status tells how far it is', async () => {
  const g = google(), {a, b} = await two(g, ['PDF00001', 'PDF00002', 'PDF00003']), seen = [];
  g.fail = (method, name) => { if (method === 'PUT' || method === 'GET') seen.push((method === 'PUT' ? a : b).pdfs.summary().split(' · ')[0]); return null; };
  a.begin(); await a.pass(MINUTE); b.begin(); await b.pass(MINUTE);
  assert.deepEqual(seen, ['올리는 중 1/3', '올리는 중 2/3', '올리는 중 3/3', '받는 중 1/3', '받는 중 2/3', '받는 중 3/3']);
  assert.match(a.pdfs.summary(), /^마지막 동기화/);
});

test('before it is turned on the reader sees what would go up', async () => {
  const g = google({limit: 15 * 2 ** 30}), a = await desk(g, {mode: 'off', start: false}); await a.pdf('PDF00001'); await a.pdf('PDF00002'); await a.pdf('PDF00003', {text: null}); a.begin(); await a.runtime.google.remember();
  assert.equal(await a.pdfs.notice(), '이 컴퓨터에 PDF 2개(1 MB)가 있습니다. 켜면 구글 드라이브에 없는 것을 올립니다.');
  g.used = 15 * 2 ** 30 - 400 * MB; await a.pass(11 * MINUTE); assert.match(await a.pdfs.notice(), /구글 드라이브에 남은 공간이 400 MB뿐이라 다 올라가지 않을 수 있습니다\.$/);
  await a.set({googlePDFs: 'all'}); assert.equal(await a.pdfs.notice(), '');
  // What Zotero only links to does not go up, and the reader is told so, also while it is on.
  const LINKS = '연결된 파일로 둔 PDF 2개는 올리지 않습니다. 올리려면 Zotero의 도구 → 첨부 관리 → ‘링크한 파일을 보관한 파일로 변환’으로 먼저 되돌리세요.';
  await a.linked('LINKED01', '/home/reader/a.pdf'); await a.linked('LINKED02', 'attachments:b.pdf'); await a.linked('LINKED03', '/home/reader/c.pdf', {deleted: true}); await a.linked('LINKED04', '/home/reader/d.txt', {contentType: 'text/plain'}); await a.linked('LINKED05', '/home/reader/e.pdf', {libraryID: 5});
  assert.equal(await a.pdfs.notice(), LINKS); await a.set({googlePDFs: 'off'}); g.used = 0; await a.pass(11 * MINUTE); assert.equal(await a.pdfs.notice(), '이 컴퓨터에 PDF 2개(1 MB)가 있습니다. 켜면 구글 드라이브에 없는 것을 올립니다. ' + LINKS);
  await a.set({googlePDFs: 'off', syncPlace: 'folder'}); assert.equal(await a.pdfs.notice(), '');
});

test('what was noted of a copied or broken data folder does no harm', async () => {
  const g = google(), a = await desk(g, {start: false}); await a.pdf('PDF00001'); a.fs.put('/home/reader/Zotero/style-custom-google.json', '{"at": 5, "files": ["x"]'); a.begin(); await a.pass(MINUTE);
  assert.ok(inDrive(g).PDF00001); assert.equal(a.Z.logged.length, 1); assert.ok(a.ledger().files.PDF00001.h);
  // The folder on another computer: nothing is read again.
  const fs = files(() => g.now); for (const one of a.fs.all.values()) if (!one.folder) fs.put(one.path, one.text, one.at);
  const b = await desk(g, {fs, first: 500, start: false}); await b.add('attachment', {key: 'PDF00001', linkMode: 1, contentType: 'application/pdf', path: 'storage:PDF00001.pdf'}); b.begin(); const from = g.asked.length; await b.pass(MINUTE);
  assert.equal(count(g, from, 'PUT', 'GET'), 0); assert.equal(fs.asked.filter(([what]) => what === 'read').length, 1);
});
