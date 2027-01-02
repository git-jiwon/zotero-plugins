/* Keeps the reading time and the AI records of several computers together, through the WebDAV server Zotero keeps the
   reader's files on, through a folder that another app carries between them (drive-folder.js), or through the reader's
   Google Drive itself (google-drive.js), as syncPlace has it. What the records come to together is decided in
   record-merge.js; this carries them.

   Off until it is turned on, on each computer (syncRecords). Then there are, in the server's `zotero` folder beside
   Zotero's own files, or in `zotelier-records` in the folder or in the Drive:
     zotelier-computers.json          which computers there are (on the WebDAV server only)
     zotelier-<computer>.json         what one of them has read, and which of the files below it has sent
     zotelier-<computer>-<PDF>.json   its AI records of one PDF
     zotelier-<computer>-figures.json what its list shows of each paper: impact factor, citations, corresponding author
   A computer is twelve letters and figures drawn by chance. It writes its own files and the list, and never another's.
   Files that hold text go first, then what names them: whoever reads in between finds the earlier state. One that is
   missing, late or cut off is passed over, what was read of it before stands, and it is asked for again later. If it does
   not come then either, this computer says so in its own file (`lacks`), and the one whose it is sends it again.

   Zotero clears that folder of .zip and .prop files that belong to no item, and passes over every other name; a folder in
   it stops that clearing (webdav.js, purgeOrphanedStorageFiles), so all of these are plain files.

   What came from the server is kept in `style-custom-sync` in Zotero's data folder under the same names, with this
   computer's own files as they were last sent: a paper opened without a network has what was there the last time. */
