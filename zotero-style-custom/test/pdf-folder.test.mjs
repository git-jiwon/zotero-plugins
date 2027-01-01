/* PDFs in the folder a drive's app keeps (src/pdf-folder.js): moving them there, new ones, the base directory, and putting
   paths right, over the made-up library of pdf-library.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {shelf, files, DATE} from './pdf-library.mjs';
const {match} = createRequire(import.meta.url)('../src/pdf-folder.js');
const MINUTE = 60000, uri = key => 'http://zotero.org/users/7654321/items/' + key;
const base = c => c.Z.Prefs.get('baseAttachmentPath'), opens = async (c, key) => !!await c.item(key).getFilePathAsync();
// Papers with one PDF each, by the number in their names.
async function some(c, n) { for (let i = 1; i <= n; i++) { await c.paper('PAPER00' + i); await c.pdf('PDF0000' + i, {parent: 'PAPER00' + i, name: `Paper ${i}.pdf`}); } }

for (const windows of [false, true]) test(`a PDF is moved with all it has, and the one before goes to the bin (${windows ? 'Windows' : 'macOS'})`, async () => {
  const c = await shelf({windows}), {Z} = c, told = [];
  await c.paper('PAPER001', {collections: ['COLL0001']});
  await c.pdf('PDF00001', {parent: 'PAPER001', name: 'Kim 2020.pdf', at: 1234567, title: 'Kim 2020', tags: [{tag: 'method'}, {tag: 'auto', type: 1}], note: `<a href="zotero://open-pdf/library/items/PDF00001?page=2">here</a>`, relations: [['dc:relation', uri('OTHER001')]], page: 4, aloud: {page: 2}});
  await c.mark('MARK0001', 'PDF00001'); await c.mark('MARK0002', 'PDF00001', {deleted: true}); await c.mark('MARK0003', 'PDF00001', {external: true});
  await c.paper('OTHER001', {relations: [['dc:relation', uri('PDF00001')]]});
  await c.note('NOTE0001', `<span data-annotation="%7B%22attachmentURI%22%3A%22http%3A%2F%2Fzotero.org%2Fusers%2F7654321%2Fitems%2FPDF00001%22%7D"></span><a href="zotero://open-pdf/library/items/PDF00001?annotation=MARK0001">p. 1</a> PDF00001`);
  await c.note('NOTE0002', '<p>/items/PDF000012</p>');
  c.fs.put(c.storage('PDF00001', '.zotero-ft-cache'), 'its text'); c.fs.put(c.storage('PDF00001', '.zotero-reader-state'), '{"pageIndex":4}');
  await Z.Fulltext.indexItems([c.item('PDF00001').id]);
  if (!windows) delete Z.Fulltext.registerQueueDrainObserver;   // as in Zotero 9
  Z.observers.push((event, type, ids, extra) => told.push([event, Z.Items.get(ids[0])?.key, extra[ids[0]].skipSelect]));

  const {first, second, after} = await c.moveAll(), made = c.after('PDF00001'), old = c.item('PDF00001');
  assert.ok(first.includes('PDF 1개(1 MB)') && first.includes(c.home) && first.includes('한 번 더 누르면 시작합니다.'), first);
  assert.match(second, /^옮기기 시작했습니다/); assert.match(after, /^PDF 1개를 옮겼습니다\. 원래 첨부는 Zotero 휴지통에 있습니다\./);
  assert.deepEqual(c.inDrive(), ['Zotero/Kim 2020.pdf']);
  const copy = c.fs.file(c.join(c.home, 'Kim 2020.pdf'));
  assert.equal(copy.text, '%PDF of PDF00001'); assert.equal(copy.at, 1234567, 'the time of the file is kept');
  assert.equal(made.attachmentPath, 'attachments:Kim 2020.pdf', 'written from the base directory on, the same on every computer');
  assert.equal(base(c), c.home); assert.equal(Z.Prefs.get('saveRelativeAttachmentPath'), true);
  assert.ok(await opens(c, made.key));
  // What it is in Zotero.
  const {key, version, linkMode, path, relations, note, ...is} = made.toJSON(), {key: k, version: v, linkMode: l, filename, md5, mtime, relations: r, note: n, deleted, ...was} = old.toJSON();
  assert.deepEqual(is, was); assert.equal(is.dateModified, DATE.replace('T', ' '), 'nothing of the paper was changed today');
  assert.deepEqual(relations, {'dc:relation': [uri('OTHER001')], 'dc:replaces': [uri('PDF00001')]});
  assert.ok(note.includes(`/items/${made.key}?page=2`), 'its own note names it');
  assert.equal(old.deleted, true); assert.ok(c.fs.file(c.storage('PDF00001', 'Kim 2020.pdf')), 'the first file stays until the bin is emptied');
  assert.deepEqual(c.marks(made.key), ['MARK0001', 'MARK0002']); assert.deepEqual(c.marks('PDF00001'), ['MARK0003'], 'what is in the PDF itself is read from it again');
  for (const mark of ['MARK0001', 'MARK0002']) assert.equal(c.item(mark).dateModified, DATE);
  assert.ok(c.item('OTHER001').getRelationsByPredicate('dc:relation').includes(uri(made.key)));
  // The notes with its highlights.
  const text = c.item('NOTE0001').getNote();
  assert.ok(text.includes(`%2Fitems%2F${made.key}%22`) && text.includes(`/library/items/${made.key}?annotation=MARK0001`), text);
  assert.ok(text.endsWith(' PDF00001'), 'its name in a sentence is left alone'); assert.equal(c.item('NOTE0002').getNote(), '<p>/items/PDF000012</p>');
  // What Zotero keeps beside it.
  assert.equal(c.fs.file(c.storage(made.key, '.zotero-ft-cache')).text, 'its text');
  assert.deepEqual(c.db.prepare('SELECT itemID FROM fulltextItems').all().map(row => row.itemID), [made.id]); assert.equal(Z.Fulltext.begun, windows ? 1 : 0, 'its search is filled again');
  assert.equal(c.fs.file(c.storage(made.key, '.zotero-reader-state')).text, '{"pageIndex":4}');
  assert.equal(made.getAttachmentLastPageIndex(), 4); assert.deepEqual(made.getAttachmentLastReadAloudPosition(), {page: 2});
  // And the plugin: once, though Zotero tells of a new PDF, too.
  await c.pass(3 * MINUTE);
  assert.deepEqual(c.handed, [['store', 'PDF00001', made.key, old.id], ['reader', '1-PDF00001', '1-' + made.key, 16]]);
  assert.ok(told.filter(([event]) => event !== 'trash').every(([,, skip]) => skip), 'the list stays where it is');
  assert.deepEqual(Z.logged, []);
  await c.end();
});

test('only the reader\'s own stored PDFs are moved, in the library or with no paper', async () => {
  const c = await shelf();
  await c.paper('PAPER001'); await c.paper('PAPER002', {deleted: true});
  await c.pdf('ALONE001', {collections: ['COLL0001']});
  await c.pdf('STORED01', {parent: 'PAPER001', linkMode: 0});
  await c.pdf('BINNED01', {parent: 'PAPER001', deleted: true}); await c.pdf('BINNED02', {parent: 'PAPER002'});
  await c.pdf('GROUP001', {libraryID: 3}); await c.pdf('PUBLIC01', {inPublications: true});
  await c.pdf('EPUB0001', {parent: 'PAPER001', contentType: 'application/epub+zip', name: 'book.epub'});
  await c.linked('LINKED01', '/home/reader/elsewhere.pdf'); await c.pdf('NOFILE01', {parent: 'PAPER001', text: null});
  const open = await c.pdf('OPEN0001', {parent: 'PAPER001'}), resting = await c.pdf('OPEN0002', {parent: 'PAPER001'});
  c.Z.Reader._readers.push({itemID: open.id}); c.runtime.windows.set({tabs: [{itemID: resting.id}]}, {});
  const {first, after} = await c.moveAll();
  assert.match(first, /^PDF 4개/); assert.match(first, /이 컴퓨터에 파일이 없는 1개는 그대로 둡니다\./);
  assert.match(after, /^PDF 2개를 옮겼습니다\. 열려 있는 2개는 닫은 뒤에 다시 누르세요\./);
  assert.deepEqual(c.inDrive(), ['Zotero/ALONE001.pdf', 'Zotero/STORED01.pdf']);
  assert.deepEqual(c.after('ALONE001').toJSON().collections, ['COLL0001'], 'one with no paper stays in its collection');
  for (const key of ['GROUP001', 'PUBLIC01', 'EPUB0001', 'NOFILE01', 'OPEN0001', 'OPEN0002', 'BINNED02']) assert.equal(c.after(key), null, key);
  // Closed, they go with the next press.
  c.Z.Reader._readers.length = 0; c.runtime.windows.clear();
  assert.match((await c.moveAll()).after, /^PDF 2개를 옮겼습니다/);
  assert.match(await c.say('move'), /^옮길 PDF가 없습니다\./);
  await c.end();
});

test('a file that is there already is never written over, and every name is one that all systems take', async () => {
  const c = await shelf(), long = '긴 제목의 논문 '.repeat(30);
  c.fs.put(c.join(c.home, 'Kim 2020.pdf'), 'the reader\'s own');
  const names = {PDF00001: 'Kim 2020.pdf', PDF00002: 'Kim 2020.pdf', PDF00003: 'What is it? a "test".PDF', PDF00004: long + '.pdf', PDF00005: 'noending', PDF00006: '가'.normalize('NFD') + '.pdf', PDF00007: 'ends with a dot..pdf'};
  for (const [key, name] of Object.entries(names)) await c.pdf(key, {name});
  await c.moveAll();
  const path = key => c.after(key).attachmentPath.slice('attachments:'.length);
  assert.equal(c.fs.file(c.join(c.home, 'Kim 2020.pdf')).text, 'the reader\'s own');
  assert.deepEqual(['PDF00001', 'PDF00002'].map(path), ['Kim 2020 2.pdf', 'Kim 2020 3.pdf']);
  assert.equal(path('PDF00003'), 'What is it a test.pdf'); assert.equal(path('PDF00005'), 'noending.pdf'); assert.equal(path('PDF00006'), '가.pdf'); assert.equal(path('PDF00007'), 'ends with a dot.pdf');
  const cut = path('PDF00004');
  assert.ok(Buffer.byteLength(cut) <= 240 && c.join(c.home, cut).length <= 250 && long.startsWith(cut.slice(0, -4)) && cut.length > 50, cut);
  for (const key of Object.keys(names)) assert.ok(await opens(c, c.after(key).key), key);
  await c.end();
});

test('where the file cannot be written nothing changes: no half a file, no item, no end to what was there', async () => {
  for (const fault of [Object.assign(new Error('no space left'), {half: true}), Object.assign(new Error(''), {half: true, silent: true})]) {
    const c = await shelf();
    await some(c, 4);
    const items = c.Z.items.size;
    c.fs.fail = (what, path) => what === 'copy' && path.startsWith(c.home) ? fault : null;
    const {after} = await c.moveAll();
    assert.match(after, /^PDF 0개를 옮겼습니다\. 3개는 옮기지 못했습니다\. 드라이브 폴더에 파일을 쓰지 못했습니다\. 드라이브 앱의 상태와 남은 공간을 확인하세요\./, 'after three in a row it ends');
    assert.deepEqual(c.inDrive(), []); assert.equal(c.Z.items.size, items);
    for (const key of ['PDF00001', 'PDF00004']) assert.equal(c.item(key).deleted, false);
    await c.end();
  }
});

test('where Zotero cannot make the change all of it is taken back, in its tables and in memory, and the copy goes', async () => {
  const c = await shelf(), fails = {add: one => !one.id, mark: one => one.key === 'MARK0002', note: one => one.key === 'NOTE0001', old: one => one.key === 'PDF00001' && one.deleted};
  await some(c, 1);
  await c.mark('MARK0001', 'PDF00001'); await c.mark('MARK0002', 'PDF00001'); await c.note('NOTE0001', '/items/PDF00001'); await c.paper('OTHER001', {relations: [['dc:relation', uri('PDF00001')]]});
  const all = () => JSON.stringify([[...c.rows], [...c.Z.items].map(([id, {d}]) => [id, d]), c.db.prepare('SELECT * FROM itemAttachments').all(), c.db.prepare('SELECT * FROM itemRelations').all()]), before = all();
  for (const [at, here] of Object.entries(fails)) {
    c.Z.failSave = one => here(one) ? new Error('made up: ' + at) : null;
    const {after} = await c.moveAll();
    assert.ok(after.includes('1개는 옮기지 못했습니다. Zotero에서 첨부를 바꾸지 못했습니다: made up: ' + at), after);
    assert.equal(all(), before, at); assert.deepEqual(c.inDrive(), [], at);
    assert.ok([...c.Z.items.values()].every(item => !item.changed.size), 'nothing is left that a later save would bring');
  }
  c.Z.failSave = null;
  assert.match((await c.moveAll()).after, /^PDF 1개를 옮겼습니다/); assert.deepEqual(c.marks(c.after('PDF00001').key), ['MARK0001', 'MARK0002']);
  await c.end();
});

test('what cannot be handed over beside the PDF does not keep it from being moved', async () => {
  const c = await shelf();
  await some(c, 1);
  c.fs.put(c.storage('PDF00001', '.zotero-ft-cache'), 'its text'); c.fs.put(c.storage('PDF00001', '.zotero-reader-state'), '{}');
  c.Z.Fulltext.transferItemIndex = async () => { throw new Error('made up: index'); }; c.runtime.fileReplaced = () => { throw new Error('made up: store'); };
  c.fs.fail = (what, path) => what === 'copy' && path.endsWith('.zotero-reader-state') ? new Error('made up: state') : null;
  assert.match((await c.moveAll()).after, /^PDF 1개를 옮겼습니다/);
  assert.deepEqual(c.db.prepare('SELECT itemID FROM fulltextItems').all().map(row => row.itemID), [c.after('PDF00001').id], 'then it is read for the index again');
  assert.deepEqual(c.Z.logged.map(error => error.message), ['made up: store', 'made up: index', 'made up: state', 'made up: store']);
  assert.deepEqual(c.handed, [['reader', '1-PDF00001', '1-' + c.after('PDF00001').key, 16]], 'nor one of them the other');
  await c.end();
});

test('a press while it goes on ends it after the PDF in hand, and the next ones go on from there', async () => {
  const c = await shelf();
  await some(c, 6);
  await c.pdfs.move(); await c.pdfs.move();
  while (!c.after('PDF00002')) await c.Z.Promise.delay();
  assert.match(c.pdfs.summary(), /^옮기는 중 \d\/6/);
  assert.equal(await c.pdfs.move(), '지금 옮기는 PDF까지 마치고 멈춥니다.'); assert.match(c.pdfs.summary(), /^멈추는 중…/);
  await assert.rejects(c.pdfs.fix(), /PDF를 옮기는 중입니다/);
  await c.calm();
  const done = c.inDrive().length;
  assert.ok(done >= 2 && done < 6, String(done));
  assert.ok(c.pdfs.summary().startsWith(`PDF ${done}개를 옮겼습니다. 멈췄습니다. 다시 누르면 남은 것을 이어서 옮깁니다.`), c.pdfs.summary());
  assert.match((await c.moveAll()).first, new RegExp(`^PDF ${6 - done}개`)); assert.equal(c.inDrive().length, 6);
  await c.end();
});

test('turning it off ends the moving after the PDF in hand, and while it is off nothing is counted', async () => {
  const c = await shelf(), {DB} = c.Z, ask = DB.valueQueryAsync;
  let asked = 0;
  await some(c, 6);
  await c.pdfs.move(); await c.pdfs.move();
  while (!c.after('PDF00002')) await c.Z.Promise.delay();
  c.runtime.settings.drivePDFs = false; await c.calm();
  const done = c.inDrive().length;
  assert.ok(done >= 2 && done < 6, String(done));
  DB.valueQueryAsync = (...rest) => { asked++; return ask(...rest); };
  c.time.pass(MINUTE); assert.equal(c.pdfs.summary(), '꺼져 있습니다.'); await c.calm(); assert.equal(asked, 0);
  c.runtime.settings.drivePDFs = true; c.pdfs.summary(); await c.calm();
  assert.equal(c.pdfs.summary(), `PDF ${done}개를 옮겼습니다. 멈췄습니다. 다시 누르면 남은 것을 이어서 옮깁니다. 원래 첨부는 Zotero 휴지통에 있습니다. · 드라이브 폴더에서 여는 PDF ${done}개 · Zotero 안에 있는 PDF ${6 - done}개`);
  await c.end();
});

test('a first press is forgotten after a while, and a folder that goes away ends the moving with a reason', async () => {
  const c = await shelf();
  await some(c, 3);
  assert.match(await c.say('move'), /한 번 더 누르면 시작합니다\.$/); c.time.pass(6 * MINUTE);
  assert.match(await c.say('move'), /한 번 더 누르면 시작합니다\.$/, 'asked anew'); assert.deepEqual(c.inDrive(), []);
  await c.pdfs.move();
  while (!c.after('PDF00001')) await c.Z.Promise.delay();
  c.fs.away.add(c.drive);
  await c.calm(); await c.calm();
  assert.match(c.pdfs.summary(), /^PDF 1개를 옮겼습니다\. 1개는 옮기지 못했습니다\. 드라이브 폴더가 지금 없습니다\./);
  await assert.rejects(c.pdfs.move(), /드라이브 폴더가 지금 없습니다/); await assert.rejects(c.pdfs.fix(), /드라이브 폴더가 지금 없습니다/); await assert.rejects(c.pdfs.prepare(), /드라이브 폴더가 지금 없습니다/);
  await c.end();
});

test('while Zotero syncs nothing is moved', async () => {
  const c = await shelf();
  await some(c, 1);
  c.Z.Sync.Runner.syncInProgress = true;
  await c.pdfs.move(); await c.pdfs.move();
  for (let i = 0; i < 200; i++) await c.Z.Promise.delay();
  assert.deepEqual(c.inDrive(), []);
  c.Z.Sync.Runner.syncInProgress = false; await c.calm();
  assert.deepEqual(c.inDrive(), ['Zotero/Paper 1.pdf']);
  await c.end();
});

test('a new PDF goes to the folder by itself once it has its paper and some minutes have passed', async () => {
  const c = await shelf();
  await c.paper('PAPER001');
  await c.pdf('NEWPDF01', {parent: 'PAPER001', version: 0}, {told: true});
  await c.pdf('SYNCED01', {parent: 'PAPER001', version: 12}, {told: true});
  await c.pdf('WAITING1', {version: 0}, {told: true}); await c.pdf('NOPAPER1', {version: 0}, {told: true});
  const open = await c.pdf('READING1', {parent: 'PAPER001', version: 0}, {told: true});
  c.Z.Reader._readers.push({itemID: open.id});
  assert.deepEqual(Object.keys(c.runtime.cache.newPDFs).sort(), ['NEWPDF01', 'NOPAPER1', 'READING1', 'WAITING1']);
  await c.pass(2 * MINUTE); assert.deepEqual(c.inDrive(), []);
  assert.match(c.pdfs.summary(), /곧 옮길 새 PDF 4개/);
  await c.pass(3 * MINUTE); assert.deepEqual(c.inDrive(), ['Zotero/NEWPDF01.pdf']);
  // Zotero has found out which paper it is.
  const late = c.item('WAITING1'); late.parentItemID = c.item('PAPER001').id; await late.saveTx();
  await c.pass(3 * MINUTE); assert.deepEqual(c.inDrive(), ['Zotero/NEWPDF01.pdf', 'Zotero/WAITING1.pdf']);
  await c.pass(40 * MINUTE); assert.deepEqual(Object.keys(c.runtime.cache.newPDFs), ['READING1'], 'one with no paper stays in Zotero');
  c.Z.Reader._readers.length = 0;
  await c.pass(3 * MINUTE); assert.equal(c.inDrive().length, 3); assert.equal(c.runtime.cache.newPDFs, undefined);
  assert.equal(c.after('SYNCED01'), null, 'the computer that it was added on moves it');
  assert.deepEqual(c.Z.logged, []);
  await c.end();
});

test('new PDFs wait over a restart, and for the folder; turned off, they are let go', async () => {
  const c = await shelf();
  await c.paper('PAPER001'); await c.pdf('NEWPDF01', {parent: 'PAPER001', version: 0}, {told: true});
  await c.end(); c.time.pass(60 * MINUTE); c.fs.away.add(c.drive);
  c.begin();
  await c.pass(20 * MINUTE); assert.deepEqual(Object.keys(c.runtime.cache.newPDFs), ['NEWPDF01']); assert.equal(c.item('NEWPDF01').deleted, false); assert.deepEqual(c.Z.logged, [], 'a drive that is not there is nothing to report');
  c.fs.away.clear();
  await c.pass(10 * MINUTE); assert.deepEqual(c.inDrive(), ['Zotero/NEWPDF01.pdf']);
  await c.pdf('NEWPDF02', {parent: 'PAPER001', version: 0}, {told: true}); c.runtime.settings.drivePDFs = false;
  await c.pass(10 * MINUTE); assert.equal(c.runtime.cache.newPDFs, undefined); assert.equal(c.inDrive().length, 1);
  await c.pdf('NEWPDF03', {parent: 'PAPER001', version: 0}, {told: true}); assert.equal(c.runtime.cache.newPDFs, undefined);
  c.runtime.settings.drivePDFs = true; c.runtime.settings.syncPlace = 'webdav';
  await c.pdf('NEWPDF04', {parent: 'PAPER001', version: 0}, {told: true}); assert.equal(c.runtime.cache.newPDFs, undefined);
  await c.end();
});

test('a new PDF that cannot be moved is tried three times, and does not keep the next from it', async () => {
  const c = await shelf();
  await c.paper('PAPER001'); await c.pdf('BROKEN01', {parent: 'PAPER001', version: 0}, {told: true}); await c.pdf('NEWPDF01', {parent: 'PAPER001', version: 0}, {told: true});
  c.Z.failSave = one => one.key === 'BROKEN01' ? new Error('made up') : null;
  await c.pass(15 * MINUTE);
  assert.deepEqual(c.inDrive(), ['Zotero/NEWPDF01.pdf']); assert.equal(c.runtime.cache.newPDFs, undefined); assert.equal(c.item('BROKEN01').deleted, false);
  assert.equal(c.Z.logged.length, 6, 'each time the error, and what the reader would be told');
  await c.end();
});

test('the base directory the reader has stays: the PDFs go to the folder in it, or into it', async () => {
  const outer = await shelf();
  outer.Z.Prefs.set('baseAttachmentPath', outer.drive); await some(outer, 1); await outer.moveAll();
  assert.equal(base(outer), outer.drive); assert.equal(outer.after('PDF00001').attachmentPath, 'attachments:Zotero/Paper 1.pdf');
  const inner = await shelf(), papers = inner.fs.folder(inner.join(inner.drive, 'Papers'));
  inner.Z.Prefs.set('baseAttachmentPath', papers); await some(inner, 1); await inner.moveAll();
  assert.equal(base(inner), papers); assert.deepEqual(inner.inDrive(), ['Papers/Paper 1.pdf']); assert.equal(inner.after('PDF00001').attachmentPath, 'attachments:Paper 1.pdf');
  const away = await shelf(), disk = away.fs.folder('/home/reader/PDFs');
  away.Z.Prefs.set('baseAttachmentPath', disk); await some(away, 1);
  for (const what of ['prepare', 'move']) await assert.rejects(away.pdfs[what](), error => error.message.includes('드라이브 폴더 밖에 있습니다: ' + disk) && error.message.includes('고급 → 파일 및 폴더'));
  assert.equal(base(away), disk); assert.deepEqual(away.inDrive(), []);
  for (const c of [outer, inner, away]) await c.end();
});

test('a base directory that is not on this computer: the folder in the drive that has the PDFs takes its place, and no other', async () => {
  const c = await shelf({windows: true, drive: 'H:\\My Drive'}), old = 'G:\\My Drive\\Zotero';
  c.fs.folder('C:\\Users\\reader\\AppData\\Local\\Google\\DriveFS');
  c.Z.Prefs.set('baseAttachmentPath', old);
  for (const n of [1, 2, 3]) { await c.linked('LINKED0' + n, `attachments:Paper ${n}.pdf`); c.fs.put(c.join(c.home, `Paper ${n}.pdf`), 'x'); }
  await c.pdfs.prepare();
  assert.equal(base(c), c.home, 'the drive has another letter now');
  const d = await shelf(), disk = '/media/disk/PDFs';
  d.Z.Prefs.set('baseAttachmentPath', disk);
  for (const n of [1, 2, 3]) await d.linked('LINKED0' + n, `attachments:Paper ${n}.pdf`);
  d.fs.put(d.join(d.home, 'Paper 1.pdf'), 'one of the same name');
  for (const what of ['prepare', 'move', 'fix']) await assert.rejects(d.pdfs[what](), error => error.message.includes('이 컴퓨터에 없습니다: ' + disk), what);
  assert.equal(base(d), disk, 'a disk that is not connected now');
  // Nothing is written from it: then it is of no use to anybody.
  for (const n of [1, 2, 3]) await d.item('LINKED0' + n).eraseTx();
  await d.pdfs.prepare(); assert.equal(base(d), d.home);
  await c.end(); await d.end();
});

test('the second computer: what the first has put into the drive opens as soon as this is turned on', async () => {
  for (const inner of ['Zotero', 'Papers', 'Work/Papers', '']) {
    const c = await shelf({settings: {drivePDFs: false}}), at = c.join(c.drive, ...inner.split('/').filter(Boolean));
    c.fs.folder(c.join(c.drive, 'Photos')); c.fs.folder(c.join(c.drive, 'Work', 'Letters'));
    for (let n = 1; n <= 40; n++) { await c.linked('LINKED' + String(n).padStart(2, '0'), `attachments:sub/Paper ${n}.pdf`); if (n % 7) c.fs.put(c.join(at, 'sub', `Paper ${n}.pdf`), 'x'); }
    assert.equal(await c.pdfs.notice(), '다른 컴퓨터가 드라이브 폴더로 옮긴 PDF가 40개 있습니다. 켜면 이 컴퓨터에서도 열립니다.');
    assert.equal(await opens(c, 'LINKED01'), false);
    await c.pdfs.prepare(); c.runtime.settings.drivePDFs = true;
    assert.equal(base(c), at, inner); assert.ok(await opens(c, 'LINKED01')); assert.equal(await c.pdfs.notice(), '');
    await c.end();
  }
  const none = await shelf({settings: {drivePDFs: false}});
  assert.equal(await none.pdfs.notice(), ''); await none.end();
});

test('PDF paths: nothing to do is said, and a path of this computer alone becomes one for all', async () => {
  const c = await shelf();
  assert.equal(await c.say('fix'), 'Zotero의 연결된 첨부 파일 기본 디렉토리를 이 폴더로 정합니다: /home/reader/My Drive/Zotero. 한 번 더 누르면 고칩니다.');
  assert.equal(await c.say('fix'), '기본 디렉토리를 정했습니다.');
  assert.equal(await c.say('fix'), 'PDF 0개의 경로를 확인했습니다. 고칠 것이 없습니다.');
  const inside = c.fs.put(c.join(c.home, 'sub', 'Inside.pdf'), 'x'), outside = c.fs.put('/home/reader/Desktop/Outside.pdf', 'x');
  await c.linked('INSIDE01', inside); await c.linked('OUTSIDE1', outside); await c.linked('FINE0001', 'attachments:sub/Inside.pdf');
  const first = await c.say('fix');
  assert.equal(first, 'PDF 1개의 경로를 다른 컴퓨터에서도 열리게 바꿉니다. 드라이브 폴더 밖에 있어 이 컴퓨터에서만 열리는 PDF: 1개. 한 번 더 누르면 고칩니다.');
  assert.equal(c.item('INSIDE01').attachmentPath, inside, 'nothing is changed by the first press');
  assert.equal(await c.say('fix'), 'PDF 1개의 경로를 고쳤습니다. 드라이브 폴더 밖에 있어 이 컴퓨터에서만 열리는 PDF: 1개.');
  assert.equal(c.item('INSIDE01').attachmentPath, 'attachments:sub/Inside.pdf'); assert.equal(c.item('INSIDE01').dateModified, DATE);
  assert.equal(c.item('OUTSIDE1').attachmentPath, outside);
  assert.match(await c.say('fix'), /^PDF 3개의 경로를 확인했습니다\. 고칠 것이 없습니다\. 드라이브 폴더 밖에/);
  await c.end();
});

test('PDF paths: one that lies deeper in the drive has the drive itself as the base directory', async () => {
  const c = await shelf(), path = c.fs.put(c.join(c.drive, 'Papers', 'Kim 2020.pdf'), 'x');
  await c.linked('LINKED01', path);
  assert.match(await c.say('fix'), /이 폴더로 정합니다: \/home\/reader\/My Drive\. PDF 1개의 경로를/); await c.say('fix');
  assert.equal(base(c), c.drive); assert.equal(c.item('LINKED01').attachmentPath, 'attachments:Papers/Kim 2020.pdf'); assert.ok(await opens(c, 'LINKED01'));
  await c.end();
});

test('PDF paths: a file that was put elsewhere in the folder is found by its folders and its name, and not by chance', async () => {
  const c = await shelf({windows: true}), put = (...names) => c.fs.put(c.join(c.home, ...names), 'x');
  c.Z.Prefs.set('baseAttachmentPath', c.home); c.Z.Prefs.set('saveRelativeAttachmentPath', true);
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) { await c.linked('GOOD000' + n, `attachments:Good ${n}.pdf`); put(`Good ${n}.pdf`); }
  await c.linked('OTHERPC1', '/Users/reader/Library/CloudStorage/GoogleDrive-reader@example.test/My Drive/Zotero/2020/Kim.pdf'); put('2020', 'KIM.pdf'); put('2021', 'Kim.pdf');
  await c.linked('RENAMED1', 'attachments:old folder/A name that is long enough.pdf'); put('new folder', 'A name that is long enough.pdf');
  await c.linked('SHORT001', 'attachments:old folder/p1.pdf'); put('new folder', 'p1.pdf');
  await c.linked('TWICE001', 'attachments:old folder/A long name that is there twice.pdf'); put('a', 'A long name that is there twice.pdf'); put('b', 'A long name that is there twice.pdf');
  await c.linked('GONE0001', 'D:\\Papers\\Gone for good and not here.pdf');
  put('zotelier-records', 'Gone for good and not here.pdf'); put('.hidden', 'Gone for good and not here.pdf');
  const first = await c.say('fix');
  assert.equal(first, '경로가 어긋난 PDF 2개를 드라이브 폴더에서 찾았습니다. 드라이브 폴더에서 찾지 못한 PDF: 3개. 드라이브 앱이 아직 받지 않았을 수 있습니다. 한 번 더 누르면 고칩니다.');
  // One that changed after the first press is not touched.
  const meanwhile = c.item('RENAMED1'); meanwhile.attachmentPath = 'attachments:elsewhere.pdf'; await meanwhile.saveTx();
  assert.match(await c.say('fix'), /^PDF 1개의 경로를 고쳤습니다\./);
  assert.equal(c.item('OTHERPC1').attachmentPath, 'attachments:2020/KIM.pdf'); assert.ok(await opens(c, 'OTHERPC1')); assert.equal(c.item('RENAMED1').attachmentPath, 'attachments:elsewhere.pdf');
  assert.equal(c.item('SHORT001').attachmentPath, 'attachments:old folder/p1.pdf'); assert.equal(c.item('TWICE001').attachmentPath, 'attachments:old folder/A long name that is there twice.pdf');
  await c.end();
});

test('PDF paths: where most are not where they should be the base directory is another one here, and no path is written anew', async () => {
  const c = await shelf(), wrong = c.fs.folder(c.join(c.drive, 'Wrong')), right = c.join(c.drive, 'Right');
  c.Z.Prefs.set('baseAttachmentPath', wrong);
  for (const n of [1, 2, 3, 4, 5, 6]) { await c.linked('LINKED0' + n, `attachments:Paper ${n}.pdf`); c.fs.put(c.join(right, `Paper ${n}.pdf`), 'x'); }
  assert.equal(await c.say('fix'), `Zotero의 연결된 첨부 파일 기본 디렉토리를 이 폴더로 정합니다: ${right}. 한 번 더 누르면 고칩니다.`); await c.say('fix');
  assert.equal(base(c), right); for (const n of [1, 6]) { assert.equal(c.item('LINKED0' + n).attachmentPath, `attachments:Paper ${n}.pdf`); assert.ok(await opens(c, 'LINKED0' + n)); }
  await c.end();
});

test('an error while paths are put right leaves that one as it was and goes on', async () => {
  const c = await shelf();
  c.Z.Prefs.set('baseAttachmentPath', c.home);
  for (const n of [1, 2, 3]) await c.linked('LINKED0' + n, c.fs.put(c.join(c.home, `Paper ${n}.pdf`), 'x'));
  c.Z.failSave = one => one.key === 'LINKED02' ? new Error('made up') : null;
  await c.say('fix');
  assert.equal(await c.say('fix'), 'PDF 2개의 경로를 고쳤습니다.');
  assert.deepEqual(['LINKED01', 'LINKED02', 'LINKED03'].map(key => c.item(key).attachmentPath), ['attachments:Paper 1.pdf', c.join(c.home, 'Paper 2.pdf'), 'attachments:Paper 3.pdf']);
  assert.equal(c.item('LINKED02').changed.size, 0);
  await c.end();
});

test('a linked PDF that the sync brings takes over what this computer had of the one before, whatever is set here', async () => {
  const c = await shelf({settings: {syncPlace: 'webdav', drivePDFs: false}});
  await c.paper('PAPER001'); const old = await c.pdf('PDF00001', {parent: 'PAPER001'});
  const replaces = {relations: [['dc:replaces', uri('PDF00001')]], version: 9, parent: 'PAPER001'};
  c.Z.Sync.Runner.syncInProgress = true; c.Z.Reader._readers.push({itemID: old.id});
  await c.linked('LINKED01', 'attachments:Kim.pdf', replaces, {told: true});
  await c.linked('UNKNOWN1', 'attachments:New.pdf', {relations: [['dc:replaces', uri('NEVERWAS')]], version: 9}, {told: true});
  await c.linked('PLAIN001', 'attachments:Plain.pdf', {version: 9}, {told: true});
  await c.pass(MINUTE);
  assert.deepEqual(c.handed, [['store', 'PDF00001', 'LINKED01', old.id], ['store', 'NEVERWAS', 'UNKNOWN1', 0], ['reader', '1-NEVERWAS', '1-UNKNOWN1', 0]], 'what was made of the one that is open is still written');
  c.Z.Reader._readers.length = 0; c.handed.length = 0;
  await c.pass(2 * MINUTE);
  assert.deepEqual(c.handed, [['store', 'PDF00001', 'LINKED01', old.id], ['reader', '1-PDF00001', '1-LINKED01', 0]], 'and the reading of it once more');
  // Two linked files that Zotero merged are no move.
  c.handed.length = 0;
  await c.linked('MERGED01', '/a.pdf'); await c.linked('MERGED02', '/b.pdf', {relations: [['dc:replaces', uri('MERGED01')]], version: 9}, {told: true});
  await c.pass(2 * MINUTE); assert.deepEqual(c.handed, []);
  await c.end();
});

test('Zotero\'s own way back to a stored file takes it along, and the PDF is not moved again', async () => {
  const c = await shelf();
  await c.paper('PAPER001');
  const linked = await c.linked('LINKED01', 'attachments:Kim.pdf', {parent: 'PAPER001', relations: [['dc:replaces', uri('PDF00001')]]});
  const stored = await c.pdf('STORED01', {parent: 'PAPER001', version: 0, relations: [['dc:replaces', uri('PDF00001')]]}, {told: true});
  await linked.eraseTx();
  await c.pass(10 * MINUTE);
  assert.deepEqual(c.handed, [['store', 'LINKED01', 'STORED01', linked.id], ['reader', '1-LINKED01', '1-STORED01', 16]]);
  assert.deepEqual(c.inDrive(), []); assert.equal(stored.deleted, false);
  await c.end();
});

test('what came while the plugin was off is looked after at the next start', async () => {
  const c = await shelf({start: false, settings: {drivePDFs: false}}), reader = name => c.fs.put(c.join(c.Z.DataDirectory.dir, 'style-custom-reader', name), '{}');
  for (const n of [1, 2, 3]) { await c.pdf('PDF0000' + n, {deleted: true}); await c.linked('LINKED0' + n, 'attachments:x.pdf', {relations: [['dc:replaces', uri('PDF0000' + n)]]}); }
  reader('1-PDF00001.state.json'); reader('1-PDF00002.state.json'); reader('1-LINKED02.state.json'); reader('1-PDF00003.struct.json');
  c.begin(); await c.pass(MINUTE);
  const id = n => c.item('PDF0000' + n).id;
  assert.deepEqual(c.handed, [['store', 'PDF00001', 'LINKED01', id(1)], ['store', 'PDF00002', 'LINKED02', id(2)], ['store', 'PDF00003', 'LINKED03', id(3)], ['reader', '1-PDF00001', '1-LINKED01', 0]]);
  await c.end();
});

test('with the self-check nothing is done by itself', async () => {
  const c = await shelf({start: false});
  c.Z.Prefs.set('extensions.style-custom.selfCheck', true); c.begin();
  await c.paper('PAPER001'); await c.pdf('NEWPDF01', {parent: 'PAPER001', version: 0}, {told: true});
  await c.pass(20 * MINUTE); assert.deepEqual(c.inDrive(), []); assert.equal(c.runtime.cache.newPDFs, undefined);
  await c.end();
});

test('turned off or on its way out, what is in hand is finished and nothing new is begun', async () => {
  const c = await shelf();
  await some(c, 5);
  await c.pdfs.move(); await c.pdfs.move();
  while (!c.fs.asked.some(([what]) => what === 'copy')) await c.Z.Promise.delay();
  await c.end();
  const n = c.inDrive().length;
  assert.ok(n >= 1 && n < 5); assert.equal([...c.Z.items.values()].filter(item => item.isLinkedFileAttachment()).length, n, 'no file without its item');
  await c.calm(); assert.equal(c.inDrive().length, n);
});

test('which file a lost path means', () => {
  const index = all => { const map = new Map(); for (const path of all) { const name = path.split('/').pop().toLowerCase(); map.set(name, [...(map.get(name) || []), path]); } return map; };
  assert.equal(match('attachments:2020/a.pdf', index(['2020/a.pdf', '2021/a.pdf'])), '2020/a.pdf');
  assert.equal(match('C:\\x\\2020\\a.pdf', index(['y/2020/A.pdf', 'b/a.pdf'])), 'y/2020/A.pdf');
  assert.equal(match('/x/y/a.pdf', index(['z/a.pdf'])), null, 'a short name can be a chance');
  assert.equal(match('/x/y/a name to tell.pdf', index(['z/a name to tell.pdf'])), 'z/a name to tell.pdf');
  assert.equal(match('/x/y/a.pdf', index(['1/x/y/a.pdf', '2/x/y/a.pdf'])), null);
  assert.equal(match('/x/' + '가나다라마바사아자차카타파하'.normalize('NFD') + '가나.pdf', index(['가나다라마바사아자차카타파하가나.pdf'])), '가나다라마바사아자차카타파하가나.pdf');
  assert.equal(match('/x/none.pdf', index([])), null);
});
