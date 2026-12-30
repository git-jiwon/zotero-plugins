import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const Web = require('../src/web.js');
const failures = require('../src/failures.js');

const WORKS = 'https://api.openalex.org/works?filter=x&api_key=SECRET', CROSSREF = 'https://api.crossref.org/works/10.1/x';
// An answer in the shape Zotero hands over with successCodes: false: the request itself, whatever its status.
const answer = (status, body = null, headers = {}) => ({status, response: body, getResponseHeader: name => headers[name] ?? null});
/* OpenAlex's refusals as its error page describes them. */
const perSecond = () => answer(429, {error: 'Rate limit exceeded', message: 'this key can send 50 requests per second', reason: 'requests_per_second', perSecondLimit: 50, retryAfter: 1, dailyRemainingUsd: 0.98}, {'Retry-After': '1'});
const dayGone = seconds => answer(429, {error: 'Rate limit exceeded', message: 'You have used all of today\'s budget.', reason: 'daily_budget', retryAfter: seconds, dailyRemainingUsd: 0}, {'Retry-After': String(seconds)});

function world(...answers) {
  const w = {at: 1_800_000_000_000, sent: [], waited: []};
  const Z = {HTTP: {request(method, url, options) {
    w.sent.push({method, url, options});
    const next = answers.length > 1 ? answers.shift() : answers[0];
    return typeof next === 'function' ? next(options) : next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }}};
  w.key = 'one'; w.told = [];
  w.web = Web.create({http: () => Z.HTTP, now: () => w.at, sleep: async ms => { w.waited.push(ms); w.at += ms; }, key: () => w.key, waiting: (...what) => w.told.push(what)});
  return w;
}
// An address that leads somewhere else, as Zotero hands it over: `responseURL` is the page that answered.
const led = (url, status) => ({...answer(status), responseURL: url});

test('Zotero is never left to ask again by itself, and a refusal comes back with its status', async () => {
  const w = world(answer(401, {error: 'bad key'}));
  await assert.rejects(w.web.read(WORKS), error => error.status === 401 && error.url === 'https://api.openalex.org/works');
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].options.successCodes, false, 'any other value makes Zotero wait out a 429 that names a time');
  assert.equal(w.sent[0].options.errorDelayMax, 0);
  assert.equal(typeof w.sent[0].options.cancellerReceiver, 'function');
});

test('no message carries the query, which can hold a key or an address', async () => {
  const w = world(answer(500));
  const error = await w.web.read(WORKS).catch(e => e);
  assert.doesNotMatch(error.message + error.url, /SECRET|filter/);
});

test('one second too many is waited out once, and OpenAlex stays open', async () => {
  const w = world(perSecond(), answer(200, {ok: 1}));
  assert.deepEqual(await w.web.read(WORKS), {ok: 1});
  assert.deepEqual(w.waited, [1000]);
  assert.equal(w.web.held(WORKS), null);
});

test('refused twice for the second, it says "busy": the day\'s budget is not spent', async () => {
  const w = world(perSecond());
  const error = await w.web.read(WORKS).catch(e => e);
  assert.equal(error.status, 429); assert.equal(error.hold, undefined); assert.equal(w.sent.length, 2);
  assert.match(failures.describe(error), /OpenAlex에 요청이 몰려.*몇 분 뒤/);
  assert.equal(w.web.held(WORKS), null, 'the next feature may ask');
});

test('once the day\'s budget is spent nothing is sent until the hour OpenAlex named', async () => {
  const w = world(dayGone(3 * 3600), answer(200, {ok: 1}));
  const error = await w.web.read(WORKS).catch(e => e);
  assert.deepEqual(error.hold, {until: w.at + 3 * 3600e3, day: true});
  assert.equal(w.waited.length, 0, 'three hours are not waited out');
  await assert.rejects(w.web.read('https://api.openalex.org/authors/A1?api_key=SECRET'), e => e.held === true && e.status === 429 && e.hold.day === true);
  assert.equal(w.sent.length, 1, 'the second request never left');
  assert.equal(w.web.held(CROSSREF), null, 'other services are not held');
  w.at += 3 * 3600e3;
  assert.deepEqual(await w.web.read(WORKS), {ok: 1}, 'and at that hour it is asked again');
});

