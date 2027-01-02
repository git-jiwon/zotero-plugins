/* What the columns IF, citations and corresponding author show, as it is given to what shows the same papers elsewhere
   (runtime.js, figuresOf; test/record-sync.test.mjs has how it goes there). Every paper, journal and person is made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const Model = require('../src/data.js'), Runtime = require('../src/runtime.js');
const MEAN = 'openalex-2yr-mean-citedness', DAY = '2026-12-30', THEN = DAY + 'T01:02:03.000Z';
const TABLE = [
  {title: 'Journal of Both', aliases: [], issns: ['1234-5679'], impactFactor: 18.92, year: null, metric: MEAN, sourceURL: 'https://openalex.org/S1', checkedAt: '2026-09-22'},
  {title: 'Journal of the Mean', aliases: [], issns: ['2049-3630'], impactFactor: 7.5, year: null, metric: MEAN, sourceURL: 'https://openalex.org/S2', checkedAt: '2026-09-22'},
  {title: 'Journal of Both', aliases: [], issns: ['1234-5679'], impactFactor: 56.1, year: 2024, sourceURL: 'https://www.nature.com/metrics', checkedAt: '2026-09-13', evidence: '2024 JIF column.'}
];
const KIM = {name: 'Minji Kim', institution: 'A Made-up University', country: 'kr', position: 'first'}, LEE = {name: 'Ada Lee', institution: 'Another Made-up University', country: 'GB', corresponding: true, position: 'middle'}, ROE = {name: 'Richard Roe', position: 'last'};
const work = (doi, more) => ({v: 2, doi, openalex: 'W1', year: 2020, citations: 124, people: [KIM, LEE, ROE], checkedAt: THEN, ...more});

/* `papers`: {key: the fields of a paper}, in the reader's own library unless it says `in`, which is a group (9) or a feed (12).
   `unread`: the libraries that Zotero has not read since its start. */
function library(papers, {store = {}, legacy = {}, unread = []} = {}) {
  const Z = {
    locale: 'ko-KR', errors: [], debug() {}, logError(error) { Z.errors.push(error); }, observers: [],
    ItemTreeManager: {registerColumn: options => options.dataKey, unregisterColumn() {}, refreshColumns() {}}, PreferencePanes: {register: async () => 'pane', unregister() {}},
    Prefs: {get: () => undefined, set() {}, registerObserver: () => 1, unregisterObserver() {}}, getMainWindow: () => null, getMainWindows: () => [],
    Notifier: {registerObserver(observer, types) { Z.observers.push({observer, types}); return Z.observers.length; }, unregisterObserver() {}}
  };
  const libraries = [[1, 'user'], [9, 'group'], [12, 'feed']].map(([libraryID, libraryType]) => ({libraryID, libraryType, editable: true, getDataLoaded: what => what === 'item' && !unread.includes(libraryID)}));
  const items = Object.entries(papers).map(([key, {in: libraryID = 1, creators = [], regular = true, ...fields}], i) => ({
    id: i + 1, key, libraryID, itemType: 'journalArticle', dateAdded: '2026-01-01 00:00:00', deleted: false, isRegularItem: () => regular, isEditable: () => true,
    getField(name) { if (unread.includes(libraryID)) throw new Error('not loaded'); return String(fields[name] ?? ''); }, set(name, value) { fields[name] = value; },
    getTags: () => [], getAttachments: () => [], getNotes: () => [], getCollections: () => [], getCreators: () => creators
  }));
  Z.Libraries = {userLibraryID: 1, get: id => libraries.find(one => one.libraryID === id), getAll: () => libraries};
  Z.Items = {get: id => items.find(item => item.id === id) || false, getAll: async id => { assert.ok(!unread.includes(id), 'nobody asks for what was not read'); return items.filter(item => item.libraryID === id); }};
  const plugin = new Runtime({Zotero: Z, model: Model, catalog: TABLE, legacy, marquee: {attach: () => () => {}}, reading: {attach: () => () => {}}, storage: {read: async () => ({schema: 1, items: {}, ...structuredClone(store)}), write: async () => {}}});
  return {plugin, Z, unread, item: key => items.find(item => item.key === key), start: () => plugin.start({id: 'test@figures', version: '0.1', rootURI: 'file:///figures/'}),
    shown: () => plugin.figuresShown({nameOf: item => (item.libraryID === 1 ? 'u-' : 'g77-') + item.key})};
}
const identityOf = (plugin, item) => plugin.citationTools.identity(plugin.citationRecord(item));

