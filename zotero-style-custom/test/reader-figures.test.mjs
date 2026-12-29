/* The figures of a preprint, which are not where they are talked about. bioRxiv, medRxiv and arXiv
   lift every figure out of the text and put it after the references, so reading page 7 and wanting
   Figure 3 means scrolling twenty pages away. What is checked here is the arithmetic of holding one
   beside the other: which figures a paper has, what page each is on, and which figure the page
   being read is talking about. */
import test from 'node:test';
import assert from 'node:assert/strict';
import FIG from '../src/reader-figures.js';

/* A preprint: eight pages of text, then the figures one to a page. Pages come from the extractor,
   which numbers them from zero. */
const preprint = () => ({
  sections: [
    {heading: 'Introduction', kind: 'body', page: 0, paragraphs: [{sentences: [
      {text: 'Retrons defend bacteria against phage.', page: 0},
      {text: 'We mapped the operon (Fig. 1a) across 300 genomes.', page: 0}]}]},
    {heading: 'Results', kind: 'body', page: 2, paragraphs: [{sentences: [
      {text: 'Activity rose with temperature, as Fig. 2 shows.', page: 2},
      {text: 'The same held for the variants in Figs. 3 and 4.', page: 2}]}]},
    {heading: 'Discussion', kind: 'body', page: 5, paragraphs: [{sentences: [
      {text: 'This leaves the mechanism open.', page: 5}]}]},
    {heading: 'References', kind: 'back', page: 7, paragraphs: [{sentences: [
      // The reference list names figures of OTHER papers: it must not be read for mentions.
      {text: 'Seo H. 2019. Something, see Fig. 9 therein.', page: 7}]}]}
  ],
  captions: [
    {kind: 'figure', label: 'Figure 1', text: 'Figure 1. The operon.', page: 9},
    {kind: 'figure', label: 'Figure 2', text: 'Figure 2. Activity against temperature.', page: 10},
    {kind: 'figure', label: 'Figure 3', text: 'Figure 3. Variants.', page: 11},
    {kind: 'figure', label: 'Figure 4', text: 'Figure 4. More variants.', page: 12},
    {kind: 'table', label: 'Table 1', text: 'Table 1. Strains.', page: 13}
  ]
});

test('a mention names every figure it names, ranges and lists included', () => {
  assert.deepEqual(FIG.mentionsIn('as Fig. 2 shows'), [2]);
  assert.deepEqual(FIG.mentionsIn('Figure 10 and Figure 3'), [10, 3], 'in the order the text names them');
  assert.deepEqual(FIG.mentionsIn('the panels in Fig. 2a-c'), [2], 'panels of one figure are one figure');
  assert.deepEqual(FIG.mentionsIn('Figs. 3 and 4'), [3, 4]);
  assert.deepEqual(FIG.mentionsIn('Figs. 2–4'), [2, 3, 4], 'a range is every figure in it');
  assert.deepEqual(FIG.mentionsIn('Fig. 2, 5, 6'), [2, 5, 6]);
  assert.deepEqual(FIG.mentionsIn('그림 3 에서'), [3], 'the Korean word for it too');
  // Said twice is one figure, and a range far too wide is a page range or a typo.
  assert.deepEqual(FIG.mentionsIn('Fig. 2 and again Fig. 2'), [2]);
  assert.deepEqual(FIG.mentionsIn('Figs. 2-40'), [2, 40]);
  // Not a figure.
  assert.deepEqual(FIG.mentionsIn('the configuration of 2 genes'), []);
  assert.deepEqual(FIG.mentionsIn(''), []);
  assert.deepEqual(FIG.mentionsIn(null), []);
});

test("a figure's page is the reader's page, not the extractor's", () => {
  const figs = FIG.figuresOf(preprint(), {pageBase: 1});
  assert.deepEqual(figs.map(f => f.label), ['Figure 1', 'Figure 2', 'Figure 3', 'Figure 4']);
  // The extractor counts pages from zero and the reader from one: a pane one page out shows the
  // page BEFORE the figure, every time.
  assert.deepEqual(figs.map(f => f.page), [10, 11, 12, 13]);
  assert.deepEqual(figs.map(f => f.number), [1, 2, 3, 4]);
  assert.equal(figs[1].text, 'Figure 2. Activity against temperature.');
  // Tables only when they are asked for.
  assert.equal(FIG.figuresOf(preprint(), {pageBase: 1}).length, 4);
  assert.equal(FIG.figuresOf(preprint(), {pageBase: 1, tables: true}).length, 5);
  assert.deepEqual(FIG.figuresOf({}, {pageBase: 1}), []);
  assert.deepEqual(FIG.figuresOf(null), []);
});

test('the figures come out in the order the paper puts them, whatever order they were found in', () => {
  const jumbled = {captions: [
    {kind: 'figure', label: 'Figure 3', page: 11}, {kind: 'figure', label: 'Figure 1', page: 9},
    {kind: 'figure', label: 'Figure 2', page: 10}]};
  assert.deepEqual(FIG.figuresOf(jumbled, {pageBase: 1}).map(f => f.label), ['Figure 1', 'Figure 2', 'Figure 3']);
  // A caption with no number in its label keeps its place and can never be jumped to from the text.
  const unnumbered = FIG.figuresOf({captions: [{kind: 'figure', label: 'Figure', page: 9}]}, {pageBase: 1});
  assert.equal(unnumbered[0].number, 0);
  assert.equal(FIG.figureFor(unnumbered, 'see Fig. 1'), null, 'nothing to match a mention against');
});

test('the body of each page, and only the body: a reference list names other papers’ figures', () => {
  const pages = FIG.bodyByPage(preprint(), {pageBase: 1});
  assert.match(pages.get(3), /as Fig\. 2 shows/, 'the extractor’s page 2 is the reader’s page 3');
  assert.equal(pages.has(8), false, 'the reference list is not body');
  assert.equal(FIG.lastBodyPage(preprint(), {pageBase: 1}), 6, 'the text ends at page 6');
});

