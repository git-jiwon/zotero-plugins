/* A WebDAV server and computers with Zotero, for the tests of what goes between computers (src/record-sync.js). Only the
   rules the plugin meets are kept, the way Zotero's webdav.js, http.js, dataObjects.js and uri.js have them. Nothing
   here is a real server, library or reader: every key and word is made up. */
import RecordSync from '../src/record-sync.js';
import RM from '../src/record-merge.js';
import DriveFolder from '../src/drive-folder.js';
import GoogleDrive from '../src/google-drive.js';
import I18N from '../src/i18n.js';
import * as Google from './google-server.mjs';

const USER = 'made.up.reader', PASSWORD = 'made-up pass/word', HOST = 'dav.example.test';
export const SECRETS = [USER, PASSWORD, encodeURIComponent(PASSWORD), HOST];
const tick = () => new Promise(done => setImmediate(done)), MINUTE = 60000, DAY = 86400000;
export const PAPERS = [{key: 'PAPER001', pdfs: ['PDF00001']}, {key: 'PAPER002', pdfs: ['PDF00002', 'PDF00022']}, {key: 'PAPER003', pdfs: ['PDF00003']}];

class Unexpected extends Error { constructor(status, method, uri) { super(`HTTP ${method} ${uri} failed with status code ${status}: <html>what the server said</html>`); this.status = status; this.xmlhttp = {status}; } }
class Offline extends Error { constructor() { super('This computer is not connected to the internet'); } }

/* The server's `zotero` folder. `fail(method, name)` can give a status to answer with instead, 'cut' for an upload of
   which only half is kept although it is reported done, 'lost' for one that is kept although it is reported failed. With a
   503, `later` is how many seconds the server asks to be left alone. */
export function dav() {
  const files = new Map(), asked = [];
  let n = 0, clock = Date.UTC(2030, 0, 1);
  const server = {
    files, asked, fail: null, etags: true, slow: false, later: null, made: false, away: new Set(),
    get now() { return clock; }, pass(ms) { clock += ms; },
    names: () => [...files.keys()].sort(), clear() { files.clear(); },
    json: name => JSON.parse(files.get(name).text),
    put(name, text) { files.set(name, {text, tag: '"' + (++n) + '"', at: clock}); },
    // What one computer's head file, or its file of a PDF, says.
    head: id => server.json(RecordSync.headName(id)), paper: (id, ref) => server.json(RecordSync.paperName(id, ref)), figures: id => server.json(RecordSync.figuresName(id)),
    since(from) { return asked.slice(from).map(one => one.method + ' ' + one.name + (one.status === 304 ? ' 304' : '')); },
    /* Zotero's weekly clearing (webdav.js, purgeOrphanedStorageFiles): it stops at a folder, passes over what is no .zip
       or .prop, and takes those of items that are not in the library and were put there a week before the last sync. */
    purge({has, lastSync = clock}) {
      const gone = [];
      for (const [name, file] of files) {
        if (/\/$/.test(name)) throw new Error(`Unexpected href '${name}'`);
        if (name.startsWith('.') || !/^lastsync(\.txt)?$/.test(name) && !/\.(zip|prop)$/.test(name)) continue;
        if (has(name.replace(/\.(zip|prop)$/, '')) || (lastSync - file.at) / 86400000 <= 7) continue;
        gone.push(name);
      }
      for (const name of gone) files.delete(name);
      return gone;
    },
    async answer(method, name, {headers = {}, body} = {}) {
      await tick();
      if (server.slow) for (let i = Math.floor(Math.random() * 4); i > 0; i--) await tick();
      const fault = server.fail?.(method, name), one = {method, name, status: 0, headers};
      asked.push(one);
      const done = (status, file) => { one.status = status; return {status, response: file ? new TextEncoder().encode(file.text).buffer : new ArrayBuffer(0), getResponseHeader: key => file && server.etags && /^etag$/i.test(key) ? file.tag : status === 503 && /^retry-after$/i.test(key) ? server.later : null}; };
      if (headers.Authorization !== 'Basic ' + btoa(USER + ':' + PASSWORD)) return done(401);
      if (method === 'PUT') {
        if (typeof fault === 'number') return done(fault);
        const is = files.has(name);
        server.put(name, fault === 'cut' ? body.slice(0, body.length / 2) : body);
        return done(fault === 'lost' ? 502 : is ? 204 : 201);
      }
      if (typeof fault === 'number') return done(fault);
      const file = files.get(name);
      if (!file) return done(404);
      return server.etags && headers['If-None-Match'] === file.tag ? done(304) : done(200, file);
    }
  };
  return server;
}