const by = key => 'https://api.openalex.org/works?filter=x&api_key=' + encodeURIComponent(key);
test('a spent budget is the key\'s that was sent: another key is asked with at once', async () => {
  const w = world(dayGone(3 * 3600), answer(200, {ok: 1}));
  await assert.rejects(w.web.read(by('one')));
  assert.ok(w.web.held(by('one'))); assert.ok(w.web.held(), 'the key in the settings');
  w.key = 'two';
  assert.equal(w.web.held(), null); assert.equal(w.web.held(by('two')), null);
  assert.deepEqual(await w.web.read(by('two')), {ok: 1});
  w.key = 'one'; assert.ok(w.web.held(), 'put back, the old one is still spent');
  // The key was changed while the old one's answer was on its way: the refusal is the old one's.
  let give; const v = world(() => new Promise(resolve => { give = resolve; }), answer(200, {ok: 2}));
  const asked = v.web.read(by('one')); await new Promise(setImmediate);
  v.key = 'two'; give(dayGone(600));
  await assert.rejects(asked, error => error.hold.day === true);
  assert.deepEqual(await v.web.read(by('two')), {ok: 2});
  // A run goes on with the key it began with. That one's refusal is not the new one's, however the key is carried.
  const r = world(dayGone(600), answer(200, {ok: 3})); r.key = 'a+b';
  await assert.rejects(r.web.read(by('one')));
  assert.equal(r.web.held(), null); assert.deepEqual(await r.web.read(by('a+b')), {ok: 3});
  const h = world(dayGone(600), answer(200, {ok: 4})), bare = 'https://api.openalex.org/works?filter=x'; h.key = 'a+b';
  await assert.rejects(h.web.read(bare, {headers: {Authorization: 'Bearer a+b'}}));
  assert.ok(h.web.held()); assert.ok(h.web.held(by('a+b'))); assert.equal(h.web.held(bare), null, 'without a key it is another budget');
  assert.doesNotMatch(JSON.stringify(await world(dayGone(60)).web.read(WORKS).catch(e => ({...e}))), /one|two/, 'no key goes along with an error');
});

test('the budget is read from the words when no reason is given, and its hour from the reset header', async () => {
  const w = world(answer(429, JSON.stringify({error: 'Insufficient budget'}), {'X-RateLimit-Reset': '7200'}));
  const error = await w.web.read(WORKS).catch(e => e);
  assert.deepEqual(error.hold, {until: w.at + 7200e3, day: true});
  const v = world(answer(429, {error: 'Insufficient budget'}));
  assert.deepEqual((await v.web.read(WORKS).catch(e => e)).hold, {until: v.at + Web.UNNAMED * 1000, day: true}, 'without an hour it is asked again after one');
});

test('a refusal without a reason that asks for a long pause is honoured, and is not called the day\'s budget', async () => {
  const w = world(answer(429, null, {'Retry-After': '900'}));
  const error = await w.web.read(WORKS).catch(e => e);
  assert.deepEqual(error.hold, {until: w.at + 900e3, day: false});
  assert.match(failures.describe(error, {now: new Date(w.at)}), /지금은 요청을 받지 않습니다/);
});

test('a server error is asked once more after a second; a longer pause is left to the reader', async () => {
  const w = world(answer(502), answer(200, {ok: 1}));
  assert.deepEqual(await w.web.read(CROSSREF), {ok: 1}); assert.deepEqual(w.waited, [1000]);
  const v = world(answer(503, null, {'Retry-After': '120'}));
  const error = await v.web.read(CROSSREF).catch(e => e);
  assert.equal(error.status, 503); assert.equal(error.retryAfter, 120); assert.equal(v.sent.length, 1); assert.equal(v.waited.length, 0);
  const dated = Web.readRefusal(CROSSREF, answer(503, null, {'Retry-After': 'Wed, 30 Dec 2026 00:00:30 GMT'}), Date.parse('2026-12-30T00:00:00Z'));
  assert.equal(dated.wait, 30, 'a date is a pause too');
});