test('how often a paper is cited goes with the day of the count; what was asked for in vain is null, and what was not asked for is left out', async () => {
  const doi = key => '10.1000/' + key.toLowerCase();
  const keys = ['SWEPT', 'LOOKED', 'WRITTEN', 'TYPED', 'OLDER', 'UNKNOWN', 'VAIN', 'FAILED', 'RENAMED', 'NEVER', 'NODOI', 'ZERO'];
  const lib = library({...Object.fromEntries(keys.map(key => [key, {title: 'Paper ' + key, DOI: doi(key), date: '2020'}])), WRITTEN: {title: 'Written', extra: 'Citations: 30 (OpenAlex, 2026-12-01)'}, TYPED: {title: 'Typed', extra: 'Citations: 31'}, NODOI: {title: 'No DOI'}},
    {legacy: {OLDER: {citedCount: {'Total(DOI)': '439'}}}, store: {works: {'1:SWEPT': work(doi('swept')), '1:ZERO': work(doi('zero'), {citations: 0}), '1:UNKNOWN': {doi: doi('unknown'), missing: true, checkedAt: THEN}, '1:RENAMED': work('10.1000/before'), '1:NODOI': {doi: '', missing: true, checkedAt: THEN}}}});
  await lib.start(); const {plugin} = lib, {items} = plugin.cache, id = key => identityOf(plugin, lib.item(key));
  items['1:LOOKED'] = {citationLookup: {status: 'ok', identity: id('LOOKED'), count: 55, source: 'Crossref', checkedAt: '2026-11-05T00:00:00.000Z'}};
  items['1:VAIN'] = {citationAttempt: {status: 'not-found', identity: id('VAIN'), checkedAt: '2026-10-04T00:00:00.000Z'}};
  items['1:FAILED'] = {citationAttempt: {status: 'error', identity: id('FAILED'), checkedAt: '2026-10-04T00:00:00.000Z'}};
  try {
    const said = key => { const {c, at, old} = plugin.figuresOf(lib.item(key)); return [c, at, old]; }, left = undefined;
    assert.deepEqual(Object.fromEntries(keys.map(key => [key, said(key)])), {
      SWEPT: [124, DAY, left], LOOKED: [55, '2026-11-05', left], WRITTEN: [30, '2026-12-01', left], TYPED: [31, left, left], OLDER: [439, left, 1], ZERO: [0, DAY, left],
      UNKNOWN: [null, DAY, left], VAIN: [null, '2026-10-04', left], NODOI: [null, DAY, left], FAILED: [left, left, left], RENAMED: [left, left, left], NEVER: [left, left, left]
    });
    assert.deepEqual(keys.map(key => plugin.displayValue('citations', lib.item(key))), keys.map(key => String(said(key)[0] ?? '')), 'as the column has it');
    // The paper's DOI was put right since it was asked for in vain: nobody has asked for this one.
    lib.item('UNKNOWN').set('DOI', '10.1000/right'); lib.item('VAIN').set('DOI', '10.1000/right'); assert.deepEqual(['UNKNOWN', 'VAIN'].map(said), [[left, left, left], [left, left, left]]);
  } finally { await plugin.stop(); }
});

test('who answers for a paper goes with institution, country and how many others do, and whether that is known or the custom', async () => {
  const people = {KNOWN: [KIM, LEE, ROE], CUSTOM: [KIM, {...LEE, corresponding: false}, ROE], ALONE: [KIM], SEVERAL: [{...KIM, corresponding: true}, LEE, {...ROE, corresponding: true}], FIRST: [{...KIM, corresponding: true}, ROE], NOBODY: []};
  const keys = [...Object.keys(people), 'UNKNOWN', 'NEVER'], lib = library(Object.fromEntries(keys.map(key => [key, {title: key, DOI: '10.1000/' + key.toLowerCase()}])),
    {store: {works: {...Object.fromEntries(Object.entries(people).map(([key, list]) => ['1:' + key, work('10.1000/' + key.toLowerCase(), {people: list})])), '1:UNKNOWN': {doi: '10.1000/unknown', missing: true, checkedAt: THEN}}}});
  await lib.start();
  try {
    const kim = ['Minji Kim', 'A Made-up University', 'KR'], lee = ['Ada Lee', 'Another Made-up University', 'GB'], roe = ['Richard Roe', '', ''], who = key => lib.plugin.figuresOf(lib.item(key)).a;
    assert.deepEqual(Object.fromEntries(keys.map(key => [key, who(key)])), {KNOWN: [...lee, 0, 1], CUSTOM: [...roe, 0, 0], ALONE: [...kim, 0, 0], SEVERAL: [...roe, 2, 1], FIRST: [...kim, 0, 1], NOBODY: null, UNKNOWN: null, NEVER: undefined});
    for (const key of keys) assert.equal(lib.plugin.value('correspondingAuthor', lib.item(key)), who(key)?.[0] ?? '', 'as the column has it');
  } finally { await lib.plugin.stop(); }
});