test('a paper that keeps its figures at the end is the one worth holding a figure beside', () => {
  const paper = preprint();
  const figs = FIG.figuresOf(paper, {pageBase: 1});
  assert.equal(FIG.keepsFiguresAtEnd(figs, {lastBody: FIG.lastBodyPage(paper, {pageBase: 1})}), true);
  // A journal article has its figures on the pages that discuss them: the figure is already on screen.
  const journal = {captions: [{kind: 'figure', label: 'Figure 1', page: 1}, {kind: 'figure', label: 'Figure 2', page: 3}]};
  assert.equal(FIG.keepsFiguresAtEnd(FIG.figuresOf(journal, {pageBase: 1}), {lastBody: 8}), false);
  // One figure says nothing either way.
  assert.equal(FIG.keepsFiguresAtEnd(FIG.figuresOf({captions: [{kind: 'figure', label: 'Figure 1', page: 20}]}, {pageBase: 1}), {lastBody: 8}), false);
  assert.equal(FIG.keepsFiguresAtEnd([], {lastBody: 8}), false);
});

test('the page being read says which figure to hold, and a page that names none changes nothing', () => {
  const paper = preprint();
  const figs = FIG.figuresOf(paper, {pageBase: 1});
  const pages = FIG.bodyByPage(paper, {pageBase: 1});
  // Reading page 3, which says "as Fig. 2 shows": Figure 2, which is physically on page 11.
  const here = FIG.figureFor(figs, pages.get(3));
  assert.equal(here.label, 'Figure 2');
  assert.equal(here.page, 11);
  // Page 1 names Figure 1 by one of its panels.
  assert.equal(FIG.figureFor(figs, pages.get(1)).label, 'Figure 1');
  /* Page 6 names none. A figure that vanished at every paragraph with no mention in it would be
     worse than no figure, so what is being shown stays. */
  assert.equal(FIG.figureFor(figs, pages.get(6), {held: here}).label, 'Figure 2');
  assert.equal(FIG.figureFor(figs, pages.get(6)), null, 'and with nothing held, nothing is claimed');
  // A mention of a figure this paper does not have is not a figure to show.
  assert.equal(FIG.figureFor(figs, 'see Fig. 9 therein'), null);
});

test('stepping stops at both ends rather than wrapping round', () => {
  const figs = FIG.figuresOf(preprint(), {pageBase: 1});
  assert.equal(FIG.stepTo(figs, figs[0], 1).label, 'Figure 2');
  assert.equal(FIG.stepTo(figs, figs[1], -1).label, 'Figure 1');
  assert.equal(FIG.stepTo(figs, figs[0], -1).label, 'Figure 1', 'the first stays the first');
  assert.equal(FIG.stepTo(figs, figs[3], 1).label, 'Figure 4', 'and the last the last');
  assert.equal(FIG.stepTo(figs, null, 1).label, 'Figure 1', 'from nothing, forward is the first');
  assert.equal(FIG.stepTo(figs, null, -1).label, 'Figure 4');
  assert.equal(FIG.stepTo([], null, 1), null);
});

test('extended data, supplementary figures, tables, and margin-numbered bioRxiv captions are classified and recovered', () => {
  const spans = FIG.mentionSpans('See Extended Data Fig. 2b, Supplementary Fig. S1, and Table 1.', {tables: true});
  assert.deepEqual(spans.map(s => [s.kind, s.group, s.numbers]), [
    ['figure', 'extended', [2]],
    ['figure', 'supp', [1]],
    ['table', 'table', [1]]
  ]);
  const cached = {
    captions: [
      {kind: 'figure', label: 'Figure 1', text: 'Figure 1 | Operon.', page: 45},
      {kind: 'table', label: 'Table 1', text: 'Table 1 | Cryo-EM statistics.', page: 43}
    ],
    skipped: {
      other: [{page: 47, text: '1369 Figure 2 | Inverted repeats stimulate restriction by MANTIS.'}],
      tables: []
    },
    sections: []
  };
  const all = FIG.figuresOf(cached, {tables: true, pageBase: 1});
  assert.deepEqual(all.map(f => [f.label, f.group, f.page]), [
    ['Table 1', 'table', 44],
    ['Figure 1', 'main', 46],
    ['Figure 2', 'main', 48]
  ]);
  // bioRxiv artwork page (52) paired with legend-only page (53)
  const recovered = FIG.recoverFromPageTexts(all, new Map([
    [52, 'A B C MtsA MtsB'],
    [53, '1458 Figure 4 | Cryo-EM structure of MtsA and MtsC bound to DNA.']
  ]), {lastBody: 38, lastRef: 43, tables: true});
  const fig4 = recovered.find(f => f.label === 'Figure 4');
  assert.ok(fig4, 'Figure 4 recovered from back page');
  assert.equal(fig4.page, 52, 'points at artwork page 52 rather than text-only legend page 53');
  assert.match(fig4.text, /Cryo-EM structure of MtsA/);
});

