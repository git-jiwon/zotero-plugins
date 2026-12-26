/* An offline picture of the reader panel (src/reader-assist.js), the way scripts/design-preview.mjs
   gives one of the workbench. The real panel DOM is mounted against memory-only fakes -- no Zotero, no
   library, no network, nothing on screen -- and written to docs/reader-preview.html, which
   scripts/preview-shots.mjs can then photograph with headless Chrome.

     node scripts/reader-preview.mjs                       # writes docs/reader-preview.html
     node scripts/preview-shots.mjs /tmp/shots reader      # a PNG of it, light
     node scripts/preview-shots.mjs /tmp/shots reader dark # and dark

   Every tab is painted at once, side by side, so a change of spacing or weight can be judged against the
   rest of the panel rather than one card at a time. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseHTML} from 'linkedom';
import I18N from '../src/i18n.js';
import Strings from '../src/strings.js';
import Assist from '../src/assist.js';
import ReaderAssist from '../src/reader-assist.js';
import '../src/read-aloud.js';
import '../src/paper-chat.js';
import '../src/paper-translate.js';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
require('../src/paper-text.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const realSetTimeout = globalThis.setTimeout.bind(globalThis);   // the fake window's own setTimeout must not call itself
I18N.load(Strings.en); I18N.use('ko-KR');          // the panel as its reader sees it

/* A fictional paper, in the extraction module's shape. */
const sent = (text, page, y) => ({text, page, rects: [[72, y, 300, 12]]});
const para = (page, ...texts) => ({sentences: texts.map((t, i) => sent(t, page, 120 + i * 16))});
const PAPER = {
  title: 'Thermostable polymerase evolution by compartmentalised self-replication',
  abstract: 'We evolved a polymerase that tolerates 95 °C for thirty minutes.',
  sections: [
    {heading: '초록', level: 1, page: 0, kind: 'body', paragraphs: [para(0, '우리는 95도에서 30분을 견디는 중합효소를 진화시켰다.', '활성은 야생형의 80퍼센트로 유지되었다.')]},
    {heading: 'Introduction', level: 1, page: 0, kind: 'body', paragraphs: [para(0, 'DNA polymerases drive PCR [1].', 'Thermal stability limits how fast a cycle can run.', 'Earlier work raised the melting point by four degrees [2].')]},
    {heading: 'Methods', level: 1, page: 2, kind: 'body', paragraphs: [para(2, 'Libraries were screened by compartmentalised self-replication.', 'Kinetics were measured at 72 °C.')]},
    {heading: 'Results', level: 1, page: 3, kind: 'body', paragraphs: [para(3, 'Variant M7 retained 80 percent activity after 30 minutes at 95 °C.', 'The gain came from two substitutions in the thumb domain.')]},
    {heading: 'Discussion', level: 1, page: 6, kind: 'body', paragraphs: [para(6, 'The result agrees with Kim et al. [2, 3] and extends it to higher temperatures.')]},
    {heading: 'References', level: 'back', page: 9, kind: 'back', paragraphs: [para(9, '1. Saiki, R. K. et al. Primer-directed enzymatic amplification of DNA. Science 239, 487 (1988).')]}
  ],
  captions: [{kind: 'figure', label: 'Figure 1', text: 'Figure 1. Residual activity after heat challenge.', page: 2}],
  references: [{text: '1. Saiki, R. K. et al. Primer-directed enzymatic amplification of DNA with a thermostable DNA polymerase. Science 239, 487–491 (1988).', page: 9},
    {text: '2. Kim, S. & Rivera, A. Raising the melting point of a family B polymerase. Nucleic Acids Res. 51, 1120 (2023). https://doi.org/10.1093/nar/gkac999', page: 9},
    {text: '3. Ghadessy, F. J., Ong, J. L. & Holliger, P. Directed evolution of polymerase function by compartmentalized self-replication. Proc. Natl Acad. Sci. USA 98, 4552–4557 (2001).', page: 9}], footnotes: [],
  skipped: {headers: [], footers: [], pageNumbers: [], equations: [], tables: [], other: []}, stats: {pages: 10}
};
const sizes = () => Array.from({length: 10}, () => ({width: 612, height: 792, transform: [1, 0, 0, -1, 0, 792], rotation: 0}));