/* A window's timers, by the server's clock. `pass` lets time go by, and what comes due on the way is done to its end before
   it goes on: `busy` says whether it still is. */
export function timers(server, busy = () => false) {
  const set = new Map();
  let n = 0;
  return {
    setTimeout(work, wait) { set.set(++n, {work, at: server.now + wait}); return n; },
    clearTimeout(id) { set.delete(id); },
    // When the next one is due.
    due: () => Math.min(...[...set.values()].map(one => one.at)),
    async pass(ms) {
      for (const end = server.now + ms; ;) {
        const [id, next] = [...set].filter(([, one]) => one.at <= end).sort(([, a], [, b]) => a.at - b.at)[0] || [];
        server.pass(Math.max(0, (next ? next.at : end) - server.now));
        if (!next) return;
        set.delete(id); next.work();
        do await tick(); while (busy());
      }
    }
  };
}

/* The same files in a folder that an app carries between the computers, as IOUtils has them. `DRIVE` is the folder chosen in
   the settings, unless the server has another (`folder`); `server.away` are the computers it is not there on, `fail` as
   above: a number is a file that cannot be read or written. */
export const DRIVE = '/drive/Zotero';
function mount(server, whose) {
  const HOME = server.folder || DRIVE, RECORDS = HOME + '/' + RecordSync.RECORDS, name = path => path.slice(RECORDS.length + 1), gone = () => server.away.has(whose());
  const none = () => Object.assign(new Error('no such file'), {name: 'NotFoundError'}), log = (method, path) => server.asked.push({method, name: name(path), status: 0, headers: {}});
  return {
    has: path => path === HOME || path === RECORDS || path.startsWith(RECORDS + '/'),
    exists: async path => !gone() && (path === RECORDS ? server.made : !path.startsWith(RECORDS) || server.files.has(name(path))),
    async stat(path) {
      if (gone() || path === RECORDS && !server.made) throw none();
      if (!path.startsWith(RECORDS + '/')) return {type: 'directory', lastModified: 1};
      const file = server.files.get(name(path));
      if (!file) throw none();
      return {type: 'regular', size: file.text.length, lastModified: file.at + Number(file.tag.slice(1, -1))};
    },
    async readUTF8(path) {
      await tick(); log('GET', path);
      const file = server.files.get(name(path));
      if (gone() || !file) throw none();
      if (typeof server.fail?.('GET', name(path)) === 'number') throw new Error('the file is not on this computer yet');
      return file.text;
    },
    async writeUTF8(path, text) {
      await tick(); log('PUT', path);
      const fault = server.fail?.('PUT', name(path));
      if (gone()) throw none();
      if (typeof fault === 'number') throw new Error('no space left');
      server.put(name(path), fault === 'cut' ? text.slice(0, text.length / 2) : text);
      if (fault === 'lost') throw new Error('could not be closed');
      return text.length;
    },
    async makeDirectory(path) { if (gone()) throw none(); if (path === RECORDS) server.made = true; },
    async getChildren(path) { if (gone()) throw none(); return path === RECORDS ? [...server.files.keys()].map(file => path + '/' + file) : []; },
    remove: async () => { throw new Error('nothing is deleted there'); }, move: async () => { throw new Error('nothing is moved there'); }, setModificationTime: async () => {}
  };
}

/* Files of one computer, as IOUtils has them. */
export function disk(from = new Map(), clock = () => 1, drives = []) {
  const files = new Map([...from].map(([path, file]) => [path, {...file}]));
  let n = 0;
  const at = () => clock() + (++n);
  const own = {
    files,
    exists: async path => files.has(path) || [...files.keys()].some(other => other.startsWith(path + '/')),
    stat: async path => { const file = files.get(path); if (!file) throw new Error('no such file'); return {size: file.text.length, lastModified: file.at}; },
    readUTF8: async path => { await tick(); const file = files.get(path); if (!file) throw new Error('no such file'); return file.text; },
    writeUTF8: async (path, text) => { await tick(); files.set(path, {text, at: at()}); return text.length; },
    makeDirectory: async () => {}, remove: async path => { files.delete(path); }, move: async (a, b) => { files.set(b, files.get(a)); files.delete(a); },
    getChildren: async path => [...files.keys()].filter(other => other.startsWith(path + '/') && !other.slice(path.length + 1).includes('/')),
    setModificationTime: async path => { const file = files.get(path); if (file) file.at = at(); }
  };
  return Object.fromEntries(Object.entries(own).map(([name, what]) => [name, typeof what === 'function' ? (path, ...rest) => { const drive = drives.find(one => one.has(path)); return drive ? drive[name](path, ...rest) : what(path, ...rest); } : what]));
}