test('bibliography parsing, inline citation spans (bracket + author-year), superscript safety, and outline', () => {
  const structured = {
    sections: [
      {heading: 'Abstract', level: 1, kind: 'abstract', page: 0, paragraphs: []},
      {heading: 'Introduction', level: 1, kind: 'body', page: 2, paragraphs: [{sentences: [
        {text: 'Systematic searches revealed antiviral systems [1–3] and DefenseFinder (Tesson et al., 2022).', page: 2}
      ]}]},
      {heading: 'Results', level: 1, kind: 'body', page: 4, paragraphs: [{sentences: [
        {text: 'Similar to PADLOC (Payne et al., 2021) [2].', page: 4}
      ]}]}
    ],
    references: [
      {page: 38, text: '1. Tesson, F. et al. Systematic and quantitative view of the antiviral arsenal of prokaryotes. Nat. Commun. 13, 2561 (2022). doi:10.1038/s41467-022-30269-9'},
      {page: 38, text: '2. Mordret, E. et al. Protein and genomic language models uncover bacterial immunity. Science (2025).'},
      {page: 38, text: '3. Payne, L. J. et al. PADLOC: a web server for antiviral defence systems. Nucleic Acids Res. 49 (2021).'}
    ]
  };
  const refs = FIG.referencesOf(structured, {pageBase: 1});
  assert.equal(refs.length, 3);
  assert.equal(refs[0].num, 1);
  assert.equal(refs[0].firstAuthor, 'Tesson');
  assert.equal(refs[0].year, '2022');
  assert.equal(refs[0].doi, '10.1038/s41467-022-30269-9');
  assert.deepEqual(refs[0].citedPages, [3]);
  assert.deepEqual(refs[1].citedPages, [3, 5]);
  assert.deepEqual(refs[2].citedPages, [3, 5]);

  const hits = FIG.citationSpans('Found systems [1–3] and (Tesson et al., 2022; Payne et al., 2021) but not Table [1].', refs);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[0].nums, [1, 2, 3]);
  assert.deepEqual(hits[1].refIds, ['ref:1', 'ref:3']);

  // Superscript citation context filtering: accept real citations, reject exponents/units/ions/out-of-range
  assert.equal(FIG.isSafeSupContext('1–5', 'candidate defence systems', 123), true);
  assert.equal(FIG.isSafeSupContext('6', '(also termed Gao_29)', 123), true);
  assert.equal(FIG.isSafeSupContext('12–14', 'ATPase motors', 123), true);
  assert.equal(FIG.isSafeSupContext('6', '10', 123), false, 'scientific notation 10^6');
  assert.equal(FIG.isSafeSupContext('2', 'area in cm', 123), false, 'unit cm^2');
  assert.equal(FIG.isSafeSupContext('2', 'Mg', 123, '+'), false, 'ion Mg^2+');
  assert.equal(FIG.isSafeSupContext('2', 'fit R', 123), false, 'R^2');
  assert.equal(FIG.isSafeSupContext('200', 'systems', 123), false, 'above reference count');

  const outline = FIG.outlineOf(structured, {pageBase: 1});
  assert.deepEqual(outline.map(o => [o.heading, o.page]), [
    ['Abstract', 1],
    ['Introduction', 3],
    ['Results', 5],
    ['References', 39]
  ]);
});

test('합자와 타이포그래피 기호가 들어간 본문에서도 그림 언급을 찾는다 — 자리는 원문 좌표 그대로',async()=>{
 /* pdf.js builds its text layer with disableNormalization:true, so what stands in the DOM is what the
    font had: a one-character "fi" ligature, a math minus, a non-breaking space. A paper set in such a
    font used to lose every mention it has.

    The offsets a DOM Range is measured in belong to the RAW text, so the raw text must not change
    length. What this holds is both halves: the match is found in the normalised copy, and the offsets
    map back to exactly the raw characters the underline must be drawn over. */
 const raw = 'see ﬁg. 1b and Figs. 1− 3, also ﬂat Fig. 2';
 const {text, map} = FIG.normalizeRun(raw);
 assert.equal(text, 'see fig. 1b and Figs. 1- 3, also flat Fig. 2');
 assert.deepEqual(FIG.mentionsIn(text), [1, 2, 3], 'the ligatured one, the range, and the hard space');

 for (const hit of FIG.mentionSpans(text)) {
  const from = FIG.rawOffset(map, hit.start), to = FIG.rawOffset(map, hit.end);
  assert.equal(raw.slice(from, to).replace(/[ﬁﬂ]/g, m => ({'ﬁ':'fi','ﬂ':'fl'}[m]))
                 .replace(/[−]/g,'-').replace(/[  ]/g,' '),
               hit.text, `"${hit.text}" maps back to the raw characters under it`);
 }
 // An offset past the end still maps, rather than landing nowhere.
 assert.equal(FIG.rawOffset(map, text.length), raw.length);
 assert.equal(FIG.rawOffset([], 7), 7, 'no map is no translation');
 // Nothing to normalise leaves the string and its offsets alone.
 const plain = FIG.normalizeRun('Fig. 2 shows');
 assert.equal(plain.text, 'Fig. 2 shows');
 assert.equal(FIG.rawOffset(plain.map, 5), 5);
 assert.deepEqual(FIG.normalizeRun(null), {text: '', map: [0]});
 // Corrupt Aptos/Calibri/Type1 ligatures expand while preserving raw DOM offsets
 const corrupt = FIG.normalizeRun('See Ʊg. 1b for eƯector acƟvity');
 assert.equal(corrupt.text, 'See fig. 1b for effector activity');
 assert.deepEqual(FIG.mentionsIn(corrupt.text), [1]);
});

test('recoverFromPageTexts recovers multiple figures/tables sharing one combined caption page', () => {
 const pageTexts = new Map([
  [15, 'Figure 3 | Binding kinetics of MtsC measured by SPR across salt conditions. Figure 4 | Cryo-EM map of the MtsABCD complex at 2.6 A resolution. Table 1 | Data collection and refinement statistics for MtsB and MtsC.']
 ]);
 const got = FIG.recoverFromPageTexts([], pageTexts, {lastBody: 10, lastRef: 13, tables: true});
 assert.deepEqual(got.map(f => f.label), ['Figure 3', 'Figure 4', 'Table 1']);
 assert.match(got[0].text, /Binding kinetics/);
 assert.match(got[1].text, /Cryo-EM map/);
 assert.match(got[2].text, /refinement statistics/);
 assert.equal(FIG.parseCaptionText('FIG 1 Genetic organization of the SspFGH defense system', 4)?.id, 'main:1');
 assert.equal(FIG.parseCaptionText('TABLE 1 Effects of PT-based SspFGH system on phage infectivity', 6)?.id, 'table:1');
 assert.equal(FIG.parseCaptionText('Figure 2C shows that the mutant is inactive.', 5), null);
});

