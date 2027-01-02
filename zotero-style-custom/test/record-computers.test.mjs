/* The plugin itself on several computers: its runtime, its saved file and its reader, over the made-up server and Zotero of
   record-server.mjs. What records come to together is in record-merge.test.mjs, how they are carried in
   record-sync.test.mjs; here is what the reader of a paper sees of it. Every key, paper and word is made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {parseHTML} from 'linkedom';
import {dav, disk, zotero, PAPERS, SECRETS, RecordSync} from './record-server.mjs';
const require = createRequire(import.meta.url);
const Model = require('../src/data.js'), Runtime = require('../src/runtime.js'), Store = require('../src/store.js'), I18N = require('../src/i18n.js');
const Settings = require('../src/settings.js');
I18N.load(require('../src/strings.js').en);

const CSS = fs.readFileSync(new URL('../content/reader-assist.css', import.meta.url), 'utf8');
const STORE = '/data/style-custom.json', READER = '/data/style-custom-reader/', KEPT = '/data/style-custom-sync/';
/* linkedom's windows have Node's own clock. A short wait of the plugin's is over at once; a long one (eight seconds to take
   a deletion back, the next run of the sync) when a test says so, and so is the second before the first run while `holding`. */
const realTimeout = globalThis.setTimeout, realClear = globalThis.clearTimeout, held = new Map();
let holdID = 0, long = 2000;
globalThis.setTimeout = (work, ms = 0, ...rest) => {
  if (ms < long) return realTimeout(work, Math.min(ms, 15), ...rest);
  const id = {hold: ++holdID, unref() {}}; held.set(id.hold, {work, ms}); return id;
};
globalThis.clearTimeout = id => { if (id?.hold) held.delete(id.hold); else realClear(id); };
const later = async (most = Infinity) => { for (const [id, {work, ms}] of [...held]) if (ms <= most) { held.delete(id); work(); } await turns(); };
const holding = async work => { long = 500; try { return await work(); } finally { long = 2000; } };
const turns = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise(done => setImmediate(done)); };
const until = async (check, what = check) => { for (const end = Date.now() + 20000; Date.now() < end; await new Promise(done => realTimeout(done, 5))) if (await check()) return; throw new Error('never came: ' + what); };

/* A small paper as paper-text.js reads it: pages from 0, lines at [x, y, width, height]. */
const PARAGRAPHS = [[0, 'DNA polymerases drive PCR.'], [2, 'Libraries were screened by compartmentalised self-replication.'], [3, 'Variant M7 retained 80 percent activity after 30 minutes at 95 C.']];
const PAPER = {
  title: 'A made-up paper', abstract: 'We evolved a polymerase that tolerates 95 C.',
  sections: PARAGRAPHS.map(([page, text], i) => ({heading: ['Introduction', 'Methods', 'Results'][i], level: 1, page, kind: 'body', paragraphs: [{sentences: [{text, page, rects: [[72, 100, 300, 12]]}]}]})),
  captions: [], references: [{text: 'Smith J. 2020. A paper.', page: 9}], footnotes: [], skipped: {headers: [], footers: [], pageNumbers: [], equations: [], tables: [], other: []}, stats: {pages: 10}
};
const SIZES = Array.from({length: 10}, () => ({width: 612, height: 792, transform: [1, 0, 0, -1, 0, 792], rotation: 0}));

/* One computer. `first`: the first itemID of its library, and the time its PDFs were saved. `files`: another computer's
   data folder, copied. `legacy`: what the older plugin's own file holds. */
async function computer(server, {first = 100, on = true, files, prefs = {}, bytes = 1000, library = PAPERS, legacy = {}} = {}) {
  const Z = zotero(server, {library, first}), io = disk(files, () => server.now), c = {Z, io, asked: [], answers: [], server};
  const children = (item, what) => [...Z.items.values()].filter(one => one.parentID === item.id && !!one.isNote?.() === (what === 'notes') && !one.deleted).map(one => one.id);
  function paper(item) {
    let tags = [], fields = {title: 'A made-up paper', abstractNote: PAPER.abstract, extra: ''}, next = null;
    Object.assign(item, {
      isEditable: () => true, hasChanged: () => !!next, getTags: () => structuredClone((next || {tags}).tags), setTags(value) { next = {...(next || {tags, fields}), tags: structuredClone(value)}; },
      getField: name => String((next || {fields}).fields[name] ?? ''), setField(name, value) { next = {tags, fields, ...next}; next.fields = {...next.fields, [name]: String(value)}; },
      _clearChanged() { next = null; }, async save() { if (next) ({tags, fields} = next); next = null; }, async saveTx() { await this.save(); }, async reload() {},
      getAttachments: () => children(item, 'files'), getNotes: () => children(item, 'notes'), getCreators: () => [], getCollections: () => [], relatedItems: [], addRelatedItem() {}, removeRelatedItem() {},
      addRelation(_, uri) { item.replaces = [...item.replaces, uri]; }, removeRelation(_, uri) { item.replaces = item.replaces.filter(one => one !== uri); }, getRelationsByPredicate: () => item.replaces
    });
  }
  function child(item) {
    Object.defineProperty(item, 'parentItemID', {get: () => item.parentID, set(id) { item.parentID = id; }});
    return Object.assign(item, {isRegularItem: () => false, getField: () => '', getTags: () => [], async save() {}, async saveTx() {}});
  }
  c.noteItem = (key, parentID, html) => {
    const id = Math.max(...Z.items.keys()) + 1, note = child({id, key, libraryID: 1, parentID, deleted: false, isNote: () => true, isEditable: () => true, getNote: () => html, setNote(text) { html = text; }});
    Z.items.set(id, note); return note;
  };
  for (const item of Z.items.values()) (item.parentID ? file : paper)(item);
  function file(item, at = first) {
    const path = '/lib/' + item.key + '.pdf';
    Object.assign(child(item), {isAttachment: () => true, isPDFAttachment: () => true, attachmentReaderType: 'pdf', getFilePathAsync: async () => path, getAnnotations: () => []});
    io.files.set(path, {text: '%'.repeat(bytes), at});
    io.files.set(READER + item.libraryID + '-' + item.key + '.struct.json', {text: JSON.stringify({v: 2, extractor: '1.2', sig: bytes + ':' + at, structured: PAPER, sizes: SIZES, fallback: false}), at: 1});
    return item;
  }
  /* What Zotero has once a PDF was moved into the drive (pdf-folder.js; test/pdf-folder.test.mjs has the move itself): another
     attachment with a key of its own, which names the one before, and that one in the bin. `stored`: moved back, by Zotero's
     own command, which erases the linked one. Zotero says that it was added, unless the plugin is not there to hear it. */
  c.move = (from, key, {stored = false, heard = true} = {}) => {
    const old = Z.item(from), id = Math.max(...Z.items.keys()) + 1, paper = Z.items.get(old.parentID);
    const item = file({id, key, libraryID: 1, parentID: old.parentID, deleted: false, replaces: stored ? [...old.replaces] : [Z.URI.getItemURI(old)]}, first + 333);
    Object.assign(item, {isLinkedFileAttachment: () => !stored, isStoredFileAttachment: () => stored, getRelationsByPredicate: () => item.replaces});
    Z.items.set(id, item); paper.pdfs = paper.pdfs.map(one => one === old ? item : one);
    if (heard) c.runtime.pdfs.arrived([id]);
    if (stored) Z.items.delete(old.id); else old.deleted = true;
    return item;
  };
  // The plugin looks at what has come a few seconds later.
  c.followed = () => later(5000);
  for (const [name, value] of Object.entries({language: 'en-US', syncRecords: on, aiServer: 'custom', aiEndpoint: 'https://ai.example.test/v1/chat/completions', aiModel: 'model-' + first, aiKey: 'made-up', ...prefs})) Z.Prefs.set('extensions.style-custom.' + name, value);
  Object.assign(io, {copy: async (a, b) => { io.files.set(b, {...io.files.get(a)}); }, read: async path => new TextEncoder().encode(io.files.get(path).text)});
  Object.assign(Z.Prefs, {registerObserver: () => 1, unregisterObserver() {}});
  const libraryOf = Z.Libraries.get;
  Object.assign(Z.Libraries, {get: id => ({...libraryOf(id), editable: true}), getAll: () => [{libraryID: 1}]});
  Z.Items.getAsync = async id => Z.Items.get(id);
  Z.Items.getAll = async () => [...Z.items.values()].filter(item => !item.deleted && !(item.parentID && !item.isNote?.()));
  Z.URI.getItemURI = item => Z.URI.getLibraryURI(item.libraryID) + '/items/' + item.key;
  Z.Item = function () {
    const made = c.noteItem('NOTE' + String(Z.items.size).padStart(4, '0'), null, '');
    return made;
  };
  const webdav = Z.HTTP.request;
  Object.assign(Z, {
    locale: 'en-US', isMac: true, errors: [], logError(error) { Z.errors.push(error); },
    ItemTreeManager: {registerColumn: options => 'column-' + options.dataKey, unregisterColumn() {}, refreshColumns() {}}, PreferencePanes: {register: async () => 'pane', unregister() {}},
    DB: {executeTransaction: async work => work(), queryAsync: async () => []}, Reader: {_readers: []}, getMainWindow: () => null, getMainWindows: () => [],
    PDFWorker: {getFullText: async () => ({text: 'Plain text.'})}, Utilities: {Internal: {copyTextToClipboard() {}}}, File: {getResourceAsync: async () => CSS, putContentsAsync: async () => {}}
  });
  // What goes to the AI is an address in words; the server's is one that Zotero made.
  Z.HTTP.request = async (method, url, options) => {
    if (typeof url !== 'string') return webdav.call(Z.HTTP, method, url, options);
    if (url.endsWith('.css')) return {status: 200, response: CSS};
    c.asked.push(JSON.parse(options.body));
    const content = await (c.answers.shift() ?? 'An answer.');
    return {status: 200, response: {choices: [{message: {content}}]}, responseText: '', getResponseHeader: () => 'application/json'};
  };
  c.start = async () => {
    const runtime = c.runtime = new Runtime({Zotero: Z, model: Model, legacy, marquee: {attach: () => () => {}}, reading: {attach: () => () => {}}, io, paths: {join: (...parts) => parts.join('/')}, storage: Store.create({io, path: STORE})});
    c.sync = runtime.recordSync;
    await runtime.start({id: 'zotelier@example.test', version: '0.1', rootURI: 'file:///plugin/'});
    await c.sync.reckon();
    return c;
  };
  c.state = key => c.runtime.state(Z.item(key));
  c.stop = async () => { for (const r of Z.Reader._readers.slice()) await r.made.close(); await c.runtime.stop(); };
  c.run = async () => { assert.equal(await c.sync.run(), true, JSON.stringify(c.sync.status())); await turns(); };
  c.item = key => Z.item(key);
  // Seconds on a page from 1, as the reading clock counts them.
  c.read = (key, page, seconds, pdf = 0) => c.runtime.addReading(Z.item(key), seconds, {attachmentID: Z.item(key).pdfs[pdf].id, pageIndex: page - 1, totalPages: 10});
  c.own = key => c.runtime.cache.items['1:' + key]?.seconds || 0;
  c.saved = pdf => { const kept = io.files.get(READER + '1-' + pdf + '.state.json'); return kept ? JSON.parse(kept.text) : null; };

  /* The PDF is opened in a window of its own, with the panel open. */
  c.open = async pdf => {
    const {document: doc, window: win} = parseHTML('<html><head></head><body><div id="split-view"></div><span id="bar"></span></body></html>'), viewDoc = parseHTML('<html><body></body></html>').document;
    const attachment = Z.item(pdf), r = {win, doc, caret: null};
    Object.defineProperty(doc, 'activeElement', {configurable: true, get: () => r.caret || doc.body});
    const reader = {type: 'pdf', itemID: attachment.id, tabID: 'tab', _window: win, made: r, navigate: async () => {}, _internalReader: {_state: {primaryViewStats: {pageIndex: 2, pagesCount: 10}}, _primaryView: {_iframeWindow: {document: viewDoc}}},
      _iframeWindow: {document: doc, closed: false, setTimeout: (...all) => setTimeout(...all), navigator: {platform: 'MacIntel'}}};
    const service = c.runtime.readerAssist, bar = service.mountToolbar({reader, doc, container: doc.getElementById('bar')});
    Object.assign(r, {
      // Zotero's window comes round every second.
      look: async () => { service.sync(win, [reader], 'tab'); await turns(20); },
      session: () => service.sessions().find(one => one.reader === reader), data: () => r.session().data, panel: () => doc.querySelector('[data-sc-ra]'),
      press: async node => { assert.ok(node && !node.disabled, 'a button to press'); node.dispatchEvent(new win.Event('click', {bubbles: true})); await turns(20); },
      find: (text, root = r.panel()) => [...root.querySelectorAll('button')].find(one => [one.textContent.trim(), one.getAttribute('aria-label'), one.title].includes(text)),
      tab: async id => { const button = r.panel().querySelector(`[data-tab="${id}"]`); if (button.getAttribute('aria-selected') !== 'true') await r.press(button); return r.panel().querySelector(`[data-pane="${id}"]`); },
      type: (node, text) => { node.textContent = text; node.dispatchEvent(new win.Event('input', {bubbles: true})); },
      ask: async (question, answer) => { c.answers.push(answer); r.type(r.panel().querySelector('.sc-ra-input'), question); await r.press(r.find('Send', r.panel().querySelector('.sc-ra-askbar'))); await until(() => !r.session().chatBusy, 'the answer to ' + question); },
      talk: () => [...r.panel().querySelectorAll('.sc-ra-messages .sc-ra-msg')].map(one => (one.querySelector('.sc-ra-md') || one).textContent.trim()),
      under: question => [...r.panel().querySelectorAll('.sc-ra-messages .sc-ra-msg-user')].find(one => one.querySelector('.sc-ra-md').textContent === question).nextElementSibling,
      drop: question => r.press(r.under(question).children[1]),
      putRight: async (question, words, answer) => { await r.press(r.under(question).children[0]); const card = r.panel().querySelector('.sc-ra-messages .sc-ra-edit[data-edit="question"]'); r.type(card.querySelector('.sc-ra-edit-box'), words); c.answers.push(answer); await r.press(r.find('Send', card)); await until(() => !r.session().chatBusy); },
      summary: () => r.panel().querySelector('.sc-ra-summary').textContent,
      // (linkedom's innerText folds line breaks, which a browser keeps.)
      note: () => { const box = r.panel().querySelector('[data-pane="note"] .sc-st-note'); return Object.defineProperty(box, 'innerText', {configurable: true, get: () => box.textContent}); },
      // What is waiting to be saved is in the file.
      kept: () => until(() => { const s = r.session(); return !s.saveTimer && !s.writing && !s.changed; }, 'the save'),
      close: async () => { await r.kept(); service.sync(win, [], null); Z.Reader._readers.splice(Z.Reader._readers.indexOf(reader), 1); bar?.remove?.(); await turns(); }
    });
    Z.Reader._readers.push(reader);
    await r.look();
    // It opens by itself where a summary is made on opening, and where it was open last.
    if (!r.session().open) await r.press(doc.querySelector('#bar button[data-safe="view"]'));
    await until(() => r.session().loaded, 'the saved work');
    await r.look();
    return r;
  };
  // Opened, looked at and closed again: what the conversation says.
  c.talkOf = async pdf => { const r = await c.open(pdf), said = r.talk(); await r.close(); return said; };
  return c.start();
}
/* What Zotero's own sync brings from one computer to the other: tags, the trash, what replaced what, whose the children are,
   and notes, under the numbers they have there. */