/* The PDF's annotations, as Zotero items: two the reader made, three made automatically, one note. */
const mark = (key, type, text, comment, color, pageIndex, top, added) => ({key, annotationType: type, annotationText: text, annotationComment: comment, annotationColor: color,
  annotationPageLabel: String(pageIndex + 1), annotationSortIndex: String(pageIndex).padStart(5, '0') + '|000000|' + String(top).padStart(5, '0'),
  annotationPosition: JSON.stringify({pageIndex, rects: [[72, 780 - top, 372, 792 - top]]}), dateAdded: added, dateModified: added});
const MARKS = [
  mark('H1', 'highlight', 'Thermal stability limits how fast a cycle can run.', '', '#ffd400', 0, 136, '2026-12-01 09:00:00'),
  mark('A1', 'highlight', 'Libraries were screened by compartmentalised self-replication.', '방법 · 자동 하이라이트', '#2ea8e5', 2, 120, '2026-12-02 09:00:00'),
  mark('A2', 'highlight', 'Variant M7 retained 80 percent activity after 30 minutes at 95 °C.', '결과 · 자동 하이라이트', '#5fb236', 3, 120, '2026-12-02 09:00:01'),
  mark('A3', 'highlight', 'The result agrees with Kim et al. [2, 3] and extends it to higher temperatures.', '새로운 점 · 자동 하이라이트', '#a28ae5', 6, 120, '2026-12-02 09:00:02'),
  mark('H2', 'underline', 'The gain came from two substitutions in the thumb domain.', '어느 잔기인지 보충자료 표 S2에서 확인하기', '#ff6666', 3, 136, '2026-12-03 09:00:00'),
  mark('N1', 'note', '', '랩 미팅에서 야생형과의 비교 그림을 물어볼 것', '#ffd400', 3, 300, '2026-12-04 09:00:00')];
