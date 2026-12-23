import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {DOMParser} from 'linkedom';
import J from '../src/journals.js';
const row=(title,extra={})=>({title,aliases:[],issns:[],impactFactor:5.5,year:2025,sourceURL:'https://www.nature.com/test/journal-impact',checkedAt:'2026-09-13',evidence:'Official labeled JIF.',...extra});
const item=(title,ISSN='',journalAbbreviation='')=>({getField:k=>({publicationTitle:title,ISSN,journalAbbreviation}[k]||'')});
test('normalization handles capitalization, ampersands and explicit abbreviations, never fuzzy titles',()=>{
 const resolver=J.create([row('PLOS ONE'),row('Molecular Cell'),row('Cell Host & Microbe',{aliases:['Cell Host Microbe']})]);
 assert.equal(resolver.lookup(item('PLoS ONE')).title,'PLOS ONE');
 assert.equal(resolver.lookup(item('Cell Host and Microbe')).title,'Cell Host & Microbe');
 assert.equal(resolver.lookup(item('Different', '', 'Cell Host Microbe')).title,'Cell Host & Microbe');
 assert.equal(resolver.lookup(item('Cell')),null);
 assert.equal(resolver.lookup(item('Molecular Cell Reports')),null);
});
test('valid ISSN matches missing names and conflicting multiple identities fail closed',()=>{
 const r=J.create([row('Nature',{issns:['0028-0836']}),row('Science',{issns:['0036-8075']})]);
 assert.equal(J.issn('0028-0837'),null);
 assert.equal(r.lookup(item('','00280836')).title,'Nature');
 assert.equal(r.lookup(item('Nature','0028-0836,0036-8075')),null);
});
test('newest documented year wins, ambiguous same-year values and aliases are not guessed',()=>{
 assert.equal(J.create([row('Nature',{year:2024,impactFactor:4}),row('Nature')]).lookup(item('Nature')).impactFactor,5.5);
 assert.equal(J.create([row('Nature'),row('Nature',{impactFactor:6})]).lookup(item('Nature')),null);
 assert.equal(J.create([row('Nature',{aliases:['Ambiguous']}),row('Science',{aliases:['Ambiguous']})]).lookup(item('Ambiguous')),null);
 assert.equal(J.create([row('Nature',{year:null})]).lookup(item('Nature')).year,null);
});
test('catalog validation rejects unverified origins, invalid ISSNs and future years',()=>{
 for(const patch of [{sourceURL:'https://nature.com.evil.test/foo'},{sourceURL:'https://user@nature.com/foo'},{impactFactor:-1},{issns:['0028-0837']},{year:2200}])assert.equal(J.valid(row('Nature',patch)),false);
});
test('portfolio table selects the exact journal and JIF column, excluding five-year values',()=>{
 const html='<h2>2025 Journal Metrics</h2><table><tr><th>Journal</th><th>Journal Impact Factor</th><th>5-year Journal Impact Factor</th></tr><tr><td>Nature Cancer</td><td>30</td><td>40</td></tr><tr><td>Nature</td><td>56.1</td><td>60</td></tr></table>';
 assert.deepEqual(J.parsePage(html,row('Nature'),DOMParser),{impactFactor:56.1,year:2025});
 assert.equal(J.parsePage(html,row('Science'),DOMParser),null);
});
test('single-journal refresh requires matching identity and dated two-year metric',()=>{
 assert.deepEqual(J.parsePage('<title>Journal Metrics | Nature</title><p>Journal Impact Factor: 56.1 (2025)</p><p>5-year Journal Impact Factor: 99 (2025)</p>',row('Nature'),DOMParser),{impactFactor:56.1,year:2025});
 for(const html of ['<title>Nature Cancer</title><p>Journal Impact Factor: 30 (2025)</p>','<title>Nature</title><p>5-year Journal Impact Factor: 99 (2025)</p>','<title>Nature</title><p>CiteScore: 100 (2025)</p>','<title>Nature</title><p>Journal Impact Factor: 50 (2024)</p>'])assert.equal(J.parsePage(html,row('Nature'),DOMParser),null);
});

test('official CSV uses impact_factor and if_year rather than adjacent five-year or CiteScore values',()=>{
 const record=row('Cell',{year:2024,sourceURL:'https://www.cell.com/metrics.csv'});
 const csv='journal_title,impact_factor,5_year_impact_factor,citescore,if_year\r\n"Cell",42.5,50,70,2024\r\nMolecular Cell,16.6,22,33,2024';
 assert.deepEqual(J.parsePage(csv,record,DOMParser),{impactFactor:42.5,year:2024});
 assert.equal(J.parsePage(csv.replace('impact_factor,','other,'),record,DOMParser),null);
 assert.equal(J.parsePage(csv+'\nCell,45,50,70,2025',record,DOMParser),null);
});

