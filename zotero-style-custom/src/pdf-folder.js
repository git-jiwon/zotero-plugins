/* PDFs in the folder that Google Drive's app, or another app of the kind, keeps on this computer (drive-folder.js), with
   Zotero linking to them there (the settings' 동기화: PDF를 드라이브 폴더에 두기). Off until it is turned on, on each computer.

   Zotero cannot make a stored attachment a linked one. The file in the folder gets an attachment of its own with all that the
   first one had: its place, tags, note and highlights, and what pointed to it. The first one goes to Zotero's bin; nothing
   is erased here. The new one names it (`dc:replaces`, as after a merge), so every computer knows which PDF it was, and what
   the plugin keeps with a PDF follows it (carry).

   A linked path is written from Zotero's base directory on (`attachments:name.pdf`), and each computer looks in its own. That
   directory is a setting of Zotero's on each computer: the reader's own choice stays, and where there is none it becomes the
   folder (ground). The files lie in the folder itself and not in folders of their own: so the phone page finds them too. */
(function (root) {
  'use strict';
  const Drive = root.CustomStyleDriveFolder || require('./drive-folder.js');
  const {parts, last, sizeText} = Drive;
  const BASE = 'baseAttachmentPath', RELATIVE = 'saveRelativeAttachmentPath', AT_BASE = 'attachments:', REPLACES = 'dc:replaces', RELATED = 'dc:relation';
  const READER = 'style-custom-reader', RECORDS = 'zotelier-records', PDF = /\.pdf$/i;
  /* A new PDF is moved when Zotero has given it its paper and its name, and left where it is when it has had no paper for
     half an hour. What a first press told stands for five minutes. */
  const MINUTE = 60000, SETTLED = 3 * MINUTE, ALONE = 30 * MINUTE, ASKED = 5 * MINUTE;
  // The reader changed nothing in what is moved, and the list stays where it is.
  const QUIET = {skipDateModifiedUpdate: true, skipSelect: true};
  // What else may lie in the drive and is no folder.
  const A_FILE = /\.(?:epub|html?|docx?|xlsx?|pptx?|hwpx?|txt|md|rtf|odt|csv|json|xml|ris|bib|jpe?g|png|gif|tiff?|svg|zip|rar|7z|gz|g(?:doc|sheet|slides)|mp[34]|m4a|mov|avi|ini|lnk|tmp|sqlite)$/i;
  const GONE = '드라이브 폴더가 지금 없습니다. 드라이브 앱이 켜져 있는지 확인하거나 ‘드라이브 폴더’에서 직접 고르세요.';
  const WHERE = '이 설정은 Zotero 설정의 고급 → 파일 및 폴더에 있습니다.';

  // An error that says to the reader what to do, in their language already.
  class Told extends Error {}
  const fold = text => String(text).normalize('NFC').toLowerCase();
  const bytesOf = text => new TextEncoder().encode(text).length;
  // The path after the base directory, or null for a path of its own.
  const fromBase = path => String(path).startsWith(AT_BASE) ? String(path).slice(AT_BASE.length) : null;

  /* The file that a lost path means, of an index {name: [paths]} (indexOf): the one that lies in folders of the same names, or
     the only one of its name, where that is too long to be a chance. null when it may be any of several. */
  function match(path, index) {
    const names = parts(fromBase(path) ?? path).filter(Boolean), name = fold(names[names.length - 1] || ''), found = index.get(name) || [];
    const alike = one => { const there = parts(one); let n = 0; while (n < there.length && n < names.length && fold(there[there.length - 1 - n]) === fold(names[names.length - 1 - n])) n++; return n; };
    const most = Math.max(0, ...found.map(alike)), those = found.filter(one => alike(one) === most);
    return those.length === 1 && (most > 1 || found.length === 1 && name.length >= 16) ? those[0] : null;
  }

  function create({Zotero: Z, runtime, now = () => Date.now()}) {
    const io = () => runtime.io || (typeof IOUtils !== 'undefined' ? IOUtils : null), paths = () => runtime.paths || (typeof PathUtils !== 'undefined' ? PathUtils : null);
    const join = (folder, path) => paths().join(folder, ...parts(path).filter(Boolean));
    const within = (path, folder) => runtime.drive.within(path, folder);
    const log = error => { try { Z.logError?.(error); } catch (_) {} };
    const say = (text, ...values) => runtime.i18n.format(text, values);
    const setting = key => { try { return runtime.getSetting(key); } catch (_) { return undefined; } };
    const on = () => setting('syncPlace') === 'folder' && setting('drivePDFs') === true;
    const quiet = (() => { try { return !!Z.Prefs?.get?.('extensions.style-custom.selfCheck', true); } catch (_) { return false; } })();
    const library = () => Z.Libraries.userLibraryID;
    const clock = () => runtime.clock || Z.getMainWindow?.();
    const rest = ms => typeof Z.Promise?.delay === 'function' ? Z.Promise.delay(ms) : new Promise(done => clock().setTimeout(done, ms));
    // Zotero gets a turn after some milliseconds of work.
    function turns() { let from = Date.now(); return async () => { if (Date.now() - from < 8) return; await rest(0); from = Date.now(); }; }
    const exists = async path => { try { return await io().exists(path); } catch (_) { return false; } };
    const drop = async path => { try { await io().remove(path, {ignoreAbsent: true}); } catch (error) { log(error); } };
    const itemOf = id => { try { return Z.Items.get(Number(id)) || null; } catch (_) { return null; } };
    const nameOf = ({libraryID, key}) => libraryID + '-' + key;
    let stopped = false, timer = null, due = 0;

    /* ---- which PDFs ---- */
    const PDFS = ` FROM itemAttachments A JOIN items I ON I.itemID = A.itemID WHERE I.libraryID = ? AND A.contentType = 'application/pdf'
      AND A.itemID NOT IN (SELECT itemID FROM deletedItems) AND (A.parentItemID IS NULL OR A.parentItemID NOT IN (SELECT itemID FROM deletedItems))`;
    const STORED = PDFS + ' AND A.linkMode IN (0, 1) AND A.itemID NOT IN (SELECT itemID FROM publicationsItems)', LINKED = PDFS + ' AND A.linkMode = 2';
    // (Zotero's database takes no LIKE with the words in it.)
    const AT_HOME = ` AND SUBSTR(A.path, 1, ${AT_BASE.length}) = '${AT_BASE}'`, ELSEWHERE = AT_HOME.replace('=', '<>');
    const count = (of, more = '') => Z.DB.valueQueryAsync('SELECT COUNT(*)' + of + more, [library()]).then(Number);
    const ids = of => Z.DB.columnQueryAsync('SELECT A.itemID' + of + ' ORDER BY A.itemID', [library()]).then(all => all || []);
    async function linked() {
      const all = [], turn = turns();
      for (const id of await ids(LINKED)) { await turn(); const path = (await Z.Items.getAsync(id))?.attachmentPath; if (path) all.push({id, path}); }
      return all;
    }
    // A stored PDF of the reader's own library. Zotero takes no linked file in a group, or in My Publications.
    function fits(item) {
      if (!item || item.deleted || item.libraryID !== library() || item.inPublications || !item.isPDFAttachment?.() || !item.isStoredFileAttachment?.()) return false;
      return !(item.parentItemID && itemOf(item.parentItemID)?.deleted);
    }
    // Open in a tab or a window, or in a tab of the last time that waits to be looked at.
    function isOpen(id) {
      if ((Z.Reader?._readers || []).some(reader => { try { return reader.itemID === id; } catch (_) { return false; } })) return true;
      return [...(runtime.windows?.keys() || [])].some(win => { try { return runtime.readerTools.tabs(win).some(tab => tab.itemID === id); } catch (_) { return false; } });
    }

    /* ---- Zotero's base directory ---- */
    const base = () => String(Z.Prefs.get(BASE) || '');
    function setBase(path) { if (base() !== path) Z.Prefs.set(BASE, path); if (Z.Prefs.get(RELATIVE) !== true) Z.Prefs.set(RELATIVE, true); }
    async function folderHere() { const home = await runtime.drive.home({make: true}) || await runtime.drive.home({make: true, again: true}); if (!home) throw new Told(say(GONE)); return home; }
    // Going by its name alone. Of what has no ending, or another than these, the system is asked.
    const mayBeFolder = name => !/^[.~$]/.test(name) && name !== RECORDS && !PDF.test(name) && !A_FILE.test(name);
    // How many of these paths have their file when they are written from `folder` on. None of the first few: it is not that one.
    async function hits(folder, some) {
      let n = 0;
      for (const [i, path] of some.entries()) { if (await exists(join(folder, path))) n++; else if (i === 4 && !n) break; }
      return n;
    }
    const sampleOf = all => { const step = Math.max(1, all.length / 24); return Array.from({length: Math.min(24, all.length)}, (_, i) => all[Math.floor(i * step)]); };
    /* The folder in the drive that the linked paths here are written from, {path, n: how many of `some` are there}: another
       computer has put them there, or this one before the drive had another letter. */
    async function whereFrom(some, home) {
      const inner = [];
      const look = async outer => { for (const path of await runtime.drive.list(outer)) if (inner.length < 200 && mayBeFolder(last(path)) && await runtime.drive.isFolder(path)) inner.push(path); };
      await look(home.drive);
      for (const path of [...inner]) await look(path);
      let best = null;
      for (const path of new Set([home.path, home.drive, ...inner])) {
        const n = runtime.drive.inData(path) ? 0 : await hits(path, some);
        if (n > (best?.n || 0)) best = {path, n};
        if (n === some.length) break;
      }
      return best;
    }
    /* The directory the linked paths are to be read from. The reader's own stands while it is on this computer and, with
       `all` (what is linked), most of the PDFs are where it says. Otherwise it is the folder in the drive that they are in. */
    async function baseFor(home, all = null) {
      const now = base(), here = !!now && await runtime.drive.isFolder(now);
      if (here && !all) return now;
      all ||= await linked();
      const some = sampleOf(all.map(({path}) => fromBase(path)).filter(path => path !== null)), n = here && some.length ? await hits(now, some) : 0;
      if (here && n * 2 >= some.length) return now;
      const other = some.length ? await whereFrom(some, home) : null;
      // The reader's own goes only for one that has most of them.
      if (other && other.n > n && (!now || other.n * 2 >= some.length)) return other.path;
      if (here) return now;
      // A disk that is not connected, it may be. What is written from there must not be read from anywhere else.
      if (now && some.length) throw new Told(say('Zotero의 연결된 첨부 파일 기본 디렉토리가 이 컴퓨터에 없습니다: {0}. 그 폴더를 되살리거나 설정을 비운 뒤 다시 하세요.', now) + ' ' + say(WHERE));
      // PDFs that lie elsewhere in the drive can have a path for every computer, too.
      return all.some(({path}) => fromBase(path) === null && within(path, home.drive) !== null && within(path, home.path) === null) ? home.drive : home.path;
    }
    // {base, folder: where the PDFs go}: the folder where it is in the base directory, or that directory itself.
    async function ground() {
      const home = await folderHere(), path = await baseFor(home);
      if (within(home.path, path) !== null) return {base: path, folder: home.path};
      if (within(path, home.drive) !== null) return {base: path, folder: path};
      throw new Told(say('Zotero의 연결된 첨부 파일 기본 디렉토리가 드라이브 폴더 밖에 있습니다: {0}. 드라이브 안의 폴더로 바꾸거나 비운 뒤 다시 하세요.', path) + ' ' + say(WHERE));
    }
    async function ready() { const at = await ground(); setBase(at.base); return at; }

    /* ---- one PDF ---- */
    // A path for `name` in the folder that no file has, and that every system takes: "name.pdf", then "name 2.pdf".
    async function freePath(folder, name) {
      const given = String(name || '').normalize('NFC'), clean = typeof Z.File?.getValidFileName === 'function' ? Z.File.getValidFileName(given) : given.replace(/[\/\\?*:|"<>\x00-\x1f]/g, '');
      let stem = clean.replace(PDF, '').replace(/[. ]+$/, '') || 'PDF';
      const most = Math.max(24, 250 - folder.length) - 10;
      if (stem.length > most || bytesOf(stem) > 230) { const letters = [...stem]; while (letters.length > 1 && (letters.join('').length > most || bytesOf(letters.join('')) > 230)) letters.pop(); stem = letters.join('').replace(/[. ]+$/, ''); }
      for (let n = 1; ; n++) { const path = join(folder, stem + (n > 1 ? ' ' + n : '') + '.pdf'); if (!await exists(path)) return path; }
    }
    // The file is there as it is here, to the last byte, or nothing is.
    async function copyInto(folder, source, name) {
      const target = await freePath(folder, name);
      let made = false;
      try {
        await io().copy(source, target, {noOverwrite: true});
        made = true;
        const [was, is] = await Promise.all([io().stat(source), io().stat(target)]), sum = path => Z.Utilities.Internal.md5Async(path);
        if (was.size !== is.size || await sum(source) !== await sum(target)) throw new Error('the copy differs');
        // The time of the file is part of what the reader knows it by (reader-assist.js, fileSignature).
        try { await io().setModificationTime(target, was.lastModified); } catch (_) {}
        return target;
      } catch (error) {
        log(error);
        // A copy that broke off. One that another program put there at this moment is not ours.
        if (made || error?.name !== 'NoModificationAllowedError') await drop(target);
        throw new Told(say('드라이브 폴더에 파일을 쓰지 못했습니다. 드라이브 앱의 상태와 남은 공간을 확인하세요.'));
      }
    }
    // A change that was taken back leaves the items in memory as if it stood: they are read again.
    async function readAgain(items) { for (const item of items) try { await item.reload(null, true); item._clearChanged?.(); } catch (error) { log(error); } }
    /* The attachment for the file at `path` in place of `old`: all of it, or nothing. */
    async function swap(old, path, from) {
      await old.loadAllData?.();
      const {filename, path: was, md5, mtime, inPublications, ...json} = old.toJSON(), uri = Z.URI.getItemURI(old), made = new Z.Item('attachment');
      made.libraryID = old.libraryID;
      made.fromJSON({...json, linkMode: 'linked_file'});
      made.attachmentPath = AT_BASE + within(path, from);
      made.addRelation(REPLACES, uri);
      // What is in the PDF itself is read from it again.
      const marks = (old.getAnnotations?.(true) || []).filter(mark => !mark.annotationIsExternal);
      const related = (await Z.Relations.getByObject('item', uri) || []).filter(({subject, predicate}) => predicate === RELATED && subject && subject.libraryID === old.libraryID).map(({subject}) => subject);
      // Notes with its highlights in them, or a link to one of its pages.
      const noted = await Z.DB.columnQueryAsync('SELECT N.itemID FROM itemNotes N JOIN items I ON I.itemID = N.itemID WHERE I.libraryID = ? AND N.note LIKE ?', [old.libraryID, `%${old.key}%`]) || [];
      const notes = (await Z.Items.getAsync(noted)).filter(note => note && note.id !== old.id), its = new RegExp(`(%2Fitems%2F|/items/|data-attachment-key=")${old.key}(?![A-Z0-9])`, 'g');
      try {
        await Z.DB.executeTransaction(async () => {
          await made.save(QUIET);
          const now = Z.URI.getItemURI(made);
          for (const mark of marks) { mark.parentItemID = made.id; await mark.save(QUIET); }
          for (const item of related) if (item.addRelation(RELATED, now)) await item.save(QUIET);
          for (const note of String(json.note || '').includes(old.key) ? [...notes, made] : notes) { const text = note.getNote(), next = text.replace(its, (_, before) => before + made.key); if (next !== text) { note.setNote(next); await note.save(QUIET); } }
          old.deleted = true;
          await old.save(QUIET);
        });
      } catch (error) {
        await readAgain([...new Set([old, itemOf(old.parentItemID), ...marks, ...related, ...notes].filter(Boolean))]);
        throw error;
      }
      return made;
    }
    // What can be made again, or is of no weight: where one of it does not work the PDF is moved all the same.
    async function settle(old, made) {
      const each = async work => { try { await work(); } catch (error) { log(error); } };
      const folderOf = item => Z.Attachments.getStorageDirectory(item).path;
      // The text Zotero searches in.
      await each(async () => {
        await Z.Attachments.createDirectoryForItem(made);
        try { await Z.DB.executeTransaction(() => Z.Fulltext.transferItemIndex(old, made)); searchable = false; }
        catch (error) { log(error); await Z.Fulltext.indexItems([made.id], {complete: false, ignoreErrors: true}); }
      });
      // The page it is open at, and the one that was read out.
      for (const name of ['.zotero-reader-state', '.zotero-pdf-state']) await each(async () => { const file = join(folderOf(old), name); if (await exists(file)) await io().copy(file, join(folderOf(made), name)); });
      for (const what of ['LastPageIndex', 'LastReadAloudPosition']) await each(async () => { const at = old['getAttachment' + what]?.(); if (at !== null && at !== undefined) await made['setAttachment' + what](at); });
      await each(() => carry(old, made));
    }
    /* 'moved'; 'open' or 'away' (its file is not on this computer) for one that stays; or '' for one that is no such PDF any more. */
    async function moveOne(id) {
      const old = await Z.Items.getAsync(id);
      if (!fits(old)) return '';
      if (isOpen(id)) return 'open';
      const source = await old.getFilePathAsync();
      if (!source) return 'away';
      const at = await ready(), copy = await copyInto(at.folder, source, old.attachmentFilename || last(source));
      let made = null;
      try {
        // It was opened, changed or thrown away while it was copied.
        if (fits(old) && !isOpen(id) && await io().exists(copy)) made = await swap(old, copy, at.base);
      } catch (error) { log(error); await drop(copy); throw new Told(say('Zotero에서 첨부를 바꾸지 못했습니다: {0}', String(error?.message || error))); }
      if (!made) { await drop(copy); return isOpen(id) ? 'open' : ''; }
      await settle(old, made);
      // Zotero's note that it was added (arrived) asks for what has been done here.
      for (let i = pairs.length; i--;) if (pairs[i].to === made.id) pairs.splice(i, 1);
      return 'moved';
    }

    /* ---- what the plugin keeps with a PDF ----
       The reading of each page is in its store by Zotero's number of the PDF, and the AI records are in a file by its key: both
       go over to the attachment that took its place, on every computer, as soon as that is there. `from` is the one before,
       {id, key, libraryID}; its number is 0 where it is not in the library any more. */
    let reread = false, searchable = true;
    function carryReading(from, to) { try { if (runtime.fileReplaced?.(from, to)) reread = true; } catch (error) { log(error); } }
    /* What was read of them on the other computers is shown with the new attachments from then on, too. And Zotero (10, 11) puts
       their text, which it has been given, into the index it searches: it does that in quiet moments, once it has begun. */
    async function afterwards() {
      if (!searchable) { searchable = true; try { Z.Fulltext.registerQueueDrainObserver?.(); } catch (error) { log(error); } }
      if (reread) { reread = false; try { await runtime.recordSync?.reckon?.(); } catch (error) { log(error); } }
    }
    async function carry(from, to) {
      carryReading(from, to);
      let size = 0;
      try { const path = await to.getFilePathAsync(); if (path) size = (await io().stat(path)).size; } catch (_) {}
      await runtime.readerAssist?.handOver?.(nameOf(from), nameOf(to), size);
    }
    const keyIn = uri => /\/items\/([A-Z0-9]+)$/.exec(String(uri))?.[1] || null;
    // The one before, or null for another linked file: that was no move, but a merge in Zotero.
    function before(libraryID, key) {
      let id = 0;
      try { id = Number(Z.Items.getIDFromLibraryAndKey(libraryID, key)) || 0; } catch (_) {}
      return id && itemOf(id)?.isLinkedFileAttachment?.() ? null : {id, key, libraryID};
    }
    const replaced = item => { try { return (item.getRelationsByPredicate?.(REPLACES) || []).map(keyIn).filter(Boolean); } catch (_) { return []; } };
    /* The PDFs whose place an attachment took. Zotero's own way back from a linked file to a stored one makes a new
       attachment, too, with the same names of those before it: then it is the linked one beside it that it comes from. It
       erases that one and does not name it: what was read of it goes under a name that both have (`first`). */
    function origins(item) {
      const keys = item.isPDFAttachment?.() ? replaced(item) : [];
      if (!keys.length) return [];
      if (item.isLinkedFileAttachment?.()) return keys.map(key => before(item.libraryID, key)).filter(Boolean);
      const beside = itemOf(item.parentItemID)?.getAttachments?.() || [];
      return beside.map(itemOf).filter(one => one && one.id !== item.id && one.isLinkedFileAttachment?.()).map(one => ({id: one.id, key: one.key, libraryID: one.libraryID, first: replaced(one).find(key => keys.includes(key))})).filter(one => one.first);
    }
    // {from, to: the number of the new one}, until it is done.
    const pairs = [], noted = (from, to) => { if (!pairs.some(pair => pair.to === to && pair.from.key === from.key)) pairs.push({from, to}); };
    async function follow() {
      const turn = turns();
      for (const pair of pairs.splice(0)) {
        await turn();
        const to = itemOf(pair.to);
        if (!to || to.deleted) continue;
        // What is open is written until it is closed.
        if (isOpen(pair.from.id) || isOpen(to.id)) { pairs.push(pair); continue; }
        try { await carry(pair.from, to); } catch (error) { log(error); }
      }
    }
    // Those that came while the plugin was off, or Zotero was closed before they were looked at.
    async function missed() {
      const rows = await Z.DB.queryAsync('SELECT A.itemID AS id, R.object AS uri FROM itemRelations R JOIN relationPredicates P ON P.predicateID = R.predicateID JOIN itemAttachments A ON A.itemID = R.itemID JOIN items I ON I.itemID = A.itemID WHERE I.libraryID = ? AND A.linkMode = 2 AND P.predicate = ?', [library(), REPLACES]) || [];
      if (!rows.length) return;
      let files = [];
      try { files = await io().getChildren(paths().join(Z.DataDirectory.dir, READER)); } catch (_) {}
      const names = new Set(files.map(last)), has = one => names.has(nameOf(one) + '.state.json'), turn = turns();
      for (const {id, uri} of rows) {
        await turn();
        const to = itemOf(id), key = keyIn(uri), from = key && before(library(), key);
        if (!to || to.deleted || !from) continue;
        // The store is looked at for each of them, and the disk only for those with a file under the old name.
        carryReading(from, to);
        if (has(from) && !has(to) || isOpen(from.id) || isOpen(to.id)) noted(from, to.id);
      }
    }

    /* ---- new PDFs ----
       Those that were put into Zotero on this computer. They wait in the plugin's store, {key: when it came}, so that closing
       Zotero loses none. */
    const tried = new Map();
    const waiting = () => { const all = runtime.cache?.newPDFs; return all && typeof all === 'object' ? all : {}; };
    function wait(key, since) {
      const all = {...waiting()};
      if (since) all[key] = since; else delete all[key];
      if (Object.keys(all).length) runtime.cache.newPDFs = all; else delete runtime.cache.newPDFs;
      runtime.dirty = true; runtime.scheduleFlush?.(5000);
    }
    async function moveNew() {
      for (const [key, since] of Object.entries(waiting())) {
        if (stopped || syncing()) return;
        let item = null;
        try { item = await Z.Items.getByLibraryAndKeyAsync(library(), key); } catch (error) { log(error); }
        const age = now() - since;
        // Turned off, moved by another plugin, thrown away, or a PDF of no paper.
        if (!on() || !item || !fits(item) || !item.parentItemID && age > ALONE) { wait(key); continue; }
        if (age < SETTLED || !item.parentItemID) continue;
        let how = '';
        try { how = await moveOne(item.id); }
        catch (error) {
          // Without the folder none can go. One that cannot for a reason of its own stays in Zotero after three times.
          if (!await runtime.drive.home()) throw error;
          log(error);
          const times = (tried.get(key) || 0) + 1;
          tried.set(key, times);
          if (times < 3) continue;
        }
        if (how !== 'open' && (how !== 'away' || age > ALONE)) { wait(key); tried.delete(key); }
        if (how === 'moved') counted = null;
      }
    }

    /* ---- one thing at a time ---- */
    let busy = null;
    async function alone(work) {
      while (busy) await busy.catch(() => {});
      if (stopped) return undefined;
      busy = (async () => { try { return await work(); } finally { await afterwards(); } })();
      try { return await busy; } finally { busy = null; }
    }
    const syncing = () => { try { return !!Z.Sync?.Runner?.syncInProgress; } catch (_) { return false; } };
    function later(ms) {
      const host = clock(), at = now() + ms;
      if (stopped || timer !== null && due <= at || typeof host?.setTimeout !== 'function') return;
      if (timer !== null) host.clearTimeout(timer);
      due = at;
      timer = host.setTimeout(() => { timer = null; tend().catch(log); }, ms);
      if (typeof timer?.unref === 'function') timer.unref();
    }
    let looked = false;
    async function tend() {
      let soon = MINUTE;
      await alone(async () => {
        if (!looked) { looked = true; await missed().catch(log); }
        await follow();
        try { await moveNew(); } catch (error) { if (!(error instanceof Told)) log(error); soon = 5 * MINUTE; }
      });
      if (pairs.length || Object.keys(waiting()).length) later(soon);
    }

    /* ---- all that Zotero has ---- */
    let batch = null, asked = null, ended = '';
    const stands = what => !!asked && asked.what === what && asked.until > now();
    async function weigh(progress) {
      const {folder} = await ground(), found = {go: [], bytes: 0, away: 0}, all = await ids(STORED), turn = turns();
      for (const [i, id] of all.entries()) {
        await turn();
        if (i % 25 === 0) progress?.(say('살펴보는 중 {0}/{1}', i, all.length));
        const item = await Z.Items.getAsync(id), path = fits(item) && await item.getFilePathAsync();
        if (path) { found.go.push(id); try { found.bytes += (await io().stat(path)).size || 0; } catch (_) {} } else if (fits(item)) found.away++;
      }
      return {folder, ...found};
    }
    const awayText = n => n ? say('이 컴퓨터에 파일이 없는 {0}개는 그대로 둡니다.', n) : '';
    async function moveAll(at, all) {
      let why = '', inRow = 0;
      // Turning the setting off ends it as a press does.
      const ends = () => { if (!on()) at.stop = true; return at.stop || stopped; };
      for (const id of all) {
        while (syncing() && !ends()) await rest(2000);
        if (ends()) break;
        at.n++;
        try { const how = await moveOne(id); if (how) at[how]++; inRow = 0; }
        catch (error) { at.failed++; why = error instanceof Told ? error.message : String(error?.message || error); log(error); if (!await runtime.drive.home() || ++inRow === 3) break; }
        if (at.n % 25 === 0) await afterwards();
        // The list and the sync have a moment between two.
        await rest(150);
      }
      batch = null; counted = null;
      ended = [say('PDF {0}개를 옮겼습니다.', at.moved), at.stop && at.n < at.of ? say('멈췄습니다. 다시 누르면 남은 것을 이어서 옮깁니다.') : '', at.open ? say('열려 있는 {0}개는 닫은 뒤에 다시 누르세요.', at.open) : '', awayText(at.away),
        at.failed ? say('{0}개는 옮기지 못했습니다.', at.failed) + ' ' + why : '', at.moved ? say('원래 첨부는 Zotero 휴지통에 있습니다.') : ''].filter(Boolean).join(' ');
    }

    /* ---- paths ---- */
    // Every PDF in a folder and the folders in it, {name in small letters: [its paths, from the folder on]}.
    async function indexOf(folder, progress) {
      const index = new Map(), open = [['', 0]], turn = turns();
      for (let seen = 0; open.length && seen < 100000;) {
        const [at, depth] = open.shift();
        let children = [];
        try { children = await io().getChildren(at ? join(folder, at) : folder); } catch (_) {}
        for (const path of children) {
          await turn();
          const name = last(path), here = at ? at + '/' + name : name;
          if (++seen % 200 === 0) progress?.(say('드라이브 폴더를 살펴보는 중 {0}', seen));
          if (PDF.test(name)) index.set(fold(name), [...(index.get(fold(name)) || []), here]);
          else if (depth < 8 && mayBeFolder(name) && await runtime.drive.isFolder(path)) open.push([here, depth + 1]);
        }
      }
      return index;
    }
    /* What is to be done, and nothing of it yet: {base: the directory the paths are to go by, set: whether that is another than
       now, all: how many there are, paths: [{id, path, to}], found: how many of them were lost, lost, outside: PDFs that lie
       where only this computer has them}. */
    async function plan(progress) {
      /* Where most of them are not where they should be, it is not the files that were moved: the directory is another one
         here. It goes first. A path that is written anew is so on every computer, the directory on this one alone. */
      const home = await folderHere(), all = await linked(), to = await baseFor(home, all);
      const does = {base: to, set: to !== base(), all: all.length, paths: [], found: 0, lost: 0, outside: 0}, lost = [], turn = turns();
      for (const [i, {id, path}] of all.entries()) {
        await turn();
        if (i % 25 === 0) progress?.(say('살펴보는 중 {0}/{1}', i, all.length));
        const own = fromBase(path), there = own ?? within(path, to);
        if (await exists(own === null ? path : join(to, own))) { if (own === null) { if (there) does.paths.push({id, path, to: there}); else does.outside++; } } else lost.push({id, path});
      }
      const index = lost.length ? await indexOf(to, progress) : null;
      for (const {id, path} of lost) { await turn(); const there = match(path, index); if (there && there !== fromBase(path)) { does.paths.push({id, path, to: there}); does.found++; } else does.lost++; }
      return does;
    }
    const leftText = ({lost, outside}) => [lost ? say('드라이브 폴더에서 찾지 못한 PDF: {0}개. 드라이브 앱이 아직 받지 않았을 수 있습니다.', lost) : '', outside ? say('드라이브 폴더 밖에 있어 이 컴퓨터에서만 열리는 PDF: {0}개.', outside) : ''];

    /* ---- for the settings ---- */
    let counted = null, counting = null;
    // The figures are read again behind the sentence that is shown, at the most every few seconds.
    function recount() {
      if (counting || counted && now() - counted.at < 4000) return;
      counting = Promise.all([count(LINKED, AT_HOME), count(LINKED, ELSEWHERE), count(STORED)])
        .then(([there, alone, here]) => { counted = {at: now(), there, alone, here}; }, log).then(() => { counting = null; });
    }
    function summary() {
      if (!on()) return say('꺼져 있습니다.');
      recount();
      const lines = [], news = Object.keys(waiting()).length;
      if (batch) lines.push(say(batch.stop ? '멈추는 중…' : '옮기는 중 {0}/{1}', batch.n, batch.of)); else if (ended) lines.push(ended);
      if (counted) lines.push(say('드라이브 폴더에서 여는 PDF {0}개 · Zotero 안에 있는 PDF {1}개', counted.there, counted.here));
      if (counted?.alone) lines.push(say('이 컴퓨터에서만 열리는 경로 {0}개', counted.alone));
      if (news && !batch) lines.push(say('곧 옮길 새 PDF {0}개', news));
      return lines.join(' · ') || say('세는 중…');
    }

    return {
      start() { if (!stopped && !quiet) later(45000); },
      // What is under way ends at a whole PDF. The store is saved after this for the last time.
      async stop() {
        stopped = true;
        if (timer !== null) try { clock()?.clearTimeout(timer); } catch (_) {}
        timer = null;
        const host = clock();
        if (busy) await Promise.race([busy.catch(() => {}), new Promise(done => { if (typeof host?.setTimeout === 'function') host.setTimeout(done, 20000)?.unref?.(); else done(); })]);
      },
      // runtime.js, from Zotero's notes of what was added, during a sync as well.
      arrived(all) {
        if (stopped || quiet) return;
        for (const id of all || []) {
          const item = itemOf(id);
          if (!item?.isAttachment?.() || item.libraryID !== library()) continue;
          const from = origins(item);
          // The reading goes over at once. The file of what was made of the PDF is gone through a moment later.
          for (const one of from) { carryReading(one, item); noted(one, item.id); }
          if (from.length) later(5000);
          // One that came by the sync has a version: the computer that it was added on moves it.
          else if (!item.version && on() && fits(item)) { wait(item.key, now()); later(SETTLED + 1000); }
        }
      },
      // Before the setting is turned on: whether it can work here, and Zotero's base directory for it.
      prepare: () => alone(ready),
      summary, isOpen,
      // For the setting while it is off: what another computer has put into the drive does not open here before.
      async notice() {
        if (setting('syncPlace') !== 'folder' || on() || base()) return '';
        const n = await count(LINKED, AT_HOME);
        return n ? say('다른 컴퓨터가 드라이브 폴더로 옮긴 PDF가 {0}개 있습니다. 켜면 이 컴퓨터에서도 열립니다.', n) : '';
      },
      // The first press says what would be done, the second begins, and one while it goes on ends it.
      async move({progress} = {}) {
        if (batch) { batch.stop = true; return say('지금 옮기는 PDF까지 마치고 멈춥니다.'); }
        if (stands('move')) {
          const {go} = asked;
          asked = null; ended = '';
          await ready();
          const at = batch = {n: 0, of: go.length, moved: 0, open: 0, away: 0, failed: 0, stop: false};
          alone(() => moveAll(at, go)).catch(log);
          return say('옮기기 시작했습니다. 설정 창을 닫아도 계속합니다. 진행 상황은 위의 ‘드라이브 폴더의 PDF’에 나오고, 다시 누르면 멈춥니다.');
        }
        const {folder, go, bytes, away} = await alone(() => weigh(progress));
        if (!go.length) return [say('옮길 PDF가 없습니다.'), awayText(away)].filter(Boolean).join(' ');
        asked = {what: 'move', go, until: now() + ASKED};
        return [say('PDF {0}개({1})를 이 폴더로 옮깁니다: {2}.', go.length, sizeText(bytes), folder), awayText(away), say('옮긴 PDF는 Zotero의 파일 동기화와 휴대폰·웹의 Zotero에서 빠집니다. 컴퓨터를 여러 대 쓰면 먼저 모두 Zotero를 동기화하고, 한 대에서만 옮기세요.'), say('한 번 더 누르면 시작합니다.')].filter(Boolean).join(' ');
      },
      async fix({progress} = {}) {
        if (batch) throw new Told(say('PDF를 옮기는 중입니다. 끝난 뒤에 다시 누르세요.'));
        if (!stands('fix')) {
          const does = await alone(() => plan(progress));
          if (!does.set && !does.paths.length) return [say('PDF {0}개의 경로를 확인했습니다. 고칠 것이 없습니다.', does.all), ...leftText(does)].filter(Boolean).join(' ');
          asked = {what: 'fix', does, until: now() + ASKED};
          const inside = does.paths.length - does.found;
          return [does.set ? say('Zotero의 연결된 첨부 파일 기본 디렉토리를 이 폴더로 정합니다: {0}.', does.base) : '', does.found ? say('경로가 어긋난 PDF {0}개를 드라이브 폴더에서 찾았습니다.', does.found) : '',
            inside ? say('PDF {0}개의 경로를 다른 컴퓨터에서도 열리게 바꿉니다.', inside) : '', ...leftText(does), say('한 번 더 누르면 고칩니다.')].filter(Boolean).join(' ');
        }
        const {does} = asked;
        asked = null;
        return alone(async () => {
          setBase(does.base);
          let n = 0;
          for (const [i, {id, path, to}] of does.paths.entries()) {
            if (stopped) break;
            if (i % 10 === 0) { progress?.(say('고치는 중 {0}/{1}', i, does.paths.length)); await rest(0); }
            const item = await Z.Items.getAsync(id);
            if (!item || item.deleted || item.attachmentPath !== path) continue;
            try { item.attachmentPath = AT_BASE + to; await item.saveTx(QUIET); n++; } catch (error) { log(error); await readAgain([item]); }
          }
          counted = null; ended = '';
          return [does.set ? say('기본 디렉토리를 정했습니다.') : '', does.paths.length ? say('PDF {0}개의 경로를 고쳤습니다.', n) : '', ...leftText(does)].filter(Boolean).join(' ');
        });
      }
    };
  }

  const api = Object.freeze({create, match});
  root.CustomStylePDFFolder = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