const at = Date.parse('2026-12-10T09:00:00Z');
const STATE = {v: 1, summary: {}, tr: {},
  chat: [{role: 'user', content: '활성은 어떤 조건에서 쟀나요?', at}, {role: 'assistant', content: '95 °C에서 30분을 둔 뒤 남은 활성을 쟀습니다 (결과, 4쪽).', by: 'claude', model: 'sonnet', at}],
  hl: {keys: {A1: {cat: 'method', comment: '방법 · 자동 하이라이트', at}, A2: {cat: 'result', comment: '결과 · 자동 하이라이트', at}, A3: {cat: 'new', comment: '새로운 점 · 자동 하이라이트', at}}, last: {at, made: 3, by: 'claude', model: 'sonnet'}},
  ex: [
    {id: 'e2', kind: 'explain', page: 4, text: 'Variant M7 retained 80 percent activity after 30 minutes at 95 °C.', position: {pageIndex: 3, rects: [[72, 660, 372, 672]]}, sortIndex: '00003|000000|00120', color: '#ffd400', at,
      thread: [{role: 'user', content: '이 부분을 설명해 주세요.', auto: true, at}, {role: 'assistant', content: 'M7 변이체가 95 °C에서 30분을 두어도 활성의 80%를 유지했다는 **핵심 결과**입니다. 야생형은 같은 조건에서 대부분의 활성을 잃으므로, 이 문장이 논문의 주장을 떠받칩니다 (결과, 4쪽).', by: 'claude', model: 'sonnet', at},
        {role: 'user', content: '왜 95 °C인가요?', at}, {role: 'assistant', content: 'PCR의 변성 단계가 보통 95 °C이기 때문입니다.', by: 'claude', model: 'sonnet', at}]},
    {id: 'e1', kind: 'translate', page: 3, text: 'Libraries were screened by compartmentalised self-replication.', position: {pageIndex: 2, rects: [[72, 660, 372, 672]]}, sortIndex: '00002|000000|00120', color: '', at: at - 60000,
      thread: [{role: 'assistant', content: '라이브러리는 구획화 자기복제(CSR)로 선별했다.', kind: 'translation', source: 'DeepL', at: at - 60000}]}],
  pins: ['ref:3'],
  cite: {'ref:3': {at, work: {title: 'Directed evolution of polymerase function by compartmentalized self-replication', authors: ['Farid J. Ghadessy', 'Jennifer L. Ong', 'Philipp Holliger'], year: 2001, venue: 'Proc. Natl Acad. Sci. USA', cited: 623, doi: '10.1073/pnas.071052198',
      abstract: 'We describe compartmentalized self-replication (CSR), a strategy for the directed evolution of enzymes, especially polymerases.', type: 'journal-article'},
    why: {text: '이 논문이 쓴 선별법인 CSR의 출처로 인용합니다. 결과가 선행 연구와 일치한다는 근거로도 듭니다 (고찰, 7쪽).', at, by: 'claude', model: 'sonnet'}}},
  note: {text: 'M7이 핵심. 엄지 도메인의 두 치환이 어떻게 열안정성을 올리는지는 설명이 없다.\n\n- 야생형과 반감기 비교 그림 확인\n- 2 kb보다 긴 주형은 시험하지 않음', at},
  quiz: {at, level: 'mid', language: 'Korean', by: 'claude', model: 'sonnet', picked: [1],
    questions: [
      {q: '이 연구에서 중합효소 변이체를 선별한 방법은 무엇인가?', choices: ['파지 디스플레이', '구획화 자기복제(CSR)', '효모 표면 디스플레이', '세포 분류(FACS)'], answer: 1, hint: '방법 절의 첫 문장을 보세요.', why: '라이브러리를 구획화 자기복제로 선별했다고 방법에 적혀 있습니다 (방법, 3쪽).'},
      {q: 'M7 변이체는 95 °C에서 30분 뒤 활성을 얼마나 유지했는가?', choices: ['20%', '50%', '80%', '100%'], answer: 2, hint: '', why: '결과 절에 80%로 나옵니다 (결과, 4쪽).'},
      {q: '열안정성 향상은 어느 부위의 치환에서 왔는가?', choices: ['손바닥 도메인', '엄지 도메인', '손가락 도메인', '엑소뉴클레아제 도메인'], answer: 1, hint: '', why: '엄지 도메인의 두 치환입니다 (결과, 4쪽).'}]},
  brief: {tldr: {Korean: {at, by: 'claude', model: 'sonnet', text: '1. PCR 속도를 제한하는 중합효소의 열안정성을 높일 수 있는가를 물었다.\n2. 구획화 자기복제로 라이브러리를 선별해 변이체를 진화시켰다.\n3. M7 변이체가 95 °C에서 30분 뒤에도 활성의 80%를 유지했다 (결과, 4쪽).'}},
    keys: {Korean: {at, by: 'claude', model: 'sonnet', text: '**CSR** — 구획화 자기복제. 효소가 자기 유전자를 복제해야 살아남게 하는 선별법.\n**열안정성** — 높은 온도에서 활성을 잃지 않는 성질.\n**엄지 도메인** — 중합효소가 DNA를 붙잡는 부위.'}}}};