/* The rename table lives in src/journals.js, so this needs a catalog carrying
   the current titles and nothing more. It used to read the Journal Citation
   Reports export, which is licensed to whoever subscribes to it and is no
   longer in this repository. Every value below is invented; only the titles,
   which are the module's own table, and the shape are real. */
test("a renamed journal is found under the title the catalog lists now", () => {
  const record = (title, impactFactor) => ({title, aliases: [], issns: [], impactFactor, year: 2025,
    sourceURL: "https://www.nature.com/invented-for-this-test", checkedAt: "2026-01-02",
    evidence: "Invented figure for the rename test."});
  const j = J.create([
    record("Biotechnology for Biofuels and Bioproducts", 4.2),
    record("FEBS Journal", 3.3),
    record("Angewandte Chemie International Edition", 17.6),
    record("Microbiology Sgm", 1.1)
  ]);
  const item = f => ({getField: k => f[k] || ""});
  assert.equal(j.lookup(item({publicationTitle: "Biotechnology for Biofuels"})).title, "Biotechnology for Biofuels and Bioproducts");
  assert.equal(j.lookup(item({publicationTitle: "European Journal of Biochemistry"})).title, "FEBS Journal");
  assert.equal(j.lookup(item({publicationTitle: "Journal of General Microbiology"})).title, "Microbiology Sgm");
  assert.equal(j.lookup(item({publicationTitle: "Angewandte Chemie"})).impactFactor, 17.6);
  assert.equal(j.lookup(item({publicationTitle: "Science of The Total Environment"})), null, "not in this catalog, so no figure");
});

// Fact-check 2026-10-05: a 1976 Journal of General Microbiology paper showed Microbiology's 4.3, Genome
// Announcements 2018 showed MRA's 0.6, Current Protocols in Molecular Biology showed "Current Protocols".
const dated=(title,date,ISSN='')=>({getField:k=>({publicationTitle:title,date,ISSN}[k]||'')});
test('a successor journal is named, and an IF is left blank for a paper older than the rename',()=>{
 const r=J.create([row('Microbiology-SGM',{issns:['1350-0872']}),row('Microbiology Resource Announcements',{impactFactor:0.6}),row('Current Protocols'),row('FEBS Journal')]);
 // Before the rename: no figure at all, and the reason is available.
 const old=r.lookupDetail(dated('Journal of General Microbiology','1976-05-01'));
 assert.equal(old.record,null);assert.equal(old.predates,true);assert.equal(old.successor.to,'Microbiology-SGM');
 assert.equal(r.lookup(dated('Journal of General Microbiology','1976')),null);
 // After it: the figure stays, marked as the successor's.
 const recent=r.lookupDetail(dated('Journal of General Microbiology','1998'));
 assert.equal(recent.record.title,'Microbiology-SGM');assert.equal(recent.successor.to,'Microbiology-SGM');assert.equal(recent.predates,false);
 // Genome Announcements became Microbiology Resource Announcements in 2018: a 2017 paper predates it, a 2018 one does not.
 assert.equal(r.lookupDetail(dated('Genome Announcements','2017-03-01')).record,null);
 assert.equal(r.lookupDetail(dated('Genome Announcements','2018-09-01')).record.title,'Microbiology Resource Announcements');
 assert.equal(r.lookupDetail(dated('Current Protocols in Molecular Biology','2015')).predates,true);
 assert.equal(r.lookupDetail(dated('European Journal of Biochemistry','2010')).record.title,'FEBS Journal');
 // Unknown paper year: the figure is shown, still marked, never blanked on a guess.
 const undated=r.lookupDetail(dated('Genome Announcements',''));
 assert.equal(undated.record.title,'Microbiology Resource Announcements');assert.equal(undated.successor.to,'Microbiology Resource Announcements');
 // The same journal under its own name carries no mark.
 const same=r.lookupDetail(dated('Microbiology-SGM','1976'));
 assert.equal(same.successor,null);assert.equal(same.record.title,'Microbiology-SGM');
 assert.equal(r.lookupDetail(dated('The FEBS Journal','2020')).successor,null);
});
test('an ISSN match under a different name with nothing in common is flagged as a successor; an abbreviation is not',()=>{
 const r=J.create([row('Microbiology',{issns:['0022-1287']}),row('Nature Communications',{issns:['2041-1723']})]);
 const odd=r.lookupDetail(dated('Journal of Something Else Entirely','2001','0022-1287'));
 assert.equal(odd.record.title,'Microbiology');assert.equal(odd.successor.to,'Microbiology');
 const abbr=r.lookupDetail(dated('Nat Commun','2020','2041-1723'));
 assert.equal(abbr.record.title,'Nature Communications');assert.equal(abbr.successor,null);
});