async function zoteroSync(from, to) {
  for (const item of from.Z.items.values()) {
    const parent = item.parentID ? to.Z.item(from.Z.items.get(item.parentID).key).id : undefined, before = !item.isNote?.() && item.parentID && item.replaces?.[0]?.split('/').pop();
    const there = to.Z.item(item.key) || (before ? to.move(before, item.key, {heard: !to.runtime.stopping}) : to.noteItem(item.key, parent, ''));
    there.deleted = item.deleted;
    if (item.parentID) there.parentID = parent; else { there.replaces = [...item.replaces]; there.setTags(item.getTags()); await there.save(); }
    if (item.isNote?.()) there.setNote(item.getNote());
  }
  to.runtime.bumpState();
}
const two = (server, more = {}) => Promise.all([computer(server, {first: 100, ...more}), computer(server, {first: 5000, ...more})]);
const all = async (...computers) => { for (let i = 0; i < 2; i++) for (const c of computers) await c.run(); };
/* Closed for good. On the way nothing of ours went wrong but what the test did to the server, and neither a log nor a file
   holds anything of the login or the address. */
const over = async (...computers) => {
  const plain = (text, where) => { for (const secret of SECRETS) assert.ok(!String(text).includes(secret), where + ': ' + text); };
  for (const c of computers) {
    await c.stop();
    const logged = c.Z.logged.filter(line => !line.startsWith('HTTP ')), errors = c.Z.errors.map(error => String(error?.stack || error));
    assert.deepEqual(logged.filter(line => /record sync: \w*error\b/i.test(line)), []); assert.deepEqual(errors.filter(text => /record-(?:sync|merge)\.js/.test(text)), []);
    for (const line of [...logged, ...errors]) plain(line, 'log');
    for (const [name, file] of [...c.io.files, ...c.server.files]) { plain(name, 'name'); plain(file.text, name); }
  }
  held.clear();
};
const SAID = [['What is M7?', 'A variant.'], ['How hot?', '95 C.'], ['How long?', '30 minutes.']];

test('read and asked about on one computer, then on the other: the time adds up, the last page and the conversation go on, and each keeps only its own figures', async () => {
  const server = dav(), [a, b] = await two(server);
  await a.read('PAPER001', 4, 90); await a.read('PAPER001', 5, 30);
  let r = await a.open('PDF00001'); await r.ask(...SAID[0]); await r.close();
  await a.run(); await b.run();
  const item = b.item('PAPER001'), shown = name => b.runtime.value(name, item);
  assert.equal(b.runtime.state(item).seconds, 120);
  assert.equal(b.runtime.state(item).status, 'reading', 'read on the other computer');
  assert.equal(shown('lastRead'), a.runtime.value('lastRead', a.item('PAPER001')));
  assert.equal(b.runtime.pageProgress(item).lastPageIndex, 4); assert.equal(b.runtime.pageProgress(item).visited, 2); assert.equal(b.runtime.pageProgress(item).total, 10);
  assert.equal(b.runtime.pageProgress(item).attachmentID, item.pdfs[0].id, 'the PDF by the number it has here');
  assert.equal(b.own('PAPER001'), 0);
  r = await b.open('PDF00001'); assert.deepEqual(r.talk(), SAID[0]);
  await r.ask(...SAID[1]); assert.match(JSON.stringify(b.asked.at(-1)), /What is M7/, 'it goes on from what was said on the other');
  await r.close();
  await b.read('PAPER001', 4, 15);
  await b.run(); await a.run();
  assert.equal(a.runtime.state(a.item('PAPER001')).seconds, 135); assert.equal(b.runtime.state(item).seconds, 135);
  assert.equal(a.runtime.pageProgress(a.item('PAPER001')).pages['3'], 105, 'a page read on both');
  assert.equal(a.runtime.pageProgress(a.item('PAPER001')).lastPageIndex, 3, 'the page last on, wherever that was');
  assert.deepEqual([a.own('PAPER001'), b.own('PAPER001')], [120, 15]);
  assert.deepEqual(await a.talkOf('PDF00001'), [...SAID[0], ...SAID[1]]);
  // Once more, and after both were closed and started: nothing is added twice.
  await all(a, b); await a.stop(); await b.stop(); await a.start(); await b.start(); await all(a, b);
  for (const c of [a, b]) assert.equal(c.runtime.state(c.item('PAPER001')).seconds, 135);
  await over(a, b);
});

test('one paper open on both at the same time: what each asks, writes and reads is on both, with neither closed', async () => {
  const server = dav(), [a, b] = await two(server), ra = await a.open('PDF00001'), rb = await b.open('PDF00001');
  await Promise.all([ra.ask(...SAID[0]), a.read('PAPER001', 1, 40), a.read('PAPER001', 2, 40)]);
  await new Promise(done => realTimeout(done, 3)); await Promise.all([rb.ask(...SAID[1]), b.read('PAPER001', 1, 7)]);
  await ra.kept(); await rb.kept();
  await Promise.all([a.run(), b.run()]); await all(a, b);
  for (const r of [ra, rb]) { await r.look(); assert.deepEqual(r.talk(), [...SAID[0], ...SAID[1]]); }
  for (const c of [a, b]) { assert.equal(c.runtime.state(c.item('PAPER001')).seconds, 87); assert.equal(c.runtime.pageProgress(c.item('PAPER001')).pages['0'], 47); }
  await ra.close(); await rb.close();
  for (const c of [a, b]) assert.deepEqual(c.saved('PDF00001').chat.map(one => one.content), [...SAID[0], ...SAID[1]], 'and in the file of each');
  await over(a, b);
});