/* What Zotero is to the plugin on one computer. `library`: [{library: 'u' or a group's number, key, pdfs: [keys], replaces:
   [keys]}], the same papers on every computer, under numbers of its own (`first`: the first itemID). */
export function zotero(server, {library = [], first = 100, groups = {}, google = null} = {}) {
  const USERLIB = 1, numbers = new Map(Object.entries(groups).map(([group, id]) => [Number(group), id]));
  const items = new Map(), logged = [], opened = [];
  let next = first;
  const libraryID = of => of === 'u' ? USERLIB : numbers.get(Number(of));
  const Z = {
    offline: false, signedIn: true, mode: 'webdav', items, logged,
    add({library: of = 'u', key, pdfs = [], replaces = [], ...more}) {
      const id = libraryID(of);
      if (!id) return null;
      const paper = {id: next++, key, libraryID: id, deleted: false, replaces: replaces.map(old => uri(id) + '/items/' + old), isRegularItem: () => true, ...more};
      items.set(paper.id, paper);
      paper.pdfs = pdfs.map(pdf => { const file = {id: next++, key: pdf, libraryID: id, parentID: paper.id, deleted: false, isRegularItem: () => false}; items.set(file.id, file); return file; });
      return paper;
    },
    item: (key, of = 'u') => [...items.values()].find(item => item.key === key && item.libraryID === libraryID(of)),
    join(group, id) { numbers.set(group, id); },
    leave(group) { const id = numbers.get(group); numbers.delete(group); for (const [n, item] of [...items]) if (item.libraryID === id) items.delete(n); },
    DataDirectory: {dir: '/data'},
    Libraries: {userLibraryID: USERLIB, get: id => id === USERLIB ? {libraryType: 'user'} : [...numbers.values()].includes(id) ? {libraryType: 'group'} : id === 99 ? {libraryType: 'feed'} : false},
    Groups: {
      getGroupIDFromLibraryID(id) { for (const [group, its] of numbers) if (its === id) return group; throw new Error('Group with libraryID ' + id + ' does not exist'); },
      getLibraryIDFromGroupID: group => numbers.get(group) || false
    },
    Items: {
      get: id => items.get(id) || false,
      getIDFromLibraryAndKey: (id, key) => [...items.values()].find(item => item.libraryID === id && item.key === key)?.id || false,
      getByLibraryAndKey: (id, key) => items.get(Z.Items.getIDFromLibraryAndKey(id, key)) || false,
      getLibraryAndKeyFromID: id => { const item = items.get(id); return item ? {libraryID: item.libraryID, key: item.key} : false; }
    },
    Relations: {getByPredicateAndObject: async (type, predicate, object) => { await tick(); return predicate === 'dc:replaces' ? [...items.values()].filter(item => item.replaces?.includes(object)) : []; }},
    URI: {getLibraryURI: id => uri(id)},
    Prefs: {values: new Map(), get(key) { return this.values.get(key); }, set(key, value) { this.values.set(key, value); }},
    Promise: {delay: () => tick()},
    debug: text => logged.push(String(text)), logError: error => logged.push(String(error?.message || error)),
    Sync: {
      Storage: {Local: {getEnabledForLibrary: () => Z.signedIn && !!Z.mode, getModeForLibrary: () => Z.mode}},
      Runner: {getStorageController: mode => mode === 'webdav' ? controller : null}
    },
    HTTP: {
      BrowserOfflineException: Offline, UnexpectedStatusException: Unexpected,
      /* http.js: an address with its login in it, a body that is logged to its thousandth character unless it is told not
         to, and an error that names the address and what the server said. */
      async request(method, address, options = {}) {
        if (google && typeof address === 'string') return Google.request(google, Z)(method, address, options);
        if (Z.offline) throw new Offline();
        const spec = address.spec, plain = spec.replace(/\/\/([^:]+):[^@]+@/, '//$1:********@'), name = spec.slice(controller.rootURI.spec.length);
        if (options.responseCharset) throw new ReferenceError('responseCharset is not defined');
        const body = typeof options.body === 'string' ? options.body.slice(0, options.logBodyLength ?? 1024) : '';
        logged.push(`HTTP ${method} "${body}" ${plain}`);
        let cancelled = false;
        options.cancellerReceiver?.(() => { cancelled = true; });
        let answer = await server.answer(method, name, options);
        const fine = () => (options.successCodes || [200]).includes(answer.status);
        // Zotero 9 waits as long as the server asks for and tries again, and nobody can call that off.
        while (!fine() && answer.status === 503 && answer.getResponseHeader('Retry-After')) { await tick(); answer = await server.answer(method, name, options); }
        if (cancelled) throw new Error('Request cancelled');
        if (!fine()) throw new Unexpected(answer.status, method, plain);
        return options.responseType === 'arraybuffer' ? answer : {...answer, response: new TextDecoder().decode(answer.response)};
      }
    }
  };
  const uri = id => id === USERLIB ? 'http://zotero.org/users/7654321' : 'http://zotero.org/groups/' + Z.Groups.getGroupIDFromLibraryID(id);
  const address = spec => ({spec, mutate: () => ({setSpec: to => ({finalize: () => address(to)})})});
  const controller = Z.controller = {
    verified: true, error: null, rootURI: address(`https://${USER}:${encodeURIComponent(PASSWORD)}@${HOST}/remote/zotero/`),
    async cacheCredentials() { await tick(); opened.push(1); if (this.error) throw this.error; if (Z.offline) throw new Offline(); },
    _getAuthorizationHeaders: () => ({Authorization: 'Basic ' + btoa(USER + ':' + PASSWORD)})
  };
  for (const paper of library) Z.add(paper);
  return Z;
}