/* The index of ninety thousand journals is built at every Zotero start. The shortcuts that
   made it quick must give exactly the answers the plain expressions gave. */
test('a title of plain letters and one of any script are normalised to the same key they always were', () => {
  const reference = value => String(value || '').normalize('NFKC').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ').replace(/^the /, '');
  const expected = {
    'The  Journal of A & B': 'journal of a and b', 'A&B': 'a and b', 'x\ty\nz': 'x y z', "O'Reilly's Review": 'o reilly s review',
    '__a__b__': 'a b', ' the the ': 'the', 'THE': 'the', '': '', '3D Printing & Additive Manufacturing': '3d printing and additive manufacturing',
    'ｆｕｌｌ ｗｉｄｔｈ': 'full width', 'Nature\u00a0Methods': 'nature methods', 'naïve—journal': 'naïve journal', 'Straße & Weg': 'straße and weg',
    '한국 미생물학회지': '한국 미생물학회지', 'α-β γ': 'α β γ'
  };
  for (const [title, key] of Object.entries(expected)) {
    assert.equal(reference(title), key, 'the reference itself: ' + JSON.stringify(title));
    assert.equal(J.name(title), J.name(key), JSON.stringify(title));
  }
  // The quick path (plain ASCII) and the full one meet on the same key.
  assert.equal(J.name('Cell Host & Microbe'), J.name('Cell Host and Microbe'));
  assert.equal(J.name('ＮＡＴＵＲＥ'), J.name('Nature'));
  assert.equal(J.name('Nature\u00a0Methods'), J.name('nature   methods'));
  for (const value of [null, undefined, 0, 42]) assert.equal(J.name(value), reference(value));
});
test('an ISSN is checked by its digits, upper or lower case, with or without the hyphen', () => {
  assert.equal(J.issn('0028-0836'), '00280836');
  assert.equal(J.issn(' 0028 0836 '), '00280836');
  assert.equal(J.issn('2434-561x'), '2434561X');
  assert.equal(J.issn('2434-561X'), '2434561X');
  assert.equal(J.issn(12345679), '12345679');
  for (const bad of ['0028-0837', '2434-5610', '1234', '', null, undefined, '0028-08361', 'abcd-efgh', '0028-083X']) assert.equal(J.issn(bad), null, String(bad));
});
test('a bulk build normalises each title and ISSN once, and what it keeps is dropped when it ends', () => {
  const titles = ['The Lancet', 'PLoS ONE', 'Ångström Letters', 'Cell Host & Microbe', 'x\ty\nz', '', 'the the'];
  const issns = ['0028-0836', '2434-561x', '0028-0837', 'nonsense'];
  const outside = [titles.map(J.name), issns.map(J.issn)];
  const inside = J.memoized(() => [titles.map(J.name), issns.map(J.issn), titles.map(J.name), issns.map(J.issn)]);
  assert.deepEqual(inside.slice(0, 2), outside);
  assert.deepEqual(inside.slice(2), outside, 'asked twice in one build: the same answers');
  // Whatever is not a string is answered as before, inside a build as well.
  assert.deepEqual(J.memoized(() => [J.name(null), J.name(42), J.issn(null), J.issn(12345679)]), ['', '42', null, '12345679']);
  // A build inside a build shares the one table, a value is handed back, and an error leaves nothing behind.
  assert.equal(J.memoized(() => J.memoized(() => 7)), 7);
  assert.throws(() => J.memoized(() => { throw new Error('halfway'); }), /halfway/);
  assert.equal(J.name('The Lancet'), 'lancet');
  // The index itself is the one a record at a time would give.
  const rows = [row('Nature', {issns: ['0028-0836']}), row('Cell Host & Microbe', {aliases: ['Cell Host Microbe'], issns: ['1931-3128']}), row('PLOS ONE')];
  const index = J.create(rows);
  assert.equal(index.lookup(item('nature')).title, 'Nature');
  assert.equal(index.lookup(item('', '19313128')).title, 'Cell Host & Microbe');
  assert.equal(index.lookup(item('Other', '', 'Cell Host Microbe')).title, 'Cell Host & Microbe');
  assert.equal(index.lookup(item('PLoS One')).title, 'PLOS ONE');
});
test('the same host and date on every record are judged once, and a bad one is refused every time', () => {
  const good = row('Nature'), evil = row('Nature', {sourceURL: 'https://nature.com.evil.test/foo'});
  for (let round = 0; round < 3; round++) { assert.equal(J.valid(good), true); assert.equal(J.valid(evil), false); }
  for (const checkedAt of ['2026-13-45', '2026-9-13', '20260913', 20260913, null, undefined, '', '2026-09-13T00:00:00Z']) assert.equal(J.valid(row('Nature', {checkedAt})), false, String(checkedAt));
  assert.equal(J.valid(row('Nature', {checkedAt: '2026-09-13'})), true);
  assert.throws(() => J.create([good, evil]), /Invalid verified IF catalog entry: Nature/);
});
test('a table is read from its text a piece at a time, and whatever its shape it is what JSON.parse gives', () => {
  const steps = text => { const work = J.parsing(text); for (let n = 0; ; n++) { const step = work.next(); if (step.done) return [n, step.value]; } };
  // The shape the build writes: a row to a line, in a list of its own or under a name (scripts/build.py, by_row).
  const rows = Array.from({length: 4000}, (_, i) => ({title: 'Journal "' + i + '" ],[ \n of } 저널', issns: ['1234-567' + i % 10], n: i / 7, levels: [[1, 2, 3]], none: null}));
  const list = '[\n' + rows.map(row => JSON.stringify(row)).join(',\n') + '\n]\n';
  const table = '{"edition":"x","notes":["a","b"],"journals":' + list.trim() + ',"subjects":["Life","Physical [\\n{"]}\n';
  for (const text of [list, table]) {
    const [n, value] = steps(text);
    assert.deepEqual(value, JSON.parse(text));
    assert.ok(n > 3, 'in pieces: ' + n);
    assert.equal(JSON.stringify(Object.keys(value)), JSON.stringify(Object.keys(JSON.parse(text))), 'its parts in their order');
  }
  // Any other shape, a reader's own export for one, is taken in one go.
  const nested = {a: {rows: rows.slice(0, 3)}, journals: rows.slice(0, 2)};
  for (const text of ['[]', '{}', '[\n]', '7', 'null', '"[\\n{"', JSON.stringify(rows), JSON.stringify(rows, null, 2), JSON.stringify({journals: rows}, null, 2),
    '{"a":{"rows":[\n' + nested.a.rows.map(row => JSON.stringify(row)).join(',\n') + '\n]}}',
    '{"groups":[\n{"k":1},\n{"k":2}\n],"journals":[\n{"k":3},\n{"k":4}\n]}', '[\n{"a":[\n{"b":1}\n]}\n]']) assert.deepEqual(steps(text)[1], JSON.parse(text), text.slice(0, 40));
  assert.equal(steps(JSON.stringify(rows, null, 2))[0], 0);
  // What is broken is refused in the words it always was.
  for (const text of ['', '[\n{"a":1}\n{"a":2}\n]', list.slice(0, -40), list.replace('},\n{', '}\n{'), list.replace('"n":', '"n"'), '{"journals":[\n{"a":1}\n]']) {
    let said; try { JSON.parse(text); } catch (error) { said = error.message; }
    assert.ok(said); assert.throws(() => steps(text), error => error.message === said);
  }
});
test('the index and its merge can be taken in steps, and one built so answers like one built at once', () => {
  // Made-up ISSNs with the check digit they need.
  const issn = n => { const seven = String(1000000 + n), rest = (11 - [...seven].reduce((sum, digit, i) => sum + digit * (8 - i), 0) % 11) % 11; return seven.slice(0, 4) + '-' + seven.slice(4) + (rest === 10 ? 'X' : rest); };
  const rows = Array.from({length: 450}, (_, i) => row('Journal ' + i, {issns: [issn(i)], impactFactor: i}));
  rows.push(row('Twin', {issns: [issn(900)], impactFactor: 5}), row('Twin', {issns: [issn(901)], impactFactor: 6}));
  const work = J.memoizedSteps(J.building(rows)); let n = 0, step;
  while (!(step = work.next()).done) n++;
  const whole = J.create(rows);
  assert.equal(n, 4, 'a hundred rows a step');
  for (const asked of [item('journal 7'), item('', issn(7)), item('Twin', issn(901)), item('Twin', issn(900)), item('Twin'), item('nobody')]) assert.deepEqual(step.value.lookupDetail(asked), whole.lookupDetail(asked));
  assert.equal(step.value.records[3], rows[3], 'a record is held as it was given: no second set of ninety thousand');
  assert.throws(() => [...J.building([row('Nature', {sourceURL: 'https://nature.com.evil.test/foo'})])], /Invalid verified IF catalog entry: Nature/);
});
