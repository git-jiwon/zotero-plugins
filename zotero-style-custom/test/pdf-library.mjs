/* A Zotero library with PDFs, and a folder that a drive's app keeps or a Google Drive itself, for the tests of moving PDFs to
   the one (src/pdf-folder.js) and of having them in the other as well (src/google-pdfs.js).
   The tables are real ones, in Node's own SQLite, and a transaction that fails takes its changes back but leaves the items
   in memory as they are, as in Zotero. Only the rules the plugin meets are kept, the way Zotero's item.js, attachments.js,
   dataObject.js, db.js and relations.js have them. Every key, name and word is made up. */
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import DriveFolder from '../src/drive-folder.js';
import PDFFolder from '../src/pdf-folder.js';
import GoogleDrive from '../src/google-drive.js';
import GooglePDFs from '../src/google-pdfs.js';
import I18N from '../src/i18n.js';
import {timers} from './record-server.mjs';
import * as Google from './google-server.mjs';

const TABLES = `
  CREATE TABLE items (itemID INTEGER PRIMARY KEY, libraryID INT NOT NULL, key TEXT NOT NULL, dateAdded TEXT, UNIQUE (libraryID, key));
  CREATE TABLE itemNotes (itemID INTEGER PRIMARY KEY, parentItemID INT, note TEXT);
  CREATE TABLE itemAttachments (itemID INTEGER PRIMARY KEY, parentItemID INT, linkMode INT, contentType TEXT, path TEXT);
  CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY);
  CREATE TABLE publicationsItems (itemID INTEGER PRIMARY KEY);
  CREATE TABLE relationPredicates (predicateID INTEGER PRIMARY KEY, predicate TEXT UNIQUE);
  CREATE TABLE itemRelations (itemID INT NOT NULL, predicateID INT NOT NULL, object TEXT NOT NULL, PRIMARY KEY (itemID, predicateID, object));
  CREATE TABLE fulltextItems (itemID INTEGER PRIMARY KEY, indexedPages INT);`;
const clone = value => structuredClone(value), tick = () => new Promise(done => setImmediate(done));
const refuse = name => Object.assign(new Error(name), {name});
const cut = path => String(path).split(/[\\/]+/).filter((part, i) => part || !i), lastOf = path => cut(path).pop();
export const DATE = '2030-01-01 00:00:00';
I18N.use('ko-KR');

/* Files and folders, as IOUtils has them. Windows takes capitals and small letters for the same. `away`: folders that are not
   there now, with all in them. `fail(what, path)` gives the error that something ends in. */
