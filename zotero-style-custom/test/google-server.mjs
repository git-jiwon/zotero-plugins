/* Google as the plugin meets it, for the tests of signing in and of what it keeps in a Drive (src/google-drive.js): the page
   for signing in, the keys it gives, and as much of the Drive API as is used, by the rules of its documentation. It gives back
   the fields that were asked for and no others, and shows an app the files that app has made. No account, app, file or word
   here is a real one. */
import {createHash} from 'node:crypto';
import RecordSync from '../src/record-sync.js';

export const CLIENT = '123456789012-madeupapp.apps.googleusercontent.com', SECRET = 'GOCSPX-made-up-secret', WHO = 'made.up@example.test';
const SCOPE = 'https://www.googleapis.com/auth/drive.file', FOLDER = 'application/vnd.google-apps.folder', HOUR = 3600000;
const tick = () => new Promise(done => setImmediate(done)), sum = (bytes, how = 'md5', as = 'hex') => createHash(how).update(bytes).digest(as);
const bytesOf = async body => body === undefined || body === null ? Buffer.alloc(0) : typeof body === 'string' ? Buffer.from(body) : Buffer.from(typeof body.arrayBuffer === 'function' ? await body.arrayBuffer() : body);

/* `fail(method, name)`: a status to answer with instead, an object with the body of the error as well, 'cut' for an upload of
   which half is kept, 'lost' for one that is kept although it is reported failed, and 'none' for no answer at all. The method
   is PUT for an upload, GET for what is in a file, LIST, MAKE for a folder, NAME for a new name and TOKEN. */
