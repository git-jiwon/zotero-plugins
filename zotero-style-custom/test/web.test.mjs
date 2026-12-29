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
  w.web = Web.create({http: () => Z.HTTP, now: () => w.at, sleep: async ms => { w.waited.push(ms); w.at += ms; }});
  return w;
}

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
  await assert.rejects(w.web.read('https://api.openalex.org/authors/A1'), e => e.held === true && e.status === 429 && e.hold.day === true);
  assert.equal(w.sent.length, 1, 'the second request never left');
  assert.equal(w.web.held(CROSSREF), null, 'other services are not held');
  w.at += 3 * 3600e3;
  assert.deepEqual(await w.web.read(WORKS), {ok: 1}, 'and at that hour it is asked again');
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

test('a service that keeps failing is left alone for a minute', async () => {
  const w = world(answer(503));
  for (let i = 0; i < Web.FEW; i++) await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => error.status === 503 && !error.held);
  await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => error.status === 503 && error.held === true);
  assert.equal(w.sent.length, Web.FEW, 'the sixth paper was not asked about');
  await assert.rejects(w.web.read('https://www.ebi.ac.uk/x', {again: 0}), error => !error.held, 'another service is');
  w.at += Web.REST;
  await assert.rejects(w.web.read(CROSSREF, {again: 0}), error => !error.held, 'and after a minute it is asked again');
});

test('a request Zotero throws with a status is read like one it hands over', async () => {
  const w = world(Object.assign(new Error('HTTP GET … failed'), {status: 429, xmlhttp: dayGone(60)}));
  assert.deepEqual((await w.web.read(WORKS).catch(e => e)).hold, {until: w.at + 60e3, day: true});
  assert.equal(w.web.refusal().status, 429, 'and is remembered for the run that stopped at it');
});

test('one plugin has one memory of refusals, whoever asks', () => {
  const runtime = {Z: {HTTP: {}}}, other = {Z: {HTTP: {}}};
  assert.equal(Web.of(runtime), Web.of(runtime)); assert.notEqual(Web.of(runtime), Web.of(other));
});