function mount({scheme = 'light', used = false} = {}) {
  const {document: doc, window: win} = parseHTML('<html><head></head><body><div id="split-view"></div></body></html>');
  const define = (name, value) => Object.defineProperty(win, name, {value, configurable: true, writable: true});
  define('setTimeout', (fn, ms) => (ms > 40 ? 0 : realSetTimeout(fn, ms)));   // no clocks in a still picture
  define('clearTimeout', () => {});
  define('navigator', {platform: 'MacIntel'});
  define('getComputedStyle', () => ({fontSize: '13px', color: 'rgb(30,30,30)', backgroundColor: 'rgb(255,255,255)', display: 'block', visibility: 'visible', overflowX: 'visible', colorScheme: scheme}));
  define('Blob', class { constructor(parts) { this.parts = parts; } });
  define('URL', {createObjectURL: () => 'blob:x', revokeObjectURL() {}});
  define('Audio', class { constructor(url) { this.src = url; } addEventListener() {} play() { return Promise.resolve(); } pause() {} });

  const viewWin = parseHTML('<html><body></body></html>').window, viewDoc = viewWin.document;
  for (let i = 1; i <= 10; i++) { const page = viewDoc.createElement('div'); page.setAttribute('class', 'page'); page.setAttribute('data-page-number', String(i)); viewDoc.body.appendChild(page); }
  viewWin.Element.prototype.getBoundingClientRect = () => ({top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0});

  const core = {_state: {primaryViewStats: {pageIndex: 2, pagesCount: 10}}, _primaryView: {_iframeWindow: {document: viewDoc}}};
  const frame = {document: doc, closed: false, setTimeout: win.setTimeout, navigator: win.navigator};
  const reader = {type: 'pdf', itemID: 11, tabID: 't1', _window: win, _iframeWindow: frame, _internalReader: core, navigate: async () => {}};
  if (doc.defaultView !== win) Object.defineProperty(doc, 'defaultView', {configurable: true, get: () => win});

  const files = new Map();
  const io = {files, exists: async p => files.has(p), stat: async () => ({size: 1000, lastModified: 5}),
    readUTF8: async p => files.get(p), writeUTF8: async (p, text) => { files.set(p, text); }, makeDirectory: async () => {}, remove: async p => { files.delete(p); }};
  files.set('/data/style-custom-reader/1-ATT.struct.json', JSON.stringify({v: 2, extractor: String(globalThis.StyleCustomPaperText && globalThis.StyleCustomPaperText.VERSION || '1') + '.2', sig: '1000:5', structured: PAPER, sizes: sizes(), fallback: false}));
  files.set('/home/Library/Application Support/StyleCustomBridge/bridge.json', JSON.stringify({port: 47823, token: 'k'.repeat(40)}));

  const attachment = {id: 11, key: 'ATT', libraryID: 1, parentID: 10, getFilePathAsync: async () => '/lib/ATT.pdf', getAnnotations: () => used ? MARKS : [], isEditable: () => true};
  if (used) files.set('/data/style-custom-reader/1-ATT.state.json', JSON.stringify(STATE));
  const FIELDS = {title: PAPER.title, abstractNote: PAPER.abstract, publicationTitle: 'Nature Methods', date: '2026-03-11'};
  const parent = {id: 10, key: 'ITEM', libraryID: 1, isRegularItem: () => true, getField: k => FIELDS[k] || '',
    getCreators: () => [{lastName: 'Sung'}, {lastName: 'Kim'}, {lastName: 'Rivera'}, {lastName: 'Morgan'}], getTags: () => [{tag: '#topic/PCR'}, {tag: '/reading'}]};

  /* Answers for the panel's own requests: this Mac's voices, and a bake caught halfway. */
  const http = {async request(method, url) {
    if (String(url).endsWith('reader-assist.css')) return {response: fs.readFileSync(path.join(root, 'content/reader-assist.css'), 'utf8'), status: 200};
    if (/\/v1\/audio\/voices$/.test(url)) return {status: 200, response: {available: true, bake: {out: '/Users/you/Dropbox/논문 음성', busy: false},
      models: [{id: 'supertonic', label: 'Supertonic 3', langs: ['en', 'ko'], default: 'F3', voices: [{id: 'F3', style: 'clear narrator'}, {id: 'M5', style: 'warm narrator'}]}]}};
    return {status: 200, response: {choices: [{message: {content: 'AI answer.'}}]}, getResponseHeader: () => 'application/json'};
  }};

  const Z = {Items: {get: id => id === 11 ? attachment : id === 10 ? parent : null}, HTTP: http,
    Prefs: {get: () => undefined}, Utilities: {Internal: {copyTextToClipboard() {}}}, DataDirectory: {dir: '/data'},
    logError() {}, Reader: {_readers: [reader]}, getMainWindow: () => win, isMac: true,
    PDFWorker: {async getFullText() { return {text: 'Abstract\n\nPlain text.'}; }}};
  const settings = {aiLanguage: 'Korean', aiSummaryOnOpen: false, readAloudSpeed: 100, readAloudVoice: 'supertonic:en:F3', readAloudVoiceKo: '', readAloudHeadings: true, readAloudCredit: true};
  const runtime = {cache: {}, dirty: false, rootURI: 'file:///plugin/', io, paths: {join: (...p) => p.join('/'), homeDir: '/home'},
    i18n: {isKorean: () => true}, t: I18N.t, pref: (k, d) => ({aiEndpoint: '', aiModel: '', aiKey: ''}[k] ?? d),
    getSetting: k => settings[k], setSetting: async (k, v) => { settings[k] = v; }, scheduleFlush() {},
    entry: () => ({remark: ''}), addReading: async () => {},
    libraryService: {async setRemark() { return {}; }, async createNoteHTML() { return '1'; }}};
  runtime.assist = Assist.create({Zotero: Z, runtime});
  const service = ReaderAssist.create({Zotero: Z, runtime});
  runtime.readerAssist = service;
  const container = doc.createElement('span'); doc.body.appendChild(container);
  service.mountToolbar({reader, doc, container});
  return {win, doc, service, container, reader, settle: async (n = 40) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); }};
}