/* A paper that cites by raised numbers. The extraction takes them out of the sentence's text and keeps
   them beside it (cites), so the sentences citing a reference, and the pages it is cited on, come from there. */
test('the references a sentence cites: in brackets, as raised numbers kept beside its text, and glued to a word; the pages each is cited on', () => {
  const names = ['Hale', 'Ortiz', 'Park', 'Lind', 'Berg', 'Moon', 'Reyes', 'Quist', 'Nolan', 'Ivers', 'Tamm', 'Ulric'];
  const structured = {
    sections: [
      {heading: 'Introduction', kind: 'body', page: 0, paragraphs: [{sentences: [
        {text: 'Oxides charge on contact in dry air.', page: 0, cites: ['1–3']},
        {text: 'Grains of one kind exchange charge too [5, 7].', page: 1},
        {text: 'Dust in volcanic plumes4,6 carries charge.', page: 1},
        {text: 'A sentence with a number past the end of the list.', page: 2, cites: ['99']}]}]},
      {heading: 'Methods', kind: 'back', page: 3, paragraphs: [{sentences: [
        {text: 'Samples were cleaned as before.', page: 3, cites: ['8']}]}]}],
    references: [
      ...names.map((n, i) => ({page: 4, text: `${i + 1}. ${n}, A. B. Charging of oxide grains ${i + 1}. J. Grains ${10 + i}, ${100 + i}–${110 + i} (20${10 + i}).`})),
      // the labels of a plot read into the list: no number, no year
      {page: 4, text: '–0.1 Alumina –1 10 + Biased series –'},
      // an entry with no number but a year stays
      {page: 4, text: 'Ivers, Q. Data set of oxide charges (2020).'}]
  };
  const refs = FIG.referencesOf(structured, {pageBase: 1});
  assert.equal(refs.length, 13);
  assert.ok(!refs.some(r => /Alumina/.test(r.text)), 'a list mostly numbered keeps no entry with neither number nor year');
  assert.ok(refs.some(r => !(r.num > 0) && r.year === '2020'));
  const ss = structured.sections[0].paragraphs[0].sentences;
  assert.deepEqual([...FIG.sentenceRefIds(ss[0], refs)], ['ref:1', 'ref:2', 'ref:3']);
  assert.deepEqual([...FIG.sentenceRefIds(ss[1], refs)], ['ref:5', 'ref:7']);
  assert.deepEqual([...FIG.sentenceRefIds(ss[2], refs)], ['ref:4', 'ref:6']);
  assert.equal(FIG.sentenceRefIds(ss[3], refs).size, 0, 'no reference 99');
  const byId = new Map(refs.map(r => [r.id, r]));
  assert.deepEqual(byId.get('ref:1').citedPages, [1], 'pages count from 1 (pageBase), the extraction\'s from 0');
  assert.equal(byId.get('ref:1').citeCount, 1);
  assert.deepEqual(byId.get('ref:5').citedPages, [2]);
  assert.deepEqual(byId.get('ref:8').citedPages, [], 'back matter is not the body');
  // The sentences of the body by the reference they cite, the paper walked once for all of them.
  const partsOf = s => s.sections.map(x => x.kind);
  let walks = 0;
  const counted = {get sections() { walks++; return structured.sections; }};
  const cited = id => FIG.citingSentences(counted, refs, id, {partsOf: s => { walks = 0; return partsOf(s); }, pageBase: 1});
  assert.deepEqual(cited('ref:2'), [{text: 'Oxides charge on contact in dry air.', page: 1, section: 'Introduction'}]);
  walks = 0;
  assert.deepEqual(cited('ref:6').map(s => s.page), [2], 'a raised number glued to its word');
  assert.deepEqual(cited('ref:7').map(s => s.text), ['Grains of one kind exchange charge too [5, 7].']);
  assert.deepEqual(cited('ref:8'), [], 'the back matter cites nothing');
  assert.deepEqual(cited('ref:none'), []);
  assert.equal(walks, 0, 'the paper is not walked again for another reference');
  cited('ref:7')[0].text = 'changed by a caller';
  assert.equal(cited('ref:7')[0].text, 'Grains of one kind exchange charge too [5, 7].', 'what is kept is not handed out');
  // Another reading of the reference list is another answer.
  assert.deepEqual(FIG.citingSentences(counted, refs.slice(0, 5), 'ref:7', {partsOf, pageBase: 1}), []);
  assert.deepEqual(FIG.citingSentences(null, refs, 'ref:1'), []);
});

test('the first author of a reference in any script, with a particle, or of two words', () => {
  const refs = FIG.referencesOf({references: [
    '1. Núñez Ortega, J. et al. Lifetime of charged dust. Phys. Lett. 1, 220 (2022).',
    '2. Šimek, A. & Lee, K. Contact charge. J. Things 1, 2–9 (2020).',
    '3. van der Berg, J. D. Over de lading (1973).',
    '4. De Wolf, P. G. Wetting of grains. Rev. Grains 57, 827–863 (1985).',
    '5. Wang ZL, Chen J. Charge on grains. Grain Energy 2019.',
    '6. Okafor et al. A study of grains. Science 322, 404 (2008).'].map(text => ({page: 1, text}))}, {pageBase: 1});
  assert.deepEqual(refs.map(r => r.firstAuthor), ['Núñez Ortega', 'Šimek', 'van der Berg', 'De Wolf', 'Wang', 'Okafor']);
});

/* ---- the panels of a figure ------------------------------------------------------------------------------
   A mention names a panel as often as a figure ("Fig. 4c"), so the figure column and the card over a mention show the
   panel named: its letters read from the mention, its place from the letters printed on the figure, and what the
   caption says of it. Every number here is made up. */