test('a conversation that comes late, or broken: what was there stays, and it is there once its file is whole', async () => {
  const server = dav(), [a, b] = await two(server);
  let r = await a.open('PDF00001'); await r.ask(...SAID[0]); await r.close(); await a.read('PAPER001', 1, 50); await all(a, b);
  assert.deepEqual(await b.talkOf('PDF00001'), SAID[0]);
  r = await a.open('PDF00001'); await r.ask(...SAID[1]); await r.close(); await a.read('PAPER001', 1, 25); await a.run();
  // The head says that there is more; the file that has it is cut off, and then the head is too.
  const id = a.runtime.cache.sync.id, name = RecordSync.paperName(id, 'u-PDF00001'), whole = server.files.get(name).text;
  server.put(name, whole.slice(0, 200)); await b.sync.run();
  assert.equal(b.runtime.state(b.item('PAPER001')).seconds, 75); assert.deepEqual(await b.talkOf('PDF00001'), SAID[0]);
  const head = server.files.get(RecordSync.headName(id)).text;
  server.put(RecordSync.headName(id), head.slice(0, 90)); await b.sync.run();
  assert.equal(b.runtime.state(b.item('PAPER001')).seconds, 75); assert.deepEqual(await b.talkOf('PDF00001'), SAID[0]);
  // Zotero started again without a network has all that was there.
  await b.stop(); b.Z.offline = true; await b.start(); assert.equal(await b.sync.run(), false);
  assert.equal(b.runtime.state(b.item('PAPER001')).seconds, 75); assert.deepEqual(await b.talkOf('PDF00001'), SAID[0]);
  b.Z.offline = false; server.put(RecordSync.headName(id), head); server.put(name, whole);
  await b.stop(); await b.start(); await b.run();
  assert.deepEqual(await b.talkOf('PDF00001'), [...SAID[0], ...SAID[1]]);
  await over(a, b);
});

test('a question deleted on one computer is gone from the other, also while it is open there, and does not come back from any file', async () => {
  const server = dav(), [a, b] = await two(server), ra = await a.open('PDF00001');
  for (const said of SAID) await ra.ask(...said);
  await ra.kept(); await all(a, b);
  const rb = await b.open('PDF00001'); assert.deepEqual(rb.talk(), SAID.flat());
  await ra.drop('How hot?'); await later(8000); await ra.kept(); await all(a, b); await rb.look();
  assert.deepEqual(rb.talk(), [...SAID[0], ...SAID[2]]);
  await rb.ask('And then?', 'Nothing.'); await rb.kept(); await all(b, a); await ra.look();
  assert.deepEqual(ra.talk(), [...SAID[0], ...SAID[2], 'And then?', 'Nothing.']);
  // The whole conversation cleared away on the other one.
  await rb.press(rb.find('Clear conversation')); await later(8000); await rb.kept(); await all(b, a); await ra.look();
  assert.deepEqual(ra.data().chat, []);
  await ra.close(); await rb.close(); await all(a, b); await a.stop(); await a.start(); await all(a, b);
  for (const c of [a, b]) assert.deepEqual(await c.talkOf('PDF00001'), []);
  await over(a, b);
});

test('what is deleted from a paper that was open when this was turned on, or while it was off again, does not come back', async () => {
  // Nothing had been saved since this was turned on when the first thing went.
  for (const all of [false, true]) {
    const server = dav(), a = await computer(server, {first: 100, on: false}), b = await computer(server, {first: 5000}), r = await a.open('PDF00001');
    for (const said of SAID.slice(0, 2)) await r.ask(...said);
    await r.kept(); await a.runtime.setSetting('syncRecords', true); await a.run(); await r.look();
    if (all) await r.press(r.find('Clear conversation')); else await r.drop('What is M7?');
    await later(8000); await r.kept(); await a.run(); await b.run(); await a.run(); await r.close();
    for (const c of [a, b]) assert.deepEqual(await c.talkOf('PDF00001'), all ? [] : SAID[1]);
    await over(a, b);
  }
  // Only looked at while this was on, and changed after it was turned off.
  const server = dav(), a = await computer(server, {first: 100, on: false});
  let r = await a.open('PDF00001'); for (const said of SAID.slice(0, 2)) await r.ask(...said); await r.close();
  await a.runtime.setSetting('syncRecords', true); await a.run(); await a.talkOf('PDF00001');
  await a.runtime.setSetting('syncRecords', false); await turns(); r = await a.open('PDF00001'); await r.drop('What is M7?'); await later(8000); await r.close();
  await a.runtime.setSetting('syncRecords', true); await a.run(); assert.deepEqual(await a.talkOf('PDF00001'), SAID[1]);
  await over(a);
});

test('a question deleted a moment before the first run is gone for good, though the paper\'s file has it still', async () => {
  for (const closed of [false, true]) {
    const server = dav(), a = await computer(server, {first: 100, on: false}), b = await computer(server, {first: 5000}), write = a.io.writeUTF8; await b.run();
    const r = await a.open('PDF00001'), asked = () => a.saved('PDF00001').chat.filter(one => one.role === 'user').length; for (const said of SAID.slice(0, 2)) await r.ask(...said); await r.kept();
    let free; const disk = new Promise(done => { free = done; });
    a.io.writeUTF8 = async (path, text) => { if (/\.state\.json/.test(path)) await disk; return write(path, text); };
    await holding(() => a.runtime.setSetting('syncRecords', true)); await r.drop('What is M7?');
    if (closed) { a.runtime.readerAssist.sync(r.win, [], null); a.Z.Reader._readers.length = 0; }
    // The disk takes its time: the file is written when the run has been under way for long.
    const run = a.run(); await turns(300); assert.equal(asked(), 2); free(); await run; assert.equal(asked(), 1);
    if (!closed) { await later(8000); await r.close(); }
    await all(b, a); for (const c of [b, a]) assert.deepEqual(await c.talkOf('PDF00001'), SAID[1]);
    await over(a, b);
  }
});

test('while a question just deleted can be taken back, nothing comes into the conversation; then it does', async () => {
  const server = dav(), [a, b] = await two(server), ra = await a.open('PDF00001'), rb = await b.open('PDF00001');
  await ra.ask(...SAID[0]); await ra.kept(); await all(a, b); await rb.look();
  await ra.drop('What is M7?'); await rb.ask(...SAID[1]); await rb.kept(); await b.run(); await a.run();
  assert.deepEqual(ra.talk(), []); await ra.look(); assert.deepEqual(ra.talk(), []);
  await ra.press(ra.find('Undo')); assert.deepEqual(ra.talk(), SAID[0], 'back where it stood');
  await ra.look(); await ra.look(); assert.deepEqual(ra.talk(), [...SAID[0], ...SAID[1]]);
  await ra.drop('What is M7?'); await ra.kept(); await later(8000); await ra.look(); await ra.kept(); await all(a, b); await rb.look();
  for (const r of [ra, rb]) assert.deepEqual(r.talk(), SAID[1]);
  await over(a, b);
});

test('a question put right on one computer is asked anew in its place on both, with what was said after it', async () => {
  const server = dav(), [a, b] = await two(server), ra = await a.open('PDF00001');
  for (const said of SAID) await ra.ask(...said);
  await ra.kept(); await all(a, b);
  const rb = await b.open('PDF00001'); await rb.putRight('How hot?', 'How hot, in K?', '368 K.'); await rb.kept(); await all(b, a); await ra.look();
  for (const r of [ra, rb]) assert.deepEqual(r.talk(), [...SAID[0], 'How hot, in K?', '368 K.', ...SAID[2]]);
  await over(a, b);
});

test('a summary made with another computer\'s model is the paper\'s summary here too: shown, not made a second time, and kept as it was put right', async () => {
  const server = dav(), a = await computer(server, {first: 100}), b = await computer(server, {first: 5000, prefs: {aiSummaryOnOpen: true}});
  let ra = await a.open('PDF00001'); a.answers.push('## Summary\nThe first words.'); await ra.press(ra.find('Make summary')); await until(() => /The first words/.test(ra.summary()));
  await ra.kept(); await a.run();
  // Nobody has run on b since: the paper is opened before its summary has come.
  const rb = await b.open('PDF00001'); assert.equal(b.asked.length, 0, 'the other computers are heard first');
  await later(1); await until(() => b.sync.status().at); await turns(30); await rb.look(); await rb.look();
  assert.match(rb.summary(), /The first words/); assert.equal(b.asked.length, 0);
  // A paper that nobody has a summary of gets one by itself.
  const other = await b.open('PDF00002'); await later(1); await until(() => !b.sync.status().working); await other.look(); await until(() => b.asked.length === 1); await other.kept();
  // Put right by hand here; the one being put right on the other computer is left alone until it is saved.
  await rb.press(rb.find('Edit the summary')); const box = rb.panel().querySelector('.sc-ra-summary .sc-ra-edit-box'); rb.type(box, 'My own words.');
  a.answers.push('## Summary\nThe second words.'); await ra.press(ra.find('Regenerate')); await until(() => /The second words/.test(ra.summary())); await ra.kept(); await a.run(); await b.run(); await rb.look();
  assert.equal(box.textContent, 'My own words.'); assert.ok(rb.panel().contains(box));
  await rb.press(rb.find('Save', rb.panel().querySelector('.sc-ra-summary'))); await rb.look(); await rb.kept(); await all(b, a); await ra.look();
  for (const r of [ra, rb]) assert.match(r.summary(), /My own words/);
  // Turned off, what came of the other one's model is still what is shown, and no other is made in its place.
  const third = await a.open('PDF00003'); a.answers.push('## Summary\nThe third words.'); await third.press(third.find('Make summary')); await until(() => /The third words/.test(third.summary())); await third.close(); await all(a, b);
  const on = await b.open('PDF00003'); await until(() => /The third words/.test(on.summary())); await on.close();
  b.Z.Prefs.set('extensions.style-custom.syncRecords', false); await b.runtime.applySettings(['syncRecords']); assert.equal(b.sync.status().on, false);
  const count = b.asked.length, off = await b.open('PDF00003'); await off.look(); await off.look();
  assert.match(off.summary(), /The third words/); assert.equal(b.asked.length, count);
  await over(a, b);
});

test('a summary put right by hand stands before one made elsewhere without knowing of it, until another is asked for where it is shown', async () => {
  const server = dav(), a = await computer(server, {first: 100}), b = await computer(server, {first: 5000, prefs: {aiSummaryOnOpen: true}});
  // Over words of the reader's own it is asked for with a second press.
  const make = async (c, r, words) => { c.answers.push('## Summary\n' + words); const was = c.asked.length, again = () => r.press(r.find('Regenerate') || r.find('Make summary')); await again(); if (c.asked.length === was) await again(); await until(() => r.summary().includes(words), words); await r.kept(); await turns(20); };
  const mend = async (r, words) => { await r.press(r.find('Edit the summary')); r.type(r.panel().querySelector('.sc-ra-summary .sc-ra-edit-box'), words); await r.press(r.find('Save', r.panel().querySelector('.sc-ra-summary'))); await r.kept(); };
  const both = async words => { await all(a, b); await all(a, b); for (const r of [ra, rb]) { await r.look(); assert.ok(r.summary().includes(words), words + ', not ' + r.summary()); } };
  const ra = await a.open('PDF00001'); await make(a, ra, 'Made on the first.'); await mend(ra, 'In my own words.'); await a.run();
  // The second cannot reach the server, and makes one as the paper is opened.
  server.fail = () => 500; assert.equal(await b.sync.run(), false);
  b.answers.push('## Summary\nMade by itself.'); const rb = await b.open('PDF00001'); await until(async () => { await rb.look(); return /Made by itself/.test(rb.summary()); }); await rb.kept();
  server.fail = null; await both('In my own words.');
  // Asked for where the corrected one is shown, a new one stands, on both; and so does that one once it is put right.
  await make(b, rb, 'Made anew.'); await both('Made anew.');
  await mend(rb, 'In other words.'); await both('In other words.'); await make(a, ra, 'Made once more.'); await both('Made once more.');
  // Of many it is never the newest that has to go.
  for (let i = 0; i < 24; i++) { b.Z.Prefs.set('extensions.style-custom.aiModel', 'model-' + i); await make(b, rb, 'One of many, ' + i + '.'); }
  await both('One of many, 23.'); await make(a, ra, 'The last.'); await both('The last.');
  for (const r of [ra, rb]) assert.ok(Object.keys(r.data().summary).length <= 20);
  await ra.close(); await rb.close(); await over(a, b);
});