test('the impact factor goes with its year, OpenAlex\'s mean with "~" and a renamed journal\'s with the name it has now; what has none is null, and what was not asked for is left out', async () => {
  const key = (name, issn = '') => require('../src/journal-metrics.js').cacheKey({name, issn}), answer = (name, citedness, more) => ({v: 2, citedness, recent: 90, type: 'journal', name, openAlexID: 'S9', checkedAt: '2026-12-16T01:02:03.000Z', ...more});
  const lib = library({
    BOTH: {publicationTitle: 'Journal of Both', ISSN: '1234-5679'}, TABLE: {publicationTitle: 'Journal of the Mean'}, ASKED: {publicationTitle: 'Journal of Answers'}, NONE: {publicationTitle: 'Journal of None'}, NEVER: {publicationTitle: 'Journal of Nobody'},
    TYPED: {publicationTitle: 'Journal of Answers', extra: 'Impact Factor: 42'}, AFTER: {publicationTitle: 'Annals of Yesterday', ISSN: '1234-5679'}, BEFORE: {publicationTitle: 'Journal of General Microbiology', date: '1976'}, PLAIN: {title: 'No journal'}, SERIES: {ISSN: '2049-3630'}
  }, {store: {journalMetrics: {[key('Journal of Answers')]: answer('Journal of Answers', 3.25), [key('Journal of None')]: answer('Journal of None', null)}}});
  await lib.start();
  try {
    const keys = ['BOTH', 'TABLE', 'ASKED', 'NONE', 'NEVER', 'TYPED', 'AFTER', 'BEFORE', 'PLAIN', 'SERIES'], {items, means} = await lib.shown();
    assert.deepEqual(Object.fromEntries(keys.map(key => [key, items['u-' + key].f])), {BOTH: [56.1, 2024, ''], TABLE: [7.5, null, '~'], ASKED: [3.25, null, '~'], NONE: null, NEVER: undefined, TYPED: [42, null, ''], AFTER: [56.1, 2024, 'Journal of Both'], BEFORE: null, PLAIN: null, SERIES: null});
    for (const key of keys) assert.equal(lib.plugin.displayValue('if', lib.item(key)), String(items['u-' + key].f?.[0] ?? ''), key + ' as the column has it');
    // By journal, for the papers that this list does not have: what stands for an impact factor, and the day it was asked for.
    assert.deepEqual(means, {[key('Journal of the Mean')]: [7.5, '2026-09-22'], [key('Journal of Answers')]: [3.25, '2026-12-16']});
  } finally { await lib.plugin.stop(); }
});

test('all papers of the library and of the groups are there, and looking leaves nothing behind', async () => {
  const one = {title: 'A paper', DOI: '10.1000/a', publicationTitle: 'Journal of Both'}, lib = library({OWN: one, GROUP: {...one, in: 9}, NEWS: {...one, in: 12}, PDF: {...one, regular: false}, BROKEN: one, LATER: one}, {store: {works: {'1:OWN': work('10.1000/a')}}, unread: [9]}), {plugin, unread} = lib;
  await lib.start(); await plugin.flush?.();
  try {
    lib.item('BROKEN').getCreators = () => { throw new Error('made up'); };
    const kept = () => [JSON.stringify([plugin.cache.items, plugin.cache.works]), plugin.dirty, plugin.stateGeneration], before = kept(), mark = plugin.figuresMark(); let turns = 0;
    const first = await plugin.figuresShown({nameOf: item => 'u-' + item.key, turn: async () => { turns++; }});
    assert.deepEqual([Object.keys(first.items).sort(), first.unread, turns], [['u-LATER', 'u-OWN'], [9], 4], 'what cannot be worked out is left out, and the others are there');
    assert.deepEqual(first.items['u-OWN'], {c: 124, at: DAY, f: [56.1, 2024, ''], a: ['Ada Lee', 'Another Made-up University', 'GB', 0, 1]}); assert.deepEqual(first.items['u-LATER'], {f: [56.1, 2024, '']});
    assert.deepEqual(lib.Z.errors.splice(0).map(String), ['Error: made up']); assert.deepEqual(kept(), before); assert.equal(plugin.figuresMark(), mark);
    // The same again once the list has shown it: the paper has a row in the store by then.
    plugin.state(lib.item('OWN')); assert.deepEqual((await lib.shown()).items['u-OWN'], first.items['u-OWN']);
    // Another mark: a group was left before it was opened, one was opened, a paper was changed, something was written. Feeds are nothing to it.
    const libraries = lib.Z.Libraries.getAll(), [group, feed] = libraries.splice(1, 2); assert.notEqual(plugin.figuresMark(), mark); libraries.push(group); assert.equal(plugin.figuresMark(), mark); libraries.push(feed);
    unread.pop(); const opened = plugin.figuresMark(); assert.notEqual(opened, mark); lib.item('BROKEN').getCreators = () => [];
    const all = await lib.shown(); assert.deepEqual([Object.keys(all.items).sort(), all.unread], [['g77-GROUP', 'u-BROKEN', 'u-LATER', 'u-OWN'], []]);
    for (const {observer, types} of lib.Z.observers) if (types.includes('item')) await observer.notify('redraw', 'item', [1], {}); assert.equal(plugin.figuresMark(), opened, 'drawn again, and the same');
    for (const {observer, types} of lib.Z.observers) if (types.includes('item')) await observer.notify('modify', 'item', [1], {}); const changed = plugin.figuresMark(); assert.notEqual(changed, opened);
    plugin.dirty = true; assert.notEqual(plugin.figuresMark(), changed);
  } finally { await plugin.stop(); }
});