test('a stop ends the request there and then, and also a pause', async () => {
  let ended = 0, w = world(options => new Promise(() => { options.cancellerReceiver(() => ended++); }));
  const one = new AbortController(), asked = w.web.read(WORKS, {signal: one.signal});
  one.abort();
  await assert.rejects(asked, {name: 'AbortError'}); assert.equal(ended, 1, 'Zotero was told to drop it');
  const two = new AbortController(), v = world(perSecond());
  const slow = Web.create({http: () => ({request: async () => { v.sent.push(1); return perSecond(); }}), sleep: () => new Promise(() => {})}).read(WORKS, {signal: two.signal});
  await new Promise(setImmediate); two.abort();
  await assert.rejects(slow, {name: 'AbortError'}); assert.equal(v.sent.length, 1);
  const three = new AbortController(); three.abort(); w = world(answer(200));
  await assert.rejects(w.web.read(WORKS, {signal: three.signal}), {name: 'AbortError'}); assert.equal(w.sent.length, 0, 'a stopped run sends nothing more');
});

test('no connection and no answer in time are said as such', async () => {
  const w = world(answer(0));
  const error = await w.web.read(CROSSREF).catch(e => e);
  assert.equal(failures.describe(error), '네트워크에 연결할 수 없습니다.'); assert.equal(w.sent.length, 1);
  const late = world(new Error('Request timed out after 20000 ms'));
  assert.match(failures.describe(await late.web.read(CROSSREF).catch(e => e)), /Crossref 응답이 너무 늦어/, 'the service is named');
});

test('a 404 is an answer where the caller says what it stands for', async () => {
  const w = world(answer(404));
  assert.equal(await w.web.read(CROSSREF, {missing: null}), null);
  await assert.rejects(w.web.read(CROSSREF), error => error.status === 404);
});

test('a service that keeps failing is left alone for a while', async () => {
  const w = world(answer(503));
  for (let i = 0; i < Web.FEW; i++) await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => error.status === 503 && !error.held);
  await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => error.status === 503 && error.held === true);
  assert.equal(w.sent.length, Web.FEW, 'the sixth paper was not asked about');
  await assert.rejects(w.web.read('https://www.ebi.ac.uk/x', {again: 0}), error => !error.held, 'another service is');
  w.at += Web.REST;
  await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => !error.held, 'and after that it is asked again');
  await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => error.held === true, 'once');
  // Hours later one failure is one failure.
  w.at += 3600e3;
  for (let i = 0; i < Web.FEW; i++) await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => !error.held);
  await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => error.held === true);
});

test('requests that were out together and failed together are one failure: they do not close the service', async () => {
  const w = world(perSecond()), many = () => Promise.allSettled(Array.from({length: 6}, () => w.web.read(WORKS)));
  assert.ok((await many()).every(r => r.reason.status === 429 && !r.reason.held));
  assert.ok((await many()).every(r => !r.reason.held), 'the next page may ask');
  for (let i = 0; i < 3; i++) await many();
  assert.ok((await many()).every(r => r.reason.held), 'five times one after another do');
});

test('a run over many papers waits for a service that failed for a moment, says so, and goes on where it was', async () => {
  const w = world(...Array.from({length: Web.FEW}, () => answer(503)), answer(200, {ok: 1}));
  for (let i = 0; i < Web.FEW; i++) await assert.rejects(w.web.read(CROSSREF + '?mailto=me', {again: 0, patient: true}));
  assert.deepEqual(w.waited, []);
  assert.deepEqual(await w.web.read(CROSSREF + '?mailto=me', {again: 0, patient: true}), {ok: 1});
  assert.deepEqual(w.waited, [Web.REST]); assert.deepEqual(w.told, [[CROSSREF, Web.REST]], 'without the query');
});