(function (root) {
  'use strict';
  const RM = root.CustomStyleRecordMerge || require('./record-merge.js');
  const FOLDER = 'style-custom-sync', READER = 'style-custom-reader', INDEX = 'zotelier-computers.json', LOCAL = 'local.json', RECORDS = 'zotelier-records';
  const MINUTE = 60000, EVERY = 5 * MINUTE, HOUR = 60 * MINUTE, COMPUTERS = 60, MOST = 40 * 1024 * 1024, PAST = 400000, LATER = [429, 503];
  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const headName = id => `zotelier-${id}.json`, paperName = (id, ref) => `zotelier-${id}-${ref}.json`, figuresName = id => paperName(id, 'figures');

  // Why a run ended before its end, by a word the settings have a sentence for. Never an address, or what was sent.
  class Halt extends Error {
    constructor(why, status = 0) { super('record sync: ' + why + (status ? ' ' + status : '')); this.why = why; this.status = status; }
  }

  /* Zotero's WebDAV server as Zotero itself reaches it: its address, its login and its way of signing a request
     (Zotero.Sync.Storage.Mode.WebDAV). None of these is kept here, and no request is logged with what is in it. */
  function webdav(Z, {stopped = () => false} = {}) {
    const etags = new Map(), open = new Set();
    let controller = null, base = null;
    // What is under way is waited for until all is called off (cancel), whether Zotero has a way to end it or not.
    async function unlessStopped(under) {
      let stop = null;
      const stopping = new Promise((_, reject) => { stop = () => reject(new Halt('stopped')); });
      open.add(stop);
      try { return await Promise.race([under, stopping]); } finally { open.delete(stop); }
    }
    function halt(error) {
      if (error instanceof Halt) return error;
      const offline = Z.HTTP?.BrowserOfflineException, status = Number(error?.status ?? error?.xmlhttp?.status) || 0;
      if (offline && error instanceof offline) return new Halt('offline');
      if (['NO_URL', 'INVALID_URL', 'NO_USERNAME', 'NO_PASSWORD'].includes(error?.error)) return new Halt('account');
      if (status === 401 || status === 403) return new Halt('login', status);
      if (status === 507) return new Halt('full', status);
      return new Halt('server', status);
    }
    async function connect() {
      const library = Z.Libraries?.userLibraryID, local = Z.Sync?.Storage?.Local;
      let mode = '';
      try { mode = local.getEnabledForLibrary(library) ? local.getModeForLibrary(library) : ''; } catch (_) {}
      if (mode !== 'webdav') throw new Halt('mode');
      try {
        // Zotero makes a new one when the address or the login is changed, so it is asked for each time.
        controller = Z.Sync.Runner.getStorageController('webdav');
        if (!controller.verified) throw new Halt('account');
        // Of a server that refuses here Zotero does not say how: the first request tells.
        try { await unlessStopped(controller.cacheCredentials()); } catch (error) { const {why, status} = halt(error); if (why !== 'server' || status) throw error; }
        base = controller.rootURI;
      } catch (error) { throw stopped() ? new Halt('stopped') : halt(error); }
    }
    async function ask(method, name, {headers = {}, successCodes, ...options}) {
      if (stopped()) throw new Halt('stopped');
      let cancel = null, answer;
      try {
        const uri = base.mutate().setSpec(base.spec + name).finalize();
        answer = await unlessStopped(Z.HTTP.request(method, uri, {
          headers: {...headers, ...controller._getAuthorizationHeaders?.(method, uri)},
          noCache: true, logBodyLength: 0, timeout: 2 * MINUTE,
          // A server that does not answer, or wants to be asked later (LATER), is asked at the next run, not again and again in this one.
          errorDelayMax: 0, successCodes: [...successCodes, ...LATER],
          cancellerReceiver: stop => { cancel = stop; open.add(stop); },
          ...options
        }));
      } catch (error) { throw stopped() ? new Halt('stopped') : halt(error); }
      finally { open.delete(cancel); }
      if (LATER.includes(answer.status)) throw new Halt('server', answer.status);
      return answer;
    }
    return {
      connect,
      /* {is: 'new', value, text}; 'same' as when it was last asked for, with `again`; 'none'; or 'bad' for what is not JSON.
         A server may answer 300 where it has no such name but a similar one. */
      async get(name, {again = false} = {}) {
        const tag = again && etags.get(name);
        const answer = await ask('GET', name, {responseType: 'arraybuffer', successCodes: [200, 300, 304, 404], headers: tag ? {'If-None-Match': tag} : {}});
        if (answer.status === 304) return {is: 'same'};
        etags.delete(name);
        if (answer.status !== 200) return {is: 'none'};
        try {
          const bytes = new Uint8Array(answer.response);
          if (bytes.length > MOST) return {is: 'bad'};
          const text = new TextDecoder('utf-8').decode(bytes), value = JSON.parse(text), next = answer.getResponseHeader?.('ETag');
          if (next) etags.set(name, next);
          return {is: 'new', value, text};
        } catch (_) { return {is: 'bad'}; }
      },
      async put(name, text) {
        etags.delete(name);
        await ask('PUT', name, {body: text, headers: {'Content-Type': 'application/json'}, successCodes: [200, 201, 204]});
      },
      cancel() { for (const stop of [...open]) try { stop(); } catch (_) {} open.clear(); }
    };
  }

  /* A folder that another app keeps in step between the computers, as a server: what the app has brought is there, and
     what is written here it takes away. `find()` gives the folder, or null while it is not there.
     A file is written where it stands. Put in its place under another name, it would be one that was deleted to the app, and
     kept in its bin each time. */
  function shared({io, paths, find, stopped = () => false}) {
    const marks = new Map();
    let place = null;
    const at = name => paths().join(place, name), is = async path => { try { return await io().exists(path); } catch (_) { return false; } };
    const on = () => { if (stopped()) throw new Halt('stopped'); };
    return {
      async connect() {
        const path = await find();
        on();
        if (!path) throw new Halt('folder');
        place = paths().join(path, RECORDS);
        try { await io().makeDirectory(place, {ignoreExisting: true, createAncestors: false}); } catch (_) { throw new Halt('place'); }
      },
      // Which computers there are is told by their files: a list that two of them write at once would be there twice.
      async computers() {
        on();
        let names = [];
        try { names = await io().getChildren(place); } catch (_) { throw new Halt(await is(place) ? 'place' : 'folder'); }
        return names.map(path => /(?:^|[\\/])zotelier-([a-z0-9]{12})\.json$/.exec(path)?.[1]).filter(Boolean);
      },
      // As the server's, and 'late' for a file that is there and cannot be read now: the app has not brought it yet.
      async get(name, {again = false} = {}) {
        on();
        let mark = '', text = '';
        try {
          const file = at(name);
          if (!await io().exists(file)) {
            if (!await is(place)) throw new Halt('folder');
            marks.delete(name);
            return {is: 'none'};
          }
          const {size = 0, lastModified = 0} = await io().stat(file);
          mark = lastModified + ':' + size;
          if (again && marks.get(name) === mark) return {is: 'same'};
          marks.delete(name);
          if (size > MOST) return {is: 'bad'};
          text = await io().readUTF8(file);
        } catch (error) { if (error instanceof Halt) throw error; return {is: 'late'}; }
        try { const value = JSON.parse(text); marks.set(name, mark); return {is: 'new', value, text}; } catch (_) { return {is: 'bad'}; }
      },
      async put(name, text) {
        on();
        marks.delete(name);
        try { await io().writeUTF8(at(name), text); } catch (_) { throw new Halt(await is(place) ? 'place' : 'folder'); }
      },
      cancel() {}
    };
  }

  /* The reader's Google Drive as a server. What there is of a kind is asked for once in a run, when something of it is wanted,
     and by that a file is read only when it is another one than the last time. Its name stands in the file's property `key`. */
  function direct({google, now, stopped = () => false}) {
    const line = google.line(stopped), lists = new Map(), made = new Map(), marks = new Map(), JSON_FILE = {type: 'application/json'}, SOON = 10 * MINUTE;
    const WHY = {stopped: 'stopped', offline: 'offline', full: 'full', off: 'google', login: 'google', client: 'google', denied: 'google', api: 'google'};
    const kindOf = name => /^zotelier-[a-z0-9]{12}\.json$/.test(name) ? 'head' : /^zotelier-[a-z0-9]{12}-figures\.json$/.test(name) ? 'figures' : 'paper';
    async function ask(work) {
      if (stopped()) throw new Halt('stopped');
      try { return await work(); } catch (error) { throw error?.why && !(error instanceof Halt) ? new Halt(stopped() ? 'stopped' : WHY[error.why] || 'server', error.status) : error; }
    }
    async function look(kind) {
      const found = new Map();
      // Of two with one name, as there can be after a request of which no answer came, the one written last counts.
      for (const file of await ask(() => line.list(kind))) { const other = found.get(file.key); if (!other || file.at > other.at || file.at === other.at && file.id > other.id) found.set(file.key, file); }
      // What was written from here just now may not be in the list yet, or as it was before. One that has been there for longer and is not in it is in the bin.
      for (const [name, file] of made) {
        const other = found.get(name);
        if (now() - file.since > SOON) made.delete(name); else if (kindOf(name) === kind && (other ? other.at < file.at : now() - file.first <= SOON)) found.set(name, file);
      }
      return found;
    }
    const there = kind => { if (!lists.has(kind)) lists.set(kind, look(kind)); return lists.get(kind); };
    return {
      async connect() { lists.clear(); await there('head'); },
      computers: async () => [...(await there('head')).keys()].map(name => /^zotelier-([a-z0-9]{12})\.json$/.exec(name)?.[1]).filter(Boolean),
      async get(name, {again = false} = {}) {
        const file = (await there(kindOf(name))).get(name);
        if (file && again && marks.get(name) === file.md5) return {is: 'same'};
        marks.delete(name);
        if (!file) return {is: 'none'};
        if (file.size > MOST) return {is: 'bad'};
        let bytes;
        try { bytes = await ask(() => line.read(file.id, {size: file.size})); } catch (error) { if (error.status === 404) return {is: 'none'}; throw error; }
        try { const text = new TextDecoder('utf-8').decode(bytes), value = JSON.parse(text); marks.set(name, file.md5); return {is: 'new', value, text}; } catch (_) { return {is: 'bad'}; }
      },
      async put(name, text) {
        const kind = kindOf(name), files = await there(kind), old = files.get(name), body = new TextEncoder().encode(text), add = () => line.add(kind, {name, key: name, within: 'records'}, body, JSON_FILE);
        marks.delete(name);
        try {
          const file = await ask(() => !old ? add() : line.replace(old.id, {}, body, JSON_FILE).catch(error => { if (error.why !== 'gone') throw error; return add(); }));
          const last = made.get(name), since = now();
          files.set(name, file); made.set(name, {...file, since, first: last?.id === file.id ? last.first : since});
        } catch (error) { lists.delete(kind); throw error; } // It may be there all the same: the next one looks.
      },
      cancel() { line.cancel(); }
    };
  }

  function create({Zotero: Z, runtime, now = () => Date.now(), server = null}) {
    const io = () => runtime.io || (typeof IOUtils !== 'undefined' ? IOUtils : null), paths = () => runtime.paths || (typeof PathUtils !== 'undefined' ? PathUtils : null);
    // An error by its kind and its line in the plugin: its own words can hold an address.
    const log = error => {
      const line = String(error?.stack || '').split('\n').find(text => /(?:record-|runtime|reader-)\w*\.js/.test(text)) || '';
      try { Z.debug?.('Zotelier: ' + (error instanceof Halt ? error.message : ['record sync:', error?.name || 'error', line.slice(line.lastIndexOf('/') + 1)].join(' '))); } catch (_) {}
    };
    const on = () => { try { return runtime.getSetting('syncRecords') === true; } catch (_) { return false; } };
    // While the plugin checks itself nothing is sent or taken in.
    const quiet = (() => { try { return !!Z.Prefs?.get?.('extensions.style-custom.selfCheck', true); } catch (_) { return false; } })();
    let started = false, stopped = false, running = null, timer = null, due = 0, tries = 0;
    const active = () => started && !stopped;
    // Where the computers meet, as the settings have it: 'webdav', 'folder' or 'google'. Another folder, or another account, is another place.
    const where = () => { try { const set = runtime.getSetting('syncPlace'); return ['folder', 'google'].includes(set) ? set : 'webdav'; } catch (_) { return 'webdav'; } };
    const PLACES = {webdav: () => '', folder: () => runtime.getSetting('driveFolder') || '', google: () => runtime.google?.mark() || ''}, place = () => where() + ':' + PLACES[where()]();
    let remote = null, placed = '';

    /* ---- this computer ----
       Who it is, and what of its figures is another computer's too, stands in the plugin's store beside the figures
       (cache.sync): a store that came back from an earlier day, or was copied to another computer, is then seen to be one.
         {id, born: its place among the computers, n: how often it has sent its head file, starts: [{id: a mark for each start
          of Zotero, was: the papers read after it, as they were then}], compared, inherited, claims, kept: what was read in
          groups that were left here, groups: {libraryID: a group's name here}} */
    function ledger() {
      const saved = runtime.cache?.sync;
      if (!isObject(saved) || !RM.COMPUTER.test(String(saved.id)) || !Number.isFinite(saved.born)) return null;
      if (!Array.isArray(saved.starts)) saved.starts = [];
      if (!Number.isInteger(saved.n)) saved.n = 0;
      for (const key of ['compared', 'inherited', 'claims', 'kept', 'groups']) if (!isObject(saved[key])) saved[key] = {};
      return saved;
    }
    // This computer's rows when Zotero was started, or this was turned on.
    let atStart = null;
    function mark(sync) {
      if (atStart) return;
      learnNames(); takeUp();
      atStart = ownRows(sync);
      sync.starts = [...sync.starts, {id: drawn(8)}].slice(-RM.MARKS);
      save();
    }
    /* This computer's rows when its store and the one with these marks were one: at the first start after the last they both
       have, or as they are if the folder was copied while Zotero ran here. null when they have none in common. */
    function past(marks) {
      const sync = ledger(), last = sync.starts.findLastIndex(one => marks.includes(one.id));
      if (last < 0) return null;
      if (last === sync.starts.length - 1) return ownRows(sync);
      const then = {...atStart};
      for (const {was} of sync.starts.slice(last + 1, -1).reverse()) for (const [ref, row] of Object.entries(was || {})) if (row) then[ref] = row; else delete then[ref];
      return handOn(then);
    }
    function drawn(length) {
      const letters = 'abcdefghijklmnopqrstuvwxyz0123456789', bytes = new Uint8Array(length);
      if (root.crypto?.getRandomValues) root.crypto.getRandomValues(bytes);
      else for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
      return [...bytes].map(byte => letters[byte % 36]).join('');
    }
    const save = () => { runtime.dirty = true; runtime.scheduleFlush?.(5000); };
    // A paper's figures as they were before this start's reading, in case Zotero does not get to close.
    function note(item) {
      const ref = atStart && item ? refOf(item.libraryID, item.key) : null, start = ref && ledger()?.starts.at(-1);
      if (start) (start.was ||= {})[ref] ??= atStart[ref] || 0;
    }

    /* ---- names ---- */
    let libraries = new Map();
    /* `u-` for the reader's own library, `g123-` for group 123, null for a feed. A group that was left here keeps its
       name: what was read in it still counts on the other computers. */
    function prefix(libraryID) {
      const id = Number(libraryID);
      if (id === Z.Libraries.userLibraryID) return 'u-';
      if (!libraries.has(id)) {
        const mine = ledger(), groups = mine?.groups || {};
        let found = null;
        try { if (Z.Libraries.get(id)?.libraryType === 'group') found = 'g' + Z.Groups.getGroupIDFromLibraryID(id) + '-'; } catch (_) {}
        if (found && mine && groups[id] !== found) { if (groups[id]) letGo(id, groups[id]); groups[id] = found; save(); }
        libraries.set(id, found || groups[id] || null);
      }
      return libraries.get(id);
    }
    const isKnown = (libraryID, key) => { try { return !!Z.Items.getIDFromLibraryAndKey(libraryID, key); } catch (_) { return true; } };
    /* The number of a library is free for another one when its group is left. What the store still has of the papers that went
       with the first keeps their name, and is not taken for the next one's. */
    function letGo(id, name) {
      const items = runtime.cache.items;
      libraries.set(id, name);
      for (const identity of Object.keys(items)) if (identity.startsWith(id + ':') && !isKnown(id, identity.slice(identity.indexOf(':') + 1))) { keep(identity, items[identity]); delete items[identity]; }
    }
    function learnNames() { libraries = new Map(); for (const id of Object.keys(ledger()?.groups || {})) prefix(id); }
    // By its name, apart from the store's papers.
    function keep(identity, entry) {
      const sync = ledger(), rows = sync ? Object.entries(rowsOf({[identity]: entry})).filter(([, row]) => RM.counts(row)) : [];
      if (rows.length) sync.kept = RM.addRows(sync.kept, Object.fromEntries(rows));
    }
    /* A paper is gone from its library and the store lets go of its row: what stays of it, or null. What was read of the
       paper counts on the other computers, and here when it is taken out of the bin again. */
    const READING = ['seconds', 'lastRead', 'readingAttachments', 'readingAttachmentID', 'pageTimes', 'totalPages', 'legacyReadingKey'];
    function rest(identity, entry) {
      const [[ref, row] = []] = ledger() ? Object.entries(rowsOf({[identity]: entry})) : [];
      if (!row || !RM.counts(row)) return null;
      // The group was left. If it is joined again its papers have other names in the store.
      if (!identity.startsWith(libraryOf(ref) + ':')) { keep(identity, entry); return null; }
      if (Object.keys(entry).every(key => READING.includes(key))) return entry;
      return {...Object.fromEntries(READING.filter(key => entry[key] !== undefined).map(key => [key, entry[key]])), seconds: row.s};
    }
    const refOf = (libraryID, key) => { const library = prefix(libraryID); return library && key ? library + key : null; };
    const refOfIdentity = identity => { const at = identity.indexOf(':'); return at > 0 ? refOf(identity.slice(0, at), identity.slice(at + 1)) : null; };
    const splitRef = ref => { const at = ref.indexOf('-'); return [ref.slice(0, at), ref.slice(at + 1)]; };
    function libraryOf(ref) {
      const [library] = splitRef(ref);
      if (library === 'u') return Z.Libraries.userLibraryID;
      try { return Z.Groups.getLibraryIDFromGroupID(Number(library.slice(1))) || null; } catch (_) { return null; }
    }
    /* Whether the paper is in the library, and not in its trash. One that Zotero has but has not read yet, in a group not
       opened since the start, is. */
    function isHere(ref) {
      const libraryID = libraryOf(ref);
      if (!libraryID) return false;
      try { const item = Z.Items.getByLibraryAndKey(libraryID, splitRef(ref)[1]); return !!item && !item.deleted; } catch (_) { return true; }
    }
    const keyOf = id => { try { return Z.Items.getLibraryAndKeyFromID(Number(id))?.key || null; } catch (_) { return null; } };
    // The reader's file of a PDF (reader-assist.js) is named <libraryID>-<key>.
    const refOfName = name => { const found = /^(\d+)-([A-Za-z0-9]+)$/.exec(String(name)); return found ? refOf(found[1], found[2]) : null; };
    const nameOfRef = ref => { const libraryID = libraryOf(ref); return libraryID ? libraryID + '-' + splitRef(ref)[1] : null; };

    /* ---- files of this computer ---- */
    const folder = () => paths().join(Z.DataDirectory.dir, FOLDER), reader = () => paths().join(Z.DataDirectory.dir, READER);
    async function readLocal(name) {
      try { const file = paths().join(folder(), name); return await io().exists(file) ? JSON.parse(await io().readUTF8(file)) : null; } catch (error) { log(error); return null; }
    }
    async function writeLocal(name, text) {
      try {
        const file = paths().join(folder(), name);
        await io().makeDirectory(folder(), {ignoreExisting: true, createAncestors: true});
        await io().writeUTF8(file, text, {tmpPath: file + '.tmp'});
      } catch (error) { log(error); throw new Halt('disk'); }
    }
    // Zotero gets a turn between two pieces of work of some milliseconds.
    function turns() {
      let from = Date.now();
      return async () => { if (Date.now() - from < 8) return; await (typeof Z.Promise?.delay === 'function' ? Z.Promise.delay(0) : null); from = Date.now(); };
    }

    /* ---- what the others have read ---- */
    const heads = new Map();
    let besides = {}, homes = new Map(), reckoning = Promise.resolve();
    const home = ref => homes.get(ref) || ref;
    // Seconds the older plugin's own file still has for a paper of the reader's own library (data.js, readMetrics).
    function older(identity) {
      const at = identity.indexOf(':'), pages = Number(identity.slice(0, at)) === Z.Libraries.userLibraryID && runtime.legacy?.[identity.slice(at + 1)]?.readingTime?.data;
      return isObject(pages) ? Object.values(pages).reduce((sum, value) => sum + (Number(value) > 0 && Number.isFinite(Number(value)) ? Number(value) : 0), 0) : 0;
    }
    /* A PDF that was moved into another folder is another attachment to Zotero (pdf-folder.js). What is read of it is written
       under the key it began with all the same: computers that have moved it and those that have not yet say one thing of one PDF. */
    const fileKey = (id, bucket) => { const key = keyOf(id); return key && (bucket.key || key); };
    const rowsOf = items => RM.ownRows(items, {refOf: refOfIdentity, fileKey, older});
    // What a paper had of another plugin's history went with its reading to the paper that replaced it.
    function handOn(rows) {
      for (const [ref, {s, ...rest}] of Object.entries(rows)) if (rest.k && !s && rows[home(ref)] && home(ref) !== ref) {
        rows[home(ref)] = RM.addRows({to: rows[home(ref)]}, {to: {s, ...rest}}).to;
        rows[ref] = {s};
      }
      return rows;
    }
    const storeRows = () => handOn(rowsOf(runtime.cache.items));
    // A paper in the older plugin's file has a place in the store from the start, as if the list had shown it: both computers know of it then.
    function takeUp() {
      for (const key of Object.keys(runtime.legacy || {})) {
        const identity = Z.Libraries.userLibraryID + ':' + key;
        if (!runtime.cache.items[identity] && older(identity) && isHere(refOfIdentity(identity))) runtime.cache.items[identity] = {};
      }
    }
    const ownRows = sync => RM.addRows(storeRows(), sync.kept);
    /* The paper that took another's place: a preprint merged into its published version, or duplicates merged in Zotero.
       Both leave the address of the one that went on the one that stays. */
    async function replacedBy(ref) {
      const libraryID = libraryOf(ref);
      if (!libraryID || typeof Z.Relations?.getByPredicateAndObject !== 'function') return null;
      try {
        const found = await Z.Relations.getByPredicateAndObject('item', 'dc:replaces', Z.URI.getLibraryURI(libraryID) + '/items/' + splitRef(ref)[1]) || [];
        const item = found.find(one => one && !one.deleted) || found[0];
        return item ? refOf(item.libraryID, item.key) : null;
      } catch (_) { return null; }
    }
    async function findHomes(refs) {
      const found = new Map(), turn = turns();
      for (const ref of new Set(refs)) {
        await turn();
        let at = ref;
        for (let n = 0; n < 5 && !isHere(at); n++) { const next = await replacedBy(at); if (!next || next === at) break; at = next; }
        if (at !== ref) found.set(ref, at);
      }
      return found;
    }
    // Rows to be shown, with the pages of a PDF that another attachment took the place of under that one.
    async function asHere(rows) {
      const named = (ref, key) => splitRef(ref)[0] + '-' + key, now = await findHomes(Object.entries(rows).flatMap(([ref, {f}]) => Object.keys(f || {}).map(key => named(ref, key))));
      if (!now.size) return rows;
      const over = (ref, {f, ...row}) => Object.entries(f || {}).reduce((sum, [key, file]) => RM.addRows({x: sum}, {x: {s: 0, f: {[splitRef(now.get(named(ref, key)) || named(ref, key))[1]]: file}}}).x, row);
      return Object.fromEntries(Object.entries(rows).map(([ref, row]) => [ref, over(ref, row)]));
    }
    /* The figures to be shown beside this computer's own are worked out anew: after a run, and when papers were put
       together or taken apart here. One after another. Resolves to this computer's rows as they were then. */
    const reckon = () => reckoning = reckoning.catch(() => {}).then(async () => {
      let sync = active() && on() ? ledger() : null, more = {}, mine = {};
      if (sync) {
        homes = await findHomes([...Object.keys(runtime.cache.items).map(refOfIdentity).filter(Boolean), ...Object.keys(sync.kept), ...[...heads.values()].flatMap(head => Object.keys(head.rows))]);
        sync = active() && on() ? ledger() : null;
      }
      if (sync) {
        // All the steps go by the figures as they are here; Zotero gets a turn between them.
        const all = [...heads.values()], own = storeRows(), {kept} = sync, turn = turns();
        mine = RM.addRows(own, kept); await turn();
        if (RM.settle(sync, mine, all, home, past)) save();
        await turn();
        more = await asHere(RM.beside({me: sync, own, kept, heads: all, home})); await turn();
        if (!active() || !on()) more = {};
      } else homes = new Map();
      const before = besides;
      besides = {};
      // By the names the store has for its papers. A group that is not here has none.
      for (const [ref, row] of Object.entries(more)) { const libraryID = libraryOf(ref); if (libraryID) besides[libraryID + ':' + splitRef(ref)[1]] = row; }
      const papers = Object.keys({...before, ...besides}).filter(identity => !RM.alike(before[identity], besides[identity]));
      if (papers.length) try { runtime.recordsArrived?.(papers); } catch (error) { log(error); }
      return mine;
    });

    /* ---- what the list shows of each paper ----
       Its impact factor, how often it is cited and who answers for it (runtime.js, figuresOf), for whatever shows the same
       papers elsewhere: asked for there on another day, they would be others. No other computer reads it, so it goes last,
       and where it is not taken the rest has gone all the same: it is sent again after five minutes, and from then on after
       twice as long each time, once a day at the least (`refused`). The papers are gone through when something was changed
       since the last time, ten minutes after it at the soonest, when the reader asks for a run (`pressed`), and when the
       server has not what was sent. `figures` is the tag of this computer's file there. */
    let figures = '', looked = {at: -Infinity, mark: '', t: ''}, pressed = false, refused = {n: 0, until: 0};
    const sorted = map => Object.fromEntries(Object.entries(map).sort(([a], [b]) => a < b ? -1 : 1));
    async function sendFigures(sync) {
      const mark = runtime.figuresMark?.(), name = figuresName(sync.id), turn = turns();
      if (mark === undefined || !pressed && figures === looked.t && (mark === looked.mark || now() - looked.at < 10 * MINUTE)) return;
      if (refused.until > now()) { status.left++; return; }
      status.step = null;
      let shown;
      try { shown = await runtime.figuresShown({nameOf: item => refOf(item.libraryID, item.key), turn: async () => { await turn(); working(); }}); }
      catch (error) { if (error instanceof Halt) throw error; log(error); return; }
      const {items, means: journals, unread} = shown;
      // Of a library that Zotero has not read since its start there is what was sent before.
      if (unread.length) {
        const last = await readLocal(name); working();
        for (const [ref, line] of Object.entries(last?.items || {})) if (unread.includes(libraryOf(ref))) items[ref] = line;
        for (const [key, mean] of Object.entries(last?.journals || {})) journals[key] ??= mean;
      }
      if (!figures && !Object.keys(items).length) return;
      const all = {items: sorted(items), journals: sorted(journals)}; await turn();
      const t = RM.hash(JSON.stringify(all)); await turn();
      try {
        // A file that was cut off or deleted there is missed by no other computer. When the reader asks, it is looked at.
        const there = t !== figures ? null : pressed ? await remote.get(name, {again: true}) : {is: 'same'};
        if (!there || there.is === 'none' || there.is === 'bad' || there.is === 'new' && there.value?.t !== t) {
          const file = JSON.stringify({v: RM.VERSION, id: sync.id, t, at: new Date(now()).toISOString(), ...all});
          await remote.put(name, file);
          figures = t;
          await writeLocal(name, file);
        }
      } catch (error) {
        if (!(error instanceof Halt) || !['server', 'login', 'place', 'full'].includes(error.why)) throw error;
        status.left++; pressed = false; refused = {n: refused.n + 1, until: now() + Math.min(24 * HOUR, EVERY * 2 ** refused.n)};
        return;
      }
      looked = {at: now(), mark, t}; pressed = false; refused = {n: 0, until: 0};
    }

    /* ---- what is known from the last time ----
       {computers, seen: {the reader's file: its time and size when it was last looked at}, have: {file kept here: its tag},
        sent: {PDF: tag of this computer's file, as the server has it}} */
    const local = {computers: [], seen: {}, have: {}, sent: {}};
    const saveLocal = () => writeLocal(LOCAL, JSON.stringify({v: RM.VERSION, ...local}));
    let known = null;
    const remember = () => known || (known = (async () => {
      const saved = await readLocal(LOCAL);
      if (isObject(saved) && saved.v === RM.VERSION) {
        for (const key of ['seen', 'have', 'sent']) if (isObject(saved[key])) local[key] = saved[key];
        if (Array.isArray(saved.computers)) local.computers = saved.computers.filter(id => RM.COMPUTER.test(String(id)));
      }
      for (const id of local.computers) {
        const head = id === ledger()?.id ? null : RM.head(await readLocal(headName(id)), id);
        if (head) heads.set(id, head);
      }
    })());

    /* ---- one run ---- */
    const changed = new Set(), wanted = new Map(), late = new Map(), again = new Map(), status = {at: 0, why: '', code: 0, left: 0, step: null};
    let scanned = false, sentHead = null, sentMark = '', index = null, askedAt = 0, checkedAt = 0, hurry = false;
    const working = () => { if (!active()) throw new Halt('stopped'); if (!on()) throw new Halt('off'); };
    // One file the server does not give or take is left for the next run; after a few of them the run ends.
    const passOver = error => { if (!(error instanceof Halt) || !['server', 'login', 'place'].includes(error.why) || ++status.left > 3) throw error; };

    // Of what is in another place than the last time nothing is known here yet.
    function goTo() {
      if (remote && placed === place()) return;
      placed = place();
      const stopped = () => !active(), make = {
        webdav: () => webdav(Z, {stopped}), google: () => direct({google: runtime.google, now, stopped}),
        folder: () => shared({io, paths, stopped, find: async () => (await runtime.drive?.home({make: true}))?.path || null})
      };
      remote = server || make[where()]();
      index = null; sentHead = null; sentMark = ''; askedAt = checkedAt = 0; refused = {n: 0, until: 0};
      late.clear(); again.clear();
      Object.assign(status, {at: 0, why: '', code: 0});
    }
    async function readIndex() {
      if (remote.computers) { index = (await remote.computers()).filter(id => RM.COMPUTER.test(id)); return; }
      const answer = await remote.get(INDEX, {again: !!index});
      if (answer.is === 'same') return;
      const listed = answer.is === 'new' && answer.value?.v === RM.VERSION ? answer.value.computers : null;
      index = (Array.isArray(listed) ? listed : []).filter(id => RM.COMPUTER.test(String(id)));
    }
    // Every computer is in the list, whoever wrote it last and whatever became of it.
    async function writeIndex(id) {
      const all = [...new Set([id, ...index, ...heads.keys(), ...local.computers])].slice(0, COMPUTERS), lacks = list => all.some(one => !list.includes(one));
      if (lacks(index) && !remote.computers) { await remote.put(INDEX, JSON.stringify({v: RM.VERSION, computers: all})); index = all; }
      if (lacks(local.computers)) { local.computers = all; await saveLocal(); }
    }
    async function readHeads(ids) {
      for (const id of ids) {
        working();
        const answer = await remote.get(headName(id), {again: heads.has(id)}), head = answer.is === 'new' ? RM.head(answer.value, id) : null, last = heads.get(id);
        if (answer.is === 'late') { status.left++; continue; }
        // An earlier file than the one known here says nothing new: the folder was put back to another day, or an old copy was given.
        if (head && last && head.n < last.n && last.starts.includes(head.starts.at(-1))) continue;
        if (head) { meet(head); await writeLocal(headName(id), answer.text); }
        // What a computer has read counts as long as one knows it. Its AI files went from the server with this one.
        else if (answer.is === 'none' && heads.has(id)) meet({...heads.get(id), ai: {}});
      }
    }
    const papersKept = id => Object.keys(local.have).filter(name => name.startsWith(`zotelier-${id}-`)).map(name => name.slice(`zotelier-${id}-`.length, -5));
    // What the server had of a computer and has no longer may be in no other file but the one to be sent from here.
    function meet(head) {
      heads.set(head.id, head);
      for (const ref of papersKept(head.id)) if (!head.ai[ref]) changed.add(ref);
    }
    // A file of this computer's that another one did not get whole is sent again, an hour later at the soonest.
    function sendAgain(sync) {
      for (const head of heads.values()) for (const [name, tag] of Object.entries(head.lacks)) {
        const ref = name.startsWith(`zotelier-${sync.id}-`) ? name.slice(`zotelier-${sync.id}-`.length, -5) : '';
        if (!ref || local.sent[ref] !== tag || again.get(name) > now()) continue;
        again.set(name, now() + HOUR); delete local.sent[ref]; changed.add(ref);
      }
    }

    const join = () => ({id: drawn(12), born: Math.max(now(), ...[...heads.values()].map(head => head.born + 1)), n: 0, starts: [], compared: {}, inherited: {}, claims: {}, kept: {}, groups: {}});
    // What makes a head another one. Its number and its marks go with it and are no reason to send it, but for the last mark's sake (sendHead).
    const bare = ({v, id, born, compared, rows, ai, lacks, figures}) => ({v, id, born, compared, rows, ai, lacks, figures});
    /* This computer's own file is read before it is written. What the server has is what that file says, not what was
       sent: of a run that was cut short, or a server that was emptied, the rest is sent again. */
    async function checkOwn(sync) {
      const answer = await remote.get(headName(sync.id), {again: !!sentHead}), was = answer.is === 'new' ? RM.head(answer.value, sync.id) : null;
      if (answer.is === 'same') return sync;
      // What stands there under this computer's name is never written over unseen.
      if (answer.is === 'late') throw new Halt('place');
      sentHead = was ? bare(was) : null; sentMark = was ? was.starts.at(-1) : ''; figures = was ? was.figures : '';
      // Sent after a start that this store does not know of, or after all that this store knows to have been sent.
      if (was && (was.n > sync.n || !sync.starts.some(one => one.id === was.starts.at(-1)))) return rename(sync, was, answer.text);
      if (!was && answer.is !== 'none') return sync;
      const listed = was ? was.ai : {};
      for (const ref of new Set([...Object.keys(local.sent), ...Object.keys(listed), ...papersKept(sync.id)])) if (!listed[ref] || listed[ref] !== local.sent[ref]) changed.add(ref);
      local.sent = {...listed};
      return sync;
    }
    /* Another store goes by the same name (the data folder was copied), or this one came back from an earlier day. What
       stands under the name stays there, as another computer's, and this one goes on under a name of its own. */
    async function rename(sync, was, text) {
      const old = sync.id, {starts, kept, groups, compared, inherited, claims} = sync;
      meet(was);
      // Before the store has another name: from then on what is kept under the old one is another computer's.
      await writeLocal(headName(old), text); working();
      runtime.cache.sync = {...join(), starts, kept, groups, compared: {...compared, [old]: was.starts.at(-1)}, inherited, claims: {...claims, [old]: past(was.starts) || handOn({...atStart})}};
      sentHead = null; figures = '';
      await saveStore();
      local.sent = {}; local.seen = {}; scanned = false;
      await saveLocal();
      return ledger();
    }
    async function saveStore() {
      runtime.dirty = true;
      try { await runtime.flush(); } catch (_) { throw new Halt('disk'); }
      working();
    }
    /* What this computer has read (`own`, or what the server was told last), and the tags of its AI files. The store is
       saved first, with this start's mark and the file's number: the server never has reading that the store has lost, and
       this computer knows the file for its own whatever happens. */
    async function sendHead(sync, own = null) {
      const lacks = Object.fromEntries([...late].filter(([, one]) => one.n > 1).map(([name, one]) => [name, one.tag])), ai = {...local.sent};
      if (!own && sentHead && figures === sentHead.figures && RM.alike(ai, sentHead.ai) && RM.alike(lacks, sentHead.lacks)) return;
      const rows = RM.contribution(own || ownRows(sync), RM.taken(sync, [...heads.values()], home), home), head = bare({v: RM.VERSION, id: sync.id, born: sync.born, compared: {...sync.compared}, rows, ai, lacks, figures});
      // By the last mark in it this computer knows the file for its own: a later one is sent long before that one is dropped here.
      const marks = sync.starts.map(one => one.id);
      if (RM.alike(head, sentHead) && marks.indexOf(sentMark) >= marks.length - RM.MARKS / 2) return;
      const {v, id, born, ...rest} = head, file = JSON.stringify({v, id, born, n: ++sync.n, starts: marks, at: new Date(now()).toISOString(), ...rest});
      await saveStore();
      await remote.put(headName(id), file);
      sentHead = head; sentMark = marks.at(-1);
      await writeLocal(headName(id), file);
    }

    /* The AI files of the other computers that are not here as their heads name them, those of an open paper first, and this
       one's own if its copy here is gone. One that does not come, or comes as another than was named, is asked for less and
       less often. */
    async function readPapers(mine) {
      const list = [], arrived = new Set();
      const want = (id, ref, tag) => {
        const name = paperName(id, ref), before = late.get(name);
        if (local.have[name] !== tag && libraryOf(ref) && !(before?.tag === tag && before.until > now())) list.push({id, ref, tag, name});
      };
      for (const [id, head] of heads) for (const [ref, tag] of Object.entries(head.ai)) want(id, ref, tag);
      for (const [ref, tag] of Object.entries(local.sent)) if (!local.have[paperName(mine.id, ref)]) want(mine.id, ref, tag);
      const of = list.length;
      async function next() {
        while (list.length) {
          working();
          const [{id, ref, tag, name}] = list.splice(Math.max(0, list.findIndex(one => wanted.has(one.ref))), 1);
          status.step = {reading: of - list.length, of};
          let answer;
          try { answer = await remote.get(name); } catch (error) { passOver(error); continue; }
          const paper = answer.is === 'new' ? RM.readPaper(answer.value, id, ref) : null, before = late.get(name);
          if (paper?.t === tag) late.delete(name);
          else if (id === mine.id) { delete local.sent[ref]; changed.add(ref); }
          else { const n = before?.tag === tag ? before.n + 1 : 1; late.set(name, {tag, n, until: now() + Math.min(12 * HOUR, EVERY * 2 ** n)}); }
          if (!paper || paper.t === local.have[name]) continue;
          await writeLocal(name, answer.text);
          local.have[name] = paper.t; arrived.add(ref);
          if (arrived.size % 20 === 0) await saveLocal();
          // A paper that is open has it at once; the others have it when they are opened.
          if (wanted.has(ref)) tell([ref]);
        }
      }
      const ended = await Promise.allSettled([next(), next(), next()]), failed = ended.find(one => one.status === 'rejected');
      // Theirs says now what this computer need not, and the other way round.
      for (const ref of arrived) changed.add(ref);
      if (arrived.size) { tell(arrived); await saveLocal(); }
      if (failed) throw failed.reason;
    }
    // What the computers have of one PDF, from the files kept here. While this is off, what this one sent last.
    async function papersOf(ref) {
      const id = ledger()?.id, others = [];
      const read = async one => local.have[paperName(one, ref)] ? RM.readPaper(await readLocal(paperName(one, ref)), one, ref) : null;
      if (active() && on()) for (const other of [...heads.keys()]) { const paper = await read(other); if (paper) others.push(paper); }
      return {others, mine: id ? await read(id) : null};
    }
    /* A computer that has been one of several goes on giving versions to what the reader keeps while this is off: what is
       deleted meanwhile has its mark when it is turned on again. */
    const versions = () => stopped || quiet ? null : ledger();
    const who = sync => ({me: sync.id, by: sync.starts.at(-1)?.id, now: now()});
    function stamp(data, last = null) { const sync = isObject(data) ? versions() : null; if (sync) { nameNote(data); RM.stamp(data, {...who(sync), last}); } }
    // {size: bytes of the PDF, x: how its text was read}, out of the reader's fingerprint "bytes:time|reading".
    function pdfOf(data) { const found = /^(\d+):[^|]*\|(.*)$/.exec(String(data?.fp || '')); return found ? {size: Number(found[1]), x: found[2]} : {size: 0, x: ''}; }
    // A note kept in Zotero has its key beside its number, which another computer has no use for.
    function nameNote(data) { const note = data?.note, key = note?.noteID && !note.noteKey ? keyOf(note.noteID) : null; if (key) note.noteKey = key; }

    const signature = async file => { const {lastModified = 0, size = 0} = await io().stat(file); return lastModified + ':' + size; };
    /* After a start all of the reader's files are looked through once for those that changed since they were last looked
       at; from then on the reader says which it has saved. */
    async function scan() {
      if (!await io().exists(reader())) return;
      const turn = turns();
      for (const path of await io().getChildren(reader())) {
        await turn();
        const [, name, library, key] = /(?:^|[\\/])((\d+)-([A-Za-z0-9]+))\.state\.json$/.exec(path) || [], ref = name && isKnown(Number(library), key) ? refOfName(name) : null;
        if (ref && local.seen[name] !== await signature(path).catch(() => '')) changed.add(ref);
      }
    }
    async function sendPapers(sync) {
      if (!scanned) { await scan(); scanned = true; }
      const refs = [...changed], turn = turns();
      let n = 0, sent = 0;
      try {
        for (const ref of refs) {
          working(); await turn();
          status.step = {sending: ++n, of: refs.length};
          // What the reader saves from here on is looked at the next time, and so is this one if it cannot be sent.
          changed.delete(ref);
          try { if (!await sendPaper(sync, ref)) continue; } catch (error) { changed.add(ref); passOver(error); continue; }
          // A long first sending is of use to the others before it is over.
          if (++sent % 25 === 0) { await saveLocal(); await sendHead(sync); }
        }
      } finally { if (n) await saveLocal(); }
    }
    async function sendPaper(sync, ref) {
      const name = nameOfRef(ref), file = name && paths().join(reader(), name + '.state.json');
      let data = null, sign = '';
      try { if (file && await io().exists(file)) { sign = await signature(file); data = JSON.parse(await io().readUTF8(file)); } } catch (error) { log(error); return false; }
      if (data && data.v !== 1) return false;
      const {others, mine} = await papersOf(ref), there = others.filter(other => heads.get(other.id)?.ai[ref] === other.t);
      if (data) stamp(data, mine);
      const {size, x} = data ? pdfOf(data) : mine || {size: 0, x: ''}, all = RM.publish(data, {mine, others: there, size, x}), own = paperName(sync.id, ref);
      let paper = RM.paper(all, sync.id, ref), text = JSON.stringify(paper);
      // Too long for one file, it goes without the translations: those can be made again.
      if (text.length > MOST / 3) { paper = RM.paper({...all, e: Object.fromEntries(Object.entries(all.e).filter(([id]) => !id.startsWith('tr:')))}, sync.id, ref); text = JSON.stringify(paper); }
      const empty = !mine && !Object.keys(paper.e).length && !Object.keys(paper.d).length, send = !empty && local.sent[ref] !== paper.t && text.length <= MOST / 3;
      if (send) {
        await remote.put(own, text);
        await writeLocal(own, text);
        local.sent[ref] = local.have[own] = paper.t;
      }
      if (sign) local.seen[name] = sign;
      return send;
    }

    async function sync() {
      await remember();
      if (where() === 'google') await runtime.google.remember();
      working();
      learnNames();
      goTo();
      await remote.connect(); working();
      await readIndex();
      let mine = ledger();
      await readHeads([...new Set([...index, ...local.computers])].filter(id => id !== mine?.id).slice(0, COMPUTERS)); working();
      askedAt = now();
      if (mine) mine = await checkOwn(mine);
      else {
        runtime.cache.sync = join(); mine = ledger(); mark(mine);
        // Before anything goes out: from here on what is deleted in a paper that is open leaves its mark.
        try { await runtime.readerAssist?.recordsBegun?.(); } catch (error) { log(error); }
        working();
      }
      sendAgain(mine);
      const own = await reckon(); working();
      await sendHead(mine, own);
      await writeIndex(mine.id);
      await readPapers(mine);
      await sendPapers(mine);
      await sendHead(mine);
      await sendFigures(mine);
      await sendHead(mine);
    }
    // The papers of these PDFs that are open take in what came; null for all that are open.
    const tell = refs => { try { runtime.readerAssist?.recordsArrived?.(refs && [...refs].map(nameOfRef).filter(Boolean)); } catch (error) { log(error); } };

    /* One at a time; whoever asks while one is under way waits for it. Resolves to true when everything went. */
    function run() {
      if (running) return running;
      if (!active() || !on()) return Promise.resolve(false);
      cancelTimer();
      running = (async () => {
        let wait = EVERY;
        status.left = 0; hurry = false;
        try { await sync(); status.at = checkedAt = now(); status.why = ''; status.code = 0; tries = 0; if (hurry) wait = MINUTE; }
        catch (error) {
          const why = error instanceof Halt ? error.why : 'error';
          if (why === 'stopped' || why === 'off') return false;
          log(error); status.why = why; status.code = error.status || 0; tries++;
          // A server that refuses is asked less and less often, once an hour at the least; one that is out of reach, or a folder that is not there, as before.
          if (!['offline', 'folder', 'place'].includes(why) && !(why === 'server' && !status.code)) wait = Math.min(HOUR, EVERY * 2 ** (tries - 1));
          return false;
        } finally { running = null; status.step = null; if (tries) readAt = 0; plan(wait); }
        return !status.left;
      })();
      return running;
    }

    /* ---- when ----
       The next run is the soonest of those asked for (`set`), or comes when reading has paused: twenty seconds after the last
       of it (`readAt`), and two minutes after the last run at the soonest. */
    const clock = () => runtime.clock || Z.getMainWindow?.();
    let set = Infinity, readAt = 0;
    function stopTimer() { if (timer !== null) try { clock()?.clearTimeout(timer); } catch (_) {} timer = null; }
    function cancelTimer() { stopTimer(); set = Infinity; readAt = 0; }
    function wind() {
      const at = Math.min(set, readAt ? Math.max(readAt + 20000, checkedAt + 2 * MINUTE) : Infinity), host = clock();
      if (!active() || !on() || running || at === Infinity || timer !== null && due === at || typeof host?.setTimeout !== 'function') return;
      stopTimer();
      due = at;
      timer = host.setTimeout(() => { timer = null; run(); }, Math.max(0, at - now()));
      if (typeof timer?.unref === 'function') timer.unref();
    }
    // A run `wait` from now, or sooner if one is set for sooner.
    function plan(wait) { if (!running) { set = Math.min(set, now() + wait); wind(); } }
    // What is known from the last time is there at once; the server is asked when Zotero has settled.
    function begin(wait) {
      const mine = ledger();
      started = true; tries = 0; scanned = false; refused = {n: 0, until: 0};
      if (mine) mark(mine);
      remember().then(() => active() && reckon()).then(() => active() && tell(null)).catch(log);
      plan(wait);
    }
    function end() { started = false; cancelTimer(); try { remote?.cancel?.(); } catch (_) {} }
    // The computers meet somewhere else now: what is under way ends, and the first run there follows.
    async function move() {
      // Nothing that is said of the place before holds for this one.
      const clear = () => Object.assign(status, {at: 0, why: '', code: 0, left: 0});
      end(); clear();
      await running;
      clear();
      if (on() && !started && !stopped) begin(1000);
    }

    return {
      // A computer that was one of several goes on leaving its marks while this is off: its folder may be copied then, too.
      start() {
        if (started || stopped || quiet) return;
        const mine = on() ? null : ledger();
        if (on()) begin(25000); else if (mine) mark(mine);
      },
      // A setting was changed. Turned off, the figures are this computer's own again, and nothing is sent or asked any more.
      apply() {
        if (stopped || quiet) return;
        if (started && on()) {
          // What was wrong with the login to Google may be right now.
          if (remote && placed !== place()) move().catch(log); else if (status.why === 'google') { tries = 0; plan(1000); }
          return;
        }
        if (started === on()) return;
        if (on()) begin(1000); else { end(); status.why = ''; reckon().catch(log); }
      },
      // Before the store is saved for the last time. A run under way ends at its next step; one that waits for Zotero's own
      // login, which nobody can call off, is not waited for, and does nothing when it goes on.
      async stop() {
        stopped = true; end();
        const host = clock();
        await Promise.race([running, new Promise(done => { if (typeof host?.setTimeout === 'function') host.setTimeout(done, 1500)?.unref?.(); else done(); })]);
        const mine = atStart && ledger();
        if (!mine) return;
        const own = ownRows(mine), same = (a, b) => a?.s === b?.s && a?.l === b?.l;
        mine.starts.at(-1).was = Object.fromEntries([...new Set([...Object.keys(atStart), ...Object.keys(own)])].filter(ref => !same(atStart[ref], own[ref])).map(ref => [ref, atStart[ref] || 0]));
        // Of the oldest starts only the marks are kept where all of it would weigh on the store.
        let size = 0;
        for (const one of [...mine.starts].reverse()) if ((size += JSON.stringify(one.was || 0).length) > PAST) delete one.was;
        runtime.dirty = true;
      },
      run() { tries = 0; pressed = true; refused = {n: 0, until: 0}; return run(); },
      // Whether this computer is one of several now.
      together: () => started && !stopped,
      // Papers were put together or taken apart here (`items`), or reading was taken in from the older plugin.
      reckon(...items) { for (const item of items) note(item); return active() && on() ? reckon().catch(log) : Promise.resolve(); },

      /* -- reading time -- */
      /* What the other computers add to a paper, or null: {s: seconds, l: when last, f: {PDF's key: {p: {page from 0: seconds},
         n: pages, i: the page last on, l: when last}}}. */
      row: item => started && item ? besides[item.libraryID + ':' + item.key] || null : null,
      // All of them, {libraryID:key: row}.
      rows: () => started ? besides : {},
      // Something of a paper was read here: it goes up when the reader has paused, and with the next run while reading goes on.
      read(item) { note(item); if (active() && !tries) { readAt = now(); wind(); } },
      // runtime.js, pruneDeletedItems.
      rest,

      /* -- AI records: reader-assist.js calls these with the name of a PDF's file and what it holds -- */
      // Just before the file is written: each thing in it that is new or changed gets its version.
      stamp(data) { stamp(data); },
      // What is in it no longer because the PDF is another file now was not deleted.
      forget(data) { if (versions() && isObject(data)) RM.forget(data); },
      // The file was written: it goes up when the reader has left it alone for a while.
      wrote(name) {
        const ref = active() && on() ? refOfName(name) : null;
        if (!ref) return;
        changed.add(ref);
        if (running) hurry = true; else if (!tries) plan(45000);
      },
      /* What the computers have of the PDF, out of the files kept here, or null on a computer that is none of several. From
         then on nothing is waited for:
           stamp(data)         as above, with what this computer sent of it last
           takeIn(data, hold)  all of it goes into `data`, but for what `hold(name)` is true for (record-merge.js); while
                               this is off only the versions are kept up */
      async papers(name) {
        const ref = active() && on() || versions() ? refOfName(name) : null;
        if (!ref) return null;
        await remember();
        const {others, mine} = await papersOf(ref);
        return {
          stamp(data) { stamp(data, mine); },
          takeIn(data, hold) {
            const sync = active() && on() ? versions() : null;
            if (!sync) { stamp(data, mine); return {changed: false, drawn: new Set()}; }
            nameNote(data);
            return RM.takeIn(data, mine ? [...others, mine] : others, {...who(sync), ...pdfOf(data), hold});
          }
        };
      },
      // A paper was opened: what the others have made of it since is asked for now.
      opened(name) { const ref = active() && on() ? refOfName(name) : null; if (!ref) return; wanted.set(ref, now()); if (now() - checkedAt > MINUTE && !tries) plan(0); },
      closed(name) { const ref = refOfName(name); if (ref) wanted.delete(ref); },
      /* Whether all that the others have of an open PDF is here, or cannot be had now. Before that the reader makes nothing by
         itself that may be there already. */
      complete(name) {
        const ref = active() && on() ? refOfName(name) : null;
        if (!ref || tries) return true;
        return askedAt > (wanted.get(ref) || 0) - MINUTE && ![...heads].some(([id, {ai}]) => ai[ref] && local.have[paperName(id, ref)] !== ai[ref] && !late.has(paperName(id, ref)));
      },

      /* For the settings: {on, where: 'webdav', 'folder' or 'google', working, step, at: when all was last in step, why and code:
         what stopped the last run, left: files that did not go, others: {n: how many other computers' figures are here, at: when
         the last of them came up}}. */
      status: () => ({on: on(), where: where(), working: !!running, step: status.step, at: status.at, why: status.why, code: status.code, left: status.left,
        others: {n: heads.size, at: [...heads.values()].map(head => head.at).sort().pop() || ''}})
    };
  }

  const api = Object.freeze({create, webdav, shared, direct, Halt, FOLDER, INDEX, RECORDS, headName, paperName, figuresName});
  root.CustomStyleRecordSync = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
