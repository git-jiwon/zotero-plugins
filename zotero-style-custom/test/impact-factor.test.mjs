/* The IF column has a journal's impact factor, and OpenAlex's two-year mean
   citedness with a "~" where none is known. The mean, a different figure, is
   never kept or handed on as an impact factor. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const Model = require('../src/data.js');
const Runtime = require('../src/runtime.js');
const Journals = require('../src/journals.js');
const Facts = require('../src/library-facts.js');
require('../src/i18n.js').use('ko-KR');

const MEAN = 'openalex-2yr-mean-citedness';
const page = (title, issns, impactFactor, over = {}) => ({title, aliases: [], issns, impactFactor, year: 2025,
  sourceURL: 'https://www.nature.com/metrics', checkedAt: '2026-09-13', evidence: '2025 JIF column.', ...over});
const mean = (title, issns, impactFactor, over = {}) => ({title, aliases: [], issns, impactFactor, year: null, metric: MEAN,
  sourceURL: 'https://openalex.org/S1', checkedAt: '2026-09-22', ...over});
const paper = fields => ({getField: key => fields[key] || ''});
const shipped = file => JSON.parse(fs.readFileSync(new URL('../data/' + file, import.meta.url), 'utf8'));
const publishers = () => [...shipped('if-nature-springer.json'), ...shipped('if-other-publishers.json')];

// A journal with both figures, one with OpenAlex's only, one with none.
const TABLE = [
  mean('Journal of Both', ['1234-5679'], 18.92),
  mean('Journal of the Mean', ['2049-3630'], 7.5),
  page('Journal of Both', ['1234-5679'], 56.1)
];

function library({catalog = TABLE, items = {}, extra = {}} = {}) {
  const prefs = new Map([['extensions.style-custom.language', 'ko-KR']]), refs = [];
  const Z = {
    locale: 'ko-KR', debug() {}, logError(error) { throw error; },
    Libraries: {userLibraryID: 1, get: () => ({editable: true, libraryType: 'user'}), getAll: () => [{libraryID: 1, libraryType: 'user'}]},
    ItemTreeManager: {registerColumn: options => options.dataKey, unregisterColumn() {}, refreshColumns() {}},
    PreferencePanes: {register: async () => 'pane', unregister() {}},
    Prefs: {get: name => prefs.get(name), set: (name, value) => prefs.set(name, value), registerObserver: () => 1, unregisterObserver() {}},
    Items: {getAll: async () => refs, get: id => refs.find(item => item.id === id)}, getMainWindow: () => null
  };
  const stored = {schema: 1, items, ...extra};
  const plugin = new Runtime({Zotero: Z, model: Model, catalog, marquee: {attach: () => () => {}}, reading: {attach: () => () => {}},
    storage: {read: async () => stored, write: async () => {}}});
  const add = (id, fields) => {
    const item = {id, key: 'K' + id, libraryID: 1, itemType: 'journalArticle', itemTypeID: 1, dateAdded: '2026-01-01 00:00:00', getField: name => String(fields[name] ?? ''), getTags: () => [],
      isRegularItem: () => true, isEditable: () => true, getAttachments: () => [], getNotes: () => [], getCollections: () => []};
    refs.push(item);
    return item;
  };
  return {plugin, Z, add, stored, start: () => plugin.start({id: 'test@if', version: '0.1', rootURI: 'file:///if/'})};
}

test('a paper shows the same impact factor whether it names its journal by title, by ISSN or by both', () => {
  // The publisher prints no ISSN, one of the two, or both: the paper's own record may have any of them.
  for (const issns of [[], ['1234-5679'], ['1234-5679', '2434-561X']]) {
    const index = Journals.create([mean('Journal of Both', ['1234-5679', '2434-561X'], 18.92), page('Journal of Both', issns, 56.1)]);
    for (const fields of [{publicationTitle: 'Journal of Both'}, {ISSN: '1234-5679'}, {publicationTitle: 'Journal of Both', ISSN: '1234-5679'},
      {publicationTitle: 'Journal of Both', ISSN: '2434-561X'}, {publicationTitle: 'The Journal of Both', ISSN: '1234-5679, 2434-561X'}, {journalAbbreviation: 'Journal of Both'}]) {
      const found = index.lookupDetail(paper(fields)), said = JSON.stringify([issns, fields]);
      assert.equal(found.record?.impactFactor, 56.1, said);
      assert.equal(found.estimate?.impactFactor, 18.92, said);
      assert.equal(index.lookup(paper(fields)).metric, undefined, said);
    }
  }
});

test('OpenAlex\'s figure is given as an estimate and never as the record', () => {
  const index = Journals.create(TABLE);
  for (const fields of [{publicationTitle: 'Journal of the Mean'}, {ISSN: '2049-3630'}]) {
    assert.equal(index.lookup(paper(fields)), null);
    assert.deepEqual([index.lookupDetail(paper(fields)).record, index.lookupDetail(paper(fields)).estimate.impactFactor], [null, 7.5]);
  }
  assert.deepEqual(index.lookupDetail(paper({publicationTitle: 'Journal of Neither'})), {record: null, estimate: null, successor: null, predates: false});
  // Two journals of one title are told apart by the ISSN; without one there is no figure of either kind.
  const two = Journals.create([mean('Twins', ['1234-5679'], 1.5), mean('Twins', ['2049-3630'], 9.5), page('Twins', ['2049-3630'], 11)]);
  assert.deepEqual([two.lookupDetail(paper({publicationTitle: 'Twins'})).record, two.lookupDetail(paper({publicationTitle: 'Twins'})).estimate], [null, null]);
  assert.equal(two.lookup(paper({publicationTitle: 'Twins', ISSN: '2049-3630'})).impactFactor, 11);
  assert.equal(two.lookup(paper({publicationTitle: 'Twins', ISSN: '1234-5679'})), null, 'the other one\'s impact factor is not lent to it');
  assert.equal(two.lookupDetail(paper({publicationTitle: 'Twins', ISSN: '1234-5679'})).estimate.impactFactor, 1.5);
  // A row without an ISSN under the same title does not dispute what the ISSN found; by the title alone the two disagree.
  const loose = Journals.create([mean('Loose', ['1234-5679'], 1.2), mean('Loose', [], 0.3), page('Loose', [], 5)]);
  const found = loose.lookupDetail(paper({publicationTitle: 'Loose', ISSN: '1234-5679'}));
  assert.deepEqual([found.record.impactFactor, found.estimate.impactFactor], [5, 1.2]);
  assert.equal(loose.lookupDetail(paper({publicationTitle: 'Loose'})).estimate, null);
});

test('a paper from before its journal had today\'s name has no impact factor, though it is registered with today\'s ISSN', () => {
  const index = Journals.create(publishers());
  for (const [former, issn, year, now] of [
    ['Bio/Technology', '0733-222X', 1996, 'Nature Biotechnology'], ['Bio/Technology (Nature Publishing Company)', '0733-222X', 1996, 'Nature Biotechnology'],
    ['Nature Structural Biology', '1545-9993', 2004, 'Nature Structural & Molecular Biology'],
    ['International Journal of Systematic Bacteriology', '1466-5026', 2000, 'International Journal of Systematic and Evolutionary Microbiology'],
    ['European Journal of Applied Microbiology', '1432-0614', 1984, 'Applied Microbiology and Biotechnology'],
    ['European Journal of Applied Microbiology and Biotechnology', '1432-0614', 1984, 'Applied Microbiology and Biotechnology'],
    ['Experientia', '1420-9071', 1997, 'Cellular and Molecular Life Sciences'],
    // The ü as it is, as a letter that did not come through, and without its dots.
    ...['Archiv für', 'Archiv f\ufffdr', 'Archiv fur', 'Archiv fuer'].map(archiv => [archiv + ' Mikrobiologie', '1432-072X', 1974, 'Archives of Microbiology']),
    ['Zeitschrift fur induktive Abstammungs- und Vererbungslehre', '1617-4623', 2001, 'Molecular Genetics and Genomics'],
    ['Biotechnology Techniques', '1573-6776', 2000, 'Biotechnology Letters'],
    ['Zeitschrift für Vererbungslehre', '1617-4623', 2001, 'Molecular Genetics and Genomics'],
    ['MGG Molecular & General Genetics', '1617-4623', 2001, 'Molecular Genetics and Genomics'],
    ['MIRCEN Journal of Applied Microbiology and Biotechnology', '1573-0972', 1990, 'World Journal of Microbiology and Biotechnology']
  ]) {
    const asked = date => index.lookupDetail(paper({publicationTitle: former, ISSN: issn, date: String(date)}));
    assert.deepEqual([asked(year - 1).record, asked(year - 1).predates], [null, true], former);
    // From that year on it is the same journal under its old name: the figure is given, with whose it is.
    assert.deepEqual([asked(year).record.title, asked(year).successor.to], [now, now], former);
    // Today's name is not a former one.
    const today = index.lookupDetail(paper({publicationTitle: now, ISSN: issn, date: String(year - 1)}));
    assert.deepEqual([today.record.title, today.successor], [now, null]);
  }
  // So it is where the table has nothing of the journal: an answer kept under today's name is not for the older paper either.
  const none = Journals.create([]), asked = date => none.lookupDetail(paper({publicationTitle: 'Journal of General Microbiology', date}));
  assert.deepEqual(['1976', '1994', ''].map(date => asked(date).predates), [true, false, false]);
  // An ISSN only OpenAlex's row has leads to the journal as well: a name that shares nothing with its own is told apart from it.
  const led = Journals.create([mean('Journal of Today', ['1234-5679', '2434-561X'], 2), page('Journal of Today', ['1234-5679'], 4)]);
  for (const issn of ['1234-5679', '2434-561X']) {
    assert.deepEqual([led.lookupDetail(paper({publicationTitle: 'Annals of Yesterday', ISSN: issn}))].map(found => [found.record.impactFactor, found.successor?.to]), [[4, 'Journal of Today']], issn);
    assert.equal(led.lookupDetail(paper({publicationTitle: 'J. Today', ISSN: issn})).successor, null, issn);
  }
});

test('a table of the reader\'s own: a former name it has is that journal, and a row of it without an ISSN stands over the publisher\'s', () => {
  const own = (title, issns, impactFactor, year) => page(title, issns, impactFactor, {year, authority: 'jcr', sourceURL: 'https://jcr.clarivate.com/jcr'});
  const then = Journals.create([own('Biotechnology for Biofuels', ['1754-6834'], 6.04, 2020)]);
  for (const date of ['2015', '2023', '']) {
    const found = then.lookupDetail(paper({publicationTitle: 'Biotechnology for Biofuels', ISSN: '1754-6834', date}));
    assert.deepEqual([found.record?.impactFactor, found.successor, found.predates], [6.04, null, false], 'dated ' + date);
  }
  const both = Journals.create([...TABLE, own('Journal of Both', [], 55.5, 2024)]);
  for (const fields of [{publicationTitle: 'Journal of Both'}, {ISSN: '1234-5679'}, {publicationTitle: 'Journal of Both', ISSN: '1234-5679'}])
    assert.equal(both.lookup(paper(fields)).impactFactor, 55.5, JSON.stringify(fields));
});

test('the tables that ship: every publisher\'s figure is found by title and by each ISSN, and no other figure is', () => {
  const official = publishers(), open = shipped('if-openalex.json');
  assert.ok(official.length >= 86 && official.length <= 100, 'a citation of publishers\' pages, not a copy of the JCR: ' + official.length);
  assert.equal(new Set(official.map(row => Journals.name(row.title))).size, official.length, 'one row for a journal');
  const index = Journals.create([...open, ...official]), titles = new Map();
  for (const row of open) { const name = Journals.name(row.title); titles.set(name, (titles.get(name) || 0) + 1); }
  for (const row of official) {
    assert.ok(!row.metric && row.issns.length && row.evidence && row.checkedAt, row.title);
    assert.doesNotMatch(row.sourceURL, /openalex\.org|clarivate\.com\/jcr/, row.title + ' names the publisher\'s page');
    for (const issn of row.issns) for (const fields of [{ISSN: issn}, {publicationTitle: row.title, ISSN: issn}])
      assert.equal(index.lookup(paper(fields)), row, row.title + ' ' + issn);
    // By its title alone, unless another journal has the same one.
    const shared = titles.get(Journals.name(row.title)) > 1, byTitle = index.lookup(paper({publicationTitle: row.title}));
    assert.ok(shared ? byTitle === null || byTitle === row : byTitle === row, row.title);
  }
  // Asked about each of OpenAlex's journals: none has its mean as the impact factor, and none has another journal's.
  const known = new Set(official);
  for (const row of open) {
    const found = index.lookup(paper({publicationTitle: row.title, ISSN: row.issns[0] || ''}));
    assert.ok(found === null || known.has(found) && (row.issns.length ? found.issns.some(issn => row.issns.includes(issn)) : Journals.name(found.title) === Journals.name(row.title)),
      row.title + ' ' + row.issns + ' was given ' + found?.title);
  }
  // PubMed writes a place after some names; the ISSN finds the journal, and the list and the table of journals have the same figures of it.
  for (const [publicationTitle, ISSN, official, mean] of [['Science (New York, N.Y.)', '0036-8075', false, true], ['Bioinformatics (Oxford, England)', '1367-4811', true, true]]) {
    const found = index.lookupDetail(paper({publicationTitle, ISSN}));
    assert.deepEqual([!!found.record, !!found.estimate, found.successor], [official, mean, null], publicationTitle);
  }
  // The ISSN an old volume has is in OpenAlex's row only. A journal of which there is only the mean has none for the older paper either.
  const asked = (publicationTitle, ISSN, date) => { const {record, estimate, successor, predates} = index.lookupDetail(paper({publicationTitle, ISSN, date})); return [!!record, !!estimate, successor?.to, predates]; };
  assert.deepEqual(asked('Archiv fur Mikrobiologie', '0003-9276', '1965'), [false, false, 'Archives of Microbiology', true]);
  assert.deepEqual(['2018', '2019'].map(date => asked('Standards in Genomic Sciences', '2524-6372', date)), [[false, false, 'Environmental Microbiome', true], [false, true, 'Environmental Microbiome', false]]);
});

test('where a journal has no known impact factor its IF cell has OpenAlex\'s mean, marked "~", from the start, and is blank only where there is neither', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, add, start} = library();
  const both = add(1, {publicationTitle: 'Journal of Both'}), only = add(2, {publicationTitle: 'Journal of the Mean', ISSN: '2049-3630'}), none = add(3, {publicationTitle: 'Journal of Neither'});
  const book = add(4, {title: 'A Book of the Mean', ISSN: '2049-3630'}), talk = add(5, {proceedingsTitle: 'Proceedings of the Mean', ISSN: '2049-3630'});
  await start();
  try {
    // An item that names no journal has none of its figures, whatever ISSN it has: a book's is its series', or a reviewing journal's.
    assert.deepEqual([book, talk].map(item => plugin.displayValue('if', item)), ['', '7.5']);
    assert.deepEqual([both, only, none].map(item => plugin.displayValue('if', item)), ['56.1', '7.5', '']);
    assert.deepEqual([both, only, none].map(item => plugin.displayValue('oaCitedness', item)), ['18.92', '7.5', '']);
    // Known for what it is: beside the impact factor of the paper, and not in its place.
    assert.deepEqual([both, only, none].map(item => [plugin.state(item).impactFactor, plugin.state(item).impactEstimate]),
      [[56.1, null], [null, {value: 7.5, name: 'Journal of the Mean', checkedAt: '2026-09-22'}], [null, null]]);
    assert.match(plugin.state(both).impactSource, /JIF 2025/);
    assert.equal(plugin.state(only).impactSource, null);
    // Drawn: the impact factor plain, the mean with its mark and in a quieter ink, or a dash; the tooltip says which it is and where it is from.
    const drawn = (key, item) => { window.ZoteroPane = {itemsView: {getRow: () => ({ref: item})}}; return plugin.renderCell(key, 0, '', {}, document); };
    assert.deepEqual([both, only, none].map(item => drawn('if', item).textContent), ['56.1', '~7.5', '—']);
    const ink = item => drawn('if', item).lastElementChild.style.color;
    assert.notEqual(ink(only), ink(both));
    assert.equal(ink(only), drawn('oaCitedness', only).lastElementChild.style.color, 'as in the column of the means');
    assert.equal(drawn('if', only).title, '≈ 7.5 · OpenAlex 2년 평균 피인용 · Journal of the Mean · checked 2026-09-22\n공식 IF를 찾지 못해 OpenAlex 값으로 채웠습니다. 대개 비슷하지만, 뉴스·논평이나 학회 초록을 많이 싣는 저널(Nature, Science, Lancet 등)은 공식 IF보다 많이 낮게 나옵니다.');
    assert.match(drawn('if', both).title, /IF 56\.1 .*JIF 2025/);
    assert.doesNotMatch(drawn('if', both).title, /OpenAlex/);
    assert.match(drawn('if', none).title, /공식 IF도, 쓸 만한 OpenAlex 값도 찾지 못했습니다/);
    assert.match(drawn('oaCitedness', only).textContent, /7\.5/);
    assert.deepEqual([both, only, none].map(item => plugin.publicationTags(item)), [['IF 56.1 (2025)'], ['IF ~7.5'], []]);
    // Sorted by the figure shown, of whichever kind; the blank ones stand apart.
    const keys = [both, only, none].map(item => plugin.value('if', item));
    assert.match(keys[1], /^1\|/);
    assert.ok(keys[1] < keys[0]);
    assert.doesNotMatch(keys[2], /^1\|/);
  }
  finally { await plugin.stop(); }
});

test('what OpenAlex answered about the journal stands before the table\'s mean, and a mean of nought is no figure', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, add, start} = library({catalog: [...TABLE, mean('Journal of Today', ['0028-0836'], 6, {sourceURL: 'https://api.openalex.org/sources/S77'})]});
  const only = add(1, {publicationTitle: 'Journal of the Mean', ISSN: '2049-3630'}), today = add(2, {publicationTitle: 'Journal of Today'}), none = add(3, {publicationTitle: 'Journal of Neither'});
  await start();
  try {
    const answer = (item, row) => {
      plugin.journalCache()[plugin.journalTools2.cacheKey(plugin.journalRecord(item))] = {v: 2, checkedAt: '2026-12-16T01:02:03.000Z', ...row};
      plugin.bumpState();   // as the write of an answer does
      window.ZoteroPane = {itemsView: {getRow: () => ({ref: item})}};
      const cell = plugin.renderCell('if', 0, '', {}, document);
      return [cell.textContent, cell.title.split('\n')[0]];
    };
    assert.deepEqual(answer(only, {name: 'The Journal of the Mean', citedness: 8.31, openAlexID: 'S1'}), ['~8.3', '≈ 8.31 · OpenAlex 2년 평균 피인용 · The Journal of the Mean · checked 2026-12-16']);
    assert.equal(answer(none, {name: 'Journal of Neither', citedness: 0.4, openAlexID: 'S5'})[0], '~0.4', 'a journal the table does not have');
    // Nought: a journal that has stopped, whose row in the table is the same record; or a second record, beside the journal's own in the table.
    assert.deepEqual(answer(today, {name: 'Journal of Today', citedness: 0, openAlexID: 'S77'}), ['—', '이 저널은 공식 IF도, 쓸 만한 OpenAlex 값도 찾지 못했습니다. 저널명과 ISSN을 확인하세요.']);
    assert.deepEqual(answer(today, {name: 'Journal of today', citedness: 0, openAlexID: 'S7'}), ['~6.0', '≈ 6 · OpenAlex 2년 평균 피인용 · Journal of Today · checked 2026-09-22']);
    assert.equal(answer(none, {name: 'Journal of Neither', citedness: 0, openAlexID: 'S5'})[0], '—');
    // OpenAlex knows the journal and has no mean for it, or does not know it: the table's.
    assert.equal(answer(today, {name: 'Journal of Today', citedness: null, openAlexID: 'S77'})[0], '~6.0');
    assert.equal(answer(today, {missing: true})[0], '~6.0');
  }
  finally { await plugin.stop(); }
});

test('the means that the IF column has are given by journal, with the day they are from, and only where it has no impact factor', async () => {
  const key = (name, issn = '') => require('../src/journal-metrics.js').cacheKey({name, issn});
  const lib = library({extra: {journalMetrics: {[key('Journal of Answers')]: {v: 2, citedness: 3.25, recent: 90, type: 'journal', name: 'Journal of Answers', openAlexID: 'S9', checkedAt: '2026-12-16T01:02:03.000Z'}, [key('Journal of None')]: {v: 2, citedness: null, checkedAt: '2026-12-16T01:02:03.000Z'}}}});
  const papers = [{publicationTitle: 'Journal of Both'}, {publicationTitle: 'Journal of the Mean'}, {publicationTitle: 'Journal of the Mean', title: 'Another paper of it'}, {publicationTitle: 'Journal of the Mean', ISSN: '2049-3630'}, {publicationTitle: 'Journal of Answers'}, {publicationTitle: 'Journal of None'}, {publicationTitle: 'Journal of Nobody'}, {title: 'No journal'}, {ISSN: '2049-3630'}].map((fields, i) => lib.add(i + 1, fields));
  await lib.start(); let turns = 0;
  const {means} = await lib.plugin.figuresShown({nameOf: item => item.key, turn: async () => { turns++; }});
  assert.deepEqual(means, {[key('Journal of the Mean')]: [7.5, '2026-09-22'], 'issn:20493630': [7.5, '2026-09-22'], [key('Journal of Answers')]: [3.25, '2026-12-16']}); assert.equal(turns, papers.length);
  // The figure is the one that the list has, for each of them.
  for (const item of papers) { const {impactFactor, impactEstimate} = lib.plugin.state(item), mean = means[lib.plugin.journalTools2.cacheKey(lib.plugin.journalRecord(item))]; assert.equal(impactEstimate?.value, item === papers.at(-1) ? undefined : mean?.[0]); assert.ok(impactFactor == null || !mean); }
});

test('an estimate found by the name alone, for a paper with another ISSN, is said to be a namesake\'s', () => {
  const index = Journals.create([mean('Applied Studies', ['2049-3630', '2434-561X'], 3.8), mean('Loose Leaves', [], 1.2), page('Journal of Both', [], 56.1), mean('Journal of Both', ['1234-5679'], 18.9)]);
  const says = fields => { const {estimate, namesake} = index.lookupDetail(paper(fields)); return [estimate?.impactFactor ?? null, namesake]; };
  assert.deepEqual(says({publicationTitle: 'Applied Studies', ISSN: '0028-0836'}), [3.8, true]);
  for (const ISSN of ['', '2049-3630', '2434561x', '0028-0836, 2049-3630', 'not an ISSN']) assert.deepEqual(says({publicationTitle: 'Applied Studies', ISSN}), [3.8, false], ISSN);
  assert.deepEqual(says({publicationTitle: 'Loose Leaves', ISSN: '0028-0836'}), [1.2, false], 'a row without an ISSN has none to differ by');
  assert.deepEqual(says({publicationTitle: 'Journal of Both', ISSN: '1234-5679'}), [18.9, false]);
  assert.deepEqual(says({publicationTitle: 'Journal of Both', ISSN: '0028-0836'}), [18.9, true]);
  assert.equal(index.lookupDetail(paper({publicationTitle: 'Journal of Both', ISSN: '0028-0836'})).record.impactFactor, 56.1, 'an impact factor is found as before');
  // Only an ISSN says that a journal took another one's place; one found by its abbreviation is not said to have.
  assert.deepEqual([{ISSN: '2049-3630'}, {journalAbbreviation: 'Applied Studies'}].map(by => index.lookupDetail(paper({publicationTitle: 'Leaves of Botany', ...by})).successor?.to ?? null), ['Applied Studies', null]);
});

test('a journal that only has the name of a paper\'s journal lends it no figure', async () => {
  const {plugin, add, start} = library({catalog: [mean('Applied Studies', ['2049-3630'], 3.8, {sourceURL: 'https://api.openalex.org/sources/S9'})]});
  plugin.journalIdentity = {...plugin.journalIdentity, registryByIssn: issn => issn === '2049-3630' ? {publisher: 'House of Today'} : null};
  const [old, own, bare] = ['0028-0836', '2049-3630', ''].map((ISSN, i) => add(i + 1, {publicationTitle: 'Applied Studies', ISSN, date: '1965'}));
  await start();
  try {
    const both = item => [plugin.displayValue('if', item), plugin.displayValue('oaCitedness', item)];
    assert.deepEqual([old, own, bare].map(both), [['', ''], ['3.8', '3.8'], ['3.8', '3.8']]);
    assert.equal(plugin.journalImpact('Applied Studies', '0028-0836', {estimate: true}), null);
    assert.equal(plugin.journalImpact('Applied Studies', '2049-3630', {estimate: true}).value, 3.8);
    assert.equal((await plugin.backfillPending(1)).journals, 1, 'it is one to ask OpenAlex about');
    const answered = over => {
      plugin.journalCache()['issn:00280836'] = {v: 2, checkedAt: '2026-12-16T01:02:03.000Z', name: 'Applied Studies', openAlexID: 'S5', ...over};
      plugin.bumpState();
      return both(old)[0];
    };
    // OpenAlex has the older journal: of another house, or of one it does not name. Or it has none by that ISSN.
    assert.deepEqual([{citedness: 0, publisher: 'House of Then'}, {citedness: 0, publisher: ''}, {citedness: null}].map(answered), ['', '', '']);
    assert.equal(answered({citedness: 2.5, publisher: 'House of Then'}), '2.5', 'its own figure, where it has one');
    // One house: the journal changed its ISSN, and OpenAlex keeps a record for each.
    assert.equal(answered({citedness: 0, publisher: 'House of Today'}), '3.8');
    // A registry that does not know the house cannot say so.
    plugin.journalIdentity = {...plugin.journalIdentity, registryByIssn: () => ({publisher: ''})};
    assert.deepEqual([answered({citedness: 0, publisher: 'House of Today'}), answered({citedness: 0, publisher: ''})], ['', '']);
  }
  finally { await plugin.stop(); }
});

test('a preprint server has no figure in the IF column, by its type and, in an answer from before that was kept, by its name', async () => {
  const {plugin, add, start} = library(), item = add(1, {publicationTitle: 'bioRxiv', ISSN: '2692-8205'});
  await start();
  try {
    const both = () => { plugin.bumpState(); return [plugin.displayValue('if', item), plugin.displayValue('oaCitedness', item)]; };
    plugin.discoverJSON = async () => ({results: [{id: 'https://openalex.org/S5', display_name: 'Server of Manuscripts', type: 'repository', issn_l: '2692-8205', issn: ['2692-8205'], works_count: 9000, summary_stats: {'2yr_mean_citedness': 4.4}}]});
    assert.equal((await plugin.fetchJournalMetric(plugin.journalRecord(item), {refresh: true})).type, 'repository');
    assert.deepEqual(both(), ['', '4.4']);
    plugin.journalCache()['issn:26928205'] = {v: 2, checkedAt: '2026-12-16T01:02:03.000Z', name: 'bioRxiv (Cold Spring Harbor Laboratory)', openAlexID: 'S5', citedness: 4.4};
    assert.deepEqual(both(), ['', '4.4']);
  }
  finally { await plugin.stop(); }
});

test('a mean that reads 0.0 or rests on a handful of papers leaves the IF cell blank, from the table and from OpenAlex alike', async () => {
  const {plugin, add, start} = library({catalog: [...TABLE, mean('Stopped Transactions', ['0028-0836'], 367, {recent: 1}), mean('Quiet Journal', ['1476-4687'], .04),
    mean('Small Journal', ['0022-3727'], 12.5, {recent: 5})]});
  const titles = ['Stopped Transactions', 'Quiet Journal', 'Small Journal'], papers = titles.map((publicationTitle, i) => add(i + 1, {publicationTitle}));
  const asked = add(9, {publicationTitle: 'Journal of Neither'});
  await start();
  try {
    assert.deepEqual(papers.map(item => plugin.displayValue('if', item)), ['', '', '12.5']);
    assert.deepEqual(papers.map(item => plugin.displayValue('oaCitedness', item)), ['367', '0.04', '12.5'], 'the column of the means has them as OpenAlex gives them');
    assert.deepEqual(titles.map(title => plugin.journalImpact(title, '', {estimate: true})), [null, null, {value: 12.5, year: null, source: 'OpenAlex', estimate: true}]);
    // The same of an answer: what it rests on is kept with it, and one from before that was asked for says nothing of it.
    const answered = over => {
      plugin.journalCache()[plugin.journalTools2.cacheKey(plugin.journalRecord(asked))] = {v: 2, checkedAt: '2026-12-16T01:02:03.000Z', name: 'Journal of Neither', openAlexID: 'S5', ...over};
      plugin.bumpState();
      return plugin.displayValue('if', asked);
    };
    assert.deepEqual([{citedness: 17, recent: 1}, {citedness: 17, recent: 40}, {citedness: 17}, {citedness: 17, recent: null}].map(answered), ['', '17', '17', '17']);
    const year = new Date().getFullYear();
    plugin.discoverJSON = async () => ({results: [{id: 'https://openalex.org/S5', display_name: 'Journal of Neither', works_count: 9000, summary_stats: {'2yr_mean_citedness': 17},
      counts_by_year: [{year: year - 3, works_count: 1}, {year: year - 30, works_count: 200}]}]});
    assert.equal((await plugin.fetchJournalMetric(plugin.journalRecord(asked), {refresh: true})).recent, 1);
    plugin.bumpState();
    assert.deepEqual([plugin.displayValue('if', asked), plugin.displayValue('oaCitedness', asked)], ['', '17']);
  }
  finally { await plugin.stop(); }
});

test('the papers of one journal have one figure, whichever of its ISSNs OpenAlex was asked about', async () => {
  const title = 'Journal of Two Numbers', {plugin, add, start} = library({catalog: [mean(title, ['1234-5679', '2434-561X'], 18.9), mean('Journal of the Mean', ['2049-3630'], 7.5)]});
  const papers = ['1234-5679', '2434-561X', ''].map((ISSN, i) => add(i + 1, {publicationTitle: title, ISSN})), other = add(9, {publicationTitle: 'Journal of the Mean'});
  await start();
  try {
    const seen = () => [...papers.map(item => plugin.displayValue('if', item)), plugin.journalImpact(title, '', {estimate: true}).value];
    assert.deepEqual(seen(), ['18.9', '18.9', '18.9', 18.9]);
    plugin.journalCache()['issn:2434561X'] = {v: 2, checkedAt: '2026-12-16T01:02:03.000Z', name: title, openAlexID: 'S1', citedness: 17.2, recent: 900};
    plugin.bumpState();
    assert.deepEqual(seen(), ['17.2', '17.2', '17.2', 17.2], 'a new paper of a followed author has it too');
    assert.equal(plugin.displayValue('if', other), '7.5', 'and no other journal');
    plugin.journalCache()['issn:2434561X'].openAlexID = 'S7';
    plugin.bumpState();
    assert.deepEqual(seen(), ['18.9', '17.2', '18.9', 18.9], 'an answer about another record is for the ISSN it was asked by');
  }
  finally { await plugin.stop(); }
});

test('of one record of OpenAlex\'s the later look stands unless the two are far apart, and an answer without a count of recent papers has the table\'s', async () => {
  const at = {sourceURL: 'https://api.openalex.org/sources/S77'}, title = 'Stopped Transactions';
  const cases = [
    [{checkedAt: '2026-12-31'}, {}, ['', '0'], 'taken back since the answer'],
    [{checkedAt: '2026-12-31'}, {checkedAt: '2027-01-02T01:02:03.000Z'}, ['129', '129'], 'asked again since'],
    [{checkedAt: '2026-12-31'}, {openAlexID: 'S7'}, ['129', '129'], 'the answer is of another record'],
    [{impactFactor: 129, recent: 1}, {}, ['', '129'], 'the table knows that it is one paper\'s'],
    [{impactFactor: 129, recent: 1}, {recent: 40}, ['129', '129'], 'the answer says itself what it rests on'],
    // A step of over double or under half, between two figures that both say something of the journal: the table's.
    [{impactFactor: 8}, {citedness: 15.9}, ['15.9', '15.9'], 'under double'],
    [{impactFactor: 8}, {citedness: 16.1}, ['8', '8'], 'over double'],
    [{impactFactor: 8}, {citedness: 4.1}, ['4.1', '4.1'], 'over half'],
    [{impactFactor: 8}, {citedness: 3.9}, ['8', '8'], 'under half'],
    [{impactFactor: 8}, {citedness: 0}, ['', '0'], 'the journal has stopped since'],
    [{impactFactor: 8}, {recent: 2}, ['', '129'], 'the answer is two papers\''],
    [{impactFactor: 0.04}, {citedness: 3}, ['3', '3'], 'the table\'s reads 0.0'],
    [{impactFactor: 8}, {openAlexID: 'S7'}, ['129', '129'], 'far apart, and of another record']
  ];
  for (const [row, answer, wanted, why] of cases) {
    const {plugin, add, start} = library({catalog: [mean(title, ['0028-0836'], 0, {...at, ...row})]}), item = add(1, {publicationTitle: title, ISSN: '0028-0836'});
    await start();
    try {
      assert.equal(plugin.journalProfile(item), null);
      plugin.journalCache()[plugin.journalTools2.cacheKey(plugin.journalRecord(item))] = {v: 2, checkedAt: '2026-12-16T01:02:03.000Z', name: title, citedness: 129, openAlexID: 'S77', works: 4100, ...answer};
      plugin.bumpState();
      assert.deepEqual([plugin.displayValue('if', item), plugin.displayValue('oaCitedness', item)], wanted, why);
      const {citedness, works} = plugin.journalProfile(item);
      assert.deepEqual([String(citedness), works], [wanted[1], 4100], 'the journals tab has the same figure: ' + why);
    }
    finally { await plugin.stop(); }
  }
});

test('a paper from before its journal had today\'s name has no figure of OpenAlex\'s either, and a later one says whose it is', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const {plugin, add, start} = library({catalog: [mean('Environmental Microbiome', ['2524-6372'], 6.2)]});
  const before = add(1, {publicationTitle: 'Standards in Genomic Sciences', date: '2015'}), after = add(2, {publicationTitle: 'Standards in Genomic Sciences', date: '2023'});
  await start();
  try {
    const drawn = item => { window.ZoteroPane = {itemsView: {getRow: () => ({ref: item})}}; return plugin.renderCell('if', 0, '', {}, document); };
    // Asked under the old name, OpenAlex answers with the journal of today.
    for (const asked of [null, {v: 2, name: 'Environmental Microbiome', citedness: 6.4, openAlexID: 'S3', checkedAt: '2026-12-16'}]) {
      if (asked) plugin.journalCache()[plugin.journalTools2.cacheKey(plugin.journalRecord(before))] = asked;
      plugin.bumpState();
      assert.equal(drawn(before).textContent, '—');
      assert.match(drawn(before).title, /이름이 바뀌었습니다\(지금 Environmental Microbiome\)/);
      assert.deepEqual(plugin.publicationTags(before), []);
      assert.equal(drawn(after).textContent, asked ? '~6.4' : '~6.2');
      assert.match(drawn(after).title, / · Environmental Microbiome · checked /);
    }
  }
  finally { await plugin.stop(); }
});

test('an IF typed into Extra or answered by easyScholar stands where the table has none, and goes when its source does', async () => {
  const fields = {publicationTitle: 'Journal of the Mean', extra: 'IF: 9.9'};
  const {plugin, add, start} = library({extra: {journalRanks: {[Journals.name('Journal of the Mean')]: {rank: {sciif: '8.8'}, checkedAt: '2026-12-01'}}}});
  const item = add(1, fields), both = add(2, {publicationTitle: 'Journal of Both', extra: 'IF: 3'});
  await start();
  try {
    const said = (of = item) => { const {impactFactor, impactYear, impactSource} = plugin.metrics(of); return [impactFactor, impactYear, impactSource]; };
    assert.deepEqual(said(), [9.9, null, 'Extra: if'], 'typed by hand comes first');
    fields.extra = '';
    assert.deepEqual(said(), [8.8, null, 'easyScholar · 2026-12-01 · JIF year unspecified']);
    plugin.cache.journalRanks = {};
    assert.deepEqual(said(), [null, null, null], 'neither has one any more, and OpenAlex\'s 7.5 is not kept as one');
    assert.deepEqual(plugin.publicationTags(item), ['IF ~7.5'], 'it is shown, with its mark');
    // A journal the table has: the publisher's figure, with its year.
    assert.deepEqual(said(both).slice(0, 2), [56.1, 2025]);
    fields.publicationTitle = 'Journal of Both';
    assert.deepEqual(said().slice(0, 2), [56.1, 2025]);
    fields.publicationTitle = 'Journal of Neither';
    assert.deepEqual(said(), [null, null, null], 'and none is carried over to another journal');
  }
  finally { await plugin.stop(); }
});

test('the impact factor of the journal its own has become is marked wherever it is shown, and an older paper has none from any source', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const now = 'Biotechnology for Biofuels and Bioproducts', fields = {publicationTitle: 'Biotechnology for Biofuels', date: '2023'};
  const {plugin, stored, add, start} = library({catalog: [page(now, ['2731-3654'], 6, {aliases: ['Biotechnology for Biofuels']})]});
  const item = add(1, fields);
  await start();
  try {
    const shown = () => plugin.metrics(item).impactFactor, phone = () => (Facts.factsFor({item: stored.items['1:K1']}) || {}).jif;
    window.ZoteroPane = {itemsView: {getRow: () => ({ref: item})}};
    const drawn = () => { const cell = plugin.renderCell('if', 0, '', {}, document); return [cell.textContent, cell.title]; };
    assert.equal(drawn()[0], '~6.0');
    assert.match(drawn()[1], /후속 저널 Biotechnology for Biofuels and Bioproducts의 IF/);
    assert.deepEqual(plugin.publicationTags(item), ['IF ~6 (2025)']);
    assert.equal(phone(), undefined, 'the phone could not say whose it is');
    fields.publicationTitle = now;
    assert.deepEqual([plugin.publicationTags(item), phone()], [['IF 6 (2025)'], 6]);
    // Before the new name: easyScholar's answer and the older plugin's are today's journal's as well. What is typed by hand stays.
    Object.assign(fields, {publicationTitle: 'Biotechnology for Biofuels', date: '2015', dateModified: '2026-12-02 00:00:00'});
    plugin.cache.journalRanks = {[Journals.name(now)]: {rank: {sciif: '6.1'}, checkedAt: '2026-12-01'}};
    assert.equal(shown(), null);
    assert.equal(drawn()[0], '—');
    assert.match(drawn()[1], /이름이 바뀌었습니다\(지금 Biotechnology for Biofuels and Bioproducts\)/, 'and why');
    plugin.cache.journalRanks = {};
    stored.items['1:K1'].metrics = {impactFactor: 4.3, impactYear: null, impactSource: 'Style journal cache: sciif', impactKey: Journals.name(now) + '||c2'};
    assert.equal(shown(), null);
    assert.deepEqual(plugin.publicationTags(item), []);
    fields.extra = 'IF: 5.2';
    assert.deepEqual([shown(), plugin.publicationTags(item)], [5.2, ['IF 5.2']]);
  }
  finally { await plugin.stop(); }
});

test('easyScholar\'s answer about the journal of today is marked on a paper under the former name, with no impact factor in the table to go by', async () => {
  const {parseHTML} = await import('linkedom');
  const {document, window} = parseHTML('<html><body></body></html>');
  const now = 'Microbiology Resource Announcements', gone = 'Journal of General Microbiology', answer = sciif => ({rank: {sciif}, checkedAt: '2026-12-01'});
  const {plugin, stored, add, start} = library({catalog: [mean(now, ['2576-098X'], 0.6), mean('Journal of Today', ['1234-5679'], 2)],
    extra: {journalRanks: {[Journals.name(now)]: answer('0.8'), [Journals.name('Annals of Yesterday')]: answer('3.3'), [Journals.name(gone)]: answer('2.8')}}});
  const fields = {}, item = add(1, fields);
  await start();
  try {
    let edits = 0;
    window.ZoteroPane = {itemsView: {getRow: () => ({ref: item})}};
    // What the cell, the tag and the phone's file have for a paper of these fields.
    const said = (publicationTitle, date, more = {}) => {
      for (const key of Object.keys(fields)) delete fields[key];
      Object.assign(fields, {publicationTitle, date, dateModified: '2026-12-02 00:00:' + String(++edits).padStart(2, '0'), ...more});
      const cell = plugin.renderCell('if', 0, '', {}, document);
      return [cell.textContent, plugin.publicationTags(item)[0] || '', (Facts.factsFor({item: stored.items['1:K1']}) || {}).jif, /후속 저널 Microbiology Resource Announcements의 IF/.test(cell.title)];
    };
    assert.deepEqual(said('Genome Announcements', '2018'), ['~0.8', 'IF ~0.8', undefined, true]);
    assert.deepEqual(said('Genome Announcements', ''), ['~0.8', 'IF ~0.8', undefined, true]);
    assert.deepEqual(said(now, '2020'), ['0.8', 'IF 0.8', 0.8, false], 'its own, under its own name');
    assert.deepEqual(said('Genome Announcements', '2016'), ['—', '', undefined, false], 'and none before the name');
    assert.deepEqual(said('Genome Announcements', '2018', {extra: 'IF: 1.1'}), ['1.1', 'IF 1.1', 1.1, false], 'typed by hand: the reader\'s own');
    // A journal the table has nothing of, by neither name: none for the older paper there too.
    assert.deepEqual(said(gone, '1976'), ['—', '', undefined, false]);
    // Asked by the paper's own title: that journal's, though the ISSN leads to one of another name.
    assert.deepEqual(said('Annals of Yesterday', '2018', {ISSN: '1234-5679'}), ['3.3', 'IF 3.3', 3.3, false]);
    // What the older plugin had is kept by the same name.
    plugin.cache.journalRanks = {};
    stored.items['1:K1'].metrics = {impactFactor: 0.7, impactYear: null, impactSource: 'Style journal cache: sciif', impactKey: Journals.name(now) + '||c2'};
    assert.deepEqual(said('Genome Announcements', '2018'), ['~0.7', 'IF ~0.7', undefined, true]);
  }
  finally { await plugin.stop(); }
});

test('an OpenAlex figure kept as an impact factor is dropped at the start, is never kept as one again, and is not sent to the phone', async () => {
  const kept = (impactFactor, impactSource, title) => ({metrics: {impactFactor, impactYear: 2025, impactSource, impactKey: Journals.name(title) + '||c2', citations: 12, citationSource: 'OpenAlex'}, seconds: 90});
  const {plugin, stored, add, start} = library({items: {
    '1:K1': kept(7.5, 'Journal of the Mean · JIF 연도 미표기 · https://openalex.org/S1 · checked 2026-09-22', 'Journal of the Mean'),
    '1:K2': kept(56.1, 'Journal of Both · JIF 2025 · https://www.nature.com/metrics · checked 2026-09-13', 'Journal of Both'),
    '1:K3': kept(3.3, 'Style journal cache: sciif', 'Journal of Neither'), '1:K4': {seconds: 5}, '1:K5': {metrics: null}}});
  const [first, , older] = [add(1, {publicationTitle: 'Journal of the Mean'}), add(2, {publicationTitle: 'Journal of Both'}), add(3, {publicationTitle: 'Journal of Neither'})];
  await start();
  try {
    const facts = key => Facts.factsFor({item: stored.items[key]});
    assert.equal('jif' in facts('1:K1'), false, 'the phone reads the record itself');
    assert.deepEqual([stored.items['1:K1'].metrics.impactFactor, stored.items['1:K1'].metrics.impactSource, stored.items['1:K1'].metrics.impactYear], [null, null, null]);
    assert.equal(facts('1:K1').cited, 12, 'the rest of the record stays');
    assert.equal(facts('1:K2').jif, 56.1);
    assert.equal(facts('1:K4').seconds, 5);
    assert.equal(plugin.metrics(first).impactFactor, null);
    // Shown in its cell with the mark, it leaves no trace on the paper's record.
    assert.equal(plugin.state(first).impactEstimate.value, 7.5);
    assert.equal(plugin.displayValue('if', first), '7.5');
    assert.deepEqual([stored.items['1:K1'].metrics.impactFactor, 'impactEstimate' in stored.items['1:K1'].metrics, 'impactEstimate' in stored.items['1:K1']], [null, false, false]);
    assert.equal('jif' in facts('1:K1'), false);
    // The older plugin's own answer was an impact factor: it stays though that plugin's store is gone, as long as the paper is in that journal.
    assert.equal(plugin.metrics(older).impactFactor, 3.3);
    assert.equal(facts('1:K3').jif, 3.3);
  }
  finally { await plugin.stop(); }
});

test('the two kinds of figure of a journal stand side by side in the index, and a figure read again takes the place of its own kind', () => {
  const rebuilt = (catalog, stored = {}) => { const host = {catalog, cache: {journals: stored}, journalTools: Journals}; Runtime.prototype.rebuildJournals.call(host); return host.journals; };
  for (const order of [TABLE, [...TABLE].reverse()]) {
    const found = rebuilt(order).lookupDetail(paper({publicationTitle: 'Journal of Both'}));
    assert.deepEqual([found.record.impactFactor, found.estimate.impactFactor], [56.1, 18.92]);
  }
  const both = {publicationTitle: 'Journal of Both', ISSN: '1234-5679'};
  // Read again from the page, with the ISSNs the table has or from before it had them.
  for (const issns of [['1234-5679'], []]) {
    const newer = rebuilt(TABLE, {x: page('Journal of Both', issns, 60.2, {year: 2026 > new Date().getFullYear() ? 2025 : 2026, checkedAt: '2027-01-01'})});
    assert.equal(newer.lookup(paper(both)).impactFactor, 60.2);
    assert.equal(newer.lookup(paper({publicationTitle: 'Journal of Both'})).impactFactor, 60.2);
    assert.equal(newer.lookupDetail(paper(both)).estimate.impactFactor, 18.92);
    // The same year, corrected by the publisher since: one figure, not two that disagree.
    const corrected = rebuilt(TABLE, {x: page('Journal of Both', issns, 56, {checkedAt: '2026-12-01'})});
    assert.equal(corrected.lookup(paper(both)).impactFactor, 56, 'the one read later');
    const older = rebuilt(TABLE, {x: page('Journal of Both', issns, 55, {checkedAt: '2026-08-01'})});
    assert.equal(older.lookup(paper(both)).impactFactor, 56.1, 'the table\'s, checked later than the stored one');
  }
  // Without an ISSN, where two journals have the title, it is not known whose the figure is.
  const twins = [page('Twins', ['1234-5679'], 2), page('Twins', ['2049-3630'], 11)];
  assert.equal(rebuilt(twins, {x: page('Twins', [], 5, {checkedAt: '2026-12-01'})}).lookup(paper({publicationTitle: 'Twins'})), null);
});

test('a journal\'s impact factor by name: none for a renamed journal, a shared title or OpenAlex\'s figure', async () => {
  const {plugin, start} = library({catalog: [...TABLE, page('Microbiology-SGM', ['1350-0872'], 4.3), page('Twins', ['1234-5679'], 2), page('Twins', ['2049-3630'], 11),
    mean('Environmental Microbiome', ['2524-6372'], 6.2), mean('Stopped Journal', ['0028-0836'], 0)]});
  await start();
  try {
    assert.deepEqual(plugin.journalImpact('Microbiology-SGM'), {value: 4.3, year: 2025, source: 'https://www.nature.com/metrics'});
    assert.equal(plugin.journalImpact('Journal of General Microbiology'), null, 'the figure is its successor\'s');
    assert.equal(plugin.journalImpact('Journal of the Mean'), null);
    assert.equal(plugin.journalImpact('Twins'), null);
    assert.equal(plugin.journalImpact('Journal of Neither'), null);
    assert.equal(plugin.journalImpact(''), null);
    // Asked for, OpenAlex's mean where there is no impact factor, and said to be one.
    const either = title => plugin.journalImpact(title, '', {estimate: true});
    assert.deepEqual(either('Journal of the Mean'), {value: 7.5, year: null, source: 'OpenAlex', estimate: true});
    assert.deepEqual(either('Journal of Both'), {value: 56.1, year: 2025, source: 'https://www.nature.com/metrics'});
    assert.deepEqual(['Journal of General Microbiology', 'Standards in Genomic Sciences', 'Stopped Journal', 'Journal of Neither', 'Twins', ''].map(either), [null, null, null, null, null, null]);
  }
  finally { await plugin.stop(); }
});

test('a journal with a figure of either kind is not counted as one still to be looked up', async () => {
  const {plugin, add, start} = library();
  add(1, {publicationTitle: 'Journal of Both'}); add(2, {publicationTitle: 'Journal of the Mean', ISSN: '2049-3630'}); add(3, {publicationTitle: 'Journal of Neither'});
  await start();
  try { assert.equal((await plugin.backfillPending(1)).journals, 1, 'only the one OpenAlex\'s table does not have'); }
  finally { await plugin.stop(); }
});