/* The panel on one tab, as HTML, with the state a picture should show. */
async function panelOn(tab, {bake = null, used = false, answer = 0} = {}) {
  const m = mount({used});
  await m.settle();
  m.container.querySelector('button[data-safe="view"]').dispatchEvent(new m.win.Event('click', {bubbles: true}));
  await m.settle();
  const panel = m.doc.querySelector('[data-sc-ra]');
  // The tab already shown would fold the panel to its rail if pressed again.
  const tabButton = panel.querySelector(`[data-tab="${tab}"]`);
  if (tabButton.getAttribute('aria-selected') !== 'true') tabButton.dispatchEvent(new m.win.Event('click', {bubbles: true}));
  await m.settle();
  // Put the bake in place before the list is built: the panel paints the card as it paints the list,
  // so a picture of a bake halfway through needs no clock and no request.
  if (bake) m.service.sessions()[0].bake = {id: 'b1', config: {base: 'http://127.0.0.1:47823', token: 'k'}, ...bake};
  if (tab === 'listen') {
    // The list only exists once the paper has been read, which is what ▶ does.
    panel.querySelector('.sc-ra-play').dispatchEvent(new m.win.Event('click', {bubbles: true}));
    await m.settle(120);
  }
  // A quiz with its first question answered, so the picture shows the verdict and the explanation.
  if (tab === 'quiz' && answer) { const choice = panel.querySelectorAll('[data-pane="quiz"] .sc-st-choice')[answer - 1]; if (choice) { choice.dispatchEvent(new m.win.Event('click', {bubbles: true})); await m.settle(); } }
  // Only the tab in front is in the picture: the other eight panes are display:none, and leaving their markup out
  // keeps this file a fraction of the size.
  for (const pane of panel.querySelectorAll('[data-pane]')) if (pane.hidden) pane.replaceChildren();
  const html = panel.outerHTML;
  m.service.stop();
  return html;
}

/* The citation card (src/cite-card.js) as a click on "[3]" opens it: the work and the reason come from what the reader
   already fetched and asked (STATE.cite), so the picture needs no request. */
async function citeCard() {
  const m = mount({used: true});
  await m.settle();
  m.container.querySelector('button[data-safe="view"]').dispatchEvent(new m.win.Event('click', {bubbles: true}));
  await m.settle();
  const session = m.service.sessions()[0];
  await session.figuresPromise;
  const diag = m.service.diagnose(m.reader, {fresh: false});
  await diag.drawLinks();
  const viewDoc = m.reader._internalReader._primaryView._iframeWindow.document;
  const link = viewDoc.createElement('span');
  link.setAttribute('data-sc-ra-ref', 'ref:3'); link.setAttribute('data-sc-ra-ref-label', '[3]');
  viewDoc.querySelector('.page[data-page-number="7"]').appendChild(link);
  link.dispatchEvent(new viewDoc.defaultView.Event('click', {bubbles: true}));
  await m.settle(120);
  const card = m.doc.querySelector('.sc-cite-card');
  const html = card && !card.hidden ? card.outerHTML : '';
  diag.release();
  m.service.stop();
  if (!html) throw new Error('the citation card did not open');
  return html;
}