const mention = (text, number, at = 0) => {
  const hits = FIG.mentionSpans(text, {tables: true});
  return FIG.mentionPanels(text, hits[at], number);
};

test('the panels a mention names, read on past its own run and never into the next mention', () => {
  assert.deepEqual(mention('as Fig. 3c shows', 3), ['c']);
  assert.deepEqual(mention('(Figs. 2b–d)', 2), ['b', 'c', 'd'], 'a range');
  assert.deepEqual(mention('(Fig. 5a,b)', 5), ['a', 'b']);
  assert.deepEqual(mention('in Fig. 5c,d the', 5), ['c', 'd'], 'the ",d" after the mention\'s own run');
  assert.deepEqual(mention('Figure 6C and 6D', 6), ['C', 'D'], 'one mention naming the same figure twice');
  assert.deepEqual(mention('(Fig. 2, A and B).', 2), ['A', 'B'], 'Science names panels after a comma');
  assert.deepEqual(mention('In Fig. 2, I measured', 2), [], 'a word after the comma names no panel');
  assert.deepEqual(mention('(Fig. 2, A431 cells)', 2), [], 'nor a cell line');
  assert.deepEqual(mention('see Fig. 5c, a sketch of', 5), ['c'], 'panels are named in order: "a" after "c" is a word');
  assert.deepEqual(mention('Fig. 5c and Fig. 5d differ', 5, 0), ['c'], 'the next mention keeps its own letter');
  assert.deepEqual(mention('Fig. 5c and Fig. 5d differ', 5, 1), ['d']);
  assert.deepEqual(mention('Extended Data Fig. 7b,c', 7), ['b', 'c']);
  assert.deepEqual(mention('그림 3c에서', 3), ['c'], 'a translation\'s mention');
  assert.deepEqual(mention('as Fig. 3 shows', 3), [], 'the whole figure');
  assert.deepEqual(FIG.panelLetters('Figs. 2b and 3c', 3), ['c'], 'each number its own letters');
});

/* A figure of four panels in a 2 × 2 grid on a page 800 points high: its box, the panel letters at the top left of each
   panel (the right column's second row starts lower than the left's), letters of the axes in a smaller italic, and the
   caption's bold letters under the box. Words as pdf.js gives them: PDF points with y up, y0 the baseline. */
const H = 800;
const word = (str, x, top, size = 9, font = 'bold') => ({str, x0: x, y0: H - top - size, x1: x + size * 0.6, y1: H - top, size, font});
const GRID_BOX = [50, H - 400, 550, H - 60];