test('an explanation gone on with on both computers is there twice, and the card that is open goes on with its own', async () => {
  const server = dav(), [a, b] = await two(server), ra = await a.open('PDF00001'), at = Date.now() - 5000;
  ra.data().ex = [{id: 'xone', kind: 'explain', page: 1, text: 'DNA polymerases', at, thread: [{role: 'user', content: 'Explain', auto: true, at}, {role: 'assistant', content: 'An enzyme.', at: at + 1}]}];
  await ra.ask(...SAID[0]); await ra.kept(); await all(a, b); const rb = await b.open('PDF00001');
  const list = r => r.data().ex.map(({thread}) => thread.filter(one => !one.auto).map(one => one.content).join(' / ')).sort();
  const more = async (c, r, question) => {
    const card = r.session().inline, answer = 'To: ' + question; c.answers.push(answer); card.input.textContent = question; card.input.dispatchEvent(new r.win.Event('input', {bubbles: true}));
    await r.press(card.send); await until(() => !card.busy && card.thread.some(one => one.content === answer), answer); await r.kept();
  };
  for (const [c, r, question] of [[a, ra, 'Why?'], [b, rb, 'How?']]) { await r.press(r.find('Ask a follow-up', await r.tab('explain'))); await more(c, r, question); }
  await all(a, b); for (const r of [ra, rb]) { await r.look(); assert.deepEqual(list(r), ['An enzyme. / How? / To: How?', 'An enzyme. / Why? / To: Why?']); }
  await more(a, ra, 'And then?'); await more(b, rb, 'Since when?'); await all(a, b);
  for (const r of [ra, rb]) { await r.look(); assert.deepEqual(list(r), ['An enzyme. / How? / To: How? / Since when? / To: Since when?', 'An enzyme. / Why? / To: Why? / And then? / To: And then?']); }
  await over(a, b);
});

test('the note of a paper written on both has the words of both, and nothing comes into it under the caret', async () => {
  const server = dav(), [a, b] = await two(server), ra = await a.open('PDF00001'), rb = await b.open('PDF00001');
  for (const r of [ra, rb]) await r.tab('note');
  const write = async (r, text) => { r.caret = r.note(); r.type(r.note(), text); await until(() => r.data().note?.text === text, text); };
  await write(ra, 'M7 is the one.'); ra.caret = null; await ra.kept(); await all(a, b); await rb.look();
  assert.equal(rb.note().textContent, 'M7 is the one.');
  await write(ra, 'M7 is the one.\nAsk about the wild type.'); await write(rb, 'M7 is the one.\nSee Figure 2.');
  await ra.kept(); await rb.kept(); await all(a, b); await rb.look(); await ra.look();
  assert.equal(rb.note().textContent, 'M7 is the one.\nSee Figure 2.', 'the caret is in it'); assert.equal(ra.note().textContent, 'M7 is the one.\nAsk about the wild type.');
  ra.caret = rb.caret = null; for (const r of [ra, rb]) { await r.look(); await r.look(); await r.kept(); }
  await all(a, b); await ra.look(); await rb.look();
  const both = ra.data().note.text; assert.equal(rb.data().note.text, both);
  for (const line of ['M7 is the one.', 'Ask about the wild type.', 'See Figure 2.']) assert.equal(both.split(line).length, 2, line + ' once');
  await over(a, b);
});

test('turned off, and with a saved file from before: no request, no file, no key of it anywhere, and every figure is this computer\'s own', async () => {
  const server = dav(), a = await computer(server, {on: false}), r = await a.open('PDF00001');
  await a.read('PAPER001', 1, 50); await r.ask(...SAID[0]); await r.close(); await later(); await a.runtime.flush();
  assert.equal(await a.sync.run(), false);
  assert.deepEqual(server.asked, []); assert.equal(a.Z.logged.some(line => /HTTP/.test(line)), false);
  assert.deepEqual([...a.io.files.keys()].filter(path => path.startsWith(KEPT)), []);
  assert.equal('sync' in JSON.parse(a.io.files.get(STORE).text), false); assert.equal('sync' in a.saved('PDF00001'), false);
  assert.equal(a.runtime.readingOf(a.item('PAPER001')), a.runtime.entry(a.item('PAPER001')), 'the record itself, not a copy');
  await over(a);
});

test('work that was there before this was turned on goes up with the first run, and every tab of a paper open on the other computer shows it', async () => {
  const server = dav(), a = await computer(server, {first: 100, on: false}), b = await computer(server, {first: 5000});
  const at = Date.now() - 86400000, turn = (question, answer) => [{role: 'user', content: question}, {role: 'assistant', content: answer}];
  a.io.files.set(READER + '1-PDF00001.state.json', {at: 1, text: JSON.stringify({
    v: 1, fp: '1000:100|1.2', summary: {'model-100|English|x|y': {text: '## Summary\nAn old summary.', at, model: 'model-100', language: 'English', by: 'claude'}},
    chat: turn('An old question?', 'An old answer.').map((one, i) => ({...one, at: at + i})), tr: {'deepl|KO|abc': 'an old translation'},
    brief: {tldr: {English: {text: '1. An old line.', at, by: 'claude'}}}, pins: ['ref:1'],
    ex: [{id: 'x1', at, kind: 'text', text: 'Variant M7 retained', page: 4, thread: turn('What is meant?', 'An old explanation.')}],
    quiz: {at, level: 'normal', language: 'English', picked: [], questions: [{q: 'An old quiz question?', choices: ['Yes', 'No'], answer: 0, why: 'So it is.'}]},
    note: {text: 'An old note.', at}
  })});
  const r = await b.open('PDF00001'), tabs = {ask: /An old line[^]*An old summary[^]*An old question\?[^]*An old answer/, explain: /An old explanation/, quiz: /An old quiz question/, note: /An old note/};
  for (const id of Object.keys(tabs)) await r.tab(id);
  await b.run(); await a.runtime.setSetting('syncRecords', true); await a.run(); await b.run(); await r.look();
  for (const [id, words] of Object.entries(tabs)) assert.match((await r.tab(id)).textContent, words, id);
  assert.equal(r.data().tr['deepl|KO|abc'], 'an old translation'); assert.deepEqual(r.data().pins, ['ref:1']);
  // The account that answered was the other computer's.
  assert.match((await r.tab('ask')).textContent, /Claude account/); assert.doesNotMatch((await r.tab('ask')).textContent, /this computer/);
  // The reader goes on with it: an answer picked in the quiz is on the other computer too.
  const quiz = await r.tab('quiz'); await r.press(r.find('Yes', quiz) || [...quiz.querySelectorAll('button')].find(one => /Yes/.test(one.textContent))); await r.kept(); await b.run(); await a.run();
  assert.deepEqual((await (await a.open('PDF00001')).data()).quiz.picked, [0]);
  await over(a, b);
});

test('a note made in Zotero from the reader is the same note on the other computer, by its key', async () => {
  const server = dav(), [a, b] = await two(server), ra = await a.open('PDF00001'), notes = c => [...c.Z.items.values()].filter(item => item.isNote?.());
  const write = async (r, text) => { await r.tab('note'); r.type(r.note(), text); await until(() => r.data().note?.text === text); };
  await write(ra, 'M7 is the one.'); await ra.press(ra.find('Save as a Zotero note')); await ra.kept();
  assert.equal(notes(a).length, 1); assert.match(notes(a)[0].getNote(), /M7 is the one/);
  await all(a, b); await zoteroSync(a, b); assert.notEqual(notes(a)[0].id, notes(b)[0].id);
  const rb = await b.open('PDF00001'); await write(rb, 'M7 is the one. Ask about the wild type.');
  await rb.press(rb.find('Update the Zotero note')); await rb.kept();
  assert.equal(notes(b).length, 1, 'no second one'); assert.match(notes(b)[0].getNote(), /Ask about the wild type/);
  await zoteroSync(b, a); await all(b, a); await ra.look(); await write(ra, 'M7 is the one. Ask about the wild type. And M8.'); await ra.press(ra.find('Update the Zotero note')); await ra.kept();
  assert.equal(notes(a).length, 1); assert.match(notes(a)[0].getNote(), /And M8/);
  assert.doesNotMatch(JSON.stringify([...server.files.values()].map(file => JSON.parse(file.text))), /noteID/, 'the number stays at home');
  await over(a, b);
});

test('a paper marked unread is unread on both, and reading again on both once it is read', async () => {
  const server = dav(), [a, b] = await two(server);
  await a.read('PAPER001', 1, 90); await all(a, b);
  assert.equal(b.state('PAPER001').status, 'reading');
  await b.runtime.edit([b.item('PAPER001')], {status: 'unread'}); await zoteroSync(b, a); await all(a, b);
  for (const c of [a, b]) assert.equal(c.state('PAPER001').status, 'unread');
  // Read on the first, whose tag the second gets; that it was marked there by hand is over then.
  await a.read('PAPER001', 1, 10); await until(() => a.state('PAPER001').status === 'reading'); await zoteroSync(a, b); await all(a, b);
  for (const c of [a, b]) { assert.equal(c.state('PAPER001').status, 'reading'); assert.equal(c.state('PAPER001').seconds, 100); }
  await over(a, b);
});

test('a preprint merged into its published paper takes along what was read of it on every computer, and gives it back', async () => {
  const server = dav(), [a, b] = await two(server), [preprint, published] = ['PAPER001', 'PAPER002'];
  await a.read(preprint, 1, 100); await b.read(preprint, 1, 20); await b.read(published, 1, 7); await all(a, b);
  await b.runtime.mergePreprintIntoPublished(b.item(preprint).id, {publishedID: b.item(published).id});
  assert.equal(b.state(published).seconds, 127);
  await zoteroSync(b, a); await all(b, a);
  for (const c of [a, b]) { assert.equal(c.state(published).seconds, 127); assert.equal(c.runtime.readingOf(c.item(published)).readingAttachments[c.Z.item('PDF00001').id].pageTimes[0], 120, 'page by page, with the PDF that moved'); }
  // Read on after the merge, where it was not merged.
  await a.read(published, 2, 3); await all(a, b);
  for (const c of [a, b]) assert.equal(c.state(published).seconds, 130);
  await b.runtime.restorePreprint(b.item(preprint).id); await zoteroSync(b, a); await all(b, a);
  for (const c of [a, b]) assert.deepEqual([preprint, published].map(key => [c.state(key).seconds, c.runtime.readingOf(c.item(key)).seconds]), [[120, 120], [10, 10]]);
  await over(a, b);
});

