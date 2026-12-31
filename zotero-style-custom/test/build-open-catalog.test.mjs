/* scripts/build-open-catalog.mjs on made-up answers of OpenAlex's. The three
   files it writes have one figure of each journal, and a figure that says
   nothing of its journal is ranked in none of them. No request is made. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/build-open-catalog.mjs', import.meta.url)), YEAR = new Date().getFullYear();
const oa = id => 'https://openalex.org/' + id, domain = {display_name: 'Physical Sciences'}, field = {display_name: 'Chemistry'};
const journal = (id, display_name, issn, mean, papers, subfields = ['subfields/1']) => ({id: oa(id), display_name, issn_l: issn, issn: [issn], works_count: 5000, cited_by_count: 90000,
  summary_stats: {'2yr_mean_citedness': mean, h_index: 40}, topic_share: subfields.map(name => ({subfield: {id: oa(name)}, value: .5})),
  counts_by_year: [{year: YEAR, works_count: 90}, {year: YEAR - 1, works_count: 90}, {year: YEAR - 2, works_count: papers}, {year: YEAR - 9, works_count: 700}]});
// Two journals OpenAlex names twice over, where the one name of the second is another journal's; and one with a name in two languages.
const SMALL = 'Small letters. C./Small Letters. C', SAME = 'Journal of the many/Journal of the Many', BOTH = 'Stopped Transactions/Transactions finies';
const ANSWERS = {
  fields: [{id: oa('fields/1'), display_name: 'Chemistry', domain}], domains: [{id: oa('domains/1'), display_name: 'Physical Sciences'}],
  subfields: [{id: oa('subfields/1'), display_name: 'Organic Chemistry', field, domain}, {id: oa('subfields/2'), display_name: 'Spectroscopy', field, domain}],
  sources: [journal('S1', 'Journal of the Many', '1234-5679', 12.345, 300, ['subfields/1', 'subfields/2']), journal('S2', BOTH, '0028-0836', 367, 4),
    journal('S3', 'One Famous Table', '2049-3630', 4180.5, 60), journal('S4', SMALL, '2434-561X', .5, 5), journal('S5', SAME, '0036-8075', 2, 40, [])]
};
const STAND_IN = `import {appendFileSync} from 'node:fs';
const answers = ${JSON.stringify(ANSWERS)};
globalThis.fetch = async url => { const what = new URL(url).pathname.slice(1); appendFileSync(process.env.ASKED, what + '\\n');
  return {ok: true, status: 200, json: async () => ({results: answers[what], meta: {count: answers[what].length, next_cursor: null}})}; };`;

function build(folder, options = []) {
  const at = name => path.join(folder, name);
  writeFileSync(at('stand-in.mjs'), STAND_IN); writeFileSync(at('asked.txt'), '');
  // A home of its own: the script looks for an OpenAlex key in the Zotero profile of the one who runs it.
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(at('stand-in.mjs')).href, SCRIPT, '--cache', at('cache.ndjson'), '--out', at('catalog.json'), '--if-out', at('impact.json'), '--registry-out', at('registry.json'), ...options],
    {encoding: 'utf8', env: {...process.env, HOME: folder, USERPROFILE: folder, ASKED: at('asked.txt')}});
  assert.equal(run.status, 0, run.stderr);
  const read = name => JSON.parse(readFileSync(at(name), 'utf8'));
  return {catalog: read('catalog.json'), impact: read('impact.json'), registry: read('registry.json'), asked: readFileSync(at('asked.txt'), 'utf8').trim().split('\n')};
}

test('a journal whose figure rests on a handful of papers, or is over the limit, is ranked in none of the three files', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'open-catalog-'));
  try {
    const {catalog, impact, registry} = build(folder);
    assert.deepEqual(catalog.journals.map(j => [j.title, j.citedness, j.citednessRanks]), [['Journal of the Many', 12.35, [1, 1]], [SMALL, .5, [2]], [SAME, 2, []]]);
    assert.deepEqual(catalog.categories.map(c => [c.key, c.journalCount, c.medianCitedness]), [['Organic Chemistry', 2, 6.42], ['Spectroscopy', 1, 12.35]]);
    assert.deepEqual([catalog.source.coverage.journalsCaptured, catalog.source.coverage.journalsWithoutCategory], [3, 1]);
    // The impact table says what the figure of the stopped journal rests on, and has no figure over the limit.
    assert.deepEqual(impact.map(r => [r.title, r.impactFactor, r.recent]), [['Journal of the Many', 12.35, undefined], [BOTH, 367, 4], [SMALL, .5, undefined], [SAME, 2, undefined]]);
    assert.deepEqual(impact.map(r => r.aliases), [[], [], ['Small Letters. C'], []]);
    assert.deepEqual(registry.journals.map(r => [r.title, r.impactFactor, r.quartile, r.levels.length]),
      [['Journal of the Many', 12.35, 1, 2], [BOTH, null, null, 1], ['One Famous Table', null, null, 1], [SMALL, .5, 3, 1], [SAME, 2, null, 0]]);
  }
  finally { rmSync(folder, {recursive: true, force: true}); }
});

test('an interrupted build goes on from its cache, unless another version of the script wrote it', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'open-catalog-')), cache = path.join(folder, 'cache.ndjson'), sources = run => run.asked.filter(what => what === 'sources').length;
  try {
    const first = build(folder), lines = readFileSync(cache, 'utf8').trim().split('\n');
    assert.equal(sources(first), 1);
    const again = build(folder);
    assert.deepEqual([sources(again), again.impact], [0, first.impact], 'nothing is asked twice');
    // Rows as they were kept before the papers behind a figure were counted.
    writeFileSync(cache, lines.slice(1).map(line => { const {recent, ...row} = JSON.parse(line); return JSON.stringify(row); }).join('\n') + '\n');
    const old = build(folder);
    assert.deepEqual([sources(old), old.impact], [1, first.impact]);
    assert.equal(sources(build(folder, ['--no-resume'])), 1);
  }
  finally { rmSync(folder, {recursive: true, force: true}); }
});