export function files(clock, {windows = false} = {}) {
  const all = new Map(), name = path => { const key = cut(path).join('/').normalize('NFC'); return windows ? key.toLowerCase() : key; };
  const outer = path => cut(path).slice(0, -1).join('/');
  const fs = {
    all, away: new Set(), fail: null, asked: [],
    has: path => all.has(name(path)) && ![...fs.away].some(one => (name(path) + '/').startsWith(name(one) + '/')),
    file: path => fs.has(path) && !all.get(name(path)).folder ? all.get(name(path)) : null,
    folder(path) { const list = cut(path); for (let i = 1; i <= list.length; i++) { const at = list.slice(0, i).join('/') || '/'; if (!all.has(name(at))) all.set(name(at), {path: at, folder: true}); } return path; },
    put(path, text, at = clock()) { fs.folder(outer(path)); all.set(name(path), {path: cut(path).join(windows ? '\\' : '/'), text, at}); return path; },
    // Paths of the files in a folder and the folders in it, from there on.
    in: path => [...all.values()].filter(one => !one.folder && (name(one.path) + '/').startsWith(name(path) + '/') && fs.has(one.path)).map(one => cut(one.path).slice(cut(path).length).join('/')).sort()
  };
  const need = (what, path) => { fs.asked.push([what, path]); const error = fs.fail?.(what, path); if (error) throw error; };
  const into = path => { if (!fs.has(outer(path) || '/')) throw refuse('NotFoundError'); };
  Object.assign(fs, {
    exists: async path => { await tick(); return fs.has(path); },
    async stat(path) { await tick(); need('stat', path); if (!fs.has(path)) throw refuse('NotFoundError'); const one = all.get(name(path)); return one.folder ? {type: 'directory', size: -1, lastModified: 1} : {type: 'regular', size: Buffer.byteLength(one.text), lastModified: one.at}; },
    async getChildren(path) { await tick(); need('list', path); if (!fs.has(path)) throw refuse('NotFoundError'); const depth = cut(path).filter(Boolean).length; return [...all.values()].filter(one => fs.has(one.path) && cut(one.path).filter(Boolean).length === depth + 1 && (name(one.path) + '/').startsWith(name(path).replace(/\/$/, '') + '/')).map(one => cut(one.path).join(windows ? '\\' : '/')); },
    async copy(from, to, {noOverwrite = false} = {}) {
      await tick();
      if (noOverwrite && fs.has(to)) throw refuse('NoModificationAllowedError');
      into(to);
      const fault = fs.fail?.('copy', to);
      if (fault) { if (fault.half) fs.put(to, fs.file(from).text.slice(0, 3)); if (!fault.silent) throw fault; return; }
      fs.asked.push(['copy', to]);
      if (!fs.file(from)) throw refuse('NotFoundError');
      fs.put(to, fs.file(from).text);
    },
    async move(from, to, {noOverwrite = false} = {}) { await tick(); if (noOverwrite && fs.has(to)) throw refuse('NoModificationAllowedError'); into(to); need('move', to); if (!fs.file(from)) throw refuse('NotFoundError'); fs.put(to, fs.file(from).text, fs.file(from).at); all.delete(name(from)); },
    async remove(path, {ignoreAbsent = true, recursive = false} = {}) { await tick(); need('remove', path); if (!fs.has(path)) { if (ignoreAbsent) return; throw refuse('NotFoundError'); } for (const key of [...all.keys()]) if (key === name(path) || recursive && key.startsWith(name(path) + '/')) all.delete(key); },
    async makeDirectory(path) { await tick(); need('folder', path); into(path); if (!fs.has(path)) fs.folder(path); },
    async setModificationTime(path, at) { await tick(); need('date', path); fs.file(path).at = at; },
    async read(path) { await tick(); need('read', path); if (!fs.file(path)) throw refuse('NotFoundError'); return new Uint8Array(Buffer.from(fs.file(path).text)); },
    async write(path, bytes, {mode = 'overwrite'} = {}) { await tick(); need('write', path); into(path); if (!(bytes instanceof Uint8Array)) throw new TypeError('not bytes'); fs.put(path, (mode === 'append' ? fs.file(path).text : '') + Buffer.from(bytes).toString()); return bytes.length; },
    async readUTF8(path) { await tick(); need('read', path); if (!fs.file(path)) throw refuse('NotFoundError'); return fs.file(path).text; },
    async writeUTF8(path, text) { await tick(); need('write', path); into(path); fs.put(path, text); }
  });
  return fs;
}
// PathUtils.join: each name on its own, none with a separator in it.
export const joiner = windows => (first, ...names) => { if (!first || names.some(one => !one || /[\\/]/.test(one))) throw new Error('NS_ERROR_FILE_UNRECOGNIZED_PATH'); return [first.replace(/[\\/]+$/, '') || '', ...names].join(windows ? '\\' : '/') || '/'; };