test('the older plugin\'s history, in notes that both computers have, is taken in on both and counted once', async () => {
  const server = dav(), [a, b] = await two(server);
  for (const c of [a, b]) c.noteItem('NOTE0001', c.item('PAPER003').id, '<div>PAPER003\n{"readingTime":{"page":10,"data":{"0":600,"1":900}}}</div>');
  await a.runtime.importLegacyReading(); await a.read('PAPER003', 3, 30); await all(a, b);
  assert.equal(b.state('PAPER003').seconds, 1530);
  await b.runtime.importLegacyReading(); await b.read('PAPER003', 1, 5); await all(b, a);
  for (const c of [a, b]) { assert.equal(c.state('PAPER003').seconds, 1535); assert.equal(c.runtime.pageProgress(c.item('PAPER003')).pages['0'], 605); }
  await over(a, b);
});

test('a paper that is gone from a library, and its record with it, still counts where it is', async () => {
  const server = dav(), [a, b] = await two(server);
  await a.read('PAPER001', 1, 40); await b.read('PAPER001', 1, 2); await all(a, b);
  for (let i = 0; i < 250; i++) a.runtime.cache.items['1:GONE' + String(i).padStart(4, '0')] = {remark: 'A memo.'};
  Object.assign(a.runtime.entry(a.item('PAPER001')), {remark: 'A memo.'});
  a.item('PAPER001').deleted = true; assert.equal(await a.runtime.pruneDeletedItems(), 251);
  assert.deepEqual(Object.keys(a.runtime.cache.items['1:PAPER001']).sort(), ['lastRead', 'readingAttachmentID', 'readingAttachments', 'seconds'], 'nothing else of it is kept'); await all(a, b);
  assert.equal(b.state('PAPER001').seconds, 42); a.runtime.dirty = false; await a.runtime.pruneDeletedItems(); assert.equal(a.runtime.dirty, false, 'once');
  a.item('PAPER001').deleted = false; await all(a, b); assert.equal(a.state('PAPER001').seconds, 42, 'and here once it is back');
  await a.read('PAPER001', 1, 8); await all(a, b); for (const c of [a, b]) assert.equal(c.state('PAPER001').seconds, 50);
  await over(a, b);
});

test('what the older plugin\'s own file has of a paper counts once, also when the paper was in the bin or was merged into its published version', async () => {
  const server = dav(), legacy = {PAPER001: {readingTime: {page: 10, data: {0: 60, 1: 40}}}}, seen = (...keys) => [a, b].map(c => keys.map(key => c.state(key).seconds));
  const a = await computer(server, {legacy}), b = await computer(server, {first: 5000, legacy}), off = await computer(server, {first: 9000, legacy, on: false});
  for (const c of [a, off]) { c.state('PAPER001'); await c.read('PAPER001', 3, 5); for (let i = 0; i < 250; i++) c.runtime.cache.items['1:GONE' + String(i).padStart(4, '0')] = {seconds: 0}; }
  b.state('PAPER001'); await all(a, b); assert.deepEqual(seen('PAPER001'), [[105], [105]]);
  for (const c of [a, off]) { c.item('PAPER001').deleted = true; await c.runtime.pruneDeletedItems(); }
  assert.equal(off.runtime.cache.items['1:PAPER001'], undefined, 'never turned on, nothing of it stays'); await all(a, b);
  for (const c of [a, off]) { c.item('PAPER001').deleted = false; c.runtime.bumpState(); }
  await all(a, b); assert.deepEqual(seen('PAPER001'), [[105], [105]]); assert.equal(off.state('PAPER001').seconds, 100);
  await b.runtime.mergePreprintIntoPublished(b.item('PAPER001').id, {publishedID: b.item('PAPER002').id}); await zoteroSync(b, a); await all(b, a); assert.deepEqual(seen('PAPER002'), [[105], [105]]);
  await b.runtime.restorePreprint(b.item('PAPER001').id); await zoteroSync(b, a); await all(b, a); assert.deepEqual(seen('PAPER001'), [[105], [105]]);
  for (const c of [a, b]) assert.deepEqual([c.state('PAPER002').seconds, c.runtime.readingOf(c.item('PAPER002')).seconds || 0], [0, 0]);
  await over(a, b, off);
});

test('what the older plugin\'s own file has is told from what was read since: on one page, at the first look, and in a paper that another was merged into', async () => {
  const server = dav(), legacy = {PAPER001: {readingTime: {page: 10, data: {0: 60, 1: 40}}}, PAPER003: {readingTime: {page: 10, data: {2: 12}}}, Nature: {rank: {sciif: '40'}}, GONE0001: {readingTime: {page: 10, data: {0: 5}}}};
  const a = await computer(server, {legacy}), b = await computer(server, {first: 5000, legacy}), off = await computer(server, {first: 9000, legacy, on: false});
  assert.deepEqual(Object.keys(off.runtime.cache.items), [], 'never turned on, nothing of it is in the store before it is shown'); await all(a, b);
  assert.deepEqual(Object.keys(b.runtime.cache.items).sort(), ['1:PAPER001', '1:PAPER003']);
  await a.read('PAPER001', 1, 20); await b.read('PAPER001', 1, 30); await all(a, b);
  for (const c of [a, b]) assert.equal(c.state('PAPER001').seconds, 150, 'page 1 on both before either heard of the other');
  await a.read('PAPER003', 1, 8); await all(a, b); assert.equal(b.state('PAPER003').seconds, 20, 'looked at for the first time where it was not read');
  await a.runtime.mergePreprintIntoPublished(a.item('PAPER003').id, {publishedID: a.item('PAPER002').id}); await zoteroSync(a, b);
  await a.read('PAPER002', 1, 5); await b.read('PAPER002', 1, 6); await all(a, b);
  for (const c of [a, b]) assert.equal(c.state('PAPER002').seconds, 31);
  await a.runtime.restorePreprint(a.item('PAPER003').id); await zoteroSync(a, b); await all(a, b);
  for (const c of [a, b]) assert.deepEqual(['PAPER001', 'PAPER002', 'PAPER003'].map(key => c.state(key).seconds), [150, 11, 20]);
  await over(a, b, off);
});

test('a preprint that counts as being read only for what another computer read of it gives the published paper no tag, and an undo leaves none', async () => {
  const server = dav(), [a, b] = await two(server), [preprint, published] = ['PAPER001', 'PAPER002'], tags = c => c.item(published).getTags().map(({tag}) => tag);
  await a.read(preprint, 1, 100); await all(a, b); assert.equal(b.state(preprint).status, 'reading');
  const merge = async () => { await b.runtime.mergePreprintIntoPublished(b.item(preprint).id, {publishedID: b.item(published).id}); await zoteroSync(b, a); await all(b, a); };
  const undo = async () => { await b.runtime.restorePreprint(b.item(preprint).id); await zoteroSync(b, a); await all(b, a); };
  const both = (...want) => { for (const c of [a, b]) assert.deepEqual([tags(c), c.state(published).status, c.state(published).seconds, c.state(preprint).status], want); };
  await merge(); for (const c of [a, b]) assert.deepEqual([tags(c), c.state(published).status, c.state(published).seconds], [[], 'reading', 100]);
  await undo(); both([], 'unread', 0, 'reading');
  // Its tag goes along as ever.
  await b.runtime.edit([b.item(preprint)], {status: 'done'}); await merge();
  for (const c of [a, b]) assert.deepEqual([tags(c), c.state(published).status], [['/done'], 'done']);
  await over(a, b);
});

test('the older plugin\'s history that both computers had before this was turned on counts once where a preprint was merged on one of them', async () => {
  for (const [what, legacy] of [['its own file', {PAPER001: {readingTime: {page: 10, data: {0: 60, 1: 40}}}}], ['notes', {}]]) for (const first of ['a', 'b']) {
    const server = dav(), a = await computer(server, {legacy, on: false}), b = await computer(server, {first: 5000, legacy, on: false});
    for (const c of [a, b]) { if (what === 'notes') { c.noteItem('NOTE0001', c.item('PAPER001').id, '<div>PAPER001\n{"readingTime":{"page":10,"data":{"0":60,"1":40}}}</div>'); await c.runtime.importLegacyReading(); } assert.equal(c.state('PAPER001').seconds, 100); }
    await a.runtime.mergePreprintIntoPublished(a.item('PAPER001').id, {publishedID: a.item('PAPER002').id}); await zoteroSync(a, b);
    const order = first === 'a' ? [a, b] : [b, a]; for (const c of order) { await c.runtime.setSetting('syncRecords', true); await c.run(); server.pass(60000); }
    await all(...order); for (const c of order) assert.equal(c.state('PAPER002').seconds, 100, what + ', ' + first + ' first');
    const puts = () => server.asked.filter(one => one.method === 'PUT').length, before = puts(); assert.ok(before); await all(...order); assert.equal(puts(), before, 'and nothing is sent again');
    await over(a, b);
  }
});

test('what the phone is given has the reading of every computer, of papers this one has no record of too', async () => {
  const server = dav(), [a, b] = await two(server);
  await a.read('PAPER001', 5, 90); await b.read('PAPER001', 1, 10); await a.read('PAPER003', 10, 12); await all(a, b);
  const facts = b.runtime.factTools.libraryFacts({...b.runtime.cache, reading: await b.runtime.readingFacts()}).papers;
  assert.deepEqual([facts.PAPER001.seconds, facts.PAPER001.page], [100, 1]); assert.equal(facts.PAPER003.seconds, 12); assert.equal(facts.PAPER003.read, 100);
  assert.equal(b.runtime.cache.items['1:PAPER003'] === undefined || !b.runtime.cache.items['1:PAPER003'].seconds, true);
  await over(a, b);
});

/* The plugin's settings page over one computer's runtime. */
async function settings(c) {
  const {document: doc, window: win} = parseHTML('<html><body><div id="style-custom-settings-root"></div></body></html>');
  // linkedom's select has no value that can be set.
  Object.defineProperty(win.HTMLSelectElement.prototype, 'value', {configurable: true, get() { return this.chosen ?? this.querySelector('option')?.getAttribute('value') ?? ''; }, set(value) { this.chosen = String(value); }});
  const page = Settings.mount({document: doc, runtime: c.runtime});
  await page.ready; page.selectCategory('storage');
  const row = key => doc.querySelector(`[data-setting="${key}"]`);
  return {
    doc, row, seen: () => ['syncStatus', 'sync-now'].map(key => !row(key).hidden), note: () => row('syncStatus').querySelector('output').textContent, line: () => row('sync-now').querySelector('.scs-feedback').textContent,
    turn: async on => { const box = row('syncRecords').querySelector('input'); box.checked = on; box.dispatchEvent(new win.Event('change', {bubbles: true})); await turns(20); await page.refreshStatus(); await turns(); },
    press: async () => { row('sync-now').querySelector('button').dispatchEvent(new win.Event('click', {bubbles: true})); await until(() => !c.sync.status().working); await turns(20); },
    second: async () => { await page.refreshStatus(); await turns(); }, leave: () => page.destroy()
  };
}