export function google({apps = {[CLIENT]: SECRET}, limit = 15 * 2 ** 30} = {}) {
  const files = new Map(), asked = [], codes = new Map(), keys = new Map(), passes = new Map(), sessions = new Map();
  let n = 0, clock = Date.UTC(2030, 0, 1);
  const mark = what => what + '-' + String(++n).padStart(6, '0'), stamp = at => new Date(at).toISOString();
  const g = {
    files, asked, apps, limit, used: 0, enabled: true, fail: null, page: 1000, lag: 0, slow: false, scope: SCOPE, etags: true, away: new Set(),
    get now() { return clock; }, pass(ms) { clock += ms; },
    // What is there, outside the bin: of the kind `what`, or all.
    all: what => [...files.values()].filter(file => !g.binned(file) && (!what || file.properties.zotelier === what)),
    binned(file) { for (let at = file; at; at = files.get(at.parents[0])) if (at.trashed) return true; return false; },
    of: key => g.all().filter(file => file.properties.key === key),
    put({name, what, key, text, parents = [], at = clock, born = clock, client = CLIENT, who = WHO, mimeType = 'application/pdf'}) { const file = {id: mark('file'), name, parents, mimeType, bytes: Buffer.from(text || ''), properties: {...(what && {zotelier: what}), ...(key && {key})}, at, born, trashed: false, client, who, seen: 0}; files.set(file.id, file); return file; },
    since: from => asked.slice(from).map(one => one.method + ' ' + one.name),

    /* -- the records, as the tests of the other places have them -- */
    records: () => ['head', 'paper', 'figures'].flatMap(what => g.all(what)),
    names: () => g.records().map(file => file.properties.key).sort(),
    // Of two with one name the one that the plugin takes: the later one by the time that the Drive gives, which has no less than milliseconds, and of two of one moment the one with the later id.
    json: name => JSON.parse(g.of(name).sort((a, b) => Math.floor(b.at) - Math.floor(a.at) || (a.id < b.id ? 1 : -1))[0].bytes.toString()),
    head: id => g.json(RecordSync.headName(id)), paper: (id, ref) => g.json(RecordSync.paperName(id, ref)), figures: id => g.json(RecordSync.figuresName(id)),
    clear() { for (const file of files.values()) file.trashed = true; },
    // Somebody who has signed in before, as it is kept with Zotero's passwords.
    grant(client = CLIENT, who = WHO) { const token = '1//' + mark('key'); keys.set(token, {client, who}); return {client, token, who}; },

    /* -- the browser at Google's page: resolves to the address it is sent on to, or to null where the page stays -- */
    browse(address, {who = WHO, deny = false} = {}) {
      const url = new URL(address), ask = Object.fromEntries(url.searchParams);
      if (url.origin + url.pathname !== 'https://accounts.google.com/o/oauth2/v2/auth' || !apps[ask.client_id] || ask.response_type !== 'code' || ask.scope !== SCOPE) return null;
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(ask.redirect_uri) || ask.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(ask.code_challenge)) return null;
      if (deny) return `${ask.redirect_uri}/?error=access_denied&state=${ask.state}`;
      const code = '4/' + mark('code');
      codes.set(code, {...ask, who});
      return `${ask.redirect_uri}/?state=${ask.state}&code=${encodeURIComponent(code)}&scope=${encodeURIComponent(SCOPE)}`;
    },
    // The reader takes the app's access back in their Google account.
    revoke() { passes.clear(); keys.clear(); },
    // The short keys run out.
    expire() { for (const pass of passes.values()) pass.until = 0; },

    async answer(method, address, {headers = {}, body, responseType} = {}) {
      await tick();
      if (g.slow) for (let i = Math.floor(Math.random() * 4); i > 0; i--) await tick();
      const url = new URL(address), at = url.origin + url.pathname, ask = Object.fromEntries(url.searchParams), one = {method, name: url.pathname, status: 0, headers, address};
      asked.push(one);
      const reply = (status, value = {}, more = {}) => {
        const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
        one.status = status;
        return {status, response: responseType === 'blob' ? new Blob([bytes]) : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), getResponseHeader: name => more[name.toLowerCase()] ?? null};
      };
      const no = (code, reason, message = 'made up', extra = {}) => reply(code, {error: {code, message, errors: [{domain: 'global', reason, message}], ...extra}});
      let is;
      const fault = (what, name) => { one.method = what; one.name = name; is = g.fail?.(what, name); return typeof is === 'number' ? no(is, 'made up') : is === 'none' ? {status: 0, response: null, getResponseHeader: () => null} : is && typeof is === 'object' ? reply(is.status, is.body) : null; };

      if (at === 'https://oauth2.googleapis.com/token') {
        const bad = fault('TOKEN', ''), form = Object.fromEntries(new URLSearchParams(String(body)));
        if (bad) return bad;
        if (method !== 'POST' || headers['Content-Type'] !== 'application/x-www-form-urlencoded') return reply(400, {error: 'invalid_request'});
        if (!form.client_secret) return reply(400, {error: 'invalid_request', error_description: 'client_secret is missing.'});
        if (!apps[form.client_id] || apps[form.client_id] !== form.client_secret) return reply(401, {error: 'invalid_client', error_description: 'The provided client secret is invalid.'});
        const give = (client, who) => { const access = 'ya29.' + mark('pass'); passes.set(access, {client, who, until: clock + HOUR}); return {access_token: access, expires_in: 3599, scope: g.scope, token_type: 'Bearer'}; };
        if (form.grant_type === 'refresh_token') { const held = keys.get(form.refresh_token); return held && held.client === form.client_id ? reply(200, give(held.client, held.who)) : reply(400, {error: 'invalid_grant', error_description: 'Token has been expired or revoked.'}); }
        const code = codes.get(form.code);
        codes.delete(form.code);
        if (form.grant_type !== 'authorization_code' || !code || code.client_id !== form.client_id || code.redirect_uri !== form.redirect_uri || sum(form.code_verifier || '', 'sha256', 'base64url') !== code.code_challenge) return reply(400, {error: 'invalid_grant'});
        const key = '1//' + mark('key');
        keys.set(key, {client: form.client_id, who: code.who});
        return reply(200, {...give(form.client_id, code.who), refresh_token: key});
      }

      // The second half of a large upload goes by its address, which is good for one file.
      const session = ask.upload_id && sessions.get(ask.upload_id);
      const pass = passes.get(String(headers.Authorization || '').replace(/^Bearer /, ''));
      if (!pass || pass.until <= clock) return no(401, 'authError', 'Invalid Credentials');
      if (!g.enabled) return no(403, 'accessNotConfigured', 'Google Drive API has not been used in project 123456789012 before or it is disabled.', {status: 'PERMISSION_DENIED', details: [{'@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED'}]});
      const mine = file => !!file && file.client === pass.client && file.who === pass.who, bound = Number.isFinite(limit) || Number.isFinite(g.limit);
      const taken = () => g.used + [...files.values()].filter(file => file.who === pass.who).reduce((all, file) => all + file.bytes.length, 0);
      const WHOLE = {id: file => file.id, name: file => file.name, md5Checksum: file => file.mimeType === FOLDER ? undefined : sum(file.bytes), size: file => file.mimeType === FOLDER ? undefined : String(file.bytes.length), modifiedTime: file => stamp(file.at), createdTime: file => stamp(file.born), properties: file => Object.keys(file.properties).length ? {...file.properties} : undefined};
      const given = (file, fields) => Object.fromEntries(String(fields || 'id,name').split(',').map(name => { if (!WHOLE[name]) throw new Error('no such field: ' + name); return [name, WHOLE[name](file)]; }).filter(([, value]) => value !== undefined));
      // What is said of a file with an upload, or without one.
      const write = (file, about, bytes) => {
        for (const [name, value] of Object.entries(about.properties || {})) if (Buffer.byteLength(name + value) > 124) throw new Error('a property is too long');
        if (about.name !== undefined) file.name = about.name;
        if (about.parents) file.parents = about.parents;
        if (about.properties) Object.assign(file.properties, about.properties);
        if (bytes) { file.bytes = bytes; file.at = clock + (++n) / 1000; }
        if (about.modifiedTime) file.at = Date.parse(about.modifiedTime);
        return file;
      };
      const store = (id, about, bytes, fields) => {
        const old = id ? files.get(id) : null, name = about.properties?.key || old?.properties.key || about.name || '', bad = fault('PUT', name);
        if (bad) return bad;
        if (id && !mine(old) || (about.parents || []).some(parent => !mine(files.get(parent)))) return no(404, 'notFound', 'File not found');
        if (bound && taken() - (old?.bytes.length || 0) + bytes.length > g.limit) return no(403, 'storageQuotaExceeded', "The user's Drive storage quota has been exceeded.");
        const file = old || g.put({name: about.name, mimeType: about.mimeType || 'application/octet-stream', client: pass.client, who: pass.who});
        if (!old) file.seen = -g.lag;
        write(file, about, is === 'cut' ? bytes.subarray(0, bytes.length >> 1) : bytes);
        return is === 'lost' ? no(502, 'backendError') : reply(200, given(file, fields));
      };

      if (session) {
        sessions.delete(ask.upload_id);
        const bytes = await bytesOf(body);
        if (method !== 'PUT' || bytes.length !== session.size) return no(400, 'badContent');
        return store(session.id, session.about, bytes, ask.fields);
      }
      const upload = /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files(?:\/([\w-]+))?$/.exec(at);
      if (upload && (method === 'POST' && !upload[1] || method === 'PATCH' && upload[1])) {
        if (ask.uploadType === 'resumable') {
          const size = Number(headers['X-Upload-Content-Length']), id = mark('session');
          if (!headers['X-Upload-Content-Type'] || !(size > 0)) return no(400, 'badRequest');
          one.method = 'BEGIN';
          sessions.set(id, {id: upload[1], about: JSON.parse(String(body)), size});
          return reply(200, {}, {location: `${address}&upload_id=${id}`});
        }
        const bytes = await bytesOf(body), [, edge] = /^multipart\/related; boundary=([\w-]+)$/.exec(headers['Content-Type']) || [];
        if (ask.uploadType !== 'multipart' || !edge || bytes.length > 5 * 1024 * 1024 + 4096) return no(400, 'badRequest');
        const text = bytes.toString('latin1'), [empty, about, file, end] = text.split('--' + edge), cut = part => { const from = part.indexOf('\r\n\r\n'); return {head: part.slice(2, from), body: Buffer.from(part.slice(from + 4, -2), 'latin1')}; };
        if (empty !== '' || end !== '--\r\n' || !/^Content-Type: application\/json; charset=UTF-8$/.test(cut(about).head) || !/^Content-Type: \S+$/.test(cut(file).head)) return no(400, 'badContent');
        return store(upload[1], JSON.parse(cut(about).body.toString()), cut(file).body, ask.fields);
      }

      const path = at.startsWith('https://www.googleapis.com/drive/v3/') ? at.slice('https://www.googleapis.com/drive/v3/'.length) : null;
      if (path === 'about' && method === 'GET') {
        one.method = 'ABOUT'; one.name = '';
        if (!ask.fields) return no(400, 'required');
        return reply(200, {user: {emailAddress: pass.who}, storageQuota: {...(Number.isFinite(g.limit) && {limit: String(g.limit)}), usage: String(taken())}});
      }
      if (path === 'files' && method === 'GET') {
        const has = /properties has \{ key='((?:[^'\\]|\\.)*)' and value='((?:[^'\\]|\\.)*)' \}/g, wants = [...ask.q.matchAll(has)].map(([, key, value]) => [key, value].map(text => text.replace(/\\(.)/g, '$1'))), bad = fault('LIST', wants.map(([, value]) => value).join(' '));
        if (bad) return bad;
        if (ask.q.replace(has, 'P') !== ['trashed = false', ...wants.map(() => 'P')].join(' and ')) return no(400, 'invalid', 'Invalid Value: q');
        // A file made a moment ago may not be found yet.
        const found = [...files.values()].filter(file => mine(file) && !g.binned(file) && wants.every(([key, value]) => file.properties[key] === value)).filter(file => ++file.seen > 0);
        if (ask.orderBy === 'recency desc') found.sort((a, b) => Math.max(b.at, b.born) - Math.max(a.at, a.born)); else if (ask.orderBy) return no(400, 'invalid', 'Invalid Value: orderBy');
        const size = Math.min(Number(ask.pageSize) || 100, g.page), from = Number(ask.pageToken) || 0, [, fields] = /^nextPageToken,files\((.*)\)$/.exec(ask.fields) || [];
        return reply(200, {files: found.slice(from, from + size).map(file => given(file, fields)), ...(from + size < found.length && {nextPageToken: String(from + size)})});
      }
      if (path === 'files' && method === 'POST') {
        const about = JSON.parse(String(body)), bad = fault('MAKE', about.name);
        if (bad) return bad;
        if ((about.parents || []).some(parent => !mine(files.get(parent)))) return no(404, 'notFound', 'File not found');
        const file = g.put({name: about.name, mimeType: about.mimeType, client: pass.client, who: pass.who});
        file.seen = -g.lag;
        return reply(200, given(write(file, about), ask.fields));
      }
      const [, id] = /^files\/([\w-]+)$/.exec(path || '') || [], file = files.get(id);
      if (id && method === 'GET' && ask.alt === 'media') {
        const bad = fault('GET', file?.properties.key || id);
        return bad || (mine(file) ? reply(200, file.bytes) : no(404, 'notFound', 'File not found'));
      }
      if (id && method === 'PATCH') {
        const bad = fault('NAME', file?.properties.key || id);
        return bad || (mine(file) ? reply(200, given(write(file, JSON.parse(String(body))), ask.fields)) : no(404, 'notFound', 'File not found'));
      }
      throw new Error('not known here: ' + method + ' ' + address);
    }
  };
  return g;
}