/* The eight tabs with a reader's work on them, then the same panel on a paper nobody has touched yet. */
const LABELS = [['ask', 'AI · 키워드 사전 · 3줄 요약 · 요약 · 대화'], ['marks', '하이라이트 · 자동 하이라이트'], ['explain', '설명'], ['comments', '주석'], ['cites', '인용 카드'], ['note', '노트'], ['quiz', '퀴즈'], ['listen', '듣기 · 운전용 오디오']];
const columns = [];
for (const [tab, label] of LABELS) columns.push({label, html: await panelOn(tab, {used: true, answer: tab === 'quiz' ? 1 : 0})});
for (const [tab, label] of [['ask', 'AI · 처음'], ['marks', '하이라이트 · 처음'], ['quiz', '퀴즈 · 처음']]) columns.push({label, html: await panelOn(tab)});
columns.push({label: '듣기 · 만드는 중', html: await panelOn('listen', {bake: {state: 'speaking', done: 46, total: 212, seconds: 614, out: '/Users/you/Dropbox/논문 음성'}})});
columns.push({label: '듣기 · 완성', html: await panelOn('listen', {bake: {state: 'done', done: 212, total: 212, seconds: 2810, bytes: 24 * 1048576, out: '/Users/you/Dropbox/논문 음성', file: '/Users/you/Dropbox/논문 음성/Thermostable polymerase evolution by compartmen.m4b'}})});
columns.push({label: '인용 카드 · 본문의 [3]을 누른 뒤', html: await citeCard(), card: true});

const css = fs.readFileSync(path.join(root, 'content/reader-assist.css'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'content/cite-card.css'), 'utf8');
/* The panel is position:fixed in the reader; here each copy sits in its own relative box. */
const frame = `
 body{margin:0;background:#e5e7eb;font:12px -apple-system,system-ui,sans-serif;color:#374151}
 .demo-bar{height:38px;display:flex;align-items:center;gap:12px;padding:0 18px}
 .demo-bar strong{font-weight:650}
 .demo-cols{display:flex;gap:18px;padding:0 18px 18px;align-items:flex-start;overflow-x:auto}
 .demo-col{flex:0 0 auto;display:flex;flex-direction:column;gap:6px}
 .demo-col > span{font-size:11px;font-weight:650;color:#4b5563}
 .demo-hold{position:relative;width:${ReaderAssist.WIDTH}px;height:760px;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.14)}
 .demo-hold .sc-ra{position:absolute;top:0;bottom:0;height:100%}
 .demo-hold.demo-card{width:424px;height:auto;min-height:420px;background:#f3f4f6;padding:12px;box-sizing:border-box;overflow:visible}
 .demo-hold .sc-cite-pop{position:relative!important;left:auto!important;top:auto!important;bottom:auto!important;margin:0!important}
 @media (prefers-color-scheme:dark){
  body{background:#1b1b1b;color:#d4d4d4}.demo-col > span{color:#a3a3a3}.demo-hold{background:#1e1e1e}
  .demo-hold.demo-card{background:#262626}
  .demo-hold .sc-ra,.demo-hold .sc-cite-pop{--color-background:#1e1e1e;--color-sidepane:#303030;--fill-primary:rgba(255,255,255,0.9);
   --color-border:rgba(255,255,255,0.18);--fill-quinary:rgba(255,255,255,0.06);--fill-quarternary:rgba(255,255,255,0.12)}
 }`;
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
  + `<title>Zotelier · 리더 패널 미리보기</title><style>${frame}\n${css}</style></head><body>`
  + `<div class="demo-bar"><strong>리더 패널 미리보기</strong><span>예시 논문 · 실제 라이브러리·네트워크 연결 없음</span></div>`
  + `<div class="demo-cols">${columns.map(c => `<div class="demo-col"><span>${c.label}</span><div class="demo-hold${c.card ? ' demo-card' : ''}">${c.html}</div></div>`).join('')}</div>`
  + `</body></html>`;

if (html.includes('<script') || html.includes('<link ')) throw new Error('the preview must carry no script or external asset');
const target = path.join(root, 'docs/reader-preview.html');
fs.writeFileSync(target, html);
console.log(`Reader panel preview written: ${columns.length} states, real panel DOM, no external assets: ${target}`);
