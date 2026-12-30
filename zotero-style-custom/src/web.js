/* Asking a service on the web.

   Left to itself Zotero answers a refusal by waiting and asking again: as long as the service names for a 429 or a
   503, up to an hour for any other server error, with nothing said and no way to stop it. Here a refusal comes back at
   once, a stop ends the request there and then, and only a short pause is waited out, once.

   OpenAlex refuses two different things with the same status: too many requests in this second, and any request once
   the day's budget is spent. Its answer says which, and in how many seconds to come back; every account and network
   has an hour of its own for that, so none is worked out from the clock here. While the budget is spent nothing is
   sent to it, whoever asks. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CustomStyleWeb = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const OPENALEX = /^https:\/\/api\.openalex\.org\//i;
  // Seconds: the longest pause that is waited out, and how long OpenAlex is left alone when it names no time.
  const SHORT = 10, UNNAMED = 3600;
  // A service that failed this often in a row is left alone for this long: a list of a thousand papers does not knock a thousand times.
  const FEW = 5, REST = 30000;
  // A run over many papers waits for such a service (`patient`), so that a moment of trouble does not cost it the papers behind; after this long it stops there.
  const PATIENCE = 90000;
  // An address that only sends on: what fails behind it is a publisher's page.
  const RELAY = /^(dx\.)?doi\.org$/i;

  // By defineProperty: Zotero 11 freezes the built-ins a plugin sees, and an error there takes no plain assignment to its name.
  const abortError = () => Object.defineProperty(new Error('Request aborted'), 'name', {value: 'AbortError', configurable: true, writable: true});
  const bare = url => String(url).split(/[?#]/)[0];
  const hostOf = url => (/^[a-z]+:\/\/([^/?#]+)/i.exec(String(url)) || [])[1] || '';
  // The OpenAlex key a request carries, in its address or its header: the budget is that key's, whatever the settings say by now.
  const keyOf = (url, headers) => (/[?&]api_key=([^&#]*)/.exec(String(url)) || [])[1] ?? encodeURIComponent(String(headers?.Authorization ?? '').replace(/^Bearer\s+/i, ''));
  const header = (response, name) => { try { return response?.getResponseHeader?.(name) ?? null; } catch (_) { return null; } };

  // Retry-After is a number of seconds or a date.
  function secondsOf(value, now) {
    const said = String(value ?? '').trim();
    if (/^\d+(\.\d+)?$/.test(said)) return Number(said);
    const at = /\bGMT$/.test(said) ? Date.parse(said) : NaN;
    return Number.isFinite(at) ? Math.max(0, (at - now) / 1000) : null;
  }
  function bodyOf(response) {
    let body = null; try { body = response?.response ?? null; } catch (_) {}
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (_) {} }
    return body;
  }
  /* What a refusal says: `wait`, the seconds until it may be asked again (null when it names none), and `day`, whether
     it is OpenAlex's budget for the day that is spent. */
  function readRefusal(url, response, now = Date.now()) {
    const status = Number(response?.status) || 0, body = bodyOf(response), fields = body && typeof body === 'object' ? body : {};
    const wait = secondsOf(header(response, 'Retry-After'), now) ?? secondsOf(fields.retryAfter, now);
    if (status !== 429 || !OPENALEX.test(String(url))) return {status, wait, day: false};
    // An answer without a reason is read by its words.
    const day = fields.reason ? fields.reason === 'daily_budget'
      : /insufficient budget|budget exceeded|daily .*limit/i.test(typeof body === 'string' ? body : JSON.stringify(fields));
    return {status, day, wait: day ? wait ?? secondsOf(header(response, 'X-RateLimit-Reset'), now) : wait};
  }
  // No query in the message: it can hold a key or an address.
  function refused(method, url, status, more = {}) {
    return Object.assign(new Error(`HTTP ${method} ${bare(url)} failed with status code ${status}`), {status, url: bare(url), ...more});
  }

  /* `key`: the OpenAlex key in the settings as it is now. `waiting`: told when a run waits for a service, with its address and for how
     many milliseconds. */
  function create({http, sleep, now = () => Date.now(), key = () => '', waiting = () => {}}) {
    const holds = new Map();         // OpenAlex, for each key it was said to: {until, day}
    let last = null;                 // the latest 429 or service left alone, for a run that stopped at it to say why
    const trouble = new Map();       // host -> {n, status, at, since, until}
    let turn = 0;                    // numbers what is sent and what fails, to tell "one after another" from "at the same time"

    // Whether OpenAlex is not to be asked now: with this address and these headers, or without them with the key in the settings.
    function held(url, headers) {
      if (url !== undefined && !OPENALEX.test(String(url))) return null;
      const mine = url === undefined ? encodeURIComponent(String(key() ?? '')) : keyOf(url, headers), hold = holds.get(mine);
      if (hold && now() >= hold.until) { holds.delete(mine); return null; }
      return hold || null;
    }
    function rest(ms, signal) {
      return new Promise((resolve, reject) => {
        const stop = () => reject(abortError());
        if (signal?.aborted) { stop(); return; }
        signal?.addEventListener?.('abort', stop, {once: true});
        Promise.resolve(sleep(ms)).then(() => { signal?.removeEventListener?.('abort', stop); resolve(); }, reject);
      });
    }
    function send(method, url, {signal, headers, timeout = 20000, responseType = 'json'}) {
      return new Promise((resolve, reject) => {
        let cancel = null, settled = false;
        const finish = (fn, value) => { if (settled) return; settled = true; signal?.removeEventListener?.('abort', stop); fn(value); };
        const stop = () => { try { cancel?.(); } catch (_) {} finish(reject, abortError()); };
        if (signal?.aborted) { stop(); return; }
        signal?.addEventListener?.('abort', stop, {once: true});
        /* successCodes: false is what keeps Zotero from asking again by itself: for a 429 or a 503 that names a time it
           waits whatever errorDelayMax says. */
        const options = {responseType, timeout, successCodes: false, errorDelayMax: 0,
          cancellerReceiver: fn => { cancel = fn; if (signal?.aborted) stop(); }, ...(headers ? {headers} : {})};
        let job; try { job = http().request(method, url, options); } catch (error) { finish(reject, error); return; }
        Promise.resolve(job).then(value => finish(resolve, value), error => {
          const status = Number(error?.status ?? error?.xmlhttp?.status) || 0;
          if (status) finish(resolve, {status, response: error.xmlhttp?.response ?? null, getResponseHeader: name => header(error.xmlhttp, name)});
          else finish(reject, error);
        });
      });
    }
    // What is known of a service in trouble. Of a time still to come it is nothing: the computer's clock has been set back since.
    const known = host => { const bad = trouble.get(host); return bad && bad.since <= now() ? bad : null; };
    // What was already out when the last one failed met the same moment of trouble: five asked together that fail together are one failure.
    function failed(host, status, sent) {
      let was = known(host);
      if (was && now() - was.until > PATIENCE) was = null;   // nobody has asked for a while: another trouble than this one
      if (was && sent < was.at) return;
      const n = (was?.n || 0) + 1, since = n > FEW ? was.since : now();
      trouble.set(host, {n, status, at: ++turn, since, until: now() + REST});
    }
    /* The answer, whatever its status, for the caller to read. Thrown: a stop, no connection, no answer in time, and a
       service that is not asked now (`held`; for OpenAlex `hold` says until when). `again`: how often a short refusal is
       asked once more. */
    async function ask(url, {method = 'GET', again = 1, patient = false, ...options} = {}) {
      const host = hostOf(url);
      const no = (status, more) => { const error = refused(method, url, status, more); if (status === 429 || more?.held) last = error; return error; };
      for (let left = again; ; left--) {
        const closed = held(url, options.headers), bad = known(host);
        if (closed) throw no(429, {held: true, hold: closed});
        if (bad && bad.n >= FEW && now() < bad.until) {
          if (!patient || now() - bad.since >= PATIENCE)
            throw bad.status ? no(bad.status, {held: true}) : last = Object.assign(new Error('Request timed out'), {held: true, url: bare(url)});
          const ms = bad.until - now();
          try { waiting(bare(url), ms); } catch (_) {}
          await rest(ms, options.signal);
        }
        const sent = ++turn;
        let response;
        try { response = await send(method, url, options); }
        catch (error) {
          if (/timed out/i.test(String(error?.message))) { if (!RELAY.test(host)) failed(host, 0, sent); try { error.url ||= bare(url); } catch (_) {} }
          throw error;
        }
        const status = response ? Number(response.status ?? 200) : 0;
        if (!status) {
          // No answer because of the server's certificate: Zotero says so in words of its own (thrown here).
          http().checkSecurity?.(response?.channel);
          throw Object.assign(new Error('NetworkError: ' + host), {status: 0, url: bare(url)});
        }
        // The one that answered: Zotero follows an address to where it leads.
        const from = hostOf(response.responseURL) || host;
        if (status !== 429 && status < 500) { trouble.delete(host); trouble.delete(from); return response; }
        const told = readRefusal(url, response, now());
        if (status === 429 && OPENALEX.test(String(url)) && (told.day || told.wait > SHORT)) {
          const hold = {until: now() + Math.max(1, told.wait ?? UNNAMED) * 1000, day: told.day};
          holds.set(keyOf(url, options.headers), hold);
          throw no(status, {hold});
        }
        const pause = Math.max(1, told.wait ?? 1);
        if (left > 0 && pause <= SHORT) { await rest(pause * 1000, options.signal); continue; }
        failed(from, status, sent); no(status);
        return response;
      }
    }
    // The body of a 2xx answer; any other status is thrown, but for a 404 when `missing` says what it stands for.
    async function read(url, {missing, ...options} = {}) {
      const response = await ask(url, options), status = Number(response?.status ?? 200);
      if (status >= 200 && status < 300) return options.responseType === 'text' ? response?.responseText ?? response?.response : response?.response;
      if (status === 404 && missing !== undefined) return missing;
      throw refused(options.method || 'GET', url, status, {retryAfter: readRefusal(url, response, now()).wait});
    }
    return {ask, read, held, refusal: () => last};
  }

  // One for each running plugin, so that a refusal one feature met is known to all of them.
  const made = new WeakMap();
  function of(runtime, Z = runtime.Z) {
    let web = made.get(runtime);
    if (!web) made.set(runtime, web = create({http: () => (runtime.Z || Z).HTTP,
      sleep: ms => typeof runtime.pause === 'function' ? runtime.pause(ms) : Promise.resolve(),
      key: () => typeof runtime.openAlexKey === 'function' ? runtime.openAlexKey() : '',
      waiting: (url, ms) => runtime.tellWait?.(url, ms)}));
    return web;
  }

  return {create, of, readRefusal, refused, SHORT, UNNAMED, FEW, REST, PATIENCE};
});