test('the settings page: one switch, off at first; with it come a line on how the records stand, which follows what goes on, and a button that says how it went', async () => {
  const server = dav(), a = await computer(server, {first: 100, on: undefined, prefs: {syncRecords: undefined}}), b = await computer(server, {first: 5000});
  await b.read('PAPER001', 2, 60); await b.run();
  const page = await settings(a), asked = () => a.Z.logged.filter(line => line.startsWith('HTTP ')).length;
  assert.equal(page.row('syncRecords').querySelector('input').checked, false); assert.deepEqual(page.seen(), [false, false]);
  await assert.rejects(a.runtime.runSettingAction('syncRecords'), /Turn on|먼저 켜세요/);
  await later(); assert.equal(asked(), 0, 'off: no request');
  await holding(() => page.turn(true)); assert.deepEqual(page.seen(), [true, true]); assert.match(page.note(), /^Not synced since Zotero was started/);
  // It begins by itself, a second later.
  await later(1000); await until(() => a.sync.status().at); await page.second();
  assert.match(page.note(), /^Last synced: [^·]+ · Other computers: 1 \(last record .+\)$/); assert.equal(a.state('PAPER001').seconds, 60);
  await b.read('PAPER001', 2, 5); await b.run(); await page.press();
  assert.match(page.line(), /^Last synced: /); assert.equal(a.state('PAPER001').seconds, 65);
  // While it goes on the line says how far it is.
  const steps = []; server.fail = (method, name) => { if (method === 'PUT' && /PDF/.test(name)) steps.push(a.runtime.recordSyncSummary()); };
  const r = await a.open('PDF00001'); await r.ask(...SAID[0]); await r.close(); await page.press(); server.fail = null;
  assert.deepEqual(steps, ['Uploading 1/1']);
  // What went wrong is said where it was asked for, and stays on the line above until it goes again.
  server.fail = () => 401; await page.press(); server.fail = null;
  assert.match(page.line(), /did not accept the login/); await page.second(); assert.match(page.note(), /did not accept the login.* Last synced: /);
  await page.press(); assert.match(page.line(), /^Last synced: /); await page.second(); assert.match(page.note(), /^Last synced: /);
  await page.turn(false); assert.deepEqual(page.seen(), [false, false]); assert.equal(a.state('PAPER001').seconds, 0);
  const before = asked(); await later(); assert.equal(asked(), before);
  page.leave(); await over(a, b);
});

test('whatever keeps it from going has a sentence that says what to do, in the language chosen', async () => {
  const server = dav(), a = await computer(server), {Z} = a, put = (object, key, value) => { const was = object[key]; object[key] = value; return () => { object[key] = was; }; };
  const faults = {
    mode: [() => put(Z, 'mode', 'zfs'), /Choose WebDAV under File Syncing/], account: [() => put(Z.controller, 'verified', false), /press Verify Server/],
    login: [() => put(server, 'fail', () => 403), /Check the username and password/], offline: [() => put(Z, 'offline', true), /offline/],
    full: [() => put(server, 'fail', method => method === 'PUT' ? 507 : undefined), /no space left/], disk: [() => put(a.io, 'writeUTF8', async () => { throw new Error('disk full'); }), /free disk space/],
    server: [() => put(server, 'fail', () => 503), /refused the request \(HTTP 503\)/], silent: [() => put(Z.HTTP, 'request', async () => { throw new Error('made up: no answer'); }), /did not answer/]
  };
  for (const [name, [make, says]] of Object.entries(faults)) {
    await a.read('PAPER001', 1, 5);
    const mend = make(), turned = await a.sync.run(); mend();
    assert.equal(turned, false, name); assert.match(a.runtime.recordSyncSummary(), says, name); assert.doesNotMatch(a.runtime.recordSyncSummary(), /[가-힣]/, name);
    await a.run(); assert.match(a.runtime.recordSyncSummary(), /^Last synced: /, name);
  }
  await over(a);
});

/* The quiz tab: a quiz of three made with these words in its questions, a button of it pressed, and what was answered. */
const quizPane = r => r.panel().querySelector('[data-pane="quiz"]');
async function makeQuiz(r, c, words) {
  c.answers.push(JSON.stringify({questions: ['one', 'two', 'three'].map(n => ({q: words + ' ' + n + '?', choices: ['Yes ' + n, 'No ' + n, 'Maybe ' + n, 'Never ' + n], answer: 0, why: 'So it is.'}))}));
  await r.tab('quiz'); await r.press(r.find('Make a quiz') || r.find('Make a new quiz')); await until(() => quizPane(r).textContent.includes(words + ' one?')); await r.kept();
}
const inQuiz = async (r, words) => { await r.press([...quizPane(r).querySelectorAll('button')].find(one => one.textContent.includes(words))); await r.kept(); };
const answered = r => r.data().quiz.questions.map((question, i) => question.choices[r.data().quiz.picked[i]] || '-');

test('a quiz open on both goes on where each of them is, with what was answered on either; a new one begins at its start', async () => {
  let ra, rb; const server = dav(), [a, b] = await two(server), make = makeQuiz, press = inQuiz, shows = (r, words) => assert.ok(quizPane(r).textContent.includes(words), words + ' in: ' + quizPane(r).textContent);
  await make(ra = await a.open('PDF00001'), a, 'First'); rb = await b.open('PDF00001'); await rb.tab('quiz'); await all(a, b); await rb.look();
  shows(rb, 'First one?');
  await press(rb, 'Yes one'); await press(rb, 'Next question'); shows(rb, 'First two?');
  server.pass(60000); await all(b, a); await ra.look();
  assert.deepEqual(answered(ra), ['Yes one', '-', '-']); await press(ra, 'Next question'); await press(ra, 'No two');
  await all(a, b); await rb.look();
  assert.deepEqual(answered(rb), ['Yes one', 'No two', '-']); shows(rb, 'First two?');
  server.pass(60000); await make(ra, a, 'Second'); await all(a, b); await rb.look();
  shows(rb, 'Second one?'); assert.deepEqual(answered(rb), ['-', '-', '-']);
  await over(a, b);
});

test('a quiz begun again on one computer and gone on with on the other, and then a new one: both have the same one, and it stays', async () => {
  const server = dav(), [a, b] = await two(server), same = async (...words) => { for (const c of [a, b]) { const r = await c.open('PDF00001'); await r.tab('quiz'); assert.deepEqual([r.data().quiz.questions[0].q, ...answered(r)], words); await r.close(); } };
  let ra = await a.open('PDF00001'); await makeQuiz(ra, a, 'First');
  for (const word of ['one', 'two', 'three']) { await inQuiz(ra, 'Yes ' + word); if (word !== 'three') await inQuiz(ra, 'Next question'); }
  server.pass(60000); await all(a, b); let rb = await b.open('PDF00001'); await rb.tab('quiz'); await inQuiz(rb, 'Retake'); server.pass(60000); await all(b, a); await ra.look();
  // The first one's screen is at the last question still, and that is answered.
  await inQuiz(ra, 'No three'); await ra.close(); server.pass(60000); await all(a, b); await rb.look(); assert.deepEqual(answered(rb), ['-', '-', 'No three']);
  server.pass(60000); await makeQuiz(rb, b, 'Second'); await inQuiz(rb, 'Yes one'); await rb.close(); server.pass(60000); await all(b, a, b);
  await same('Second one?', 'Yes one', '-', '-');
  // Something else is written in the paper since, where the quiz was last answered out of turn.
  server.pass(60000); ra = await a.open('PDF00001'); await ra.ask(...SAID[0]); await ra.close(); server.pass(60000); await all(a, b); await same('Second one?', 'Yes one', '-', '-');
  await over(a, b);
});

test('a new quiz stays when a question of the one before it is answered later where nobody had heard of the new one', async () => {
  const server = dav(), [a, b] = await two(server), ra = await a.open('PDF00001'); await makeQuiz(ra, a, 'First'); server.pass(60000); await all(a, b);
  const rb = await b.open('PDF00001'); await rb.tab('quiz'); b.Z.offline = true; server.pass(60000);
  await makeQuiz(ra, a, 'Second'); await inQuiz(ra, 'Yes one'); await a.run(); server.pass(60000);
  await inQuiz(rb, 'No one'); await b.sync.run(); b.Z.offline = false; server.pass(60000); await all(b, a); await ra.look(); await rb.look(); await all(a, b);
  for (const r of [ra, rb]) assert.deepEqual([r.data().quiz.questions[0].q, ...answered(r)], ['Second one?', 'Yes one', '-', '-']);
  await over(a, b);
});

test('automatic highlights that Zotero has not brought yet are counted and taken away when it has, and not struck off before', async () => {
  const server = dav(), [a, b] = await two(server), keys = ['MARK0001', 'MARK0002', 'MARK0003'], at = Date.now() - 1000, gone = [];
  const draw = c => { for (const key of keys) { const id = Math.max(...c.Z.items.keys()) + 1; c.Z.items.set(id, {id, key, libraryID: 1, parentID: c.item('PDF00001').id, deleted: false, annotationType: 'highlight', annotationComment: 'Claim · automatic', annotationText: key, dateModified: key, isRegularItem: () => false, isEditable: () => true, async eraseTx() { c.Z.items.delete(id); gone.push(key); }}); } c.item('PDF00001').getAnnotations = () => [...c.Z.items.values()].filter(item => item.annotationType); };
  for (const c of [a, b]) c.Z.Annotations = {saveFromJSON: async () => {}};
  draw(a); let ra = await a.open('PDF00001'); await ra.ask(...SAID[0]); Object.assign(ra.data(), {hl: {keys: Object.fromEntries(keys.map(key => [key, {cat: 'claim', comment: 'Claim · automatic', at}])), last: {at, made: 3, model: 'model-100'}}});
  await ra.ask(...SAID[1]); await ra.close(); await all(a, b);
  const rb = await b.open('PDF00001'), button = async r => [...(await r.tab('marks')).querySelectorAll('.sc-st-auto button')].find(one => !one.hidden && /3/.test(one.textContent));
  assert.equal((await button(rb))?.textContent, undefined, 'none is here'); assert.equal(Object.keys(rb.data().hl.keys).length, 3, 'and all are known');
  draw(b); await rb.look(); assert.match((await button(rb))?.textContent || '', /Clear 3 automatic highlights/);
  await rb.press(await button(rb)); await rb.press(await button(rb)); assert.deepEqual(gone, keys); assert.equal((await button(rb))?.textContent, undefined); await rb.kept(); await all(b, a);
  ra = await a.open('PDF00001'); assert.deepEqual(ra.data().hl.keys, {}); await over(a, b);
});

