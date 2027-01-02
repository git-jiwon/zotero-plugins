/* The PDFs of the reader's own library in their Google Drive (google-drive.js; the settings' 동기화: PDF도 구글 드라이브에 두기).
   Off until it is turned on, on each computer.

   Nothing changes in Zotero: a PDF stays an attachment that Zotero keeps in its own folder. What is here and not in the
   Drive goes up. What is there and not here comes down to where Zotero looks for it: all of it in the background, or each
   when it is opened, as the reader has chosen. So their computers have the same PDFs without room on Zotero's server, a
   server of their own or an app of Google's.

   Which PDF a file in the Drive is stands in its property `key`, the attachment's key in Zotero, and which versions it comes
   after in `past`. A PDF that was changed on one side since both were the same goes to the other side; one that was changed on
   both is left alone on both, and the settings say so. Nothing is deleted in the Drive, and a PDF here is written over by a
   later version of itself and by nothing else. An earlier version that Zotero's own sync or a backup puts back here does not
   go up for a later one.

   What both sides had the last time stands in `style-custom-google.json` in Zotero's data folder:
     {at: whose Drive it is, files: {key: {m, s: the time and the size of the file here, l: its MD5,
                                          h: the MD5 both had, n: the name it was given there,
                                          x: the MD5 of one that was sent and did not arrive as it is}}} */