/* A computer with Zotero and the plugin's store. Its reading and its reader are the least that record-sync.js meets;
   test/record-computers.test.mjs has the plugin's own. With `folder` the computers meet in the folder instead, with `google`
   in the Drive of test/google-server.mjs, where somebody is signed in. `drives` are other places of the kind, for a computer
   that moves from one to another. */
export function computer(server, {on = true, files, clock = () => server.now, timers: host = null, folder = false, google = null, drives = [], ...rest} = {}) {
  const Z = rest.Z || zotero(server, {...rest, google}), io = disk(files, clock, [...drives, server].filter(one => one !== google).map(one => mount(one, () => c))), STORE = '/data/style-custom.json';
  const account = google && Google.reader(google), place = folder ? 'folder' : google ? 'google' : 'webdav', columns = {items: {}, means: {}, unread: []};
  if (google) { account.kept = google.grant(); Z.launchURL = address => account.opened.push(address); }
  const c = {
    Z, io, account, settings: {...account?.settings, syncRecords: on, syncPlace: place, driveFolder: folder ? DRIVE : ''}, arrivals: 0, told: [],
    // What its list shows of each paper, as runtime.js gives it (figuresShown): nothing, until a test shows something.
    columns, looks: 0, changes: 0,
    show(ref, line) { columns.items[ref] = line; c.changes++; },
    // Zotero is started: the store is read from its file.
    async start() {
      const saved = io.files.get(STORE);
      c.runtime = {
        cache: saved ? JSON.parse(saved.text) : {schema: 1, items: {}}, legacy: rest.legacy || {}, io, paths: {join: (...parts) => parts.join('/')}, clock: host, dirty: false,
        getSetting: key => c.settings[key], scheduleFlush() {}, recordsArrived() { c.arrivals++; }, figuresMark: () => String(c.changes), async figuresShown({turn}) { c.looks++; await turn(); return structuredClone(columns); }, readerAssist: {recordsArrived: names => c.told.push(names)},
        async flush() { if (!this.dirty) return; const text = JSON.stringify(this.cache); this.dirty = false; await io.writeUTF8(STORE, text); }
      };
      c.runtime.drive = DriveFolder.create({Zotero: Z, runtime: c.runtime, now: clock});
      if (google) c.runtime.google = GoogleDrive.create({Zotero: Z, runtime: {i18n: I18N, getSetting: key => c.settings[key], vault: account.vault, listen: account.listen, clock: host, googleChanged() { c.sync.apply(); c.sync.run(); }}, now: clock});
      c.sync = RecordSync.create({Zotero: Z, runtime: c.runtime, now: clock});
      c.sync.start();
      await c.sync.reckon();
      return c;
    },
    // Zotero is closed, with everything saved unless it fell over.
    async stop({crash = false} = {}) { await c.sync.stop(); if (!crash) await c.runtime.flush(); return c; },
    async restart(how) { await c.stop(how); return c.start(); },
    run: () => c.sync.run(),
    get id() { return c.runtime.cache.sync?.id; },

    /* -- reading time, as runtime.js counts it -- */
    read(key, page, seconds, {of = 'u', pdf = 0, pages = 20} = {}) {
      const paper = Z.item(key, of), entry = c.runtime.cache.items[paper.libraryID + ':' + key] ||= {}, at = new Date(clock()).toISOString();
      entry.seconds = (entry.seconds || 0) + seconds; entry.lastRead = at;
      const file = paper.pdfs[pdf];
      if (file) {
        const bucket = (entry.readingAttachments ||= {})[file.id] ||= {pageTimes: {}, totalPages: pages};
        bucket.pageTimes[page] = (bucket.pageTimes[page] || 0) + seconds; bucket.lastPageIndex = page; bucket.lastRead = at; entry.readingAttachmentID = file.id;
      }
      c.runtime.dirty = true; c.sync.read(paper);
    },
    shown(key, of = 'u') { const paper = Z.item(key, of); return Math.round(((c.runtime.cache.items[paper.libraryID + ':' + key]?.seconds || 0) + (c.sync.row(paper)?.s || 0)) * 1000) / 1000; },

    /* -- AI records, as reader-assist.js keeps them -- */
    fileOf: (pdf, of = 'u') => `/data/style-custom-reader/${Z.item(pdf, of).libraryID}-${pdf}.state.json`,
    saved(pdf, of) { const file = io.files.get(c.fileOf(pdf, of)); return file ? JSON.parse(file.text) : null; },
    async open(pdf, {of = 'u', fp = '5000:' + (c.Z.item(pdf, of).id * 7) + '|2'} = {}) {
      const name = Z.item(pdf, of).libraryID + '-' + pdf, come = await c.sync.papers(name), saved = c.saved(pdf, of);
      if (saved) come?.stamp(saved);
      const data = {v: 1, summary: {}, chat: [], tr: {}, ...saved, fp}, session = {name, data, pdf, of, open: true};
      c.sync.forget(data);
      session.took = come?.takeIn(data) || {changed: false, drawn: new Set()};
      c.sync.opened(name);
      if (session.took.changed) await c.save(session);
      return session;
    },
    async save(session) { c.sync.stamp(session.data); await io.writeUTF8(c.fileOf(session.pdf, session.of), JSON.stringify(session.data)); c.sync.wrote(session.name); },
    async takeIn(session) { const come = await c.sync.papers(session.name), took = come?.takeIn(session.data) || {changed: false}; if (took.changed) await c.save(session); return took; },
    close(session) { session.open = false; c.sync.closed(session.name); },
    // A question and its answer in one PDF's conversation, from opening it to closing it.
    async ask(pdf, question, answer = 'answer to ' + question, options) {
      const session = await c.open(pdf, options), at = clock();
      session.data.chat.push({role: 'user', content: question, at, mode: options?.mode}, {role: 'assistant', content: answer, at: at + 1});
      await c.save(session); c.close(session);
    },
    async drop(pdf, question, options) {
      const session = await c.open(pdf, options), from = session.data.chat.findIndex(message => message.content === question);
      session.data.chat.splice(from, 2);
      await c.save(session); c.close(session);
    },
    async questions(pdf, options) { const session = await c.open(pdf, options); c.close(session); return session.data.chat.filter(message => message.role === 'user').map(message => message.content); }
  };
  return c;
}
// All of them one after another, as often as it takes for what one sends last to reach the first.
export async function settle(...computers) { for (let i = 0; i < 3; i++) for (const c of computers) { if (!await c.run()) throw new Error('a run did not go through: ' + JSON.stringify(c.sync.status())); } }
/* Whatever is done on some computers, and wherever a run is cut short, everybody ends with the same and with all of it, and what
   the list of each shows is there as it is. With `most`, data folders are copied until there are that many. */
