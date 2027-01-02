/* The reader's Google Drive, reached over the network and without Google's app on this computer (the settings' 동기화:
   구글 드라이브에 바로 연결): signing in, and the files the plugin keeps there.

   The reader registers an app of their own with Google, which the settings show how to do, and enters what Google calls it
   (googleClientId, googleClientSecret). So nobody else's app, server or account stands between them and their Drive. The one
   permission that is asked for (drive.file) covers the files this app has made and no others: computers that are to see the
   same files sign in with the same app.

   Signing in is done in the reader's own browser. Google sends it back to an address of this computer (127.0.0.1), where the
   plugin listens until then and no longer. The key that Google gives for going on without asking again is kept where Zotero
   keeps its passwords. Neither that key nor what a request holds is ever logged. (Zotero logs the addresses of requests, and
   the one that a large file goes to is good for that one file until it is there.)

   In the Drive there is a folder Zotelier with the PDFs, and in it zotelier-records with the records of the computers. The
   reader may rename and move all of it: what a file is stands in its properties, not in its name or its place. Nothing is
   deleted there. */
(function (root) {
  'use strict';
  const {sizeText} = root.CustomStyleDriveFolder || require('./drive-folder.js');
  const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth', TOKEN = 'https://oauth2.googleapis.com/token';
  const API = 'https://www.googleapis.com/drive/v3/', UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const MAY = 'https://www.googleapis.com/auth/drive.file', FOLDER = 'application/vnd.google-apps.folder';
  const MARK = 'zotelier', NAMES = {home: 'Zotelier', records: 'zotelier-records'};
  // Up to SMALL bytes a file goes up in one request (Google takes some more that way), and longer ones from the disk.
  const MINUTE = 60000, PATIENCE = 10 * MINUTE, SMALL = 4 * 2 ** 20;
  const FIELDS = 'id,name,md5Checksum,size,modifiedTime,createdTime,properties', JSON_TYPE = 'application/json; charset=UTF-8';
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  // What ends a connection until the reader does something about it.
  const ENDS = ['login', 'client', 'denied'];

  // Why Google did not do what it was asked, by a word the settings have a sentence for. Never an address, or what was sent.
  class Refused extends Error {
    constructor(why, status = 0) { super('google drive: ' + why + (status ? ' ' + status : '')); this.why = why; this.status = status; }
  }
  // An error that says to the reader what to do, in their language already.
  class Told extends Error {}

  const utf8 = text => new TextEncoder().encode(text);
  const query = values => Object.entries(values).map(([name, value]) => encodeURIComponent(name) + '=' + encodeURIComponent(value)).join('&');
  const quoted = text => "'" + String(text).replace(/[\\']/g, '\\$&') + "'";
  function joined(...parts) {
    const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) { all.set(part, at); at += part.length; }
    return all;
  }
  function base64url(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const three = bytes[i] << 16 | (bytes[i + 1] || 0) << 8 | (bytes[i + 2] || 0);
      text += [18, 12, 6, 0].slice(0, bytes.length - i + 1).map(by => LETTERS[three >> by & 63]).join('');
    }
    return text;
  }
  // The values after the ? of an address, or null where they are none.
  function asked(path) {
    try { return Object.fromEntries((path.split('?')[1] || '').split('&').map(part => part.split('=').map(text => decodeURIComponent(text.replace(/\+/g, ' '))))); } catch (_) { return null; }
  }
  // Google's number of the project that an app is in, as its Client ID begins with. '' for what is no Client ID.
  const project = id => /^(\d+)(?:-\w+)?\.apps\.googleusercontent\.com$/i.exec(String(id || '').trim())?.[1] || '';
  // Google's page that makes an app for its owner alone, in one step; the one that turns the Drive API on; and the longer way.
  const PAGES = {
    app: () => 'https://console.cloud.google.com/auth/overview/personal?clientType=desktop',
    api: id => 'https://console.cloud.google.com/apis/library/drive.googleapis.com' + (project(id) ? '?project=' + project(id) : ''),
    more: (id, korean) => 'https://github.com/git-jiwon/zotero-plugins/blob/main/zotero-style-custom/docs/google-drive.md' + (korean ? '#' + encodeURIComponent('한국어') : '')
  };

  /* ---- Zotero's own ---- */
  const C = () => root.Components || globalThis.Components, services = () => typeof Services !== 'undefined' ? Services : null;
  const made = (name, what) => C().classes[name].createInstance(C().interfaces[what]);
  async function sha256(bytes) {
    if (!C()?.classes) return new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes));
    const hash = made('@mozilla.org/security/hash;1', 'nsICryptoHash');
    hash.init(hash.SHA256); hash.update(bytes, bytes.length);
    return Uint8Array.from(hash.finish(false), letter => letter.charCodeAt(0));
  }

  /* Where Zotero keeps its passwords: {get() → {client, token, who} or null, set(one or null)}. From Zotero 10 on a key of the
     system's locks what is put there. Where that key cannot be had it is kept as in Zotero 9, and locked when it is next read. */
  function vault(Z) {
    const AT = {origin: 'chrome://style-custom', httpRealm: 'Zotelier Google Drive'};
    async function get() {
      const [one] = await services().logins.searchLoginsAsync({...AT});
      if (!one) return null;
      const locked = !!Z.OSKeyStore?.isEncrypted?.(one.password), {token, who} = JSON.parse(locked ? await Z.OSKeyStore.decrypt(one.password) : one.password) || {};
      if (!token) return null;
      const saved = {client: one.username, token: String(token), who: String(who || '')};
      if (!locked && Z.OSKeyStore?.available) try { await set(saved); } catch (_) {}
      return saved;
    }
    async function set(saved) {
      const {logins} = services(), all = await logins.searchLoginsAsync({...AT}), old = saved && all.shift();
      for (const one of all) if (logins.removeLoginAsync) await logins.removeLoginAsync(one); else logins.removeLogin(one);
      if (!saved) return;
      let text = JSON.stringify({token: saved.token, who: saved.who});
      try { if (Z.OSKeyStore?.available) text = await Z.OSKeyStore.encrypt(text); } catch (_) {}
      const login = made('@mozilla.org/login-manager/loginInfo;1', 'nsILoginInfo');
      login.init(AT.origin, null, AT.httpRealm, saved.client, text, '', '');
      // The one before stays until this one is in its place.
      if (!old) await logins.addLoginAsync(login); else if (logins.modifyLoginAsync) await logins.modifyLoginAsync(old, login); else logins.modifyLogin(old, login);
    }
    return {get, set};
  }

  /* An address of this computer for the browser to come back to, {port, close()}: any free port, and for nobody but this
     computer. `answer(path)` gives {status, html}, or a promise of it. */
  function listen(answer) {
    const Ci = C().interfaces, socket = made('@mozilla.org/network/server-socket;1', 'nsIServerSocket'), silent = new Set();
    function serve(line) {
      const input = line.openInputStream(0, 0, 0), output = line.openOutputStream(Ci.nsITransport.OPEN_BLOCKING, 0, 0), stream = input.QueryInterface(Ci.nsIAsyncInputStream);
      const reader = made('@mozilla.org/scriptableinputstream;1', 'nsIScriptableInputStream'), writer = made('@mozilla.org/binaryoutputstream;1', 'nsIBinaryOutputStream');
      const end = () => { silent.delete(end); for (const one of [output, input]) try { one.close(); } catch (_) {} };
      let text = '';
      silent.add(end);
      reader.init(input); writer.setOutputStream(output);
      const wait = () => stream.asyncWait({
        onInputStreamReady() {
          try { text += reader.read(input.available()); } catch (_) { end(); return; }
          // One that has begun to ask gets its answer, though the door closes meanwhile.
          silent.delete(end);
          if (!text.includes('\r\n\r\n') && text.length < 32768) { wait(); return; }
          const [, path] = /^GET (\S+) HTTP\//.exec(text) || [];
          Promise.resolve(path ? answer(path) : null).then(said => {
            const {status = 400, html = ''} = said || {}, body = utf8(html);
            writer.writeByteArray([...utf8(`HTTP/1.1 ${status} ${status === 200 ? 'OK' : 'Error'}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${body.length}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n`), ...body]);
          }).catch(() => {}).then(end);
        }
      }, 0, 0, services().tm.mainThread);
      wait();
    }
    socket.init(-1, true, -1);
    socket.asyncListen({onSocketAccepted(_, line) { try { serve(line); } catch (_) {} }, onStopListening() {}});
    return {port: socket.port, close() { try { socket.close(); } catch (_) {} for (const end of [...silent]) end(); }};
  }

  const escaped = text => String(text).replace(/[&<>"]/g, letter => '&#' + letter.charCodeAt(0) + ';');
  // What the browser shows at the end.
  const page = (lang, title, text) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Zotelier</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f5f7;color:#1c1e21;font:16px/1.65 system-ui,sans-serif}
main{margin:24px;padding:32px 40px;max-width:30em;background:#fff;border-radius:16px;box-shadow:0 1px 4px rgba(0,0,0,.1)}
h1{margin:0 0 8px;font-size:20px}p{margin:0}</style></head><body><main><h1>${escaped(title)}</h1><p>${escaped(text)}</p></main></body></html>`;

  function create({Zotero: Z, runtime, now = () => Date.now()}) {
    const say = (text, ...values) => runtime.i18n.format(text, values);
    const setting = key => { try { return String(runtime.getSetting(key) || '').trim(); } catch (_) { return ''; } };
    const clock = () => runtime.clock || Z.getMainWindow?.();
    const rest = ms => typeof Z.Promise?.delay === 'function' ? Z.Promise.delay(ms) : new Promise(done => clock().setTimeout(done, ms));
    const log = error => { try { Z.debug?.('Zotelier: ' + (error instanceof Refused ? error.message : 'google drive: ' + (error?.name || 'error'))); } catch (_) {} };
    // While the plugin checks itself nobody is signed in and nothing is asked.
    const quiet = (() => { try { return !!Z.Prefs?.get?.('extensions.style-custom.selfCheck', true); } catch (_) { return false; } })();
    const safe = runtime.vault || vault(Z), door = runtime.listen || listen;
    let stopped = false;
    function drawn(length) {
      const bytes = new Uint8Array(length);
      (root.crypto?.getRandomValues ? root.crypto : Z.getMainWindow().crypto).getRandomValues(bytes);
      return [...bytes].map(byte => LETTERS[byte & 63]).join('');
    }

    /* ---- requests ----
       One request, whatever is answered. Zotero logs its address, and nothing of what it holds. `size` is what goes up or comes
       down, which may take its time; `blob` leaves a large answer on the disk. `open` is whose request it is: what ends those
       under way, and `ended()` when there are to be no more. */
    async function send(method, url, {headers = {}, body = null, size = 0, blob = false, progress = null, open = null} = {}) {
      if (stopped || open?.ended?.()) throw new Refused('stopped');
      let cancel = null, stop = null;
      const ended = new Promise((_, reject) => { stop = () => { reject(new Refused('stopped')); try { cancel?.(); } catch (_) {} }; });
      ended.catch(() => {});
      open?.add(stop);
      try {
        const answer = await Promise.race([ended, Z.HTTP.request(method, url, {
          headers, ...(body === null ? {} : {body}), responseType: blob ? 'blob' : 'arraybuffer', successCodes: false, errorDelayMax: 0, logBodyLength: 0, noCache: true, anon: true,
          timeout: Math.round(MINUTE + size / 10), cancellerReceiver: one => { cancel = one; },
          requestObserver: request => { if (progress) request.addEventListener?.('progress', event => progress(event.loaded)); }
        })]);
        // Nothing came back: the network, or Google, is away.
        if (!answer.status) throw new Refused('server');
        return answer;
      } catch (error) {
        if (error instanceof Refused) throw error;
        throw new Refused(Z.HTTP.BrowserOfflineException && error instanceof Z.HTTP.BrowserOfflineException ? 'offline' : 'server');
      } finally { open?.delete(stop); }
    }
    const fine = answer => answer.status >= 200 && answer.status < 300;
    async function said({response}) { try { return JSON.parse(typeof response?.text === 'function' ? await response.text() : new TextDecoder('utf-8').decode(new Uint8Array(response))); } catch (_) { return null; } }
    async function refusal(answer) {
      const {status} = answer, error = (await said(answer))?.error, words = [...(error?.errors || []), ...(error?.details || [])].map(one => one?.reason), is = (...some) => some.some(word => words.includes(word));
      return new Refused(
        is('accessNotConfigured', 'SERVICE_DISABLED') ? 'api' : is('storageQuotaExceeded') ? 'full' :
        status === 429 || is('rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded') ? 'busy' :
        is('insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'domainPolicy') ? 'denied' :
        status === 401 ? 'login' : status === 404 ? 'gone' : 'server', status);
    }

    /* ---- who is signed in ----
       `saved`: {client, token: the key to go on with, who: the account}, or null, and `lost` when it could not be read. `access`
       is the short key for requests; `trouble` is what the last request ended with, and `space` what was last known of the room
       in the Drive. `round` goes up with each one who signs in or out: what was asked for before that is nobody's then. */
    const own = new Set(), folders = new Map();
    let saved = null, known = null, lost = 0, round = 0, access = null, asking = null, trouble = null, space = null, looked = 0;
    // A login that could not be read is looked for again some minutes later, when somebody wants it.
    function remember() {
      if (lost && now() - lost > PATIENCE) { lost = now(); known = null; }
      return known ||= (quiet ? Promise.resolve(null) : Promise.resolve().then(() => safe.get())).then(one => {
        const late = lost;
        saved ||= one; lost = 0;
        if (late && saved) runtime.googleChanged?.();
      }, error => { lost = now(); log(error); });
    }
    // One after the other, so that what was wanted last is what is kept.
    let writing = Promise.resolve();
    async function keep(one) {
      if (one?.token !== saved?.token || one?.who !== saved?.who) { space = null; looked = 0; folders.clear(); }
      if (one?.token !== saved?.token) access = asking = null;
      saved = one; lost = 0;
      const done = writing.then(() => safe.set(one));
      writing = done.catch(() => {});
      await done;
    }
    // Somebody signs in, or out (null). What cannot be kept, or taken away, leaves it as it was.
    async function change(one) {
      const before = saved, turn = ++round;
      try { await keep(one); } catch (error) {
        log(error);
        if (turn === round) { saved = before; access = asking = null; }
        throw new Told(say('Zotero의 비밀번호 저장소에 쓰지 못했습니다. Zotero를 다시 시작한 뒤 다시 해 보세요.'));
      }
    }
    const mine = () => !!saved && saved.client === setting('googleClientId');

    async function token(fields) {
      const answer = await send('POST', TOKEN, {open: own, body: query(fields), headers: {'Content-Type': 'application/x-www-form-urlencoded'}}), value = await said(answer);
      if (fine(answer) && value?.access_token) return value;
      const error = String(value?.error || ''), more = String(value?.error_description || '');
      throw new Refused(error === 'invalid_grant' ? 'login' : ['invalid_client', 'unauthorized_client', 'deleted_client', 'disabled_client'].includes(error) || /client_secret/.test(more) ? 'client' : /policy|access_denied/.test(error) ? 'denied' : 'server', fine(answer) ? 0 : answer.status);
    }
    const take = value => { access = {token: String(value.access_token), until: now() + (Number(value.expires_in) || 3600) * 1000}; return access.token; };
    async function renew() {
      await remember();
      if (!mine()) throw new Refused('off');
      const held = saved, secret = setting('googleClientSecret'), same = () => mine() && saved.token === held.token && setting('googleClientSecret') === secret;
      let value = null;
      try { value = await token({client_id: held.client, client_secret: secret, refresh_token: held.token, grant_type: 'refresh_token'}); } catch (error) { if (same()) throw error; }
      // Somebody has signed in meanwhile, or the app was entered anew: it is asked for with what counts now.
      if (!same()) return renew();
      if (value.refresh_token && value.refresh_token !== held.token) await keep({...saved, token: String(value.refresh_token)}).catch(log);
      return take(value);
    }
    // One request for all who wait for it.
    function bearer() {
      if (access && access.until > now() + MINUTE && mine()) return access.token;
      if (!asking) { const one = renew().finally(() => { if (asking === one) asking = null; }); asking = one; }
      return asking;
    }
    // Google does what it is asked. Those who were told that it does not are told so.
    function well() {
      const was = trouble && mine() ? word() : 'on';
      trouble = null;
      if (was !== 'on') { outcome = ''; runtime.googleChanged?.(); }
    }

    /* A request to the Drive, signed. A key that is no longer taken is renewed once. What Google has too much of is asked
       again a little later, a few times; so is what failed on its side, unless doing it twice could make two files (`once`). */
    async function api(method, url, {once = false, raw = false, headers = {}, ...options} = {}) {
      const turn = round;
      for (let n = 0, renewed = false; ;) {
        let no, key = '';
        try {
          key = await bearer();
          const answer = await send(method, url, {...options, headers: {...headers, Authorization: 'Bearer ' + key}}), value = !fine(answer) ? null : raw ? answer : await said(answer);
          if (value) { if (turn === round) well(); return value; }
          // What is not JSON is not Google's: something in the network has answered in its place.
          no = fine(answer) ? new Refused('server') : await refusal(answer);
        } catch (error) { if (!(error instanceof Refused)) throw error; no = error; }
        if (key && no.why === 'login') {
          if (!renewed) { renewed = true; if (access?.token === key) access = null; continue; }
          // Google has given this key a moment ago, so the login is a good one, and it is something that passes.
          no = new Refused('server', no.status);
        }
        if ((no.why === 'busy' || no.why === 'server' && no.status >= 500 && !once) && n < 3) { await rest(1000 * 2 ** n++ * (1 + Math.random() / 2)); continue; }
        if (turn === round && !['gone', 'stopped', 'off'].includes(no.why)) trouble = no;
        throw no;
      }
    }

    /* ---- the Drive ----
       A file as it is given to others: {id, name, md5, size, at: when what is in it was changed, born, key: which one it is of
       its kind, past: words of the one who sent it about its versions}. All but the first six are in its properties. One of these
       holds 124 letters with its name, so that `past` goes on in others. */
    const PASTS = Array.from({length: 10}, (_, i) => 'past' + (i ? i + 1 : ''));
    const parted = past => { const words = past.split(' '); return Object.fromEntries(PASTS.map((name, i) => [name, words.slice(12 * i, 12 * i + 12).join(' ')]).filter(([, part]) => part)); };
    const fileOf = row => ({id: String(row.id), name: String(row.name || ''), md5: String(row.md5Checksum || ''), size: Number(row.size) || 0, at: Date.parse(row.modifiedTime) || 0, born: Date.parse(row.createdTime) || 0, key: String(row.properties?.key || ''), past: PASTS.map(name => row.properties?.[name]).filter(Boolean).join(' ')});
    const has = (key, value) => ` and properties has { key=${quoted(key)} and value=${quoted(value)} }`;
    /* All of a kind, or those with this `key`. With `latest` they come from the latest one on, and no more of them are asked
       for when a page has none for which `latest(file)` is true. */
    async function list(what, {key = '', latest = null} = {}, open = own) {
      const all = [], order = latest ? {orderBy: 'recency desc', pageSize: 30} : {pageSize: 1000};
      for (let pageToken = ''; ;) {
        const answer = await api('GET', API + 'files?' + query({q: 'trashed = false' + has(MARK, what) + (key ? has('key', key) : ''), spaces: 'drive', ...order, fields: `nextPageToken,files(${FIELDS})`, ...(pageToken ? {pageToken} : {})}), {open}), files = (answer.files || []).map(fileOf);
        all.push(...files);
        if (!(pageToken = answer.nextPageToken) || latest && !files.some(latest)) return all;
      }
    }
    // Two computers can have made one each in the same moment: the older is the one for all.
    const first = files => [...files].sort((a, b) => a.born - b.born || (a.id < b.id ? -1 : 1))[0] || null;
    async function find(what) {
      const there = first(await list(what));
      if (there) return there.id;
      const parents = what === 'home' ? {} : {parents: [await folder('home')]};
      return String((await api('POST', API + 'files?fields=id', {open: own, once: true, headers: {'Content-Type': JSON_TYPE}, body: JSON.stringify({name: NAMES[what], mimeType: FOLDER, properties: {[MARK]: what}, ...parents})})).id);
    }
    // Looked for again from time to time: what is put into a folder that has gone to the bin is in the bin, too.
    function folder(what) {
      const held = folders.get(what);
      if (held && now() - held.at < PATIENCE) return held.id;
      const one = {at: now(), id: find(what)};
      one.id.catch(() => { if (folders.get(what) === one) folders.delete(what); });
      folders.set(what, one);
      return one.id;
    }
    /* A file goes up with what is to be known of it: a small one in one request, a large one in two, the second of which has
       nothing but the file. `body` is its bytes, or a file of the disk. */
    async function put(id, about, body, {type, size = body.length, open}) {
      const method = id ? 'PATCH' : 'POST', to = UPLOAD + (id ? '/' + encodeURIComponent(id) : '') + '?', once = !id;
      if (size <= SMALL) {
        const mark = drawn(32), head = `--${mark}\r\nContent-Type: ${JSON_TYPE}\r\n\r\n${JSON.stringify(about)}\r\n--${mark}\r\nContent-Type: ${type}\r\n\r\n`;
        return fileOf(await api(method, to + query({uploadType: 'multipart', fields: FIELDS}), {open, once, size, headers: {'Content-Type': 'multipart/related; boundary=' + mark}, body: joined(utf8(head), body, utf8(`\r\n--${mark}--\r\n`))}));
      }
      const begun = await api(method, to + query({uploadType: 'resumable', fields: FIELDS}), {open, raw: true, headers: {'Content-Type': JSON_TYPE, 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size)}, body: JSON.stringify(about)});
      const address = begun.getResponseHeader('Location');
      if (!address) throw new Refused('server', begun.status);
      return fileOf(await api('PUT', address, {open, once: true, size, headers: {'Content-Type': type}, body}));
    }
    /* What one who uses the Drive does with it. Each has a line of its own, so that one can end what it has under way and
       leave the others be. `ended` says when it wants nothing more. */
    function line(ended = () => false) {
      const open = Object.assign(new Set(), {ended});
      return {
        list: (what, which) => list(what, which, open),
        // A new file of the kind `what`, in the folder `within`: {name, key, past, at}.
        async add(what, {name, key = '', past = '', at = 0, within}, body, how) {
          const about = async () => ({name, parents: [await folder(within)], properties: {[MARK]: what, ...(key ? {key} : {}), ...parted(past)}, ...(at ? {modifiedTime: new Date(at).toISOString()} : {})});
          try { return await put('', await about(), body, {...how, open}); }
          // The folder was deleted since it was last seen: there is a new one then.
          catch (error) { if (error.why !== 'gone') throw error; folders.clear(); return put('', await about(), body, {...how, open}); }
        },
        // It gets the time of now from Google, by which the others find it among what is new.
        replace: (id, {name = '', past = ''} = {}, body, how) => put(id, {...(name ? {name} : {}), ...(past ? {properties: parted(past)} : {})}, body, {...how, open}),
        rename: async (id, name) => fileOf(await api('PATCH', API + 'files/' + encodeURIComponent(id) + '?' + query({fields: FIELDS}), {open, headers: {'Content-Type': JSON_TYPE}, body: JSON.stringify({name})})),
        // What is in a file: its bytes, or with `blob` a Blob.
        async read(id, {size = 0, blob = false, progress = null} = {}) {
          const {response} = await api('GET', API + 'files/' + encodeURIComponent(id) + '?alt=media', {open, raw: true, size, blob, progress});
          return blob ? response : new Uint8Array(response);
        },
        // The bytes that are free in the Drive, Infinity for an account without a limit, and that some of them were used.
        async room() { if (!space || now() - space.at > PATIENCE) await about(open); return space.free; },
        used(bytes) { if (space) space.free -= bytes; },
        cancel() { for (const stop of [...open]) stop(); open.clear(); }
      };
    }
    async function about(open = own) {
      const turn = round, {user = {}, storageQuota = {}} = await api('GET', API + 'about?' + query({fields: 'user(emailAddress),storageQuota(limit,usage)'}), {open}), limit = Number(storageQuota.limit) || 0, who = String(user.emailAddress || '');
      if (turn !== round) throw new Refused('stopped');
      if (mine() && who && who !== saved.who) { await keep({...saved, who}).catch(log); runtime.googleChanged?.(); }
      looked = now();
      space = {at: now(), free: limit ? Math.max(0, limit - (Number(storageQuota.usage) || 0)) : Infinity};
    }

    /* ---- signing in ----
       `waits`: the browser that is on its way, {door, timer, over}. `outcome`: what is to be said while nobody is signed in. */
    let waits = null, outcome = '';
    function letGo(one = waits) {
      if (!one) return;
      if (waits === one) waits = null;
      one.door?.close();
      if (one.timer) clock()?.clearTimeout?.(one.timer);
    }
    /* Opens the reader's browser at Google's page and returns: what comes of it is in the status line, and a second press
       begins anew. Nobody but the page that is opened here knows `state`, and nobody but this plugin `verifier`. */
    async function connect() {
      if (quiet || stopped) return '';
      const id = setting('googleClientId'), secret = setting('googleClientSecret'), verifier = drawn(64), state = drawn(32), turn = round, one = {door: null, timer: null, over: null};
      if (!id || !secret) throw new Told(say('Client ID와 Client Secret을 먼저 넣으세요.'));
      if (!project(id)) throw new Told(say('Client ID가 아닌 것 같습니다. 구글이 주는 ID는 .apps.googleusercontent.com으로 끝납니다.'));
      await remember();
      const challenge = base64url(await sha256(utf8(verifier)));
      // Meanwhile it may have been turned off.
      if (stopped || turn !== round) return '';
      letGo();
      outcome = '';
      let address = '';
      try {
        one.door = door(path => {
          const given = asked(path);
          if (given?.state !== state || waits !== one && !one.over) return {status: 404};
          return one.over ||= comeBack(given, {client_id: id, client_secret: secret, code_verifier: verifier, redirect_uri: address}).finally(() => letGo(one));
        });
        address = 'http://127.0.0.1:' + one.door.port;
      } catch (error) { log(error); throw new Told(say('로그인을 시작하지 못했습니다. Zotero를 다시 시작한 뒤 다시 누르세요.')); }
      waits = one;
      one.timer = clock()?.setTimeout?.(() => { if (waits !== one || one.over) return; letGo(one); outcome = say('로그인을 마치지 않아 기다리기를 멈췄습니다. 브라우저에 오류가 나왔으면 앱 종류가 ‘데스크톱 앱’인지 확인한 뒤 ‘구글에 연결하기’를 다시 누르세요.'); }, PATIENCE);
      one.timer?.unref?.();
      try { Z.launchURL(AUTH + '?' + query({client_id: id, redirect_uri: address, response_type: 'code', scope: MAY, code_challenge: challenge, code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent'})); }
      catch (error) { log(error); letGo(one); throw new Told(say('브라우저를 열지 못했습니다. 이 컴퓨터의 기본 브라우저를 확인한 뒤 다시 누르세요.')); }
      return say('브라우저에서 구글 로그인을 마치세요. Client ID를 만든 구글 계정을 고르고 허용하면 됩니다.');
    }
    // The browser has come back with what Google gave it. What it is shown says how it ended, as the status line does.
    async function comeBack({code, error: refused}, fields) {
      let title = say('구글 드라이브에 연결했습니다.'), text = say('이 창을 닫고 Zotero로 돌아가세요.'), turn = round;
      // Not if it was given up in Zotero meanwhile.
      const still = () => { if (turn !== round) throw new Refused('stopped'); };
      try {
        if (!code) throw new Told(refused === 'access_denied' ? say('구글 화면에서 허용하지 않아 연결하지 않았습니다.') : say('구글이 로그인을 마치지 않았습니다({0}). 다시 해 보세요.', refused || '?'));
        const value = await token({...fields, code, grant_type: 'authorization_code'});
        still();
        if (!value.refresh_token || value.scope && !String(value.scope).split(' ').includes(MAY)) throw new Refused('denied');
        trouble = null; turn++;
        const kept = change({client: fields.client_id, token: String(value.refresh_token), who: ''});
        take(value);
        await kept; still();
        // The account's name. Where the Drive API is not turned on yet, or Google wants none of it, this is the first to be told so.
        try { await about(); } catch (error) { if (!(error instanceof Refused)) throw error; log(error); }
        still();
        if (ENDS.includes(trouble?.why)) throw trouble;
        if (trouble?.why === 'api') { title = say('로그인은 되었습니다.'); text = sentence(trouble); }
        if (!saved?.who) runtime.googleChanged?.();
      } catch (error) {
        log(error);
        title = say('구글 드라이브에 연결하지 못했습니다.');
        text = error instanceof Told ? error.message : sentence(error);
        if (turn === round) outcome = text;
      }
      return {status: 200, html: page(runtime.i18n.isKorean() ? 'ko' : 'en', title, text)};
    }
    const sentence = ({why, status}) => say({
      login: '구글 로그인이 만료되었거나 취소되었습니다. ‘구글에 연결하기’를 다시 누르세요.',
      client: '구글이 Client ID나 Client Secret을 받지 않았습니다. 빠진 글자가 없는지 확인한 뒤 ‘구글에 연결하기’를 다시 누르세요.',
      denied: '구글이 드라이브를 쓰도록 허락하지 않았습니다. 학교나 회사 계정이면 관리자가 막아 두었을 수 있으니 개인 계정으로 해 보세요.',
      api: 'Google Drive API가 아직 꺼져 있습니다. 안내의 2단계에서 ‘사용(Enable)’을 누르세요. 켠 뒤 몇 분이 걸릴 수 있으며, 켜지면 저절로 이어집니다.',
      offline: '인터넷에 연결되어 있지 않습니다.',
      stopped: 'Zotero에서 연결을 그만두었습니다.'
    }[why] || (status ? '구글이 요청을 받지 않았습니다(HTTP {0}). 잠시 뒤에 다시 해 보세요.' : '구글이 답하지 않았습니다. 잠시 뒤에 다시 해 보세요.'), status);

    /* ---- for the settings ---- */
    // 'on' while an account is signed in with the app that is entered now, 'api' while the Drive API is not turned on for it, or 'off'.
    const word = () => !mine() || ENDS.includes(trouble?.why) ? 'off' : trouble?.why === 'api' ? 'api' : 'on';
    // Behind the line that is shown: the room in the Drive, and whether Google still refuses, from time to time; and soon whether the API has been turned on.
    function look() {
      if (looked && now() - looked < (word() === 'api' ? 20000 : PATIENCE)) return;
      looked = now();
      about().catch(log);
    }
    function summary() {
      if (setting('syncPlace') !== 'google') return '';
      remember();
      if (waits) return say('브라우저에서 로그인하기를 기다리는 중입니다.');
      if (mine()) look();
      if (word() === 'off') return outcome || (!saved ? say(lost ? '저장해 둔 구글 로그인을 읽지 못했습니다. ‘구글에 연결하기’를 다시 누르세요.' : '연결되어 있지 않습니다.') : !mine() ? say('Client ID가 바뀌었습니다. ‘구글에 연결하기’를 다시 누르세요.') : sentence(trouble));
      if (word() === 'api') return sentence(trouble);
      return [say('연결됨: {0}', saved.who || 'Google'), space && space.free !== Infinity ? say('남은 공간 {0}', sizeText(space.free)) : ''].filter(Boolean).join(' · ');
    }

    return {
      line, first, remember, connect, summary, word, sentence,
      // As `word`, and 'waits' while the reader is in the browser.
      stage: () => waits && word() === 'off' ? 'waits' : word(),
      // Whose Drive it is, '' for none: with another app or another account it is another place.
      mark: () => mine() ? saved.client + ' ' + saved.who : '', who: () => mine() ? saved.who : '',
      // The app was entered anew: what was wrong with it may be right now. With another place nobody signs in any more.
      apply() { trouble = null; outcome = ''; access = asking = null; looked = 0; if (setting('syncPlace') === 'google') remember(); else { round++; letGo(); } },
      // Only this computer's key goes. Taken back at Google it would end the connection of all of the reader's computers.
      async disconnect() {
        await remember();
        letGo(); trouble = null;
        await change(null);
        outcome = say('이 컴퓨터의 연결을 끊었습니다. 구글 드라이브에 올린 파일과 다른 컴퓨터의 연결은 그대로입니다.');
        runtime.googleChanged?.();
        return outcome;
      },
      openPage(name) { Z.launchURL(PAGES[name](setting('googleClientId'), runtime.i18n.isKorean())); },
      stop() { stopped = true; letGo(); for (const stop of [...own]) stop(); }
    };
  }

  const api = Object.freeze({create, vault, listen, project, Refused, Told, PAGES, MAY, SMALL});
  root.CustomStyleGoogleDrive = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
