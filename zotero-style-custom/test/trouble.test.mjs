/* Runs over many papers while a service is in trouble: for a few seconds in the middle, or for good. Nothing is sent
   anywhere, and the clock is the test's own. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const Runtime = require('../src/runtime.js'), Web = require('../src/web.js');

const realNow = Date.now;
function world(t, {from = 10, down = 0, dead = /./, latency = 250} = {}) {
  let clock = 1_800_000_000_000; const start = clock;
  Date.now = () => clock; t.after(() => { Date.now = realNow; });
  const w = {sent: 0, logged: [], said: [], status: [], down, took: () => (clock - start) / 1000, pass: ms => { clock += ms; }};
  const reply = (status, response) => ({status, response, responseText: '', getResponseHeader: () => null});
  const request = async (method, url) => {
    clock += latency; w.sent++;
    const at = (clock - start) / 1000;
    if (at >= from && at < from + w.down && dead.test(url)) return reply(503, null);
    if (/europepmc/.test(url)) return reply(200, {resultList: {result: []}});
    if (/pub\.orcid\.org/.test(url)) return reply(200, {'researcher-url': []});
    if (/crossref/.test(url)) return reply(200, {message: {DOI: decodeURIComponent(url.split('/works/')[1].split('?')[0]), title: ['x'], 'is-referenced-by-count': 3}});
    return reply(200, {id: 'https://openalex.org/W1', results: []});
  };
  const Z = {HTTP: {request}, logError: error => w.logged.push(error), Prefs: {get: () => ''}, locale: 'ko-KR', Promise: {delay: async ms => { clock += ms; }}};
  const win = {closed: false};
  w.rt = Object.assign(Object.create(Runtime.prototype), {Z, version: 'x', cache: {items: {}}, dirty: false, active: true, stopping: false,
    windows: new Map([[win, {workbench: {setStatus: (...what) => w.status.push(what), notify: text => { w.said.push(text); }}}]]),
    discoverTools: require('../src/discover.js'), supplementaryTools: require('../src/supplementary.js'), signalTools: require('../src/paper-signals.js'),
    journalTools2: require('../src/journal-metrics.js'), citationTools: require('../src/citations.js'), portraitTools: require('../src/author-portrait.js'), affiliationTools: require('../src/affiliations.js'),
    pref: (key, fallback) => fallback, flush: async () => {}, refreshWindows: async () => {}, refreshRows: async () => {}, bumpState() {}, contactEmail: () => '', openAlexKey: () => 'k',
    isRegular: () => true, attachmentKinds: () => [], identity: item => '1:' + item.key, workFingerprint: item => item.key,
    citationRecord: item => ({key: '1:' + item.key, doi: '10.1000/' + item.key, title: 'Title ' + item.key}),
    bibliographyRecord: item => ({DOI: '10.1000/' + item.key, title: 'Title ' + item.key}), journalRecord: item => ({name: 'Journal ' + item.key, issn: ''})});
  return w;
}
const papers = n => Array.from({length: n}, (_, i) => ({id: i + 1, key: 'P' + i}));

test('eight seconds of trouble cost a run a few papers, not the hundreds behind them', async t => {
  const run = async (name, of, count) => { const w = world(t, {down: 8}); const failed = count(await of(w.rt)); assert.ok(failed <= Web.FEW, name + ': ' + failed + ' failed'); assert.ok(w.took() < 400, name); return w; };
  const w = await run('supplementary files, counted', rt => rt.previewSupplementary(papers(300)), r => { assert.equal(r.checked + r.errors, 300); assert.equal(r.remaining, undefined); return r.errors; });
  assert.deepEqual(w.status, [['Europe PMC 조회가 잠시 되지 않아 30초 뒤에 이어서 합니다.', {ms: Web.REST}]], 'and the panel says what it waits for');
  await run('supplementary files, fetched', rt => rt.downloadSupplementary(papers(300)), r => { assert.equal(r['not-found'] + r.error, 300); return r.error; });
  await run('journal figures', rt => rt.refreshJournalCitedness(papers(300)), r => { assert.equal(r.missing + r.failed, 300); assert.equal(r.budgetGone, false); return r.failed; });
  await run('retractions', rt => rt.refreshPaperSignals(papers(300), {pace: 250}), r => { assert.equal(r.ok + r.error, 300); assert.equal(r.budgetGone, false); return r.error; });
  // Each paper is asked up to three times here; a DOI OpenAlex does not know is asked of Crossref.
  await run('citation counts', rt => rt.refreshCitations(papers(300), {force: true, syncExtra: false}), r => { assert.equal(r.ok + r.error, 300); return r.error; });
  await run('citing papers', rt => { rt.paperWorks = () => Object.fromEntries(papers(300).map(p => ['1:' + p.key, {openalex: 'W' + p.id}])); return rt.sweepCitedBy(papers(300)); }, r => { assert.equal(r.asked + r.errors, 300); return r.errors; });
});

test('a service that stays away ends the run, which says which it was and how many papers are left', async t => {
  const dead = {down: 1e6};
  const run = async of => { const w = world(t, dead); const r = await of(w.rt); assert.equal(r.budgetGone, true); assert.ok(r.remaining > 200 && r.remaining < 300, String(r.remaining)); assert.ok(w.took() < 200); assert.ok(w.sent < 90, w.sent + ' requests'); return {w, r}; };
  const {w, r} = await run(rt => rt.previewSupplementary(papers(300)));
  assert.equal(w.rt.leftNote(r), `남은 문헌: ${r.remaining}편\nEurope PMC 서버에 일시적인 문제가 있습니다(503). 잠시 뒤 다시 시도하세요.`);
  await run(rt => rt.downloadSupplementary(papers(300)));
  await run(rt => rt.refreshJournalCitedness(papers(300)));
  await run(rt => rt.refreshPaperSignals(papers(300)));
  await run(rt => { rt.paperWorks = () => Object.fromEntries(papers(300).map(p => ['1:' + p.key, {openalex: 'W' + p.id}])); return rt.sweepCitedBy(papers(300)); });
  assert.equal(w.rt.leftNote({remaining: 3}), '', 'a run the reader stopped has no service to name');
});

test('what went wrong is said in words, from a menu and for a file that did not come', async t => {
  const w = world(t, {from: 0, down: 1e6}), [win] = [...w.rt.windows.keys()];
  await w.rt.sayWhy(win, Object.assign(new Error('HTTP GET https://api.openalex.org/works failed with status code 502'), {status: 502}));
  await w.rt.sayWhy(win, new Error('진행 중인 인용 수 조회가 없습니다. 중지할 것이 없습니다.'));
  assert.deepEqual(w.said, ['OpenAlex 서버에 일시적인 문제가 있습니다(502). 잠시 뒤 다시 시도하세요.', '진행 중인 인용 수 조회가 없습니다. 중지할 것이 없습니다.']);
  assert.deepEqual((await w.rt.downloadSupplementary(papers(1))).failures, ['Title P0: Europe PMC 서버에 일시적인 문제가 있습니다(503). 잠시 뒤 다시 시도하세요.']);
});

test('with OpenAlex away, a retraction Crossref knows is still found', async t => {
  const w = world(t, {down: 1e6, dead: /openalex/});
  const r = await w.rt.refreshPaperSignals(papers(60));
  assert.equal(r.budgetGone, false); assert.equal(r.ok + r.error, 60); assert.ok(r.partialOnly > 30, String(r.partialOnly)); assert.ok(r.error < 10, String(r.error));
  assert.equal(w.rt.refusedNote(r), 'OpenAlex 서버에 일시적인 문제가 있습니다(503). 잠시 뒤 다시 시도하세요.', 'and why the rest is missing can be said');
});

test('no face is written down as "none" for a person whose record could not be asked for', async t => {
  const people = Array.from({length: 8}, (_, i) => ({id: 'A' + (i + 1), name: 'Person ' + i, orcid: '0000-0002-1825-009' + (i % 8)}));
  const orcid = world(t, {from: 0, down: 1e6, dead: /orcid/}); orcid.rt.wikidataJSON = async () => ({});
  assert.equal((await orcid.rt.findPortraits(people)).none, 0);
  assert.ok(Object.values(orcid.rt.portraitCache()).every(known => !known.checkedAt), 'asked again next time');
  orcid.down = 0; orcid.pass(60_000);
  assert.equal((await orcid.rt.findPortraits(people)).none, 8, 'answered: there is none');
  // The profiles that name the ORCID did not come: nobody without one was looked for.
  const profiles = world(t, {from: 0, down: 1e6, dead: /openalex/}); profiles.rt.wikidataJSON = async () => ({});
  const unnamed = [...people.slice(0, 2), {id: 'A90', name: 'No ORCID yet'}];
  assert.equal((await profiles.rt.findPortraits(unnamed)).none, 2);
  assert.deepEqual(Object.entries(profiles.rt.portraitCache()).filter(([, known]) => known.checkedAt).map(([id]) => id).sort(), ['A1', 'A2']);
});

test('the list of citing papers that was just asked for is not the one that makes room for itself', t => {
  const w = world(t), rt = w.rt, list = n => ({citers: Array.from({length: n}, (_, i) => ({id: 'W' + i, title: 'x'.repeat(80)}))});
  rt.saveRoom = 1000; rt.cache.citedBy = {'1:NEW': {...list(400), checkedAt: '2026-12-30T10:00:00Z'}, '1:OLD': {...list(20), checkedAt: '2026-01-01T00:00:00Z'}, '1:MID': {...list(20), checkedAt: '2026-06-01T00:00:00Z'}};
  assert.ok(rt.makeRoom(50_000) > 0);
  assert.deepEqual(Object.keys(rt.cache.citedBy), ['1:NEW']);
  assert.equal(rt.makeRoom(50_000), 0);
});

test('of several lists asked for at once none makes room for another', t => {
  const w = world(t), rt = w.rt, ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString(), list = minutes => ({citers: [{id: 'W1', title: 'x'.repeat(9000)}], checkedAt: ago(minutes)});
  rt.saveRoom = 1000; rt.cache.citedBy = {'1:A': list(4), '1:B': list(2), '1:C': list(0), '1:OLD': list(60)};
  rt.makeRoom(20_000);
  assert.deepEqual(Object.keys(rt.cache.citedBy), ['1:A', '1:B', '1:C']);
});

test('a fill goes on with the services that answer, and names each one that does not', async t => {
  const fill = async dead => {
    const w = world(t, {from: 0, down: dead ? 1e6 : 0, dead}), rt = w.rt, list = papers(60);
    Object.assign(rt, {libraryItems: async () => list, itemsNeedingSignals: async () => list, currentLibraryID: () => 1}); rt.cache.watchedAuthors = [{id: 'A1', name: 'One'}];
    const report = await rt.backfill({});
    assert.equal(report.stage, 'done'); assert.equal(report.budgetGone, !!dead);
    return {report, said: rt.backfillSummary(report)};
  };
  const crossref = await fill(/crossref/);
  assert.equal(crossref.report.signals.budgetGone, true); assert.equal(crossref.report.journals.missing, 60); assert.equal(crossref.report.authors.budgetGone, false);
  assert.match(crossref.said, new RegExp(`남은 문헌: ${crossref.report.signals.remaining}편`));
  assert.match(crossref.said, /Crossref 서버에 일시적인 문제가 있습니다\(503\)/); assert.doesNotMatch(crossref.said, /OpenAlex 서버/);
  const openalex = await fill(/openalex/);
  assert.equal(openalex.report.signals.budgetGone, false, 'retractions are asked of Crossref'); assert.equal(openalex.report.journals.budgetGone, true);
  assert.match(openalex.said, /^인용 목록: 0편 .* 조회 실패 60$/m, 'two requests of fifty and ten papers are sixty papers that were not answered for');
  assert.equal(openalex.said.match(/OpenAlex 서버에 일시적인 문제가 있습니다/g).length, 1, openalex.said);
  assert.doesNotMatch((await fill(null)).said, /다시 실행하면/);
});

test('the service a run names is the one it stopped at, whatever was refused since', async t => {
  const w = world(t, {from: 0, down: 1e6, dead: /europepmc/}), r = await w.rt.previewSupplementary(papers(40));
  assert.equal(r.budgetGone, true);
  w.rt.Z.HTTP.request = async () => ({status: 429, response: {reason: 'daily_budget', retryAfter: 3600}, getResponseHeader: () => null});
  await assert.rejects(w.rt.discoverJSON('https://api.openalex.org/works?filter=x'));
  assert.match(w.rt.leftNote(r), /Europe PMC/); assert.doesNotMatch(w.rt.leftNote(r), /OpenAlex/);
  assert.match(w.rt.refusedNote(), /OpenAlex/);
});

test('a few papers and what goes on unasked do not wait for a service: only a run does', async t => {
  const pressed = async (host, of) => {
    const w = world(t, {from: 0, down: 1e6}), url = i => `https://${host}/works/${i}`;
    for (let i = 0; i < Web.FEW; i++) await Runtime.web(w.rt).read(url(i), {again: 0}).catch(() => {});
    const from = w.took(); w.status.length = 0; await of(w.rt);
    return {waited: w.status.length > 0, took: w.took() - from};
  };
  const both = [['www.ebi.ac.uk/europepmc', (rt, n) => rt.previewSupplementary(papers(n))], ['www.ebi.ac.uk/europepmc', (rt, n) => rt.downloadSupplementary(papers(n))],
    ['api.crossref.org', (rt, n) => rt.refreshPaperSignals(papers(n))], ['api.openalex.org', (rt, n) => rt.refreshCitations(papers(n), {force: true, syncExtra: false})],
    ['api.openalex.org', (rt, n) => rt.sweepPaperWorks(papers(n), {force: true})]];
  for (const [host, of] of both) {
    const few = await pressed(host, rt => of(rt, 3)), many = await pressed(host, rt => of(rt, Runtime.RUN));
    assert.deepEqual([few.waited, many.waited], [false, true], String(of)); assert.ok(few.took < 20, few.took + ' s');
  }
  for (const how of [{background: true}, {unasked: true}])
    assert.equal((await pressed('api.openalex.org', rt => rt.refreshCitations(papers(60), {...how, force: true, syncExtra: false}))).waited, false);
});

test('the marks on followed authors\' news do not hold the news back', async t => {
  const w = world(t, {from: 0, down: 1e6, dead: /crossref/});
  w.rt.cache.watchedAuthors = [{id: 'A1', name: 'One', news: Array.from({length: 40}, (_, i) => ({id: 'W' + i, doi: '10.1000/n' + i, title: 'News ' + i}))}];
  assert.deepEqual(await w.rt.sweepWatchedSignals(), {checked: 0, flagged: 0, total: 40});
  assert.ok(w.took() < 15, w.took() + ' s'); assert.ok(w.sent <= 10, w.sent + ' requests'); assert.deepEqual(w.status, []);
  w.down = 0; w.pass(60_000);
  assert.equal((await w.rt.sweepWatchedSignals()).checked, 40, 'left for the next check');
});

test('nobody is written down as without a photo while Wikidata cannot be asked, and only the reader\'s own press looks again at once', async t => {
  const w = world(t, {from: 0, down: 1e6, dead: /wikidata/}), rt = w.rt, day = 864e5;
  const people = rt.cache.watchedAuthors = [{id: 'A1', name: 'One', orcid: '0000-0002-1825-0091'}, {id: 'A2', name: 'Two', orcid: '0000-0002-1825-0092'}];
  const asked = async of => { const before = w.sent; await of(); return w.sent - before; };
  assert.equal((await rt.findWatchedPortraits({quiet: true})).busy, true);
  assert.ok(Object.values(rt.portraitCache()).every(known => !known.checkedAt));
  // The page of one of them opened again, and the pass that follows a look for news.
  assert.equal(await asked(() => rt.fetchPortrait(people[0])), 0);
  assert.equal(rt.portraitsDue(), 0); assert.equal(await asked(() => rt.findWatchedPortraits({quiet: true})), 0);
  assert.ok(await asked(() => rt.findWatchedPortraits()) >= 3, 'the button');
  w.pass(1.1 * day); assert.ok(await asked(() => rt.fetchPortrait(people[0])) >= 2, 'their page the next day'); assert.equal(rt.portraitsDue(), 0);
  w.pass(7 * day); assert.equal(rt.portraitsDue(), 2, 'everybody after a week');
  w.down = 0; assert.equal((await rt.findWatchedPortraits({quiet: true})).none, 2); assert.equal(rt.portraitsDue(), 0);
  assert.ok(Object.values(rt.portraitCache()).every(known => known.checkedAt && !known.busyAt), 'answered: there is none');
  // Two on hold and one newly followed: a press during the quiet pass for that one is for all three, and two presses are one search.
  w.down = 1e9; for (const known of Object.values(rt.portraitCache())) { delete known.checkedAt; known.busyAt = Date.now(); }
  people.push({id: 'A3', name: 'Three', orcid: '0000-0002-1825-0093'});
  const [quiet, press, again] = await Promise.all([rt.findWatchedPortraits({quiet: true}), rt.findWatchedPortraits(), rt.findWatchedPortraits()]);
  assert.deepEqual([quiet.asked, press.asked], [1, 3]); assert.equal(press === again, true); assert.equal(rt.portraitJob, null);
});

test('the papers left after a refusal are all that have no answer, the ones that failed on the way to it too', async t => {
  const lists = world(t, {from: 0.4, down: 1e6}), r = await lists.rt.sweepPaperWorks(papers(600));
  assert.equal(r.budgetGone, true); assert.ok(r.asked >= 50 && r.errors >= 50, JSON.stringify(r)); assert.equal(r.asked + r.remaining, 600);
  // Of the citing papers the ones kept from before are not asked for, so they are not left either.
  const w = world(t, {down: 1e6}), list = papers(300);
  w.rt.paperWorks = () => Object.fromEntries(list.slice(0, 280).map(p => ['1:' + p.key, {openalex: 'W' + p.id}]));
  w.rt.cache.citedBy = Object.fromEntries(list.slice(230, 260).map(p => ['1:' + p.key, {citers: [], checkedAt: new Date(Date.now()).toISOString()}]));
  const c = await w.rt.sweepCitedBy(list);
  assert.equal(c.budgetGone, true); assert.ok(c.asked > 10 && c.errors > 0); assert.equal(c.asked + c.remaining, 250);
});

test('what the reader stops did not fail: it is left for the next run', async t => {
  const stop = async (of, at = 3) => {
    const w = world(t), controller = new AbortController(), send = w.rt.Z.HTTP.request;
    w.rt.Z.HTTP.request = (...what) => { if (w.sent === at) controller.abort(); return send(...what); };
    const r = await of(w.rt, controller.signal);
    assert.equal(w.sent, at + 1, 'nothing is sent after it'); assert.equal(r.budgetGone || false, false); assert.deepEqual(w.logged, []);
    return {w, r};
  };
  const {w, r} = await stop((rt, signal) => rt.sweepPaperWorks(papers(600), {signal}));
  assert.deepEqual([r.asked, r.errors], [150, 0]);
  // Stopped before it came to the retractions, a fill says nothing of them.
  assert.doesNotMatch(w.rt.backfillSummary({stage: 'works', works: r, budgetGone: false}), /조회 실패|철회/);
  assert.match(w.rt.backfillSummary({stage: 'done', works: r, budgetGone: false}), /더 확인할 문헌이 없습니다/);
  const cited = await stop((rt, signal) => { rt.paperWorks = () => Object.fromEntries(papers(20).map(p => ['1:' + p.key, {openalex: 'W' + p.id}])); return rt.sweepCitedBy(papers(20), {signal}); });
  assert.deepEqual([cited.r.asked, cited.r.errors], [3, 0]);
  const marks = (await stop((rt, signal) => rt.refreshPaperSignals(papers(20), {signal}))).r;
  assert.equal(marks.error, 0); assert.equal(marks.ok + marks.remaining, 20);
  const journals = (await stop((rt, signal) => rt.refreshJournalCitedness(papers(20), {signal}))).r;
  assert.deepEqual([journals.failed, journals.missing + journals.remaining], [0, 20]);
  // 120 followed authors: three requests say where they are now, the fourth is the first that asks for their papers.
  const people = Array.from({length: 120}, (_, i) => ({id: 'A' + (i + 1), name: 'Person ' + i}));
  const news = await stop((rt, signal) => { Object.assign(rt, {libraryItems: async () => [], currentLibraryID: () => 1}); rt.cache.watchedAuthors = people; return rt.sweepWatchedAuthors({signal}); });
  assert.deepEqual([news.r.failed, news.r.checked, news.r.remaining], [0, 0, 3]); assert.ok(news.w.rt.watchedAuthors().every(row => !row.sweptAt));
  assert.equal(news.w.rt.backfillSummary({stage: 'authors', authors: news.r, signals: {ok: 1}, budgetGone: false}).includes('저자'), false, 'nobody was asked about');
});

test('the followed authors whose lists were read to the end are checked and dated, whatever stopped the list after them', async t => {
  const paper = {id: 'https://openalex.org/W9', display_name: 'New', publication_year: 2027, publication_date: '2027-01-14', type: 'article', authorships: [{author: {id: 'https://openalex.org/A120', display_name: 'Person 119'}, institutions: []}]};
  for (const how of ['refused', 'stopped']) {
    // Lists of fifty, fifty and twenty people. The last has a second page, and that is not given.
    const w = world(t), send = w.rt.Z.HTTP.request, controller = new AbortController(), people = Array.from({length: 120}, (_, i) => ({id: 'A' + (i + 1), name: 'Person ' + i}));
    let pages = 0;
    const answer = (status, response, wait = null) => ({status, response, responseText: '', getResponseHeader: name => /^retry-after$/i.test(name) ? wait : null});
    w.rt.Z.HTTP.request = async (method, url, options) => {
      if (!/authorships|author\.id/.test(url)) return send(method, url, options);
      if (++pages === 3) return answer(200, {results: [paper], meta: {next_cursor: 'c2'}});
      if (pages !== 4) return send(method, url, options);
      if (how === 'refused') return answer(429, {reason: 'daily_budget', retryAfter: 40000}, '40000');
      controller.abort(); return send(method, url, options);
    };
    Object.assign(w.rt, {libraryItems: async () => [], currentLibraryID: () => 1}); w.rt.cache.watchedAuthors = people;
    const r = await w.rt.sweepWatchedAuthors({signal: controller.signal}), rows = () => w.rt.watchedAuthors(), dated = () => rows().filter(row => row.sweptAt).length;
    assert.deepEqual([how, r.budgetGone, r.remaining, r.checked, dated()], [how, how === 'refused', 1, 100, 100]);
    assert.match(w.rt.backfillSummary({stage: 'authors', authors: r, budgetGone: r.budgetGone}), /^관심 저자: 100명 확인/m);
    // What the cut-off list did find is kept, and the next run goes on from there.
    const last = rows().find(row => row.id === 'A120'), has = () => [...(last.news || []), ...(last.unverified || [])].filter(work => work.id === 'W9').length;
    assert.deepEqual([has(), last.sweptAt, last.resume?.cursor], [1, undefined, 'c2']);
    w.pass(5e7); assert.equal((await w.rt.sweepWatchedAuthors()).checked, 120); assert.deepEqual([dated(), has()], [120, 1]);
  }
});

test('five papers Crossref will not look up do not keep the ones behind them from being looked at', async t => {
  const w = world(t), send = w.rt.Z.HTTP.request, news = (n, name) => Array.from({length: n}, (_, i) => ({id: 'W' + name + i, doi: '10.1000/' + name + i, title: 'News ' + i}));
  w.rt.Z.HTTP.request = async (method, url, options) => /odd/.test(url) ? {status: 400, response: null, getResponseHeader: () => null} : send(method, url, options);
  w.rt.cache.watchedAuthors = [{id: 'A1', name: 'One', news: [...news(5, 'odd'), ...news(20, 'n')]}];
  assert.deepEqual(await w.rt.sweepWatchedSignals(), {checked: 20, flagged: 0, total: 25});
});

test('followed authors a server failed for are counted as people, apart from the ones who were checked', async t => {
  const w = world(t), send = w.rt.Z.HTTP.request, people = Array.from({length: 60}, (_, i) => ({id: 'A' + (i + 1), name: 'Person ' + i, ...(i < 5 ? {alsoIds: ['A' + (i + 901)]} : {})}));
  let works = 0;
  w.rt.Z.HTTP.request = async (method, url, options) => /authorships|author\.id/.test(url) && works++ < 2 ? {status: 500, response: null, getResponseHeader: () => null} : send(method, url, options);
  Object.assign(w.rt, {libraryItems: async () => [], currentLibraryID: () => 1}); w.rt.cache.watchedAuthors = people;
  const r = await w.rt.sweepWatchedAuthors();
  assert.ok(works >= 3, 'asked, asked once more, and the second batch'); assert.equal(r.budgetGone, false); assert.ok(r.failed >= 45 && r.failed <= 50, String(r.failed)); assert.equal(r.checked + r.failed, 60);
  const said = w.rt.backfillSummary({stage: 'done', authors: r, budgetGone: false});
  assert.match(said, new RegExp(`^관심 저자: ${r.checked}명 확인, 새 논문 없음\\n관심 저자 ${r.failed}명은 서버 오류로 확인하지 못했습니다`, 'm'));
});