test('never turned on, a summary put right in a second window stays beside five others while another is being made', async () => {
  const server = dav(), a = await computer(server, {on: false}), at = Date.now() - 86400000, one = (model, n) => ({text: '## Summary\nBy ' + model + '.', at: at + n, model, language: 'English', by: 'claude'});
  a.io.files.set(READER + '1-PDF00001.state.json', {at: 1, text: JSON.stringify({v: 1, fp: '1000:100|1.2', chat: [], tr: {}, summary: {'model-100|English': one('model-100', 0), ...Object.fromEntries([1, 2, 3, 4, 5].map(n => ['m' + n + '|English|x|y', one('m' + n, n)]))}})});
  const r1 = await a.open('PDF00001'), r2 = await a.open('PDF00001'); let answer = null; a.answers.push(new Promise(done => { answer = done; }));
  await r1.press(r1.find('Regenerate')); await new Promise(done => realTimeout(done, 5));
  await r2.press(r2.find('Edit the summary')); r2.type(r2.panel().querySelector('.sc-ra-summary .sc-ra-edit-box'), 'In my own words.'); await r2.press(r2.find('Save', r2.panel().querySelector('.sc-ra-summary')));
  answer('## Summary\nMade anew.'); await until(() => r1.session().summaryState !== 'loading'); await turns(20);
  assert.match(r1.summary(), /In my own words/); assert.equal(Object.keys(r1.data().summary).length, 6);
  await over(a);
});

/* A PDF that is put into the drive is another attachment to Zotero. Whatever the plugin has of it goes along (runtime.js,
   fileReplaced; reader-assist.js, handOver), on the computer that moved it and on those that hear of it later. */
test('a PDF moved into the drive on one of two computers: what was read and said is there under the new attachment on both, adds up once, and goes on', async () => {
  const server = dav(), [a, b] = await two(server), seconds = () => [a, b].map(c => c.state('PAPER001').seconds);
  await a.read('PAPER001', 3, 60); await b.read('PAPER001', 4, 30); let r = await a.open('PDF00001'); await r.ask(...SAID[0]); await r.close(); await all(a, b);
  const was = a.Z.item('PDF00001').id, item = a.move('PDF00001', 'MOVED001'); await a.followed();
  const entry = a.runtime.cache.items['1:PAPER001'];
  assert.deepEqual([Object.keys(entry.readingAttachments), entry.readingAttachments[item.id].key, entry.readingAttachmentID], [[String(item.id)], 'PDF00001', item.id], 'nothing is left under ' + was);
  assert.deepEqual(a.runtime.pageProgress(a.item('PAPER001')).pages, {2: 60, 3: 30}, 'also what was read elsewhere'); assert.equal(a.runtime.pageProgress(a.item('PAPER001')).attachmentID, item.id);
  assert.deepEqual(await a.talkOf('MOVED001'), SAID[0]); assert.deepEqual(a.saved('PDF00001').chat.map(one => one.content), SAID[0], 'the file under the old name stays');
  // The other computer's Zotero has not heard of it.
  await all(a, b); assert.deepEqual(seconds(), [90, 90]); assert.deepEqual(await b.talkOf('PDF00001'), SAID[0]);
  assert.deepEqual(Object.keys(server.head(a.sync.status() && a.runtime.cache.sync.id).rows['u-PAPER001'].f), ['PDF00001'], 'the same PDF under the same name to every computer');
  // Read and asked on under the new one here and under the old one there.
  await a.read('PAPER001', 3, 5); await b.read('PAPER001', 3, 7); r = await a.open('MOVED001'); await r.ask(...SAID[1]); await r.close(); await all(a, b);
  assert.deepEqual(seconds(), [102, 102]); for (const c of [a, b]) assert.deepEqual(c.runtime.pageProgress(c.item('PAPER001')).pages, {2: 72, 3: 30});
  await zoteroSync(a, b); await b.followed(); await all(a, b);
  assert.deepEqual(seconds(), [102, 102]); for (const c of [a, b]) { assert.deepEqual(c.runtime.pageProgress(c.item('PAPER001')).pages, {2: 72, 3: 30}); assert.equal(c.runtime.pageProgress(c.item('PAPER001')).attachmentID, c.Z.item('MOVED001').id); assert.deepEqual(await c.talkOf('MOVED001'), [...SAID[0], ...SAID[1]]); }
  r = await b.open('MOVED001'); await r.ask(...SAID[2]); await r.close(); await b.read('PAPER001', 5, 11); await all(b, a); await all(a, b);
  for (const c of [a, b]) { await c.stop(); await c.start(); } await all(a, b);
  assert.deepEqual(seconds(), [113, 113]); assert.deepEqual(await a.talkOf('MOVED001'), [...SAID[0], ...SAID[1], ...SAID[2]]);
  // Back into Zotero, and once more into the drive: still the one PDF.
  const back = b.move('MOVED001', 'BACK0001', {stored: true}); await b.followed(); assert.equal(b.runtime.cache.items['1:PAPER001'].readingAttachments[back.id].key, 'PDF00001'); await all(b, a);
  assert.deepEqual(seconds(), [113, 113]); assert.deepEqual(await b.talkOf('BACK0001'), [...SAID[0], ...SAID[1], ...SAID[2]]);
  await over(a, b);
});

test('a question deleted after the PDF was moved does not come back where the move is heard of later', async () => {
  const server = dav(), [a, b] = await two(server);
  let r = await a.open('PDF00001'); await r.ask(...SAID[0]); await r.ask(...SAID[1]); await r.close(); await all(a, b); assert.deepEqual(await b.talkOf('PDF00001'), [...SAID[0], ...SAID[1]]);
  a.move('PDF00001', 'MOVED001'); await a.followed();
  r = await a.open('MOVED001'); await r.drop(SAID[0][0]); await later(); await r.close(); await all(a, b);
  await zoteroSync(a, b); await b.followed(); await all(b, a); await all(a, b);
  for (const c of [a, b]) assert.deepEqual(await c.talkOf('MOVED001'), SAID[1]);
  await over(a, b);
});

test('a summary stays the summary of the PDF that was moved, though its file has another time there; of another file it is not', async () => {
  const server = dav(), a = await computer(server, {on: false, prefs: {aiSummaryOnOpen: true}});
  a.answers.push('## Summary\nThe only words.'); let r = await a.open('PDF00001'); await until(() => /The only words/.test(r.summary())); await r.close();
  a.move('PDF00001', 'MOVED001'); await a.followed(); assert.equal(a.saved('MOVED001').carried, 1);
  r = await a.open('MOVED001'); await r.look(); assert.match(r.summary(), /The only words/); assert.equal(a.asked.length, 1, 'and is not made again'); r.session().changed = true; await r.ask(...SAID[0]); await r.close();
  assert.equal(a.saved('MOVED001').carried, undefined); assert.match(a.saved('MOVED001').fp, /^1000:433\|/);
  // Nobody has made anything of this one: there is nothing to hand over.
  a.move('PDF00003', 'MOVED003'); await a.followed(); assert.equal(a.saved('MOVED003'), null);
  await over(a);
});

test('what only another computer has made of a PDF goes along, too; what cannot be read is not passed over, and what is there already is left alone', async () => {
  const server = dav(), [a, b] = await two(server), name = key => READER + '1-' + key + '.state.json';
  let r = await a.open('PDF00001'); await r.ask(...SAID[0]); await r.close(); r = await a.open('PDF00003'); await r.ask(...SAID[1]); await r.close(); await all(a, b);
  // Never opened on b, and moved there.
  assert.equal(b.saved('PDF00001'), null); b.move('PDF00001', 'MOVED001'); await b.followed(); assert.deepEqual(b.saved('MOVED001').chat.map(one => one.content), SAID[0]); assert.deepEqual(await b.talkOf('MOVED001'), SAID[0]);
  // A file that is broken: an error is written down, nothing empty takes its place, and it is tried again at the next start.
  const whole = a.io.files.get(name('PDF00003')).text; a.io.files.get(name('PDF00003')).text = whole.slice(0, 40); await a.stop(); await a.start();
  const moved = a.move('PDF00003', 'MOVED003'); await a.followed();
  assert.equal(a.saved('MOVED003'), null); assert.ok(a.Z.errors.some(error => /1-PDF00003\.state could not be read/.test(String(error?.message)))); a.Z.errors.length = 0;
  a.io.files.set(name('PDF00003'), {text: whole, at: 9}); await a.stop();
  a.Z.DB.queryAsync = async sql => /dc:replaces|relationPredicates/.test(sql) ? [{id: moved.id, uri: moved.replaces[0]}] : []; await a.start(); await later(45000); assert.deepEqual(a.saved('MOVED003').chat.map(one => one.content), SAID[1]);
  // Opened under the new name before this one is looked at: what was said there stays.
  const c = await computer(server, {first: 9000}); await c.run(); const own = c.move('PDF00001', 'MOVED001', {heard: false}); r = await c.open('MOVED001'); await r.ask(...SAID[2]); await r.close();
  c.runtime.pdfs.arrived([own.id]); await c.followed(); assert.ok(c.saved('MOVED001').chat.some(one => one.content === SAID[2][0]));
  await over(a, b, c);
});