(function (root) {
  'use strict';
  const {sizeText} = root.CustomStyleDriveFolder || require('./drive-folder.js'), {SMALL} = root.CustomStyleGoogleDrive || require('./google-drive.js');
  const LEDGER = 'style-custom-google.json', PART = '.zotelier.part', PDF = {type: 'application/pdf'};
  const MINUTE = 60000, HOUR = 60 * MINUTE, MB = 2 ** 20, PIECE = 8 * MB;
  /* All of it is looked through after a start and every few hours, and in between what has come on either side. What there is
     to do is done for some minutes at a time, so that a new PDF need not wait for thousands of old ones. */
  const ALL = 6 * HOUR, EVERY = 10 * MINUTE, SPELL = 5 * MINUTE, SOON = 20000;
  // A Drive is not filled to the last byte: the reader's mail is in the same room. And what they work on now goes first.
  const SPARE = 500 * MB, RECENT = 90 * 24 * HOUR;
  // What ends a round, and not only what is under way with one PDF.
  const ENDS = ['stopped', 'off', 'login', 'client', 'denied', 'api', 'offline', 'busy'];

  class Ended extends Error {}
  // A file of the disk, to be sent from there without all of it in memory.
  async function fileAt(path) {
    if (typeof File === 'undefined') (root.Components || globalThis.Components).utils.importGlobalProperties(['File']);
    return File.createFromFileName(path);
  }

  function create({Zotero: Z, runtime, now = () => Date.now()}) {
    const io = () => runtime.io || (typeof IOUtils !== 'undefined' ? IOUtils : null), paths = () => runtime.paths || (typeof PathUtils !== 'undefined' ? PathUtils : null);
    const join = (...parts) => paths().join(...parts), storage = key => join(Z.DataDirectory.dir, 'storage', key);
    const say = (text, ...values) => runtime.i18n.format(text, values);
    const log = error => { try { if (error?.why) Z.debug?.('Zotelier: ' + error.message); else if (!(error instanceof Ended)) Z.logError?.(error); } catch (_) {} };
    const setting = key => { try { return runtime.getSetting(key); } catch (_) { return undefined; } };
    const quiet = (() => { try { return !!Z.Prefs?.get?.('extensions.style-custom.selfCheck', true); } catch (_) { return false; } })();
    const clock = () => runtime.clock || Z.getMainWindow?.();
    const rest = ms => typeof Z.Promise?.delay === 'function' ? Z.Promise.delay(ms) : new Promise(done => clock().setTimeout(done, ms));
    // Zotero gets a turn after some milliseconds of work.
    function turns() { let from = Date.now(); return async () => { if (Date.now() - from < 8) return; await rest(0); from = Date.now(); }; }
    const google = runtime.google, library = () => Z.Libraries.userLibraryID;
    let stopped = false;
    const on = () => setting('syncPlace') === 'google' && ['all', 'open'].includes(setting('googlePDFs'));
    const may = () => !stopped && !quiet && on() && !!google.mark();
    const working = () => { if (!may()) throw new Ended(); };
    const line = google.line(() => !may()), asking = google.line();

    /* ---- what is here ---- */
    const PDFS = modes => `SELECT A.itemID AS id, I.key AS key, A.path AS path, I.dateAdded AS added FROM itemAttachments A JOIN items I ON I.itemID = A.itemID
      WHERE I.libraryID = ? AND A.contentType = 'application/pdf' AND A.linkMode IN (${modes}) AND A.itemID NOT IN (SELECT itemID FROM deletedItems)
      AND (A.parentItemID IS NULL OR A.parentItemID NOT IN (SELECT itemID FROM deletedItems))`;
    // [{id, key, name: of its file, added}] of all PDFs Zotero keeps in the reader's own library, or of those with these keys.
    async function pdfs(keys = null) {
      const all = [], turn = turns();
      for (const {id, key, path, added} of await Z.DB.queryAsync(PDFS('0, 1'), [library()]) || []) {
        await turn();
        if ((!keys || keys.has(key)) && String(path || '').startsWith('storage:')) all.push({id, key, name: path.slice(8), added: Date.parse(String(added).replace(' ', 'T') + 'Z') || 0});
      }
      return all;
    }
    const itemOf = id => { try { return Z.Items.get(Number(id)) || null; } catch (_) { return null; } };
    const fits = item => !!item && !item.deleted && item.libraryID === library() && !!item.isPDFAttachment?.() && !!item.isStoredFileAttachment?.() && !(item.parentItemID && itemOf(item.parentItemID)?.deleted);
    async function look(path) {
      try { const {lastModified: m = 0, size: s = 0} = await io().stat(path); return {path, m, s}; } catch (error) { if (error?.name === 'NotFoundError') return null; throw error; }
    }
    // Its file, {path, m, s: its time and size}, or null. Zotero looks for it here and nowhere else. No file has a name that cannot be one.
    async function fileOf({key, name}) {
      let path = '';
      try { path = join(storage(key), name); } catch (_) { return null; }
      return look(path);
    }
    // Zotero 9 and 10 take the MD5 of all of a file at once and stand still meanwhile: of a large one it is taken in pieces.
    async function sum(path) {
      const C = root.Components || globalThis.Components, size = (await look(path))?.s || 0;
      if (size < PIECE || !C?.classes) return Z.Utilities.Internal.md5Async(path);
      const hash = C.classes['@mozilla.org/security/hash;1'].createInstance(C.interfaces.nsICryptoHash);
      hash.init(hash.MD5);
      for (let at = 0; at < size; at += MB) { const bytes = await io().read(path, {offset: at, maxBytes: MB}); hash.update(bytes, bytes.length); }
      return Array.from(hash.finish(false), one => one.charCodeAt(0).toString(16).padStart(2, '0')).join('');
    }

    /* ---- what both had the last time ---- */
    let ledger = null, opening = null, dirty = false;
    const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const open = () => opening ||= (async () => {
      let saved = null;
      try { const path = join(Z.DataDirectory.dir, LEDGER); if (await io().exists(path)) saved = JSON.parse(await io().readUTF8(path)); } catch (error) { log(error); }
      ledger = {at: typeof saved?.at === 'string' ? saved.at : '', files: isObject(saved?.files) ? saved.files : {}};
    })();
    async function save() {
      if (!dirty) return;
      dirty = false;
      const path = join(Z.DataDirectory.dir, LEDGER);
      try { await io().writeUTF8(path, JSON.stringify(ledger), {tmpPath: path + '.tmp'}); } catch (error) { dirty = true; log(error); }
    }
    const note = (key, what) => { ledger.files[key] = {...ledger.files[key], ...what}; dirty = true; };

    /* ---- what is in the Drive ----
       `there`: {key: its file}, as it was last said to be. What was put there from here just now (`made`) may not be in that
       yet, or as it was before. `whose`: the account and the app it is of. */
    const there = new Map(), made = new Map();
    // What is listed, of all or of the PDF `key`, and with it for some minutes what was put there from here, unless it was changed there since.
    function withOwn(found, key = '') {
      const all = new Map(found.map(file => [file.id, file]));
      for (const [its, {file, at}] of made) if (now() - at >= EVERY) made.delete(its); else if ((!key || its === key) && !(all.get(file.id)?.at > file.at)) all.set(file.id, file);
      return [...all.values()];
    }
    let whose = null, allAt = 0, full = true, todo = [], done = null;
    /* When the latest was put there or changed, by Google's clock: as of the last look (`until`) and of the one before. A look
       at what is new goes back to the latter, for what was put there just now may not be found at once. */
    let since = 0, until = 0;
    const stirred = file => Math.max(file.born, file.at);
    // Of two files of one PDF, as there can be when two computers sent it in the same moment, the older counts on both.
    const learn = file => { const other = there.get(file.key); there.set(file.key, other && other.id !== file.id ? google.first([other, file]) : file); };
    const forget = key => { there.delete(key); made.delete(key); };
    const isNews = file => { const known = there.get(file.key); return !known || known.id === file.id && known.md5 !== file.md5; };
    async function listAll() {
      const found = await line.list('pdf');
      until = found.reduce((last, file) => Math.max(last, stirred(file)), 0); since = until - EVERY;
      there.clear();
      for (const file of withOwn(found)) learn(file);
    }
    // The keys of those that have come, or were changed, since.
    async function listNews() {
      const found = await line.list('pdf', {latest: file => stirred(file) > since}), news = withOwn(found).filter(isNews);
      since = until; until = found.reduce((last, file) => Math.max(last, stirred(file)), until);
      for (const file of news) learn(file);
      return news.map(file => file.key);
    }
    async function ask(key) {
      const file = google.first(withOwn(await line.list('pdf', {key}), key));
      if (file) there.set(key, file); else forget(key);
      return file;
    }
    // Before anything is done with it. In another Drive, or with another app, nothing of what both had holds any longer.
    async function ready() {
      await google.remember();
      working();
      await open();
      if (!google.who()) await line.room();
      const mark = google.mark();
      if (whose === mark) return;
      whose = mark; full = true; todo = [];
      there.clear(); made.clear();
      if (ledger.at === mark) return;
      ledger.at = mark; dirty = true;
      for (const one of Object.values(ledger.files)) { delete one.h; delete one.n; }
    }

    /* ---- one PDF ----
       The versions a file in the Drive has come after, by the first letters of their MD5. What stands in `past` begins with the
       one it was sent with: if there is something else in it now, somebody has changed it in the Drive, after that one. */
    const brief = md5 => String(md5).slice(0, 8);
    const before = file => file.past.split(' ').slice(file.past.startsWith(brief(file.md5)) ? 1 : 0);
    // (As many as the Drive has room for. A computer whose own is older than all of these cannot tell.)
    const pastOf = (md5, known) => [...new Set([md5, ...known].filter(Boolean).map(brief))].slice(0, 120).join(' ');
    /* {does, here}: what is to be done with it, as far as is known: 'up', 'down', 'name' for one that has another name now,
       'two' where the two differ and which is the later one cannot be told, or ''. */
    async function weigh(row, file) {
      const here = await fileOf(row), {key} = row;
      if (!here?.s) return {does: !here && file?.size ? 'down' : '', here};
      if (!file?.size) return {does: 'up', here};
      const was = ledger.files[key] || {};
      // The same size and the same time to the millisecond: one of them was made from the other.
      if (was.m !== here.m || was.s !== here.s || !was.l) note(key, {m: here.m, s: here.s, l: here.s === file.size && here.m === file.at ? file.md5 : await sum(here.path)});
      const {l, h, n, x} = ledger.files[key];
      if (l !== file.md5) {
        /* `place` above 0: the Drive's comes after the one that is here. At 0 the one here was sent as the Drive's, and there is
           something else there now: changed since where both had it, and maybe damaged on its way where that is not known. */
        const place = file.past.split(' ').indexOf(brief(l));
        if (h !== file.md5) return {does: place > 0 || place === 0 && h === l ? 'down' : 'two', here};
        // Both had the Drive's before, and the one here was changed since. Or an earlier one was put back: with its old time it was
        // Zotero's own sync or a backup, and with a later one than the Drive's nobody can tell.
        return {does: place < 0 || x === l ? 'up' : here.m > file.at ? 'two' : 'down', here};
      }
      if (h !== l || !n) note(key, {h: l, n: n || row.name});
      return {does: n && n !== row.name ? 'name' : '', here};
    }
    /* What came of the last look at a PDF that is not in step: `two` as above, {key: name}; `away` are not here and come when
       they are opened; `unsent` found no room; `failed` are tried again, {key: from when on}. */
    const two = new Map(), away = new Set(), unsent = new Set(), failed = new Map(), sorts = [two, away, unsent, failed];
    const settled = key => { for (const sort of sorts) sort.delete(key); };
    // With the next round, and after a longer while each time it fails: a large one is not sent or brought in vain all day.
    const fails = new Map(), again = key => failed.set(key, 0);
    const fail = key => { const n = fails.get(key) || 0; fails.set(key, n + 1); failed.set(key, now() + EVERY * (2 ** n - 1)); };
    const fitsIn = async (here, file) => await line.room() - here.s + (file?.size || 0) > SPARE;
    async function act(listed) {
      const {id, key} = listed, item = await Z.Items.getAsync(id);
      settled(key);
      if (!fits(item)) return;
      // Its file may have got another name since it was put on the list.
      const asItIs = () => ({...listed, name: item.attachmentFilename});
      let row = asItIs(), file = there.get(key) || null, {does, here} = await weigh(row, file);
      if (does === 'up' && !await fitsIn(here, file)) { unsent.add(key); return; }
      // Another computer may have sent it, or a later one, since the Drive was last asked.
      if (does === 'up') { file = await ask(key); row = asItIs(); ({does, here} = await weigh(row, file)); }
      if (does === 'up') await send(row, file, here);
      if (does === 'down') await bring(item, row, file, here);
      if (does === 'name') { if (file.name !== row.name) there.set(key, await line.rename(file.id, row.name)); note(key, {n: row.name}); }
      if (does === 'two') two.set(key, row.name);
    }
    /* A copy of it goes up, made in one go: it may be long on its way, and meanwhile a program is free to write to the PDF. One
       that was written to while it was copied waits for the next round. */
    async function send({key, name}, file, here) {
      const {m, s, path} = here, folder = Z.getTempDirectory().path, copy = join(folder, `zotelier-${key}.pdf`);
      try {
        await io().makeDirectory(folder, {ignoreExisting: true, createAncestors: true});
        await io().copy(path, copy);
        const l = await sum(copy), is = await look(path), was = ledger.files[key] || {};
        if (is?.m !== m || is.s !== s || was.m === m && was.s === s && was.l && was.l !== l) { note(key, {m: 0}); again(key); return; }
        const body = s > SMALL ? await (runtime.fileAt || fileAt)(copy) : await io().read(copy), how = {...PDF, size: body.size ?? body.length}, past = pastOf(l, file ? [file.md5, ...before(file)] : [was.h]);
        const sent = file ? await line.replace(file.id, {past, name: was.n && was.n !== name ? name : ''}, body, how) : await line.add('pdf', {name, key, past, at: Math.min(m, now()), within: 'home'}, body, how);
        line.used(s - (file?.size || 0));
        there.set(key, sent); made.set(key, {file: sent, at: now()});
        note(key, {m, s, l, h: sent.md5, n: name, x: sent.md5 === l ? undefined : l});
        if (sent.md5 !== l) throw new Error('A PDF did not arrive in the Drive as it is here.');
      } finally { await clear(copy); }
    }
    const clear = async path => { try { await io().remove(path, {ignoreAbsent: true, retryReadonly: true}); } catch (error) { log(error); } };

    /* ---- from the Drive to here ---- */
    /* What Zotero's own file server has of a PDF, as its sync was last told: {md5, mtime, syncs: whether file syncing is on}, or
       null. Where it is on and that is another file than the Drive's and the one that is here, and no earlier one than the
       Drive's, it is Zotero's to bring. */
    async function atZotero(item) {
      try {
        const {md5, mtime} = (await Z.Sync.Data.Local.getCacheObject('item', item.libraryID, item.key, item.version))?.data || {}, time = Number(mtime);
        return md5 && time ? {md5: String(md5), mtime: time < 1e10 ? time * 1000 : time, syncs: !!Z.Sync.Storage.Local.getEnabledForLibrary(item.libraryID)} : null;
      } catch (_) { return null; }
    }
    const isEarlier = (zotero, file) => !!zotero && zotero.md5 !== file.md5 && before(file).includes(brief(zotero.md5));
    // Open in a tab or a window, or in a tab of the last time that waits to be looked at.
    const isOpen = id => !!runtime.pdfs?.isOpen(id);
    async function write(path, blob) {
      for (let at = 0; !at || at < blob.size; at += PIECE) await io().write(path, new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer()), {mode: at ? 'append' : 'overwrite'});
    }
    /* As after a download of Zotero's own. With its server it is in step where that has this very file. Else it has one to send
       there, in place of an earlier version, and nothing to get. */
    async function tell(item, zotero, file) {
      const {SYNC_STATE_TO_DOWNLOAD: waits, SYNC_STATE_FORCE_DOWNLOAD: must} = Z.Sync.Storage.Local, same = zotero?.md5 === file.md5;
      if (same || isEarlier(zotero, file)) { item.attachmentSyncedModificationTime = zotero.mtime; item.attachmentSyncedHash = zotero.md5; }
      if (same) item.attachmentSyncState = 'in_sync'; else if ([waits, must].includes(item.attachmentSyncState)) item.attachmentSyncState = 'to_upload';
      await item.saveTx({skipAll: true});
      await item.fileExists?.();
      Z.Notifier.trigger('download', 'file', item.id);
      Z.Notifier.trigger('redraw', 'item', []);
    }
    async function receive(item, row, file, here) {
      const {key} = row, zotero = await atZotero(item), part = join(storage(key), PART);
      if (zotero?.syncs && ![file.md5, here && ledger.files[key]?.l].includes(zotero.md5) && !isEarlier(zotero, file)) return;
      if (here && isOpen(item.id)) { again(key); return; }
      // The list shows how far it is, as for Zotero's own downloads.
      let shown = null;
      const show = percent => { if (percent !== shown) try { shown = percent; Z.Sync.Storage.setItemDownloadPercentage(item.libraryID + '/' + key, percent); } catch (_) {} };
      try {
        show(0);
        const blob = await line.read(file.id, {size: file.size, blob: true, progress: bytes => show(Math.min(100, Math.floor(bytes / file.size * 100)))});
        await io().makeDirectory(storage(key), {ignoreExisting: true, createAncestors: true});
        await write(part, blob);
        if (await sum(part) !== file.md5) throw new Error('A PDF did not arrive as it is in the Drive.');
        // A name from another system that this one does not take becomes one that it does, as with Zotero's own downloads.
        const time = zotero?.md5 === file.md5 ? zotero.mtime : file.at;
        let as = '', name = '', path = '', came = null;
        for (let n = 0; ; n++) {
          try {
            // What is noted is the time and the size of what was brought, and not of what may be written there the moment after.
            if (!came) { if (time) await io().setModificationTime(part, time); came = await look(part); }
            // Zotero or the reader may have put one there meanwhile, have opened it, thrown it away or given it another name.
            as = item.attachmentFilename; name = Z.File.getValidFileName(as);
            const is = await fileOf({key, name: as});
            if (!fits(item) || (here ? is?.path !== here.path || is.m !== here.m || is.s !== here.s || isOpen(item.id) : is)) { again(key); return; }
            path = here?.path || join(storage(key), name);
            await io().move(part, path, {noOverwrite: !here}); break;
          }
          // Windows lets nobody move a file, or put another in its place, while something reads it, as virus scanners do with a new one.
          catch (error) { if (n === 4 || stopped) throw error; await rest(250 * 2 ** n); }
        }
        if (!here && name !== as) await item.relinkAttachmentFile(path);
        note(key, {m: came.m, s: came.s, l: file.md5, h: file.md5, n: row.name});
        await tell(item, zotero, file);
      } finally { show(false); await clear(part); }
    }
    // Once for all who want the same one: a round, and the reader who opens it.
    const coming = new Map();
    function bring(item, row, file, here = null) {
      if (!coming.has(row.key)) coming.set(row.key, receive(item, row, file, here).finally(() => coming.delete(row.key)));
      return coming.get(row.key);
    }

    /* ---- a round ----
       It looks at all of it, or at what is new, and puts what is to be done on the list `todo`. What was opened since the start
       may be changed by the program it is open in, and is looked at each time. */
    const pending = new Set(), opened = new Set();
    let step = null, trouble = null, at = 0;
    const syncing = () => { try { return !!Z.Sync?.Runner?.syncInProgress; } catch (_) { return false; } };
    const untilSynced = async () => { while (syncing()) { working(); await rest(2000); } working(); };
    async function round() {
      await ready();
      await untilSynced();
      const all = full || now() - allAt > ALL, began = now(), fresh = new Set(pending), sick = new Set(failed.keys()), turn = turns();
      const due = key => !failed.has(key) || failed.get(key) <= began;
      full = false;
      try {
        if (all) { await listAll(); todo = []; done = null; }
        const keys = all ? null : new Set([...fresh, ...[...sick].filter(due).slice(0, 20), ...[...opened].filter(due), ...await listNews()]), rows = !keys || keys.size ? await pdfs(keys) : [];
        todo = todo.filter(({row}) => !keys.has(row.key));
        if (all) { for (const sort of sorts) sort.clear(); const known = new Set(rows.map(row => row.key)); for (const key of Object.keys(ledger.files)) if (!known.has(key)) { delete ledger.files[key]; dirty = true; } }
        else for (const key of keys) settled(key);
        for (const [i, row] of rows.entries()) {
          working(); await turn();
          step = {n: i + 1, of: rows.length};
          const {key} = row, file = there.get(key) || null;
          try {
            const {does, here} = await weigh(row, file), rank = sick.has(key) ? 4 : fresh.has(key) ? 0 : does === 'down' || file ? 1 : began - row.added < RECENT ? 2 : 3;
            if (does === 'two') two.set(key, row.name);
            else if (does === 'down' && !here && setting('googlePDFs') === 'open') away.add(key);
            else if (does === 'up' && !await fitsIn(here, file)) unsent.add(key);
            else if (does) todo.push({row, does, rank, then: does === 'down' ? -row.added : Math.random()});
          } catch (error) { if (error?.why) throw error; log(error); fail(key); }
        }
        // Those that failed come last. And it is chance which goes up next: two computers that begin together do not send the same one each time.
        todo.sort((a, b) => a.rank - b.rank || a.then - b.then);
        for (const key of fresh) pending.delete(key);
        if (all) allAt = began;
        await work();
      } catch (error) { full = true; throw error; }
      at = now();
    }
    async function work() {
      const until = now() + SPELL;
      let wrong = 0;
      for (let i = 1; todo.length && now() < until; i++) {
        await untilSynced();
        const {row, does} = todo.shift();
        done ||= {up: 0, down: 0, name: 0};
        step = {does, n: ++done[does], of: done[does] + todo.filter(one => one.does === does).length};
        try { await act(row); fails.delete(row.key); wrong = 0; }
        catch (error) {
          if (error instanceof Ended || ENDS.includes(error?.why)) throw error;
          log(error);
          if (error?.why === 'gone') forget(row.key);
          if (error?.why === 'full') { unsent.add(row.key); continue; }
          fail(row.key);
          // A file here that cannot be read is no reason to leave the others. A disk that takes nothing, or a server that fails, is.
          if ((error?.why || does === 'down') && ++wrong === 3) throw error;
        }
        if (i % 25 === 0) await save();
        await rest(200);
      }
      if (!todo.length) done = null;
    }

    /* ---- when ---- */
    let running = null, timer = null, due = 0, tries = 0;
    function still() { if (timer !== null) try { clock()?.clearTimeout(timer); } catch (_) {} timer = null; }
    function later(ms) {
      const host = clock(), then = now() + ms;
      if (stopped || quiet || timer !== null && due <= then || typeof host?.setTimeout !== 'function') return;
      still();
      due = then;
      timer = host.setTimeout(() => { timer = null; run(); }, ms);
      timer?.unref?.();
    }
    function run() {
      if (running) return running;
      if (stopped || quiet || !on()) return Promise.resolve();
      still();
      running = (async () => {
        let wait = EVERY;
        try { await round(); trouble = null; tries = 0; }
        catch (error) {
          log(error);
          // Nobody is signed in, or it was turned off: whoever changes that begins anew (apply). What Google refuses it may take later.
          if (error instanceof Ended || ['stopped', 'off'].includes(error?.why)) wait = 0;
          else { trouble = error; wait = error?.why === 'offline' ? EVERY : Math.min(HOUR, EVERY * 2 ** tries++); }
        }
        step = null;
        await save();
        running = null;
        if (!trouble && may() && (full || todo.length)) later(1000); else if (wait) later(pending.size && !trouble ? SOON : wait);
      })();
      return running;
    }

    /* ---- opening ----
       Zotero opens an attachment with this function of its window. A PDF that is not here and is in the Drive is brought first,
       and then Zotero finds it. */
    const windows = new Map(), asked = new Map();
    async function fetch(win, ids) {
      for (const id of stopped || quiet || !on() ? [] : ids) {
        const item = await Z.Items.getAsync(Number(id));
        // (library.js has it brought before it tells Zotero to open it, and then it is asked for here again.)
        if (!fits(item) || now() - (asked.get(item.key) ?? -MINUTE) < 3000 || await item.getFilePathAsync()) continue;
        const {key} = item, zotero = await atZotero(item), its = !!zotero?.syncs;
        try {
          await ready();
          // What the last look did not show is asked for, but not for long, and not where Zotero can bring it.
          const file = there.get(key) || (its ? null : await Promise.race([ask(key), rest(8000)]));
          if (!file?.size || its && zotero.md5 !== file.md5 && !isEarlier(zotero, file)) continue;
          runtime.say?.(win, say('구글 드라이브에서 PDF를 받는 중입니다.'));
          const row = {id: item.id, key, name: item.attachmentFilename};
          // It may have been changed there since the Drive was last asked.
          await bring(item, row, file).catch(async error => { const later = error?.why ? null : await ask(key); if (!later?.size || later.md5 === file.md5) throw error; return bring(item, row, later); });
          settled(key);
        } catch (error) {
          log(error);
          if (error instanceof Ended || error?.why === 'stopped') return;
          if (error?.why === 'gone') forget(key);
          if (!its) runtime.say?.(win, say('구글 드라이브에서 PDF를 받지 못했습니다.') + (error?.why ? ' ' + google.sentence(error) : ''), {error: true});
        } finally { asked.set(key, now()); }
      }
      if (ledger) await save();
    }
    function attach(win) {
      const pane = win.ZoteroPane, was = pane?.viewAttachment;
      if (stopped || quiet || !on() || typeof was !== 'function' || windows.has(win)) return;
      const open = async function (ids, ...more) { try { await fetch(win, [].concat(ids)); } catch (error) { log(error); } return was.call(this, ids, ...more); };
      pane.viewAttachment = open;
      // One that another plugin has put before it stays, and this one does nothing from then on.
      windows.set(win, () => { try { if (pane.viewAttachment === open) pane.viewAttachment = was; } catch (_) {} });
    }
    function detach(win) { windows.get(win)?.(); windows.delete(win); }

    /* ---- for the settings ---- */
    let counted = null;
    function summary() {
      if (!on()) return say('꺼져 있습니다.');
      if (google.word() !== 'on') return say('구글 드라이브에 연결되면 시작합니다.');
      const lines = [], names = [...two.values()], held = [...there.values()];
      if (step) lines.push(say(step.does === 'up' ? '올리는 중 {0}/{1}' : step.does === 'down' ? '받는 중 {0}/{1}' : '살펴보는 중 {0}/{1}', step.n, step.of));
      else if (trouble) lines.push(say(!trouble.why ? '이 컴퓨터의 파일을 읽거나 쓰지 못했습니다. 나중에 다시 시도합니다.' : trouble.why === 'offline' ? '인터넷에 연결되어 있지 않습니다. 연결되면 다시 동기화합니다.'
        : trouble.status ? '구글 드라이브가 요청을 받지 않았습니다(HTTP {0}). 나중에 다시 시도합니다.' : '구글 드라이브가 답하지 않았습니다. 나중에 다시 시도합니다.', trouble.status));
      else lines.push(at ? say('마지막 동기화: {0}', runtime.stampText(at)) : say('Zotero를 켠 뒤 아직 동기화하지 않았습니다. 곧 시작합니다.'));
      if (held.length) lines.push(say('구글 드라이브에 있는 PDF {0}개({1})', held.length, sizeText(held.reduce((all, file) => all + file.size, 0))));
      if (unsent.size) lines.push(say('남은 공간이 적어 {0}개는 올리지 않았습니다.', unsent.size));
      if (away.size) lines.push(say('이 컴퓨터에 없는 {0}개는 열 때 받습니다.', away.size));
      if (names.length) lines.push(say('양쪽에서 서로 다르게 바뀐 {0}개는 그대로 두었습니다({1}).', names.length, names.slice(0, 3).join(', ') + (names.length > 3 ? ' …' : '')));
      if (failed.size && !step) lines.push(say('{0}개 파일은 다음에 다시 시도합니다.', failed.size));
      return lines.join(' · ');
    }

    return {
      attach, detach, fetch, summary,
      // Whether the last round came to no good end, or none can begin.
      wrong: () => on() && (google.word() !== 'on' || !!trouble),
      start() { if (on()) later(MINUTE); },
      // A setting or the account was changed: it begins anew, or what is under way ends.
      async apply() {
        if (stopped || quiet) return;
        still();
        if (!on()) { for (const win of [...windows.keys()]) detach(win); line.cancel(); return; }
        for (const win of runtime.windows?.keys() || []) attach(win);
        await google.remember();
        if (!may()) { line.cancel(); return; }
        full = true; tries = 0; trouble = counted = null;
        later(1000);
      },
      // All of it is looked through now. Resolves when it is done, or after some minutes, when the rest goes on by itself.
      async run() { if (running) await running; full = true; tries = 0; return run(); },
      // What is under way ends where it can be taken up again.
      async stop() {
        stopped = true; still(); line.cancel(); asking.cancel();
        for (const win of [...windows.keys()]) detach(win);
        const host = clock();
        if (running || coming.size) await Promise.race([Promise.allSettled([running, ...coming.values()]), new Promise(end => { if (typeof host?.setTimeout === 'function') host.setTimeout(end, 5000)?.unref?.(); else end(); })]);
        if (ledger) await save();
      },
      // runtime.js, from Zotero's notes of what was added, here or by the sync, and of the files that its own sync has brought.
      arrived(ids) {
        if (stopped || quiet || !on()) return;
        const from = pending.size;
        for (const id of ids || []) { const item = itemOf(id); if (fits(item) && !coming.has(item.key)) pending.add(item.key); }
        if (pending.size > from) later(SOON);
      },
      // And when Zotero has opened some.
      opened(ids) { if (!stopped && !quiet && on()) for (const id of ids || []) { const item = itemOf(id); if (fits(item)) opened.add(item.key); } },
      // Whether a PDF that is not here comes when it is opened.
      has: item => !stopped && on() && !!item && item.libraryID === library() && there.has(item.key),
      // For the setting: while it is off, what turning it on would send; and what does not go up, as Zotero only links to it.
      async notice() {
        if (stopped || setting('syncPlace') !== 'google' || google.word() !== 'on') return '';
        const lines = [];
        if (!on()) {
          counted ||= (async () => {
            const turn = turns();
            let n = 0, bytes = 0;
            for (const row of await pdfs()) { await turn(); const here = await fileOf(row).catch(() => null); if (here?.s) { n++; bytes += here.s; } }
            return {n, bytes};
          })();
          const {n, bytes} = await counted, room = await asking.room().catch(() => Infinity);
          if (n) lines.push(say('이 컴퓨터에 PDF {0}개({1})가 있습니다. 켜면 구글 드라이브에 없는 것을 올립니다.', n, sizeText(bytes)));
          if (n && bytes > room - SPARE) lines.push(say('구글 드라이브에 남은 공간이 {0}뿐이라 다 올라가지 않을 수 있습니다.', sizeText(room)));
        }
        const links = (await Z.DB.queryAsync(PDFS('2'), [library()]) || []).length;
        if (links) lines.push(say('연결된 파일로 둔 PDF {0}개는 올리지 않습니다. 올리려면 Zotero의 도구 → 첨부 관리 → ‘링크한 파일을 보관한 파일로 변환’으로 먼저 되돌리세요.', links));
        return lines.join(' ');
      }
    };
  }

  const api = Object.freeze({create, LEDGER, PART});
  root.CustomStyleGooglePDFs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