test('where the panels of a figure are, from the letters printed on it', () => {
  const words = [word('a', 52, 62), word('b', 306, 62), word('c', 52, 230), word('d', 306, 280),
    word('x', 150, 200, 6, 'italic'), word('y', 400, 330, 6, 'italic'),
    word('a', 70, 420, 7, 'caption'), word('b', 160, 430, 7, 'caption')];
  const layout = FIG.panelLayout(words, GRID_BOX);
  assert.deepEqual(layout.letters, ['a', 'b', 'c', 'd']);
  const top = r => r.map(v => Math.round(v));
  // From the top: the left column cut where c starts, the right one where d starts; the columns where b and d stand.
  assert.deepEqual(top(layout.rects.a), [50, H - 228, 304, H - 60]);
  assert.deepEqual(top(layout.rects.c), [50, H - 400, 304, H - 228]);
  assert.deepEqual(top(layout.rects.b), [304, H - 278, 550, H - 60]);
  assert.deepEqual(top(layout.rects.d), [304, H - 400, 550, H - 278]);
  assert.deepEqual(top(FIG.panelRect(layout, ['B', 'd'])), [304, H - 400, 550, H - 60], 'any case; the box round them');
  assert.equal(FIG.panelRect(layout, ['e']), null);

  // Rows first: a across the top, b and two narrow ones beside it, e across the foot.
  const rows = FIG.panelLayout([word('a', 52, 62), word('b', 52, 200), word('c', 470, 200), word('d', 470, 270), word('e', 54, 330)], GRID_BOX);
  assert.deepEqual(Object.keys(rows.rects).sort(), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(top(rows.rects.a), [50, H - 198, 550, H - 60]);
  assert.deepEqual(top(rows.rects.b), [50, H - 328, 468, H - 198]);
  assert.deepEqual(top(rows.rects.c), [468, H - 268, 550, H - 198]);
  assert.deepEqual(top(rows.rects.e), [50, H - 400, 550, H - 328]);

  assert.equal(FIG.panelLayout([], GRID_BOX), null, 'a figure that is one picture has no letters');
  assert.equal(FIG.panelLayout([word('x', 150, 200, 6, 'italic'), word('y', 400, 330, 6, 'italic')], GRID_BOX), null, 'letters that do not run a, b, … are not panels');
  assert.equal(FIG.panelLayout([word('a', 520, 380), word('b', 60, 70)], GRID_BOX), null, 'letters that head no part of the figure: shown whole');
  assert.equal(FIG.panelLayout(words, null), null);
});

test('what a caption says of a panel', () => {
  const nature = 'Fig. 3 | Charge on grains. a, The set-up, drawn to scale. b,c, Charge against time for glass (b) and for quartz (c). d, A model. Scale bars, 1 mm.';
  assert.equal(FIG.panelCaption(nature, ['a']), 'a, The set-up, drawn to scale.');
  assert.equal(FIG.panelCaption(nature, ['c']), 'b,c, Charge against time for glass (b) and for quartz (c).');
  assert.equal(FIG.panelCaption(nature, ['d']), 'd, A model. Scale bars, 1 mm.');
  const cell = 'Figure 2. Charge on grains. (A) The set-up. (B) Charge against time (n = 3). (C) A model.';
  assert.equal(FIG.panelCaption(cell, ['B']), '(B) Charge against time (n = 3).');
  assert.equal(FIG.panelCaption(cell, ['e']), '', 'a panel it does not name');
  assert.equal(FIG.panelCaption('Fig. 1 | One picture.', ['a']), '');
  const glued = 'Fig. 2. Charge on a sphere.(a) The set-up. (b) Its charge. The field is swept at (c) 1 kV and (d) 2 kV.';
  assert.equal(FIG.panelCaption(glued, 'a'), '(a) The set-up.', 'the letter right after the title\'s stop');
  assert.equal(FIG.panelCaption(glued, ['c']), 'The field is swept at (c) 1 kV and', 'with the words that lead in to it');
  assert.equal(FIG.panelCaption(glued, ['D']), '(d) 2 kV.');
  const long = 'Fig. 3. Title. (a) ' + 'The sphere falls through the field. '.repeat(20) + '(b) Its charge.';
  const cut = FIG.panelCaption(long, 'a');
  assert.ok(cut.length <= 320 && cut.startsWith('(a) The sphere') && cut.endsWith('field.'), 'a long one is cut at a sentence');
});

test('where a caption\'s panels begin, as printed and in a translation: a letter or a run with a comma, a bracket or a colon, at the start or after a sentence, in order from a', () => {
  const marks = (text, opts) => FIG.captionPanels(text, opts).panels.map(m => [m.letters.join(''), text.slice(m.at, m.mark), text.slice(m.end, m.end + 4)]);
  const nature = 'Fig. 3 | Charge on grains. a, The set-up. b,c, Charge against time. d–f, Models. Scale bars: a, 1 mm; b, 2 mm.';
  assert.deepEqual(marks(nature), [['a', 'a,', 'The '], ['bc', 'b,c,', 'Char'], ['def', 'd–f,', 'Mode']], 'scale bars named after the panels are words');
  assert.deepEqual(marks('Figure 2. Charge. (A) The set-up. (B and C) Close up. (D) A model.'), [['A', '(A)', 'The '], ['BC', '(B and C)', 'Clos'], ['D', '(D)', 'A mo']]);
  const ko = 'Fig. 1 | 구와 판의 전하. a, 판 위에 띄운 구. b, 전하를 읽는 전기장. 공명에서 진폭이 달라진다. c, 정해진 시점에';
  assert.deepEqual(marks(ko), [['a', 'a,', '판 위에'], ['b', 'b,', '전하를 '], ['c', 'c,', '정해진 ']], 'a translation: what follows the letter is in any script');
  assert.deepEqual(marks('그림 4 | 제목. (a) 개략도. (b) 결과. (c~e) 스펙트럼.'), [['a', '(a)', '개략도.'], ['b', '(b)', '결과. '], ['cde', '(c~e)', '스펙트럼']]);
  assert.deepEqual(marks('図1｜装置。a、シリカ球。b、電場。'), [['a', 'a、', 'シリカ球'], ['b', 'b、', '電場。']]);
  assert.deepEqual(marks('Fig. 5. Title. a) First. b: Second.'), [['a', 'a)', 'Firs'], ['b', 'b:', 'Seco']]);
  const rest = '판을 끄면 구가 떨어진다. d, 이온화기가 전하를 지운다. e, 구마다 같다.';
  assert.deepEqual(marks(rest, {after: 'c'}), [['d', 'd,', '이온화기'], ['e', 'e,', '구마다 ']], 'the half of a legend that goes on from c');
  assert.deepEqual(marks(rest), [], 'without saying where it goes on from, panels begin at a');
  assert.deepEqual(marks('Fig. 6 | Title. a, b-tagged cells. b, pH of the film.'), [['a', 'a,', 'b-ta'], ['b', 'b,', 'pH o']], 'a letter in the words after a mark is a word');
  assert.deepEqual(marks('Fig. 7 | Parameters. A, contact area; d, gap; V, voltage.'), [['A', 'A,', 'cont']], 'a list of symbols runs neither in order nor in one case');
  assert.deepEqual(marks('Fig. 8 | Title. b, Starts at b. c, Then c.'), [], 'no a');
  assert.deepEqual(marks('Fig. 9 | One picture. Data are mean ± s.d. (n = 3).'), []);
  assert.deepEqual(marks('Results in a, b and c show it. As in (a) and (b), the charge grows.'), [], 'letters inside sentences name panels, they do not begin them');
  assert.deepEqual(marks(''), []);
});

/* A caption cut at its panels: [the letters it names, the words from there to the next panel]. */
const cutUp = (text, opts) => { const {panels} = FIG.captionPanels(text, opts); return panels.map((p, i) => [p.letters.join(''), text.slice(p.from, i + 1 < panels.length ? panels[i + 1].from : text.length)]); };
const named = (text, opts) => FIG.captionPanels(text, opts).mentions.map(m => [m.letters.join(''), text.slice(m.at, m.end)]);

test('a caption is cut at its panels however it writes them: right after the title\'s stop, in one sentence, after the label alone, with a full stop, bare before a capital, as a run', () => {
  const say = [
    ['Fig. 2. Charge on a sphere.(a) The set-up. (b) Its charge.(c) The field.', [['a', '(a) The set-up. '], ['b', '(b) Its charge.'], ['c', '(c) The field.']]],
    ['Fig. 3 (a) A sphere, (b) a plate and (c) a cone.', [['a', '(a) A sphere, '], ['b', '(b) a plate and '], ['c', '(c) a cone.']]],
    ['Figure 4: (a) The set-up; (b) its charge; (c)–(e) three fields.', [['a', '(a) The set-up; '], ['b', '(b) its charge; '], ['cde', '(c)–(e) three fields.']]],
    ['FIG. 5. a. A sphere over a plate. b. Its charge. c. A model.', [['a', 'a. A sphere over a plate. '], ['b', 'b. Its charge. '], ['c', 'c. A model.']]],
    ['Fig. 6 Charge on grains. a Sphere on a plate. b Charge against time. c–e Fields.', [['a', 'a Sphere on a plate. '], ['b', 'b Charge against time. '], ['cde', 'c–e Fields.']]],
    ['Fig. 7. Fields at (a) 1 kV (b) 2 kV (c) 3 kV.', [['a', '(a) 1 kV '], ['b', '(b) 2 kV '], ['c', '(c) 3 kV.']]],
    ['Fig. 8. Steps. a) Clean. b) to d) Heat, hold and cool. e) Read.', [['a', 'a) Clean. '], ['bcd', 'b) to d) Heat, hold and cool. '], ['e', 'e) Read.']]],
    ['Fig. 9. Pairs. (a, c) Glass. (b, d) Quartz.', [['ac', '(a, c) Glass. '], ['bd', '(b, d) Quartz.']]],
    ['그림 3 (a) 구, (b) 판, 그리고 (c) 원뿔.', [['a', '(a) 구, '], ['b', '(b) 판, 그리고 '], ['c', '(c) 원뿔.']]],
    ['그림 4. 구의 전하.(a) 장치. (b) 전하. (c)의 화살표는 전기장이다. (c) 모형.', [['a', '(a) 장치. '], ['b', '(b) 전하. (c)의 화살표는 전기장이다. '], ['c', '(c) 모형.']]]
  ];
  for (const [text, want] of say) assert.deepEqual(cutUp(text), want, text);
});

test('a panel that shows a part of another names it right behind its own letter: two brackets with nothing between them are one run only when their letters go on', () => {
  const cut = text => cutUp(text).map(([letters, words]) => [letters, words.trim()]);
  assert.deepEqual(cut('그림 3. (a) 전체 모습, (b) (a)의 확대도, (c) 측정 결과.'), [['a', '(a) 전체 모습,'], ['b', '(b) (a)의 확대도,'], ['c', '(c) 측정 결과.']]);
  assert.deepEqual(cut('그림 6. 구. (a) 장치. (b) (a)의 점선 부분, (c) (b)의 확대 (d) 전하.'), [['a', '(a) 장치.'], ['b', '(b) (a)의 점선 부분,'], ['c', '(c) (b)의 확대'], ['d', '(d) 전하.']]);
  assert.deepEqual(cut('그림 3. 구. (a) 전체 모습. (b) (c)의 확대도. (c) 측정 결과.'), [['a', '(a) 전체 모습.'], ['b', '(b) (c)의 확대도.'], ['c', '(c) 측정 결과.']], 'one that comes after it too');
  assert.deepEqual(cut('Fig. 3. (a) Overall view, (b) (a) at higher magnification, (c) results.'), [['a', '(a) Overall view,'], ['b', '(b) (a) at higher magnification,'], ['c', '(c) results.']]);
  assert.deepEqual(named('그림 3. (a) 전체 모습, (b) (a)의 확대도, (c) 측정 결과.'), [['a', '(a)']]);
  assert.deepEqual(cut('Fig. 4. Two spheres. (a)(b) Glass. (c) (d) Quartz.'), [['ab', '(a)(b) Glass.'], ['cd', '(c) (d) Quartz.']], 'a run without a comma stays one');
  // Named once more further on, in the words of another panel, a letter has still no words of its own.
  assert.deepEqual(cut('그림 2. (a) (b)의 전류 밀도. (c) 전압 분포 (b).'), [['ab', '(a) (b)의 전류 밀도.'], ['c', '(c) 전압 분포 (b).']]);
  assert.deepEqual(cut('그림 2. (a) (b)를 비교한 결과. (c) 전류. 삽도는 (b) 확대.'), [['ab', '(a) (b)를 비교한 결과.'], ['c', '(c) 전류. 삽도는 (b) 확대.']]);
  // Nor at the end of a list of panels that something is said of.
  assert.deepEqual(cut('그림 2. (a) (b)의 전류 밀도. (c) 전압. 축척은 (a), (b) 모두 같다.'), [['ab', '(a) (b)의 전류 밀도.'], ['c', '(c) 전압. 축척은 (a), (b) 모두 같다.']]);
  // Only letters make a list: what else stands in brackets before a comma is part of the words.
  for (const aside of ['상온', '×100', 'n = 3', '5 mm']) assert.deepEqual(cut(`그림 2. (a) 표면 전하, (b) (c)의 구조 (${aside}), (c) 전류 곡선.`), [['a', '(a) 표면 전하,'], ['b', `(b) (c)의 구조 (${aside}),`], ['c', '(c) 전류 곡선.']]);
});

test('a sentence about two panels at once, "(a) (b)는 각각 …", is said of both and not cut between them', () => {
  const {panelCaption} = FIG;
  for (const [text, letters, want] of [
    ['그림 5. (a) (b)는 각각 유리와 석영의 표면이다. (c) 단면.', 'ab', '(a) (b)는 각각 유리와 석영의 표면이다.'],
    ['그림 5. (a) (b) (c)는 온도별 결과. (d) 모식도.', 'abc', '(a) (b) (c)는 온도별 결과.'],
    ['그림 5. (a) (b)에서 전하가 는다. (c) 단면.', 'ab', '(a) (b)에서 전하가 는다.'],
    ['그림 5. 구. (a) (b)는 전체 모습. (b)의 화살표는 전기장이다. (c) 단면.', 'a', '(a) (b)는 전체 모습. (b)의 화살표는 전기장이다.']
  ]) for (const letter of letters) assert.equal(panelCaption(text, [letter]).trim(), want, letter + ' in ' + text);
  assert.equal(panelCaption('그림 5. 구. (a) 전체 모습. (b) (c)의 확대도. (c) 측정 결과.', ['c']).trim(), '(c) 측정 결과.');
});

test('a letter before the name of a species is the panel\'s, the initial of the genus is not', () => {
  assert.deepEqual(cutUp('Fig. 1 | Growth. a, E. coli on glass. b, E. coli on quartz vs. time. c, d, S. aureus.').map(x => x[0]), ['a', 'b', 'cd']);
  assert.deepEqual(cutUp('Figure 1. Growth. A, E. coli on glass. B, S. aureus. C, D, C. elegans. E, the field.'), [['A', 'A, E. coli on glass. '], ['B', 'B, S. aureus. '], ['CD', 'C, D, C. elegans. '], ['E', 'E, the field.']]);
  assert.deepEqual(cutUp('Fig. 1 Growth. a E. coli on glass. b A. thaliana.').map(x => x[0]), ['a', 'b']);
});

test('letters behind their words name panels and begin none; words that lead in to a letter go with it, and a sentence that names the next letters is theirs', () => {
  const behind = 'Fig. 5. Charge of glass (a) and of quartz (b) against time.';
  assert.deepEqual(cutUp(behind), []);assert.deepEqual(named(behind), [['a', '(a)'], ['b', '(b)']]);
  const ko = '그림 5. 유리(a)와 석영(b)의 시간에 따른 전하.';
  assert.deepEqual(cutUp(ko), []);assert.deepEqual(named(ko), [['a', '(a)'], ['b', '(b)']]);
  const lead = 'Fig. 6. A sphere at rest. (a) The set-up. (b) Its charge. The field is swept at (c) 1 kV and (d) 2 kV.';
  assert.deepEqual(cutUp(lead).slice(1), [['b', '(b) Its charge. '], ['c', 'The field is swept at (c) 1 kV and '], ['d', '(d) 2 kV.']]);
  const c = FIG.captionPanels(lead).panels[2];
  assert.ok(c.from < c.at, 'its words begin before its letter');assert.equal(lead.slice(c.at, c.mark), '(c)');
  assert.deepEqual(cutUp('Fig. 7. A sphere at rest. (a) The set-up. The traces in (b) and (c) are for glass. (d) A model.'), [['a', '(a) The set-up. '], ['bc', 'The traces in (b) and (c) are for glass. '], ['d', '(d) A model.']]);
  const group = 'Fig. 7. A sphere at rest. (a) The set-up. Then the charge of glass (b) and of quartz (c). (d) A model.';
  assert.deepEqual(cutUp(group), [['a', '(a) The set-up. '], ['bc', 'Then the charge of glass (b) and of quartz (c). '], ['d', '(d) A model.']]);
  assert.equal(FIG.captionPanels(group).panels[1].at, -1, 'its letters stand behind its words');
  assert.deepEqual(cutUp('Fig. 8. Q(t) of a sphere, with f(x) = a(b). Data are means.'), [], 'a formula names nothing');
  assert.deepEqual(cutUp('Fig. 9. A sphere (top, a: at rest). (a) At rest. (b) Falling.'), [['a', '(a) At rest. '], ['b', '(b) Falling.']], 'a list in brackets is words');
  assert.deepEqual(cutUp('Fig. 1 | Title. a, A sphere. b, A plate.', {letters: new Set(['a'])}), [['a', 'a, A sphere. b, A plate.']], 'only the letters asked for');
});

test('the title of a caption: its first sentence after its label, a stop after a short form or with no space after it told apart', () => {
  const title = text => { const t = FIG.captionTitle(text); return [text.slice(0, t.head), text.slice(t.head, t.end)]; };
  assert.deepEqual(title('Fig. 1 | Charge on grains. (a) The set-up.'), ['Fig. 1 | ', 'Charge on grains.']);
  assert.deepEqual(title('Fig. 2. Charge on a sphere.(a) The set-up.'), ['Fig. 2. ', 'Charge on a sphere.']);
  assert.deepEqual(title('Supplementary Fig. S3 | Charge vs. time in E. coli, as in Fig. 2. Data are means.'), ['Supplementary Fig. S3 | ', 'Charge vs. time in E. coli, as in Fig. 2.']);
  assert.deepEqual(title('그림 4. 구와 판의 전하. (a) 장치.'), ['그림 4. ', '구와 판의 전하.']);
  assert.deepEqual(title('図1｜装置。a、シリカ球。'), ['図1｜', '装置。']);
  assert.deepEqual(title('TABLE III'), ['TABLE III', '']);
  assert.deepEqual(title('Charge of four pairs'), ['', 'Charge of four pairs'], 'no label: the first sentence, or all of it');
});

test('a notch of a wheel zooms a quarter, a trackpad as far as the fingers go, and a swipe to the side nothing', () => {
  const near = (value, want) => assert.ok(Math.abs(value - want) < 0.002, value + ' for ' + want);
  // Zotero tells the plugin a wheel in lines: three of them to a notch.
  near(FIG.wheelFactor({deltaMode: 1, deltaY: -3}), 1.25);near(FIG.wheelFactor({deltaMode: 1, deltaY: 3}), 0.8);
  near(FIG.wheelFactor({deltaMode: 1, deltaY: -30}), 1.25);near(FIG.wheelFactor({deltaMode: 2, deltaY: -1}), 1.25);
  // A flick of a trackpad: thirty small events, 300 pixels in all, and never from one end of 0.5-4 to the other.
  let flick = 1;for (let i = 0; i < 30; i++) flick *= FIG.wheelFactor({deltaMode: 0, deltaY: -10, deltaX: 1});
  assert.ok(flick > 1.5 && flick < 2.2, String(flick));
  // A slow pinch moves it a little each time: nothing is rounded away.
  assert.ok(FIG.wheelFactor({ctrlKey: true, deltaY: -1}) > 1.01);assert.ok(FIG.wheelFactor({ctrlKey: true, deltaY: -1}) < 1.02);
  assert.equal(FIG.wheelFactor({deltaX: 40, deltaY: 3}), 1);assert.equal(FIG.wheelFactor({deltaX: 0, deltaY: 0}), 1);assert.equal(FIG.wheelFactor({}), 1);
});