test('with the store go the pages counted before each PDF had a record of its own, what an undo of a merge brings back, and the tab groups', async () => {
  const server = dav(), a = await computer(server, {on: false}), now = id => String(a.Z.item(id).id);
  // One of the older form, and read on since under the new number.
  const old = a.Z.item('PDF00001').id; a.runtime.cache.items['1:PAPER001'] = {seconds: 50, lastRead: '2030-01-01T00:00:00.000Z', pageTimes: {0: 20, 1: 30}, totalPages: 12, readingAttachmentID: old};
  a.runtime.cache.tabGroups = [{id: 'g1', name: 'A group', tabs: [{libraryID: 1, key: 'PDF00001', title: 'x'}, {libraryID: 1, key: 'PDF00002'}, {libraryID: 7, key: 'PDF00001'}]}];
  const item = a.move('PDF00001', 'MOVED001'); await a.read('PAPER001', 2, 5); await a.followed();
  const entry = a.runtime.cache.items['1:PAPER001']; assert.equal(entry.pageTimes, undefined); assert.deepEqual(Object.keys(entry.readingAttachments), [now('MOVED001')]);
  assert.deepEqual([entry.readingAttachments[now('MOVED001')].pageTimes, entry.readingAttachments[now('MOVED001')].totalPages, entry.seconds], [{0: 20, 1: 35}, 10, 55]);
  assert.deepEqual(a.runtime.cache.tabGroups[0].tabs.map(({libraryID, key}) => libraryID + ':' + key), ['1:MOVED001', '1:PDF00002', '7:PDF00001']);
  assert.equal(a.runtime.fileReplaced({id: old, key: 'PDF00001', libraryID: 1}, item), false, 'done once, there is nothing left to do');
  // It was open when it was moved: what is read in that tab until it is closed goes over once it is.
  a.Z.Reader._readers.push({itemID: old}); a.runtime.pdfs.arrived([item.id]); a.runtime.addReading(a.item('PAPER001'), 7, {attachmentID: old, pageIndex: 1, totalPages: 10}); await a.followed();
  assert.deepEqual(Object.keys(entry.readingAttachments).sort(), [String(old), now('MOVED001')].sort()); a.Z.Reader._readers.pop(); await later(60000);
  assert.deepEqual([Object.keys(entry.readingAttachments), entry.readingAttachments[now('MOVED001')].pageTimes, entry.readingAttachmentID, entry.seconds], [[now('MOVED001')], {0: 20, 1: 42}, item.id, 62]);
  // A preprint merged into its published paper, which had a record of the same PDF, the PDFs of both moved, and the merge taken back.
  await a.read('PAPER003', 1, 20); await a.read('PAPER003', 2, 35); await a.read('PAPER002', 1, 9);
  a.runtime.cache.items['1:PAPER002'].readingAttachments[now('PDF00022')] = {pageTimes: {4: 6}, totalPages: 10}; a.runtime.cache.items['1:PAPER003'].readingAttachments[now('PDF00022')] = {pageTimes: {4: 5, 5: 1}, totalPages: 10};
  await a.runtime.mergePreprintIntoPublished(a.item('PAPER003').id, {publishedID: a.item('PAPER002').id}); const both = a.state('PAPER002').seconds;
  a.move('PDF00003', 'MOVED003'); a.move('PDF00002', 'MOVED002'); a.move('PDF00022', 'MOVED022'); await a.followed(); assert.equal(a.state('PAPER002').seconds, both); assert.deepEqual(a.runtime.readingOf(a.item('PAPER002')).readingAttachments[now('MOVED003')].pageTimes, {0: 20, 1: 35});
  await a.runtime.restorePreprint(a.item('PAPER003').id);
  assert.deepEqual([a.state('PAPER003').seconds, a.state('PAPER002').seconds], [55, 9]);
  const pages = key => Object.fromEntries(Object.entries(a.runtime.cache.items['1:' + key].readingAttachments).map(([id, {pageTimes}]) => [a.Z.items.get(Number(id)).key, pageTimes]));
  assert.deepEqual([pages('PAPER003'), pages('PAPER002')], [{MOVED003: {0: 20, 1: 35}, MOVED022: {4: 5, 5: 1}}, {MOVED002: {0: 9}, MOVED022: {4: 6}}]);
  assert.deepEqual(['PAPER003', 'PAPER002'].map(key => a.runtime.cache.items['1:' + key].readingAttachmentID), [a.Z.item('MOVED003').id, a.Z.item('MOVED002').id], 'and the PDF to go on with');
  assert.equal(a.Z.item('MOVED003').parentID, a.item('PAPER003').id, 'which is back with its paper');
  await over(a);
});

test('a PDF that was moved counts once in a data folder that was copied, whichever of the two hears of it', async () => {
  const server = dav(), a = await computer(server); await a.read('PAPER001', 1, 40); let r = await a.open('PDF00001'); await r.ask(...SAID[0]); await r.close(); await a.run(); await a.stop();
  const b = await computer(server, {files: a.io.files}); await a.start(); await all(a, b);
  a.move('PDF00001', 'MOVED001'); await a.followed(); await a.read('PAPER001', 1, 2); await b.read('PAPER001', 1, 3); await all(a, b); await all(a, b);
  assert.notEqual(a.runtime.cache.sync.id, b.runtime.cache.sync.id); for (const c of [a, b]) assert.equal(c.state('PAPER001').seconds, 45);
  await zoteroSync(a, b); await b.followed(); await all(a, b); await all(b, a);
  for (const c of [a, b]) { assert.equal(c.state('PAPER001').seconds, 45); assert.deepEqual(c.runtime.pageProgress(c.item('PAPER001')).pages, {0: 45}); assert.deepEqual(await c.talkOf('MOVED001'), SAID[0]); }
  await over(a, b);
});

test('a PDF that was open when it was moved is sent as one, with what is read in that tab since', async () => {
  const server = dav(), [a, b] = await two(server); await a.read('PAPER001', 3, 60); await all(a, b);
  const old = a.Z.item('PDF00001').id, open = {itemID: old}; a.Z.Reader._readers.push(open); a.move('PDF00001', 'MOVED001'); await a.followed();
  a.runtime.addReading(a.item('PAPER001'), 4, {attachmentID: old, pageIndex: 2, totalPages: 10}); await a.read('PAPER001', 3, 1); await a.read('PAPER001', 9, 2); await all(a, b);
  assert.deepEqual(server.head(a.runtime.cache.sync.id).rows['u-PAPER001'].f.PDF00001.p, {2: 65, 8: 2}); assert.deepEqual(b.runtime.pageProgress(b.item('PAPER001')).pages, {2: 65, 8: 2}); assert.equal(b.state('PAPER001').seconds, 67);
  a.Z.Reader._readers.splice(a.Z.Reader._readers.indexOf(open), 1); await later(60000); await all(a, b);
  for (const c of [a, b]) { assert.deepEqual(c.runtime.pageProgress(c.item('PAPER001')).pages, {2: 65, 8: 2}); assert.equal(c.state('PAPER001').seconds, 67); }
  await over(a, b);
});

test('a PDF that was first read after it was moved, and then moved back: its pages are there on both computers, by a name both know', async () => {
  const server = dav(), [a, b] = await two(server), pages = () => [a, b].map(c => c.runtime.pageProgress(c.item('PAPER001')).pages);
  a.move('PDF00001', 'MOVED001'); await a.followed(); await zoteroSync(a, b); await b.followed();
  await a.read('PAPER001', 3, 60); await b.read('PAPER001', 4, 20); await all(a, b);
  assert.deepEqual(pages(), [{2: 60, 3: 20}, {2: 60, 3: 20}]);
  a.move('MOVED001', 'BACK0001', {stored: true}); await a.followed(); await all(a, b);
  const names = c => Object.keys(server.head(c.runtime.cache.sync.id).rows['u-PAPER001'].f);
  assert.deepEqual(names(a), ['PDF00001'], 'the one that the attachment names, for nobody can tell whose the other was');
  // The other computer's Zotero hears of it, and erases the linked one after that.
  const back = b.move('MOVED001', 'BACK0001', {stored: true}); await b.followed(); await all(a, b); await all(a, b);
  assert.deepEqual([names(b), pages()], [['PDF00001'], [{2: 60, 3: 20}, {2: 60, 3: 20}]]); assert.equal(b.runtime.pageProgress(b.item('PAPER001')).attachmentID, back.id);
  assert.deepEqual([a, b].map(c => c.state('PAPER001').seconds), [80, 80]);
  await over(a, b);
});

test('what the columns of the list show goes along as they show it, in a file of its own, and looking writes nothing of the papers', async () => {
  const server = dav(), a = await computer(server), id = () => a.runtime.cache.sync.id, file = () => server.figures(id()), sent = () => server.asked.filter(one => one.method === 'PUT' && one.name === RecordSync.figuresName(id())).length;
  const journal = async (key, fields) => { const item = a.item(key); for (const [name, value] of Object.entries(fields)) item.setField(name, value); await item.save(); a.runtime.bumpState(); };
  await a.run(); assert.deepEqual(file().items, {'u-PAPER001': {f: null}, 'u-PAPER002': {f: null}, 'u-PAPER003': {f: null}}, 'no journal is named, and nobody was asked about the rest');
  // One that OpenAlex has answered for, one with a figure that the reader typed in for this paper, one that was asked for in vain.
  await journal('PAPER001', {publicationTitle: 'Made-up Letters of Nothing', ISSN: '1234-5679', DOI: '10.1000/one'}); await journal('PAPER002', {publicationTitle: 'Made-up Notes', extra: 'Impact Factor: 42\nCitations: 30 (OpenAlex, 2026-12-01)'}); await journal('PAPER003', {publicationTitle: 'Another Made-up Journal', DOI: '10.1000/three'});
  const asked = (citedness, day) => ({v: 2, citedness, recent: 400, name: 'Made-up Letters of Nothing', issn: '12345679', openAlexID: 'S1', type: 'journal', checkedAt: day + 'T01:02:03.000Z'}), people = [{name: 'Minji Kim', institution: 'A Made-up University', country: 'KR', position: 'first'}, {name: 'Ada Lee', institution: 'Another Made-up University', country: 'GB', position: 'last', corresponding: true}];
  a.runtime.cache.journalMetrics = {'issn:12345679': asked(17.1875, '2026-12-16'), 'name:another made up journal': {v: 2, citedness: null, checkedAt: '2026-12-16T00:00:00.000Z'}, 'name:made up notes': {...asked(2, '2026-12-16'), openAlexID: 'S3', name: 'Made-up Notes'}};
  a.runtime.cache.works = {'1:PAPER001': {v: 2, doi: '10.1000/one', citations: 124, people, checkedAt: '2026-12-30T01:02:03.000Z'}, '1:PAPER003': {doi: '10.1000/three', missing: true, checkedAt: '2026-12-29T01:02:03.000Z'}};
  a.runtime.cache.items = {}; await a.run(); assert.deepEqual(a.runtime.cache.items, {});
  const LEE = ['Ada Lee', 'Another Made-up University', 'GB', 0, 1];
  assert.deepEqual([file().items, file().journals], [{'u-PAPER001': {c: 124, at: '2026-12-30', f: [17.1875, null, '~'], a: LEE}, 'u-PAPER002': {c: 30, at: '2026-12-01', f: [42, null, '']}, 'u-PAPER003': {c: null, at: '2026-12-29', f: null, a: null}}, {'issn:12345679': [17.1875, '2026-12-16'], 'name:made up notes': [2, '2026-12-16']}]);
  const columns = key => ['if', 'citations'].map(column => a.runtime.displayValue(column, a.item(key))).concat(a.runtime.value('correspondingAuthor', a.item(key))); assert.deepEqual(['PAPER001', 'PAPER002', 'PAPER003'].map(columns), [['17.1875', '124', 'Ada Lee'], ['42', '30', ''], ['', '', '']]);
  // Nothing new, nothing sent, and after a start the file on the server is known for its own. Asked again, the later answer goes up.
  const n = sent(); await a.run(); await a.stop(); await a.start(); await a.run(); assert.equal(sent(), n); assert.equal(server.head(id()).figures, file().t);
  a.runtime.cache.journalMetrics['issn:12345679'] = asked(15.625, '2027-01-01'); await a.run(); assert.deepEqual([file().items['u-PAPER001'].f, file().journals['issn:12345679'], sent()], [[15.625, null, '~'], [15.625, '2027-01-01'], n + 1]);
  // A paper in the bin is not in the list, nor in the file.
  a.item('PAPER003').deleted = true; await a.run(); assert.deepEqual(Object.keys(file().items), ['u-PAPER001', 'u-PAPER002']);
  await over(a);
});