export async function play(seed, {steps = 60, computers = 3, most = 0, folder = false, google = false} = {}) {
  let state = seed * 2654435761 >>> 0;
  const random = () => { state = state + 0x6d2b79f5 >>> 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = list => list[Math.floor(random() * list.length)], server = google ? Google.google() : dav(), at = {folder, google: google ? server : null}, all = [], read = new Map(), asked = new Map();
  for (let i = 0; i < computers; i++) { const skew = Math.floor(random() * 3 * MINUTE); all.push(await computer(server, {library: PAPERS, ...at, first: 100 + 1000 * i, clock: () => server.now + skew}).start()); }
  const pdfs = PAPERS.map(paper => paper.pdfs[0]);
  let n = 0;
  for (let i = 0; i < steps; i++) {
    const c = pick(all), what = random();
    server.pass(Math.floor(random() * 4 * MINUTE));
    if (what < 0.3) { const key = pick(PAPERS).key, seconds = Math.round(random() * 60000) / 1000; c.read(key, Math.floor(random() * 6), seconds); read.set(key, (read.get(key) || 0) + seconds); if (i % 3 === 0) c.show('u-' + key, {c: i, at: '2030-01-01'}); }
    else if (what < 0.5) { const pdf = pick(pdfs), text = 'question ' + (++n); await c.ask(pdf, text); asked.set(text, pdf); }
    else if (what < 0.58) { const pdf = pick(pdfs), here = await c.questions(pdf); if (here.length) { const text = pick(here); await c.drop(pdf, text); asked.delete(text); } }
    else if (what < 0.62) await c.restart({crash: false});
    else if (what < 0.64) {
      // Zotero falls over: what was read since the store was last saved is gone.
      const saved = JSON.parse(c.io.files.get('/data/style-custom.json')?.text || '{"items":{}}').items;
      for (const {key} of PAPERS) { const lost = (c.runtime.cache.items['1:' + key]?.seconds || 0) - (saved['1:' + key]?.seconds || 0); if (lost) read.set(key, read.get(key) - lost); }
      await c.restart({crash: true});
    }
    else if (what < 0.66) {
      if (all.length >= most || !c.id) continue;
      await c.stop();
      const Z = zotero(server, {google: at.google}), skew = Math.floor(random() * 3 * MINUTE);
      for (const [id, item] of c.Z.items) Z.items.set(id, item);
      all.push(await computer(server, {Z, ...at, files: c.io.files, clock: () => server.now + skew}).start());
      await c.start();
    }
    else if (what < 0.7) { server.etags = !server.etags; server.lag = server.etags ? 0 : 1; }
    else if (what < 0.72) server.clear();
    else {
      // Any request of the run may fail, or its upload be cut or arrive although it is said to have failed.
      const rate = random() < 0.5 ? 0 : random() * 0.4, faults = [500, 503, 'cut', 'lost'];
      server.fail = method => { if (random() >= rate) return undefined; const fault = pick(faults); return typeof fault === 'string' && method !== 'PUT' ? 500 : fault; };
      if (random() < 0.3) await Promise.all(all.map(one => one.run())); else await c.run();
      server.fail = null;
    }
  }
  server.pass(DAY); server.lag = 0;
  // What was passed over is asked for again when its time has come.
  for (let i = 0; i < 4; i++) { await settle(...all); server.pass(DAY); }
  const wrong = [];
  for (const [i, c] of all.entries()) {
    for (const {key} of PAPERS) { const want = Math.round((read.get(key) || 0) * 1000) / 1000; if (Math.abs(c.shown(key) - want) > 0.002) wrong.push(`computer ${i} shows ${c.shown(key)} of ${want} for ${key}`); }
    for (const pdf of pdfs) { const want = [...asked].filter(([, at]) => at === pdf).map(([text]) => text).sort().join('|'), have = (await c.questions(pdf)).sort().join('|'); if (have !== want) wrong.push(`computer ${i} has ${have} for ${want} in ${pdf}`); }
  }
  for (const [i, {id, columns: {items}}] of all.entries()) {
    const named = server.head(id).figures, file = named || Object.keys(items).length ? server.figures(id) : {t: '', items: {}}, same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
    if (file.t !== named || !same(file.items, items)) wrong.push(`what computer ${i} shows is not there: ${JSON.stringify([named, file, items])}`);
  }
  for (const c of all) await c.stop();
  return wrong;
}
export {RM, RecordSync, DriveFolder};