test('a run stops at a service that does not come back, and the reason is there to be said', async () => {
  for (const [what, say] of [[answer(502), /^Crossref 서버에 일시적인 문제가 있습니다\(502\)/], [new Error('Request timed out after 20000 ms'), /^Crossref 응답이 너무 늦어/]]) {
    const w = world(what); let papers = 0, error;
    for (; papers < 800; papers++) if ((error = await w.web.read(CROSSREF, {again: 0, patient: true}).catch(e => e)).held) break;
    assert.equal(w.waited.reduce((a, b) => a + b, 0), Web.PATIENCE);
    assert.ok(w.sent.length < 12, w.sent.length + ' requests'); assert.equal(papers, w.sent.length);
    assert.equal(w.web.refusal(), error); assert.match(failures.describe(error), say);
  }
});

test('a stop ends the wait of a run as well', async () => {
  const w = world(answer(503)), stop = new AbortController();
  const web = Web.create({http: () => ({request: async () => { w.sent.push(1); return answer(503); }}), sleep: () => new Promise(() => {})});
  for (let i = 0; i < Web.FEW; i++) await assert.rejects(web.read(CROSSREF, {again: 0}));
  const waits = web.read(CROSSREF, {again: 0, patient: true, signal: stop.signal});
  await new Promise(setImmediate); stop.abort();
  await assert.rejects(waits, {name: 'AbortError'}); assert.equal(w.sent.length, Web.FEW);
});

test('a publisher that fails behind doi.org is not doi.org failing', async () => {
  const at = n => 'https://doi.org/10.1/' + n, w = world(led('https://journal.example/a', 503));
  for (let i = 0; i < 8; i++) assert.equal((await w.web.ask(at(i), {again: 0})).status, 503);
  const late = world(new Error('Request timed out after 8000 ms'));
  for (let i = 0; i < 8; i++) await assert.rejects(late.web.ask(at(i), {again: 0}), error => !error.held);
  const own = world(led('https://doi.org/10.1/x', 503));
  for (let i = 0; i < Web.FEW; i++) await own.web.ask(at(i), {again: 0});
  await assert.rejects(own.web.ask(at(9), {again: 0}), error => error.held === true, 'its own failures count');
});

test('a request Zotero throws with a status is read like one it hands over', async () => {
  const w = world(Object.assign(new Error('HTTP GET … failed'), {status: 429, xmlhttp: dayGone(60)}));
  assert.deepEqual((await w.web.read(WORKS).catch(e => e)).hold, {until: w.at + 60e3, day: true});
  assert.equal(w.web.refusal().status, 429, 'and is remembered for the run that stopped at it');
});

test('a server whose certificate Zotero does not trust is said in the words Zotero has for it; any other want of an answer is the network', async () => {
  const said = 'Zotero could not make a secure connection to api.crossref.org.', looked = [];
  for (const broken of [true, false]) {
    const http = {request: async () => ({status: 0, channel: 'its channel'}), checkSecurity: channel => { looked.push(channel); if (broken) throw new Error(said); }};
    const web = Web.create({http: () => http, sleep: async () => {}});
    const error = await web.read(CROSSREF).catch(e => e);
    assert.equal(failures.describe(error), broken ? said : failures.describe(new Error('NetworkError')));
  }
  assert.deepEqual(looked, ['its channel', 'its channel']);
});

test('one plugin has one memory of refusals, whoever asks', () => {
  const runtime = {Z: {HTTP: {}}}, other = {Z: {HTTP: {}}};
  assert.equal(Web.of(runtime), Web.of(runtime)); assert.notEqual(Web.of(runtime), Web.of(other));
});

test('a clock that is set back during an outage does not make a run wait until it has caught up', async () => {
  const w = world(answer(503)), ask = () => w.web.read(CROSSREF, {again: 0, patient: true}).catch(e => e);
  for (let i = 0; i < Web.FEW; i++) await ask();
  w.at -= 3600e3;
  let asked = 1; while (!(await ask()).held && asked < 50) asked++;
  assert.ok(asked < 20, asked + ' asked'); assert.ok(Math.max(...w.waited) <= Web.REST);
  assert.ok(w.waited.reduce((a, b) => a + b, 0) <= Web.PATIENCE + Web.REST);
});