/* Zotero's request for an address that is written out (http.js). It logs the address and as much of a body as it is not told to
   leave out, and waits and asks again for an hour unless it is told not to. */
export function request(g, Z) {
  return async (method, address, options = {}) => {
    if (Z.offline) throw new Z.HTTP.BrowserOfflineException();
    Z.debug(`HTTP ${method} "${typeof options.body === 'string' ? options.body.slice(0, options.logBodyLength ?? 1024) : ''}" ${address}`);
    if (options.successCodes !== false || options.errorDelayMax !== 0 || options.anon !== true) throw new Error('not as it should be asked for');
    let stop = null;
    const cancelled = new Promise((_, reject) => { stop = () => reject(new Error('Request cancelled')); });
    cancelled.catch(() => {});
    options.cancellerReceiver?.(stop);
    options.requestObserver?.({addEventListener: (_, work) => work({loaded: 1})});
    return Promise.race([cancelled, g.answer(method, address, options)]);
  };
}

/* The reader's part: what the settings have been given, the browser that the plugin opens, and where Zotero keeps its
   passwords. `signIn` goes all the way, as the reader would. */
export function reader(g, {client = CLIENT, secret = SECRET} = {}) {
  const r = {
    opened: [], doors: [], kept: null,
    settings: {syncPlace: 'google', googleClientId: client, googleClientSecret: secret},
    vault: {get: async () => { await tick(); return r.kept && {...r.kept}; }, set: async one => { await tick(); r.kept = one && {...one}; }},
    listen(answer) { const door = {port: 50000 + r.doors.length, answer, closed: false, close() { door.closed = true; }}; r.doors.push(door); return door; },
    // The browser follows the address that was opened last, and comes back with what Google sent it on with. Resolves to what it is shown.
    async browse(options) {
      const to = g.browse(r.opened.at(-1), options), door = r.doors.at(-1);
      if (!to) return null;
      if (door.closed || new URL(to).port !== String(door.port)) throw new Error('nobody listens there');
      return door.answer(to.slice(new URL(to).origin.length));
    },
    async signIn(drive, options) { await drive.connect(); return r.browse(options); }
  };
  return r;
}