export function library(fs, {windows = false, data = windows ? 'C:\\Users\\reader\\Zotero' : '/home/reader/Zotero', first = 100, now = () => Date.UTC(2031, 0, 1)} = {}) {
  const db = new DatabaseSync(':memory:'), items = new Map(), rows = new Map(), observers = [], logged = [], join = joiner(windows), LINKED = 2;
  db.exec(TABLES);
  for (const predicate of ['dc:relation', 'dc:replaces']) db.prepare('INSERT INTO relationPredicates (predicate) VALUES (?)').run(predicate);
  let next = first, keys = first, open = null;
  const stamp = () => new Date(now()).toISOString().replace('T', ' ').slice(0, 19), uri = (id, key) => (id === 1 ? 'http://zotero.org/users/7654321' : 'http://zotero.org/groups/' + id) + '/items/' + key;
  const needTransaction = () => { if (!open) throw new Error('Not in a transaction'); };
  const byKey = (id, key) => [...items.values()].find(item => item.libraryID === id && item.key === key);

  class Item {
    constructor(type) { this.d = {type, libraryID: 1, key: '', version: 0, parent: null, tags: [], collections: [], relations: [], deleted: false, note: '', linkMode: null, contentType: '', path: '', title: '', added: '', modified: '', inPublications: false}; this.changed = new Set(type ? ['new'] : []); this.id = 0; }
    get itemType() { return this.d.type; } get key() { return this.d.key; } get version() { return this.d.version; }
    get libraryID() { return this.d.libraryID; } set libraryID(id) { this.d.libraryID = id; }
    get deleted() { return this.d.deleted; } set deleted(value) { if (value !== this.d.deleted) { this.d.deleted = value; this.changed.add('deleted'); } }
    get inPublications() { return this.d.inPublications; }
    get dateModified() { return this.d.modified; } get dateAdded() { return this.d.added; }
    get parentItemID() { return this.d.parent ? byKey(this.libraryID, this.d.parent)?.id || false : false; }
    set parentItemID(id) { const key = id ? items.get(id).key : null; if (key !== this.d.parent) { this.d.parent = key; this.changed.add('parent'); } }
    isRegularItem() { return !['attachment', 'note', 'annotation'].includes(this.d.type); }
    isAttachment() { return this.d.type === 'attachment'; } isNote() { return this.d.type === 'note'; }
    isPDFAttachment() { return this.isAttachment() && this.d.contentType === 'application/pdf'; }
    isStoredFileAttachment() { return this.isAttachment() && [0, 1].includes(this.d.linkMode); } isLinkedFileAttachment() { return this.isAttachment() && this.d.linkMode === LINKED; }
    getAttachments() { return [...items.values()].filter(one => one.isAttachment() && one.parentItemID === this.id && !one.deleted).map(one => one.id); }
    getAnnotations(trashed) { if (!this.isAttachment()) throw new Error('getAnnotations() can only be called on file attachments'); return [...items.values()].filter(one => one.d.type === 'annotation' && one.parentItemID === this.id && (trashed || !one.deleted)); }
    get annotationIsExternal() { return this.d.external === true; }
    getNote() { return this.d.note; } setNote(text) { if (text !== this.d.note) { this.d.note = text; this.changed.add('note'); } }
    get attachmentLinkMode() { return this.d.linkMode; }
    get attachmentPath() { return this.d.path; }
    set attachmentPath(path) {
      if (this.d.linkMode === null) throw new Error('Link mode must be set before setting attachment path');
      if (this.d.linkMode === LINKED) {
        if (this.libraryID !== 1) throw new Error('Linked files can only be added to user library');
        path = Z.Prefs.get('saveRelativeAttachmentPath') ? Z.Attachments.getBaseDirectoryRelativePath(path) : Z.Attachments.resolveRelativePath(path) || path;
      }
      if (path !== this.d.path) { this.d.path = path; this.changed.add('path'); }
    }
    get attachmentFilename() { return this.isStoredFileAttachment() ? this.d.path.slice(8) : lastOf(this.d.path); }
    getFilePath() { const {path} = this.d; return this.isStoredFileAttachment() ? join(Z.Attachments.getStorageDirectory(this).path, path.slice(8)) : path.startsWith('attachments:') ? Z.Attachments.resolveRelativePath(path) : path; }
    async getFilePathAsync() { const path = this.getFilePath(); return path && await fs.exists(path) ? path : false; }
    async fileExists() { this.looked = (this.looked || 0) + 1; return !!await this.getFilePathAsync(); }
    async relinkAttachmentFile(path) { if (!this.isStoredFileAttachment() || cut(path).slice(0, -1).join('/') !== cut(Z.Attachments.getStorageDirectory(this).path).join('/') || !fs.file(path)) throw new Error('not its file'); this.attachmentPath = 'storage:' + lastOf(path); await this.saveTx(); }
    // What Zotero's file sync knows of it.
    get attachmentSyncState() { return this.d.sync || 0; }
    set attachmentSyncState(value) { const state = typeof value === 'string' ? Z.Sync.Storage.Local['SYNC_STATE_' + value.toUpperCase()] : value; if (!this.isStoredFileAttachment() || ![0, 1, 2, 3, 4, 5].includes(state)) throw new Error("Invalid sync state '" + value + "'"); if (state !== this.attachmentSyncState) { this.d.sync = state; this.changed.add('sync'); } }
    get attachmentSyncedModificationTime() { return this.d.syncTime ?? null; }
    set attachmentSyncedModificationTime(at) { if (!Number.isInteger(at) || at < 1e10) throw new Error('not a timestamp in milliseconds'); if (at !== this.d.syncTime) { this.d.syncTime = at; this.changed.add('sync'); } }
    get attachmentSyncedHash() { return this.d.syncHash ?? null; }
    set attachmentSyncedHash(hash) { if (!/^[0-9a-f]{32}$/.test(hash)) throw new Error('not a hash'); if (hash !== this.d.syncHash) { this.d.syncHash = hash; this.changed.add('sync'); } }
    getAttachmentLastPageIndex() { return this.d.page ?? null; } async setAttachmentLastPageIndex(n) { if (!Number.isInteger(n)) throw new Error('not a page'); this.d.page = n; this.changed.add('page'); }
    getAttachmentLastReadAloudPosition() { return this.d.aloud ?? null; } async setAttachmentLastReadAloudPosition(at) { this.d.aloud = at; this.changed.add('aloud'); }
    getRelationsByPredicate(predicate) { return this.d.relations.filter(([one]) => one === predicate).map(([, object]) => object); }
    addRelation(predicate, object) { if (this.d.relations.some(([a, b]) => a === predicate && b === object)) return false; this.d.relations.push([predicate, object]); this.changed.add('relations'); return true; }
    toJSON() {
      const {d} = this, top = !d.parent, by = {};
      for (const [predicate, object] of d.relations) (by[predicate] ||= []).push(object);
      return {key: d.key, version: d.version, itemType: d.type, title: d.title, ...(d.parent && {parentItem: d.parent}),
        ...(this.isAttachment() && {linkMode: ['imported_file', 'imported_url', 'linked_file'][d.linkMode], contentType: d.contentType, charset: '', ...(this.isStoredFileAttachment() ? {filename: this.attachmentFilename, md5: 'd41d8cd98f00b204e9800998ecf8427e', mtime: 1} : {path: d.path}), note: d.note}),
        ...(d.type === 'note' && {note: d.note}), tags: clone(d.tags), ...(top && {collections: [...d.collections]}), relations: by, ...(d.inPublications && {inPublications: true}), ...(d.deleted && {deleted: true}), dateAdded: d.added, dateModified: d.modified};
    }
    fromJSON({itemType, key, version, parentItem, linkMode, contentType, charset, note = '', tags = [], collections = [], relations = {}, dateAdded, dateModified, title = '', filename, path, ...more}) {
      if (Object.keys(more).length) throw new Error('not for this item: ' + Object.keys(more));
      if (linkMode === 'linked_file' && filename !== undefined) throw new Error('a linked file has no name of its own');
      if (parentItem && !byKey(this.libraryID, parentItem)) throw new Error('no such parent');
      Object.assign(this.d, {type: itemType, parent: parentItem || null, linkMode: ['imported_file', 'imported_url', 'linked_file'].indexOf(linkMode), contentType, note, title, tags: clone(tags), collections: [...collections], relations: Object.entries(relations).flatMap(([p, all]) => [].concat(all).map(o => [p, o])), added: dateAdded, modified: dateModified});
      if (filename) this.d.path = 'storage:' + filename;
      if (path) this.attachmentPath = path;
      this.changed.add('modified').add('json');
    }
    async loadAllData() { await tick(); }
    async save({skipDateModifiedUpdate = false, skipSelect = false, skipAll = false} = {}) {
      needTransaction();
      await tick();
      if (!this.changed.size) return false;
      const fault = Z.failSave?.(this);
      if (fault) throw fault;
      const {d} = this, isNew = !this.id;
      if (isNew) { this.id = next++; d.key ||= 'NEW' + String(++keys).padStart(5, '0'); d.added ||= stamp(); items.set(this.id, this); open.undo.push(() => { items.delete(this.id); }); }
      if (!d.modified || !this.changed.has('modified') && !skipDateModifiedUpdate && !skipAll) d.modified = stamp();
      rows.set(this.id, clone(d));
      for (const table of ['items', 'itemNotes', 'itemAttachments', 'deletedItems', 'publicationsItems', 'itemRelations']) db.prepare(`DELETE FROM ${table} WHERE itemID = ?`).run(this.id);
      db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)').run(this.id, d.libraryID, d.key, d.added);
      if (this.isAttachment()) db.prepare('INSERT INTO itemAttachments VALUES (?, ?, ?, ?, ?)').run(this.id, this.parentItemID || null, d.linkMode, d.contentType, d.path);
      if (this.isNote() || d.note) db.prepare('INSERT INTO itemNotes VALUES (?, ?, ?)').run(this.id, this.parentItemID || null, d.note);
      if (d.deleted) db.prepare('INSERT INTO deletedItems VALUES (?)').run(this.id);
      if (d.inPublications) db.prepare('INSERT INTO publicationsItems VALUES (?)').run(this.id);
      for (const [predicate, object] of d.relations) db.prepare('INSERT INTO itemRelations SELECT ?, predicateID, ? FROM relationPredicates WHERE predicate = ?').run(this.id, object, predicate);
      if (!skipAll) open.told.push([isNew ? 'add' : 'modify', this.id, {skipSelect}]);
      if (this.changed.has('deleted') && d.deleted) open.told.push(['trash', this.id, {}]);
      this.changed.clear();
      return isNew ? this.id : true;
    }
    async saveTx(options) { return Z.DB.executeTransaction(() => this.save(options)); }
    async reload(types, unchanged) { await tick(); if (!this.id || !rows.has(this.id)) return; if (unchanged) this.d = clone(rows.get(this.id)); }
    _clearChanged() { this.changed.clear(); }
    async eraseTx() { await Z.DB.executeTransaction(async () => { items.delete(this.id); rows.delete(this.id); for (const table of ['items', 'itemNotes', 'itemAttachments', 'deletedItems', 'itemRelations']) db.prepare(`DELETE FROM ${table} WHERE itemID = ?`).run(this.id); open.told.push(['delete', this.id, {}]); }); }
  }

  const Z = {
    Item, items, logged, observers, failSave: null, isWin: windows, isMac: !windows, isLinux: false, DataDirectory: {dir: data}, Libraries: {userLibraryID: 1},
    Prefs: {all: new Map(), get(key) { return this.all.get(key); }, set(key, value) { this.all.set(key, value); }},
    Promise: {delay: () => tick()}, logError: error => logged.push(error), Reader: {_readers: []},
    /* Zotero's own sync of files: what its server has of each PDF (`server`: {key: {text, mtime}}), as the last sync of the
       items has told it, and what the list shows while one comes. */
    Sync: {
      Runner: {syncInProgress: false}, server: new Map(), shown: [],
      Data: {Local: {async getCacheObject(type, id, key, version) { await tick(); const item = byKey(id, key), file = Z.Sync.server.get(key); if (type !== 'item' || !item || version !== item.version) throw new Error('not as it should be asked for'); return version ? {key, version, data: {key, ...(file && {md5: createHash('md5').update(file.text).digest('hex'), mtime: file.mtime})}} : false; }}},
      Storage: {
        setItemDownloadPercentage(name, percent) { const [id, key] = name.split('/'); if (!byKey(Number(id), key)) throw new Error('no such item'); Z.Sync.shown.push([key, percent]); },
        Local: {SYNC_STATE_TO_UPLOAD: 0, SYNC_STATE_TO_DOWNLOAD: 1, SYNC_STATE_IN_SYNC: 2, SYNC_STATE_FORCE_UPLOAD: 3, SYNC_STATE_FORCE_DOWNLOAD: 4, SYNC_STATE_IN_CONFLICT: 5, getEnabledForLibrary: id => id === 1 && !!Z.Prefs.get('sync.storage.enabled')}
      }
    },
    Notifier: {told: [], trigger(...all) { Z.Notifier.told.push(all); }},
    Items: {
      get: id => Array.isArray(id) ? id.map(one => items.get(one)).filter(Boolean) : items.get(id) || false, getAsync: async id => { await tick(); return Z.Items.get(id); },
      getIDFromLibraryAndKey: (id, key) => byKey(id, key)?.id || false, getByLibraryAndKey: (id, key) => byKey(id, key) || false, getByLibraryAndKeyAsync: async (id, key) => { await tick(); return byKey(id, key) || false; }
    },
    URI: {getItemURI: item => uri(item.libraryID, item.key)},
    Relations: {getByObject: async (type, object) => { await tick(); return [...items.values()].flatMap(subject => subject.d.relations.filter(([, one]) => one === object).map(([predicate]) => ({subject, predicate}))); }},
    Attachments: {
      getStorageDirectory: item => ({path: join(data, 'storage', item.key)}),
      async createDirectoryForItem(item) { const {path} = Z.Attachments.getStorageDirectory(item); await fs.remove(path, {recursive: true}); fs.folder(path); return path; },
      getBaseDirectoryRelativePath(path) { const base = Z.Prefs.get('baseAttachmentPath'); if (!path || path.startsWith('attachments:') || !base || !path.startsWith(base)) return path; return 'attachments:' + path.slice(base.length).replace(/\\/g, '/').replace(/^\//, ''); },
      resolveRelativePath(path) { const base = Z.Prefs.get('baseAttachmentPath'); return path.startsWith('attachments:') && base ? join(base, ...cut(path.slice(12))) : false; }
    },
    File: {getValidFileName: name => name.replace(/[/\\?*:|"<>]/g, '').replace(/[\r\n\t]+/g, ' ').replace(/^\./, '').normalize('NFC') || '_'},
    getTempDirectory: () => ({path: fs.folder(windows ? 'C:\\Temp\\Zotero' : '/tmp/zotero')}),
    Utilities: {Internal: {md5Async: async path => { await tick(); const file = fs.file(path); return file ? createHash('md5').update(file.text).digest('hex') : false; }}},
    Fulltext: {
      async transferItemIndex(from, to) {
        needTransaction();
        const cache = item => join(Z.Attachments.getStorageDirectory(item).path, '.zotero-ft-cache');
        if (await fs.exists(cache(from))) try { await fs.move(cache(from), cache(to)); } catch (error) { Z.logError(error); return; }
        db.prepare('UPDATE fulltextItems SET itemID = ? WHERE itemID = ?').run(to.id, from.id);
      },
      async indexItems(ids) { for (const id of ids) db.prepare('INSERT OR REPLACE INTO fulltextItems VALUES (?, 1)').run(id); },
      // Zotero 10 and 11 search an index of their own, which is filled in quiet moments after this.
      begun: 0, registerQueueDrainObserver() { Z.Fulltext.begun++; }
    },
    DB: {
      // Another one waits for its turn.
      async executeTransaction(work) {
        while (open) await tick();
        open = {told: [], undo: []};
        const mine = open, before = new Map([...rows].map(([id, d]) => [id, clone(d)]));
        db.exec('BEGIN');
        try { const value = await work(); db.exec('COMMIT'); open = null; for (const one of mine.told) for (const observer of observers) observer(one[0], 'item', [one[1]], {[one[1]]: one[2]}); return value; }
        catch (error) { db.exec('ROLLBACK'); rows.clear(); for (const [id, d] of before) rows.set(id, d); for (const back of mine.undo) back(); open = null; throw error; }
      },
      // (Sqlite.sys.mjs: a LIKE has its words as a parameter, or nothing is asked.)
      queryAsync: async (sql, params = []) => { await tick(); if (/\bLIKE\b\s(?![@:?])/i.test(sql)) throw new Error('Please enter a LIKE clause with bindings'); return db.prepare(sql).all(...params).map(row => ({...row})); },
      columnQueryAsync: async (sql, params = []) => (await Z.DB.queryAsync(sql, params)).map(row => Object.values(row)[0]),
      valueQueryAsync: async (sql, params = []) => { const row = (await Z.DB.queryAsync(sql, params))[0]; return row ? Object.values(row)[0] : false; }
    }
  };
  // What is there from the start, or has come by the sync: with a version, and told of when `told`.
  async function add(type, d, {told = false} = {}) {
    const item = new Item(type);
    Object.assign(item.d, {version: 7, added: DATE, modified: DATE, ...d});
    item.changed.add('modified');
    const were = observers.splice(0, told ? 0 : observers.length);
    try { await item.saveTx(); } finally { observers.push(...were); }
    return item;
  }
  return {
    Z, db, rows, join, add,
    item: key => byKey(1, key) || null,
    paper: (key, d = {}, how) => add('journalArticle', {key, title: 'A made-up paper', ...d}, how),
    // A PDF in Zotero's own storage, with the file it is unless `text` is null.
    async pdf(key, {parent = null, name = key + '.pdf', text = '%PDF of ' + key, at = 5000, ...d} = {}, how) {
      if (text !== null) fs.put(join(data, 'storage', key, name), text, at);
      return add('attachment', {key, parent, linkMode: 1, contentType: 'application/pdf', path: 'storage:' + name, title: 'PDF', ...d}, how);
    },
    linked: (key, path, d = {}, how) => add('attachment', {key, linkMode: 2, contentType: 'application/pdf', path, title: 'PDF', ...d}, how),
    mark: (key, parent, d = {}) => add('annotation', {key, parent, ...d}),
    note: (key, text, d = {}) => add('note', {key, note: text, ...d}),
    storage: (key, name) => join(data, 'storage', key, name)
  };
}

/* One computer with such a library, and the plugin's own modules for the folder and the PDFs on it. `drive` is where the
   drive's app has the reader's files. What the runtime and the reader are asked to hand over is noted in `handed`. */
export async function shelf({windows = false, drive = windows ? 'G:\\My Drive' : '/home/reader/My Drive', settings = {}, start = true, ...rest} = {}) {
  const time = {now: Date.UTC(2031, 0, 1), pass(ms) { time.now += ms; }};
  let busy = 0;
  const fs = rest.fs || files(() => time.now, {windows}), lib = library(fs, {windows, now: () => time.now, ...rest}), {Z} = lib;
  fs.folder(Z.DataDirectory.dir);
  if (drive) fs.folder(drive);
  const home = windows ? 'C:\\Users\\reader' : '/home/reader', clock = timers(time, () => busy > 0), handed = [];
  const runtime = {
    io: fs, paths: {join: lib.join, homeDir: home}, clock, cache: {}, windows: new Map(), readerTools: {tabs: win => win.tabs}, i18n: I18N, t: I18N.t, flushes: 0,
    settings: {syncPlace: 'folder', driveFolder: '', drivePDFs: true, ...settings}, getSetting: key => runtime.settings[key], scheduleFlush() { runtime.flushes++; },
    // The store's figures are handed over once, however often that is asked.
    fileReplaced: (from, to) => { if (!handed.some(one => one[0] === 'store' && one[1] === from.key && one[2] === to.key)) handed.push(['store', from.key, to.key, from.id]); }, readerAssist: {handOver: async (from, to, size) => { await tick(); handed.push(['reader', from, to, size]); }}
  };
  runtime.drive = DriveFolder.create({Zotero: Z, runtime, now: () => time.now});
  const c = {
    ...lib, fs, time, runtime, handed, Z, drive, home: lib.join(drive || home, 'Zotero'),
    // The plugin is started, as with Zotero.
    begin() { runtime.pdfs = PDFFolder.create({Zotero: Z, runtime, now: () => time.now}); c.pdfs = runtime.pdfs; c.pdfs.start(); return c; },
    async end() { await c.pdfs.stop(); return c; },
    // Time goes by, and what comes due is done.
    async pass(ms) { const end = time.now + ms; await clock.pass(0); while (time.now < end) { await clock.pass(Math.min(15000, end - time.now)); await c.calm(); } },
    // Until nothing is under way.
    async calm() { let still = 0; for (let n = fs.asked.length, i = 0; i < 20000 && still < 60; i++) { await tick(); if (fs.asked.length === n) still++; else { still = 0; n = fs.asked.length; } } },
    say: async what => { const text = await c.pdfs[what](); await c.calm(); return text; },
    async moveAll() { const first = await c.pdfs.move(), second = await c.pdfs.move(); await c.calm(); await c.calm(); return {first, second, after: await c.pdfs.summary()}; },
    marks: key => lib.item(key).getAnnotations(true).map(one => one.key).sort(),
    // The linked PDF that took the place of one, by the name it has in Zotero's relations.
    after: key => [...Z.items.values()].find(one => one.isLinkedFileAttachment() && one.getRelationsByPredicate('dc:replaces').some(uri => uri.endsWith('/items/' + key))) || null,
    inDrive: () => fs.in(drive)
  };
  Z.observers.push((event, type, ids) => { if (event === 'add') c.pdfs?.arrived(ids); });
  if (start) c.begin();
  return c;
}

/* One computer with such a library and the plugin's own modules for a Google Drive that is reached over the network. `g` is
   the Google of all the computers of a reader (test/google-server.mjs), and has the time for them as well. */
export async function desk(g, {windows = false, fs = files(() => g.now, {windows}), mode = 'all', settings = {}, signedIn = true, start = true, timers: clock = timers(g), ...rest} = {}) {
  const lib = library(fs, {windows, now: () => g.now, ...rest}), {Z} = lib, account = Google.reader(g), data = Z.DataDirectory.dir, LEDGER = lib.join(data, GooglePDFs.LEDGER);
  fs.folder(lib.join(data, 'storage'));
  if (signedIn) account.kept = g.grant();
  // A window of Zotero, in which an attachment is opened: what is asked of it, and whether its file is there by then.
  const win = {opened: [], ZoteroPane: {async viewAttachment(ids, ...more) { for (const id of [].concat(ids)) win.opened.push({key: Z.items.get(id).key, here: !!await Z.items.get(id).getFilePathAsync(), its: this === win.ZoteroPane, more}); return 'opened'; }}};
  Object.assign(Z, {debugged: [], debug: text => Z.debugged.push(text), HTTP: {BrowserOfflineException: class extends Error {}}, launchURL: address => account.opened.push(address)});
  Z.HTTP.request = Google.request(g, Z);
  // Some seconds are longer than it takes Google to answer.
  Z.Promise.delay = async ms => { for (let i = ms > 5000 ? 200 : 1; i > 0; i--) await tick(); };
  const runtime = {
    io: fs, paths: {join: lib.join}, clock, i18n: I18N, vault: account.vault, listen: account.listen, windows: new Map([[win, {}]]), said: [], reading: new Set(), pdfs: {isOpen: id => runtime.reading.has(id)},
    settings: {...account.settings, googlePDFs: mode, ...settings}, getSetting: key => runtime.settings[key], googleChanged: () => d.pdfs.apply(),
    say(where, text, {error = false} = {}) { if (where !== win) throw new Error('not the window'); runtime.said.push((error ? '! ' : '') + text); }, stampText: at => new Date(at).toISOString().slice(0, 16).replace('T', ' '),
    fileAt: async path => { await tick(); if (!fs.file(path)) throw refuse('NotFoundError'); return new Blob([fs.file(path).text]); }
  };
  const d = {
    ...lib, g, fs, win, clock, runtime, account,
    begin() { runtime.google = GoogleDrive.create({Zotero: Z, runtime, now: () => g.now}); d.pdfs = GooglePDFs.create({Zotero: Z, runtime, now: () => g.now}); d.pdfs.start(); d.pdfs.attach(win); return d; },
    async end() { runtime.google.stop(); await d.pdfs.stop(); return d; },
    async set(more) { Object.assign(runtime.settings, more); runtime.google.apply(); await d.pdfs.apply(); await d.calm(); },
    // Time goes by: what comes due is done to its end before the next.
    async pass(ms) { const end = g.now + ms; await d.calm(); do { await clock.pass(Math.max(0, Math.min(clock.due(), end) - g.now)); await d.calm(); } while (g.now < end || clock.due() <= end); },
    async calm() { const count = () => fs.asked.length + g.asked.length; let still = 0; for (let n = count(), i = 0; i < 200000 && still < 60; i++) { await tick(); if (count() === n) still++; else { still = 0; n = count(); } } },
    // All of it is looked through now, until nothing is left to do.
    async run() { await d.pdfs.run(); await d.pass(2000); return d.pdfs.summary(); },
    path: key => lib.item(key).getFilePath(), text: key => fs.file(d.path(key))?.text ?? null, at: key => fs.file(d.path(key))?.at ?? null,
    change(key, text, at = g.now) { fs.put(d.path(key), text, at); },
    open: (key, ...more) => win.ZoteroPane.viewAttachment([lib.item(key).id], ...more),
    ledger: () => fs.file(LEDGER) ? JSON.parse(fs.file(LEDGER).text) : null
  };
  Z.observers.push((event, type, ids) => { if (event === 'add') d.pdfs?.arrived(ids); });
  if (start) d.begin();
  return d;
}
