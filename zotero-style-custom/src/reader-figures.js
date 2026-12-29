/* The figures, tables, outline and citations of a paper.

   A journal typesets a figure beside the paragraph that mentions it and turns every figure mention
   and reference citation into a live cross-link. A preprint server does not: bioRxiv, medRxiv and
   arXiv take the figures out of the text and put them, one to a page, after the references.

   This file is the pure arithmetic behind the reader's left navigator rail and in-text journal
   links: which figures and tables a paper has (including Extended Data, Supplementary and Tables,
   plus caption recovery for margin-numbered preprints), which figure the page being read talks
   about, how bibliography entries and inline citations (superscript, bracketed, author-year) match
   up, and the paper's section outline. Nothing here touches the DOM, so all of it runs in Node. */

(function(root){
 'use strict';

// 그림 and 표 are written as code points so i18n checks do not ask for translations of regex literals.
const KO_FIG = '\uadf8\ub9bc';
const KO_TBL = '\ud45c';

/* Figure mentions: "Fig. 2", "Figure 10", "Figs. 2 and 3", "Fig. 2a", "Fig. 2–4", "Extended Data Fig. 1b",
   "Supplementary Fig. S2", "Fig. S1–S3", "그림 3". Also tables when requested: "Table 1", "Tables 1 and 2",
   "Extended Data Table 1", "Supplementary Table S1", "표 1". */
const FIG_PREFIX = '(?:(?:extended\\s+data|supplementary|supplemental|suppl\\.?)\\s+)?';
const RUN_FIG = '(S?\\d{1,3}[a-z]?(?:\\s*(?:[-\u2013\u2014,]|and|&|~)\\s*S?\\d{1,3}[a-z]?)*)';
const MENTION_FIG_SOURCE = `(?:\\b${FIG_PREFIX}(?:fig(?:s?\\.|ures?|s)?)|${KO_FIG})\\s*\\.?\\s*${RUN_FIG}`;
const MENTION_ALL_SOURCE = `(?:\\b${FIG_PREFIX}(?:fig(?:s?\\.|ures?|s)?|tables?)|${KO_FIG}|${KO_TBL})\\s*\\.?\\s*${RUN_FIG}`;
const mentionRe = (tables = false) => new RegExp(tables ? MENTION_ALL_SOURCE : MENTION_FIG_SOURCE, 'gi');
const RANGE_MAX = 8;   // "Figs. 2–40" is a page range or a typo, not forty figures

function classifyMention(raw) {
  const s = String(raw || '');
  const isTable = new RegExp(`\\btables?\\b|${KO_TBL}`, 'i').test(s);
  if (isTable) {
    if (/extended\s+data/i.test(s)) return {kind: 'table', group: 'table', supp: false, extended: true};
    if (/supp(?:l\.?|lement(?:ary|al))?|\bS\d/i.test(s)) return {kind: 'table', group: 'table', supp: true, extended: false};
    return {kind: 'table', group: 'table', supp: false, extended: false};
  }
  if (/extended\s+data/i.test(s)) return {kind: 'figure', group: 'extended', supp: false, extended: true};
  if (/supp(?:l\.?|lement(?:ary|al))?|\bS\d/i.test(s)) return {kind: 'figure', group: 'supp', supp: true, extended: false};
  return {kind: 'figure', group: 'main', supp: false, extended: false};
}

function parseRunNumbers(run, {prefixS = false} = {}) {
  const out = [];
  const codes = [];
  const seen = new Set();
  const add = (n, s) => {
    const code = (s ? 'S' : '') + String(n);
    if (n >= 1 && n <= 999 && !seen.has(code)) {
      seen.add(code);
      out.push(n);
      codes.push(code);
    }
  };
  const parts = [...String(run || '').matchAll(/(S)?(\d{1,3})(?:[a-z](?:\s*[-\u2013\u2014]\s*[a-z])?)?\s*([-\u2013\u2014,]|and|&|~)?/gi)];
  for (let i = 0; i < parts.length; i++) {
    const s = !!(parts[i][1] || prefixS);
    const n = Number(parts[i][2]);
    add(n, s);
    const joiner = (parts[i][3] || '').trim();
    const next = parts[i + 1] && Number(parts[i + 1][2]);
    const nextS = !!(parts[i + 1] && (parts[i + 1][1] || prefixS));
    if (/^[-\u2013\u2014~]$/.test(joiner) && s === nextS && next > n && next - n <= RANGE_MAX) {
      for (let k = n + 1; k < next; k++) add(k, s);
    }
  }
  return {numbers: out, codes};
}

/* Every main/figure number a piece of text names, in the order it names them, each one once. */
function mentionsIn(text) {
  const out = [];
  const seen = new Set();
  const add = n => { if (n >= 1 && n <= 999 && !seen.has(n)) { seen.add(n); out.push(n); } };
  const source = String(text || '');
  const re = mentionRe(false);
  for (let m = re.exec(source); m; m = re.exec(source)) {
    for (const n of parseRunNumbers(m[1]).numbers) add(n);
  }
  return out;
}

/* pdf.js builds its text layer with disableNormalization:true, so what stands in the DOM is what the
   font had: a single-character "fi" ligature, a typographic minus, a non-breaking space. To a regular
   expression a ligatured "fig. 1b" is not "fig. 1b", and a paper set in such a font loses every
   mention it has.

   The offsets a DOM Range is measured in belong to the RAW text, so the raw text must not change
   length. The match runs on a normalised copy instead, with a map back: one entry per normalised
   character holding the raw offset it came from, and one more at the end so a match that ends at the
   end of the run still maps. */
const LIGATURES = {
  '\uFB00': 'ff', '\uFB01': 'fi', '\uFB02': 'fl', '\uFB03': 'ffi', '\uFB04': 'ffl',
  '\uFB05': 'st', '\uFB06': 'st', '\u0132': 'IJ', '\u0133': 'ij', '\u0152': 'OE', '\u0153': 'oe'
};
const isAsciiLetter = c => !!c && ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'));
const isLowerAscii = c => !!c && (c >= 'a' && c <= 'z');
const isUpperOrExt = c => !!c && ((c >= 'A' && c <= 'Z') || c.charCodeAt(0) >= 0xC0);
function expandLigature(ch, prev, next) {
  if (LIGATURES[ch] !== undefined) return LIGATURES[ch];
  switch (ch) {
    case '\u01AF':
      return isAsciiLetter(prev) && (isLowerAscii(prev) || isLowerAscii(next) || (prev === 'O' && !isUpperOrExt(next))) ? 'ff' : null;
    case '\u01B1':
      return (isLowerAscii(prev) || isLowerAscii(next)) ? 'fi' : null;
    case '\u01B2':
      return (isLowerAscii(prev) || isLowerAscii(next)) ? 'fl' : null;
    case '\u019F':
      return (isAsciiLetter(prev) || isLowerAscii(next)) ? 'ti' : null;
    case '\u01A9':
      return isAsciiLetter(prev) && (isLowerAscii(prev) || isLowerAscii(next)) ? 'tt' : null;
    case '\u01AB':
      return isAsciiLetter(prev) && (isLowerAscii(prev) || isLowerAscii(next)) ? 'tti' : null;
    case '\u01AA':
      return isAsciiLetter(prev) && (isLowerAscii(prev) || isLowerAscii(next)) ? 'ttf' : null;
    case '\u019E':
      return isAsciiLetter(prev) && (isLowerAscii(prev) || isLowerAscii(next)) ? 'tf' : null;
    case '\u0196':
      return (isLowerAscii(prev) || (isAsciiLetter(prev) && isLowerAscii(next))) ? 'st' : null;
    case '\u014C':
      return isLowerAscii(prev) ? 'ft' : null;
    case '\uE103':
      return (isAsciiLetter(prev) || isAsciiLetter(next)) ? 'fi' : null;
    case '\uE104':
      return (isAsciiLetter(prev) || isAsciiLetter(next)) ? 'fl' : null;
    case '\uE09D':
    case '\uE201':
      return (isAsciiLetter(prev) || isAsciiLetter(next)) ? 'ft' : null;
    case '\u00C6':
      return (isLowerAscii(prev) && isLowerAscii(next)) ? 'fi' : null;
    case '\u00D8':
      return (isLowerAscii(prev) && isLowerAscii(next)) ? 'fl' : null;
    case '\u009B':
      return (isLowerAscii(prev) && isLowerAscii(next)) ? 'ff' : null;
    default:
      return null;
  }
}
const ODD_DASH = /[\u2010\u2011\u2012\u2212\u2043\uFE58\uFE63\uFF0D]/;
const ODD_SPACE = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/;
function normalizeRun(raw) {
  const source = String(raw == null ? '' : raw);
  let text = '';
  const map = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const lig = expandLigature(ch, i > 0 ? source[i - 1] : '', i + 1 < source.length ? source[i + 1] : '');
    const sub = lig !== null ? lig : ODD_DASH.test(ch) ? '-' : ODD_SPACE.test(ch) ? ' ' : ch;
    for (let k = 0; k < sub.length; k++) { text += sub[k]; map.push(i); }
  }
  map.push(source.length);
  return {text, map};
}
/* An offset in the normalised copy, back in the raw text it was made from. */
function rawOffset(map, at) {
  if (!Array.isArray(map) || !map.length) return at;
  const n = map[Math.max(0, Math.min(map.length - 1, at))];
  return Number.isFinite(n) ? n : at;
}

/* The same mentions, with offsets and classification (main figure, Extended Data, Supplementary, Table). */
function mentionSpans(text) {
  const tables = !!(arguments[1] && arguments[1].tables);
  const out = [];
  const source = String(text || '');
  const re = mentionRe(tables);
  for (let m = re.exec(source); m; m = re.exec(source)) {
    const info = classifyMention(m[0]);
    const parsed = parseRunNumbers(m[1], {prefixS: info.supp && /^S?\d/i.test(m[1]) && /\bS\d/i.test(m[0])});
    if (!parsed.numbers.length) continue;
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      text: m[0],
      numbers: parsed.numbers,
      codes: parsed.codes,
      kind: info.kind,
      group: info.group
    });
  }
  return out;
}

function classifyCaption(label, kindHint) {
  const raw = String(label || '').trim();
  const isTable = /^table$/i.test(String(kindHint || '')) || /\btable\b/i.test(raw);
  const found = /(S)?(\d{1,3})/i.exec(raw);
  const hasS = !!(found && found[1]);
  const number = found ? Number(found[2]) : 0;
  if (isTable) {
    const isExt = /extended\s+data/i.test(raw);
    const isSupp = hasS || /supp(?:l\.?|lement(?:ary|al))?/i.test(raw);
    const code = number > 0 ? ((hasS || isSupp) ? 'S' + number : String(number)) : '';
    const norm = raw || (number ? `${isExt ? 'Extended Data ' : isSupp ? 'Supplementary ' : ''}Table ${code}` : 'Table');
    return {
      kind: 'table',
      group: 'table',
      label: norm,
      number,
      code,
      id: `table:${isExt ? 'ext:' : isSupp ? 'supp:' : ''}${code || norm.toLowerCase()}`
    };
  }
  const isExt = /extended\s+data/i.test(raw);
  const isSupp = !isExt && (hasS || /supp(?:l\.?|lement(?:ary|al))?/i.test(raw));
  const group = isExt ? 'extended' : isSupp ? 'supp' : 'main';
  const code = number > 0 ? ((hasS && isSupp) ? 'S' + number : String(number)) : '';
  const norm = raw || (number ? `Figure ${number}` : 'Figure');
  return {
    kind: 'figure',
    group,
    label: norm,
    number,
    code,
    id: `${group}:${code || norm.toLowerCase()}`
  };
}

/* Match a caption that starts a line/entry (punctuated OR bold space-separated ASM/Springer/RSC style). */
const RECOVER_CAPTION_RE = /^\s*(?:\d{1,5}\s+)?((?:(?:supplementary|supplemental|extended\s+data|source\s+data)\s+)?(?:fig(?:ure)?|table)\.?\s*(?:S?\d{1,3}))(?:\s*([|.:–—])(?:\s+(.*)|$)|\s+((?:[A-Z\u00C0-\u024F(]|pDNA|mRNA|tRNA|rRNA|sRNA|cDNA|gDNA|ssDNA|dsDNA|d-|l-).*))$/i;
const RECOVER_PROSE_LEAD_RE = /^(?:shows?|showed|illustrates?|depicts?|presents?|compares?|indicates?|demonstrates?|reveals?|summarizes?|lists?|contains?|confirms?|displays?|highlights?|was|were|is|are|has|have|can|may|will|and|or|in|for|of|with|to|by|from|at|as|legend\s*\(continued\))\b/i;

function parseCaptionText(text, page) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  const m = RECOVER_CAPTION_RE.exec(cleaned);
  if (!m) return null;
  const label = m[1].replace(/\s+/g, ' ').replace(/\.$/, '').trim();
  const sep = m[2] || '';
  const rest = String(m[2] ? (m[3] || '') : (m[4] || '')).trim();
  if (sep === '.' && rest && !/^(?:[A-Z(]|\d|[a-z]{1,4}[A-Z])/.test(rest)) return null;
  if ((sep === '.' || !sep) && RECOVER_PROSE_LEAD_RE.test(rest)) return null;
  if (!sep) {
    if (!rest || rest.split(/\s+/).length < 3 || /^[,;)\]]/.test(rest) || /^[a-z]\b/.test(rest)) return null;
  }
  const full = sep
    ? `${label} ${sep}${rest ? ' ' + rest : ''}`.replace(/\s+/g, ' ').trim()
    : `${label} ${rest}`.replace(/\s+/g, ' ').trim();
  const info = classifyCaption(label, /\btable\b/i.test(label) ? 'table' : 'figure');
  return {...info, page, text: full};
}

/* Match a mention span against the paper's actual figures/tables. */
function matchMention(items, hit) {
  const list = items || [];
  if (!list.length || !hit || !Array.isArray(hit.numbers) || !hit.numbers.length) return null;
  const targetKind = hit.kind || 'figure';
  const targetGroup = hit.group || (targetKind === 'table' ? 'table' : 'main');
  for (let i = 0; i < hit.numbers.length; i++) {
    const num = hit.numbers[i];
    const code = hit.codes && hit.codes[i];
    const exact = list.find(f => f.kind === targetKind && f.group === targetGroup && f.number === num && (!code || !f.code || f.code === code || String(f.number) === String(num)));
    if (exact) return exact;
  }
  // Fallback within same kind if only one group exists (e.g. a paper labels Fig. S1 as Figure 1 in captions)
  if (targetGroup === 'main' || targetGroup === 'table') {
    for (const num of hit.numbers) {
      const same = list.find(f => f.kind === targetKind && f.number === num);
      if (same) return same;
    }
  }
  return null;
}

/* The figures (and optionally tables) of a paper, from extracted captions plus recovery from skipped/back
   blocks so preprints with margin line numbers (e.g. "1369 Figure 2 | ...") never drop figures. */
function figuresOf(structured, {tables = false, pageBase = 0} = {}) {
  const want = tables ? /^(?:figure|table)$/ : /^figure$/;
  const base = Number(pageBase || 0);
  const out = [];
  const seenIds = new Set();
  const addItem = item => {
    if (!item || !want.test(item.kind)) return;
    if (!Number.isFinite(item.page) || item.page < 1) return;
    if (item.number > 0 && seenIds.has(item.id)) return;
    if (item.number > 0) seenIds.add(item.id);
    out.push(item);
  };
  for (const caption of (structured && structured.captions) || []) {
    if (!caption) continue;
    const page = Number(caption.page) + base;
    const info = classifyCaption(caption.label, caption.kind);
    addItem({
      ...info,
      page,
      text: String(caption.text || '').replace(/\s+/g, ' ').trim()
    });
  }
  // Recovery pass on skipped blocks and back-matter entries for cached .struct.json files from older builds.
  const extras = [];
  if (structured && structured.skipped) {
    for (const bucket of ['other', 'tables']) {
      for (const row of structured.skipped[bucket] || []) {
        if (row && row.text) extras.push({text: row.text, page: Number(row.page) + base});
      }
    }
  }
  for (const sec of (structured && structured.sections) || []) {
    if (!sec || sec.kind !== 'back') continue;
    for (const para of sec.paragraphs || []) {
      const joined = (para.sentences || []).map(s => s && s.text || '').join(' ').trim();
      const firstPage = para.sentences && para.sentences[0] ? Number(para.sentences[0].page) + base : Number(sec.page) + base;
      if (joined) extras.push({text: joined, page: firstPage});
    }
  }
  for (const row of extras) {
    const recovered = parseCaptionText(row.text, row.page);
    if (recovered) addItem(recovered);
  }
  const groupOrder = {main: 0, extended: 1, supp: 2, table: 3};
  return out
    .map((fig, at) => ({...fig, at}))
    .sort((a, b) => (a.page - b.page) || ((groupOrder[a.group] ?? 9) - (groupOrder[b.group] ?? 9)) || (a.number - b.number) || (a.at - b.at))
    .map(({at, ...fig}) => fig);
}

/* Recover captions directly from raw pdf.js page text strings (for back pages of preprints whose captions
   were missed on artwork-heavy pages). If page p has a caption whose legend starts on p while p-1 has
   no caption and lies after the references (typical bioRxiv artwork-then-legend pair), link the figure to
   the artwork page p-1 while keeping the full legend text from p. */
function recoverFromPageTexts(existing, pageTexts, {lastBody = 0, lastRef = 0, tables = true} = {}) {
  const want = tables ? /^(?:figure|table)$/ : /^figure$/;
  const byId = new Map();
  const usedPages = new Set();
  for (const f of existing || []) {
    byId.set(f.id, {...f});
    usedPages.add(f.page);
  }
  const floor = Math.max(Number(lastBody) || 0, Number(lastRef) || 0);
  const pages = [...(pageTexts instanceof Map ? pageTexts.entries() : Object.entries(pageTexts || {}).map(([k, v]) => [Number(k), v]))]
    .filter(([p, txt]) => Number.isFinite(p) && p >= 1 && txt)
    .sort((a, b) => a[0] - b[0]);

  for (const [page, rawText] of pages) {
    const cleaned = String(rawText || '').replace(/\s+/g, ' ').trim();
    // Recover EVERY figure/table caption on the page (non-greedy up to the next caption header)
    const re = /(?:^|\s)(?:\d{1,5}\s+)?((?:(?:supplementary|supplemental|extended\s+data|source\s+data)\s+)?(?:figure|fig\.|table)\s*(?:S?\d{1,3}))\s*([|.:–—])\s+([^]{12,700}?)(?=(?:\s+(?:\d{1,5}\s+)?(?:(?:supplementary|supplemental|extended\s+data|source\s+data)\s+)?(?:figure|fig\.|table)\s*S?\d{1,3}\s*[|.:–—]\s+)|$)/gi;
    let m;
    let countOnPage = 0;
    while ((m = re.exec(cleaned))) {
      const candidate = parseCaptionText(`${m[1]} ${m[2]} ${m[3]}`, page);
      if (!candidate || !want.test(candidate.kind)) continue;
      countOnPage++;
      if (byId.has(candidate.id)) {
        const cur = byId.get(candidate.id);
        if (candidate.text.length > (cur.text || '').length + 20) cur.text = candidate.text;
        continue;
      }
      // If caption starts at the very top of a legend-only page right after an unowned figure artwork page,
      // show the artwork page (page - 1) while keeping the full caption text from page.
      let targetPage = page;
      const beforeHeader = cleaned.slice(0, m.index).replace(/\b\d{1,5}\b/g, '').trim();
      if (countOnPage === 1 && page - 1 > floor && !usedPages.has(page - 1) && beforeHeader.length < 280) {
        targetPage = page - 1;
      }
      candidate.page = targetPage;
      candidate.captionPage = page;
      byId.set(candidate.id, candidate);
      usedPages.add(targetPage);
    }
  }
  const groupOrder = {main: 0, extended: 1, supp: 2, table: 3};
  return [...byId.values()].sort((a, b) =>
    (a.page - b.page) || ((groupOrder[a.group] ?? 9) - (groupOrder[b.group] ?? 9)) || (a.number - b.number)
  );
}

/* The body of each page, as one string per page, so the page being read can be asked what it is
   talking about. Back matter is left out: the reference list names figures of other papers. */
function bodyByPage(structured, {pageBase = 0} = {}) {
  const pages = new Map();
  for (const section of (structured && structured.sections) || []) {
    if (!section || section.kind === 'back') continue;
    for (const paragraph of section.paragraphs || []) {
      for (const sentence of paragraph.sentences || []) {
        const page = Number(sentence && sentence.page) + Number(pageBase || 0);
        if (!Number.isFinite(page)) continue;
        pages.set(page, (pages.get(page) ? pages.get(page) + ' ' : '') + String(sentence.text || ''));
      }
    }
  }
  return pages;
}

/* Body pages that mention each figure/table item, keyed by item.id. */
function mentionPagesByItem(items, bodyMap) {
  const map = new Map();
  if (!items || !items.length || !bodyMap) return map;
  for (const [page, text] of bodyMap.entries()) {
    for (const hit of mentionSpans(text, {tables: true})) {
      const matched = matchMention(items, hit);
      if (!matched) continue;
      let list = map.get(matched.id);
      if (!list) { list = []; map.set(matched.id, list); }
      if (!list.includes(page)) list.push(page);
    }
  }
  for (const list of map.values()) list.sort((a, b) => a - b);
  return map;
}

/* The last page the body of the paper reaches. What comes after it is references and figures. */
function lastBodyPage(structured, {pageBase = 0} = {}) {
  let last = 0;
  for (const page of bodyByPage(structured, {pageBase}).keys()) if (page > last) last = page;
  return last;
}

/* Whether this paper is one of the ones worth holding a figure beside: its figures stand after the
   text rather than in it. */
function keepsFiguresAtEnd(figures, {lastBody = 0, pages = 0} = {}) {
  const numbered = (figures || []).filter(f => f && f.page > 0);
  if (numbered.length < 2) return false;
  const after = numbered.filter(f => f.page >= lastBody).length;
  if (lastBody > 0) return after >= Math.ceil(numbered.length * 0.8);
  if (!(pages > 0)) return false;
  return numbered.filter(f => f.page > pages * 0.66).length >= Math.ceil(numbered.length * 0.8);
}

/* Which figure the text on a page is about: the first one it names that this paper actually has. */
function figureFor(figures, text, {held = null} = {}) {
  const list = (figures || []).filter(f => f && f.number > 0);
  if (!list.length) return held || null;
  for (const n of mentionsIn(text)) {
    const found = list.find(f => f.kind !== 'table' && f.number === n) || list.find(f => f.number === n);
    if (found) return found;
  }
  return held || null;
}

/* One step along the list, stopping at both ends rather than wrapping. */
function stepTo(figures, held, delta) {
  const list = figures || [];
  if (!list.length) return null;
  const at = held ? list.findIndex(f => (f.id && held.id ? f.id === held.id : f.label === held.label && f.page === held.page)) : -1;
  const next = at < 0 ? (delta > 0 ? 0 : list.length - 1) : at + (delta > 0 ? 1 : -1);
  return list[Math.min(list.length - 1, Math.max(0, next))] || null;
}

/* ---- Outline (sections) ------------------------------------------------------------------ */
function outlineOf(structured, {pageBase = 0} = {}) {
  const base = Number(pageBase || 0);
  const out = [];
  let idx = 0;
  for (const sec of (structured && structured.sections) || []) {
    if (!sec) continue;
    const heading = String(sec.heading || '').replace(/\s+/g, ' ').trim();
    if (!heading) continue;
    const page = Number(sec.page) + base;
    if (!Number.isFinite(page) || page < 1) continue;
    const level = Number.isInteger(sec.level) ? Math.max(1, Math.min(4, sec.level)) : (sec.kind === 'back' ? 1 : 2);
    out.push({id: `sec:${idx++}`, heading, level, kind: String(sec.kind || 'body'), page});
  }
  const refs = (structured && structured.references) || [];
  if (refs.length && !out.some(o => /^references?$|^bibliography$/i.test(o.heading))) {
    const firstRefPage = Number(refs[0] && refs[0].page) + base;
    if (Number.isFinite(firstRefPage) && firstRefPage >= 1) {
      out.push({id: `sec:${idx++}`, heading: 'References', level: 1, kind: 'back', page: firstRefPage});
    }
  }
  return out;
}

/* ---- References & Inline Citation Matching ----------------------------------------------- */
const normAuthor = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z\u00c0-\u024f\uac00-\ud7a3'-]/g, '').trim();

const DOI_RE = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/;

function parseReferenceEntry(rawText, page, fallbackIdx) {
  let text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length < 8) return null;
  // Strip stray bioRxiv margin line numbers before a real ref number, e.g. "1053 1. Tesson..."
  text = text.replace(/^\d{3,5}\s+(?=\d{1,3}\.\s+[A-Z])/, '');
  let num = 0;
  let body = text;
  const numMatch = /^\s*(?:\[(\d{1,3})\]|(\d{1,3})[.)])\s+([\s\S]+)$/.exec(text);
  if (numMatch) {
    num = Number(numMatch[1] || numMatch[2]);
    body = numMatch[3].trim();
  }
  // Extract year: prefer "(2022)" or "; 2022" or standalone 19xx/20xx
  const yearMatch = /\(((?:19|20)\d{2}[a-z]?)\)|\b((?:19|20)\d{2}[a-z]?)\b/.exec(body);
  const year = yearMatch ? (yearMatch[1] || yearMatch[2]) : '';
  const yearNum = year ? year.slice(0, 4) : '';
  // First author surname
  /* Letters of any script ("Méndez Harper", "Šimić"; \w is ASCII only, and such a name had no first
     author), and a surname of two words when the second is a word and not initials ("Méndez Harper, J." but
     "Wang ZL,"). The particles are matched in either case and the names by their capital. */
  const authMatch = /^((?:(?:[dD]e|[vV]an|[vV]on|[dD]er|[dD]en|[dD]a|[dD]i|[dD]u|[lL]a|[lL]e|[dD]el|[dD]os|[vV]an\s+der)\s+)*\p{Lu}[\p{L}'\u2019-]{1,30}(?:\s+(?!et\b|and\b)\p{Lu}\p{Ll}[\p{L}'\u2019-]{0,29})?)(?:\s*,|\s+\p{Lu}{1,3}\b|\s+et\s+al)/u.exec(body);
  const firstAuthor = authMatch ? authMatch[1].trim() : '';
  const firstAuthorNorm = normAuthor(firstAuthor);
  const doiMatch = DOI_RE.exec(body);
  const doi = doiMatch ? doiMatch[1].replace(/[.,;)]+$/, '') : '';
  // Build compact display summary (author + year)
  const shortLabel = num > 0
    ? `[${num}] ${firstAuthor ? firstAuthor + (year ? ' (' + year + ')' : '') : body.slice(0, 40)}`
    : `${firstAuthor || body.slice(0, 28)}${year ? ' (' + year + ')' : ''}`;
  return {
    id: num > 0 ? `ref:${num}` : `ref:i${fallbackIdx}`,
    num,
    label: shortLabel,
    text: body,
    raw: text,
    firstAuthor,
    firstAuthorNorm,
    year,
    yearNum,
    doi,
    page,
    citedPages: [],
    citeCount: 0
  };
}

function referencesOf(structured, {pageBase = 0} = {}) {
  const base = Number(pageBase || 0);
  const out = [];
  const rawList = (structured && structured.references) || [];
  const seenNums = new Set();
  for (let i = 0; i < rawList.length; i++) {
    const row = rawList[i];
    if (!row) continue;
    const page = Number(row.page) + base;
    if (!Number.isFinite(page) || page < 1) continue;
    const parsed = parseReferenceEntry(row.text, page, i + 1);
    if (!parsed) continue;
    if (parsed.num > 0) {
      if (seenNums.has(parsed.num)) continue;
      seenNums.add(parsed.num);
    }
    out.push(parsed);
  }
  /* In a list that is mostly numbered, an entry with no number and no year is no reference (the labels of
     a figure beside the list were read into it). */
  if (out.length >= 5) {
    const numbered = out.filter(r => r.num > 0).length;
    if (numbered >= out.length * 0.8) for (let i = out.length - 1; i >= 0; i--) if (!(out[i].num > 0) && !out[i].year) out.splice(i, 1);
  }
  if (out.length) {
    const bodyMap = bodyByPage(structured, {pageBase});
    const byNum = new Map(out.filter(r => r.num > 0).map(r => [r.num, r]));
    const byId = new Map(out.map(r => [r.id, r]));
    const maxNum = out.reduce((m, r) => Math.max(m, r.num || 0), 0);
    for (const [page, text] of bodyMap.entries()) {
      for (const hit of citationSpans(text, out)) {
        for (const id of hit.refIds) {
          const r = byId.get(id);
          if (!r) continue;
          r.citeCount++;
          if (!r.citedPages.includes(page)) r.citedPages.push(page);
        }
      }
      // Also catch glued numeric superscripts that paper-text kept in sentences (e.g., "systems1–5", "BREX)6")
      if (maxNum > 0) {
        for (const run of gluedCiteRuns(text, maxNum)) {
          for (const n of expandNumericList(run, maxNum)) {
            const r = byNum.get(n);
            if (!r) continue;
            r.citeCount++;
            if (!r.citedPages.includes(page)) r.citedPages.push(page);
          }
        }
      }
    }
    /* The raised numbers the extraction took out of the sentences (paper-text 3 keeps them as x.cites):
       a paper that cites by superscripts had no page for any of its references. */
    if (maxNum > 0) {
      for (const section of (structured && structured.sections) || []) {
        if (!section || section.kind === 'back') continue;
        for (const paragraph of section.paragraphs || []) for (const sentence of paragraph.sentences || []) {
          const runs = sentence && Array.isArray(sentence.cites) ? sentence.cites : [];
          if (!runs.length) continue;
          const page = Number(sentence.page) + base;
          for (const run of runs) for (const n of expandNumericList(run, maxNum)) {
            const r = byNum.get(n);
            if (!r) continue;
            r.citeCount++;
            if (Number.isFinite(page) && !r.citedPages.includes(page)) r.citedPages.push(page);
          }
        }
      }
    }
    for (const r of out) r.citedPages.sort((a, b) => a - b);
  }
  return out;
}

/* Numbers left glued to the word they cite ("systems1–5", "BREX)6"): the runs, each as written. */
function gluedCiteRuns(text, maxNum) {
  const out = [];
  if (!(maxNum > 0)) return out;
  const source = String(text || '');
  const glued = /([A-Za-z)\u201D\u2019])(\d{1,3}(?:[,\u2013\u2014-]\d{1,3})*)(?=[.,;:!?)]*(?:\s|$))/g;
  let m;
  while ((m = glued.exec(source))) {
    const prev = source.slice(Math.max(0, m.index - 18), m.index + 1);
    if (!isSafeSupContext(m[2], prev, maxNum)) continue;
    // Single glued digits like "MtsA" won't match; guard gene/protein names like "Cas9", "T4", "p53", "H2O"
    const wordBefore = /([A-Za-z]+)$/.exec(prev);
    if (wordBefore && wordBefore[1].length <= 4 && /^\d+$/.test(m[2])) continue;
    out.push(m[2]);
  }
  return out;
}

/* The references a sentence of the structure cites. The bracketed and author-year citations in its text
   (citationSpans), the raised numbers the extraction took out of it (x.cites, paper-text 3), and numbers left glued
   to a word. A paper that cites by raised numbers (Nature, Science) had none of them in its sentences' text. */
function sentenceRefIds(x, refs) {
  const ids = new Set();
  const list = Array.isArray(refs) ? refs : [];
  if (!x || !list.length) return ids;
  const text = String(x.text || '');
  for (const span of citationSpans(text, list)) for (const id of span.refIds || []) ids.add(id);
  const byNum = new Map();
  let maxNum = 0;
  for (const r of list) if (r && r.num > 0) { byNum.set(r.num, r); if (r.num > maxNum) maxNum = r.num; }
  if (maxNum > 0) {
    const runs = [...(Array.isArray(x.cites) ? x.cites : []), ...gluedCiteRuns(text, maxNum)];
    for (const run of runs) for (const n of expandNumericList(run, maxNum)) { const r = byNum.get(n); if (r) ids.add(r.id); }
  }
  return ids;
}

const CITE_RANGE_MAX = 20;

function expandNumericList(run, maxNum = 999) {
  const out = [];
  const seen = new Set();
  const add = n => { if (n >= 1 && n <= maxNum && !seen.has(n)) { seen.add(n); out.push(n); } };
  const s = String(run || '').trim();
  if (!/^\d{1,3}(?:\s*[,\u2013\u2014-]\s*\d{1,3})*$/.test(s)) return out;
  for (const part of s.split(/\s*,\s*/)) {
    const range = /^(\d{1,3})\s*[-\u2013\u2014]\s*(\d{1,3})$/.exec(part);
    if (range) {
      const a = Number(range[1]), b = Number(range[2]);
      if (a >= 1 && b >= a && b - a <= CITE_RANGE_MAX && b <= maxNum) {
        for (let k = a; k <= b; k++) add(k);
      } else {
        add(a);
        add(b);
      }
    } else if (/^\d{1,3}$/.test(part)) {
      add(Number(part));
    }
  }
  return out;
}

/* Strict filter for superscript numeric citations in PDF text layers (like Nature / bioRxiv / Science).
   Excludes scientific notation (10^6, 10^-4), units (cm^2, s^-1, mL^-1), stats (R^2), ions (Mg^2+, Ca^2+),
   and numbers outside [1..maxRefNum]. */
const BAD_SUP_PREV = /(?:(?:\u00d7|\*|x|×)\s*10|\b10|\b(?:cm|mm|nm|\u00b5m|\u03bcm|km|m|ml|mL|\u00b5l|\u03bcl|L|mg|\u00b5g|\u03bcg|ng|kg|g|mol|mM|\u00b5M|\u03bcM|nM|M|bp|kb|Mb|nt|aa|kDa|Da|Hz|kHz|MHz|s|ms|min|hr|h|d|K|V|mV|W|Pa|bar|Gy|Sv|R|r|\u03c7|chi|p|F|t|n|N|e)|[+\-\u2212=^<>~\/]|\b(?:Mg|Ca|Zn|Fe|Mn|Cu|Ni|Co|Na|K|Cl|H|OH|SO|PO|NH))\s*$/i;
const BAD_SUP_NEXT = /^[+\-\u2212\u00b0%]/;

function isSafeSupContext(rawText, prevText, maxRefNum, nextText = '') {
  const s = String(rawText || '').trim();
  if (!s || !(maxRefNum > 0)) return false;
  if (!/^\d{1,3}(?:\s*[,\u2013\u2014-]\s*\d{1,3})*$/.test(s)) return false;
  const prev = String(prevText || '').trimEnd();
  if (!prev) return false;
  // Must follow a word or closing punctuation, never a bare number or operator
  if (!/[A-Za-z\u00C0-\u024F\uAC00-\uD7A3.,;:!?)\]\u201D\u2019"']$/.test(prev)) return false;
  if (BAD_SUP_PREV.test(prev)) return false;
  if (BAD_SUP_NEXT.test(String(nextText || '').trimStart())) return false;
  const nums = expandNumericList(s, maxRefNum);
  return nums.length > 0;
}

function matchAuthorYear(authorRaw, yearRaw, refs) {
  const target = normAuthor(authorRaw);
  const year = String(yearRaw || '').trim();
  const y4 = year.slice(0, 4);
  if (!target || !y4) return null;
  // Pass 1: exact firstAuthor surname + exact year (with optional a/b suffix)
  let hit = refs.find(r => r.firstAuthorNorm === target && (r.year === year || r.yearNum === y4));
  if (hit) return hit;
  // Pass 2: surname appears at start of reference text + year matches
  hit = refs.find(r => (r.year === year || r.yearNum === y4) && normAuthor(r.text.slice(0, 48)).includes(target));
  return hit || null;
}

/* The sentences of the body that cite a reference, as {text, page, section}, pages counted from pageBase. The paper is
   walked once for all its references and the answer kept with it: a card asks for one after another, and a walk for each
   took 0.06 s in a paper of sixty pages and half a second in a book. partsOf (paper-chat.js) names the back matter,
   which cites nothing. */
const citedIn = new WeakMap();
function citingSentences(structured, refs, id, { partsOf = null, pageBase = 0 } = {}) {
  if (!structured || typeof structured !== 'object' || !Array.isArray(refs)) return [];
  let held = citedIn.get(structured);
  if (!held || held.refs !== refs) {
    const by = new Map(), parts = typeof partsOf === 'function' ? partsOf(structured) || [] : [];
    const squash = value => String(value || '').replace(/\s+/g, ' ').trim();
    (structured.sections || []).forEach((section, index) => {
      if (!section || parts[index] === 'back') return;
      for (const p of section.paragraphs || []) for (const x of (p && p.sentences) || []) {
        const text = squash(x && x.text);
        if (text.length < 20) continue;
        const said = { text, page: Number.isFinite(Number(x.page)) ? Number(x.page) + pageBase : null, section: squash(section.heading) };
        let ids = [];
        try { ids = sentenceRefIds({ ...x, text }, refs); } catch (_) {}
        for (const ref of ids) { const list = by.get(ref); if (list) list.push(said); else by.set(ref, [said]); }
      }
    });
    citedIn.set(structured, held = { refs, by });
  }
  return (held.by.get(id) || []).map(said => ({ ...said }));
}

/* Parenthetical author-year citations: (Tesson et al., 2022; Payne et al., 2021). Made once: this is asked for every
   run of a page and every sentence of a paper. */
const AUTHOR_NAME = "(?:(?:de|van|von|der|den|da|di|du|la|le|del)\\s+)*[A-Z\u00C0-\u024F][A-Za-z\u00C0-\u024F'\u2019-]{1,28}";
const AUTHOR_ENTRY = `(${AUTHOR_NAME})(?:\\s+(?:et\\s+al\\.?|(?:and|&)\\s+${AUTHOR_NAME}))?,?\\s+((?:19|20)\\d{2}[a-z]?(?:\\s*,\\s*(?:19|20)\\d{2}[a-z]?)*)`;
const AUTHOR_GROUP = new RegExp(`\\((?:(?:see(?:\\s+also)?|e\\.g\\.?,?|cf\\.|reviewed\\s+in)\\s+)?(?:${AUTHOR_ENTRY})(?:\\s*;\\s*(?:(?:see(?:\\s+also)?|e\\.g\\.?,?|cf\\.)\\s+)?${AUTHOR_ENTRY})*\\)`, 'g');
const AUTHOR_ITEM = new RegExp(AUTHOR_ENTRY, 'g');

/* Inline bracketed ([1], [1, 2], [1–5]) and parenthetical author-year ((Tesson et al., 2022)) citations
   matched against the paper's actual bibliography. */
function citationSpans(text, refs) {
  const out = [];
  const list = Array.isArray(refs) ? refs : [];
  if (!list.length) return out;
  const source = String(text || '');
  if (!source) return out;

  const byNum = new Map();
  let maxNum = 0;
  for (const r of list) {
    if (r && r.num > 0) {
      byNum.set(r.num, r);
      if (r.num > maxNum) maxNum = r.num;
    }
  }

  // 1. Bracketed numeric citations: [1], [1, 2], [1–5]
  if (maxNum > 0) {
    const br = /\[\s*(\d{1,3}(?:\s*[,\u2013\u2014-]\s*\d{1,3})*)\s*\]/g;
    let m;
    while ((m = br.exec(source))) {
      // Skip things like "Table [1]" or "step [2]"
      if (/\b(?:fig|figs|figure|table|tables|eq|equation|step|lane|panel|section|box|no)\.?\s*$/i.test(source.slice(Math.max(0, m.index - 16), m.index))) continue;
      const nums = expandNumericList(m[1], maxNum).filter(n => byNum.has(n));
      if (!nums.length) continue;
      out.push({
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        kind: 'bracket',
        nums,
        refIds: nums.map(n => byNum.get(n).id)
      });
    }
  }

  // 2. Parenthetical author-year citations
  AUTHOR_GROUP.lastIndex = 0;
  let pm;
  while ((pm = AUTHOR_GROUP.exec(source))) {
    const inner = pm[0].slice(1, -1);
    const matchedIds = [];
    const seen = new Set();
    AUTHOR_ITEM.lastIndex = 0;
    let im;
    while ((im = AUTHOR_ITEM.exec(inner))) {
      const surname = im[1];
      const years = im[2].split(/\s*,\s*/);
      for (const y of years) {
        const hit = matchAuthorYear(surname, y, list);
        if (hit && !seen.has(hit.id)) { seen.add(hit.id); matchedIds.push(hit.id); }
      }
    }
    if (!matchedIds.length) continue;
    out.push({
      start: pm.index,
      end: pm.index + pm[0].length,
      text: pm[0],
      kind: 'author-year',
      nums: matchedIds.map(id => (list.find(r => r.id === id) || {}).num || 0).filter(Boolean),
      refIds: matchedIds
    });
  }

  return out.sort((a, b) => a.start - b.start);
}

/* ---- The panels of a figure ----------------------------------------------------------------------------
   A mention names a panel as often as a figure: "Fig. 4c", "Figs. 2b–d", "Fig. 3a,b", Science's "Fig. 2, A and B".
   The letters are read from the mention, the place of each panel from the letters printed on the figure itself, and
   the words about it from the caption. */

const PANEL_CHAIN = '(?:\\s*(?:[-\u2013\u2014]|,|and|&)\\s*[a-zA-Z](?![a-zA-Z0-9]))*';
const PANEL_TAIL = /^(?:\s*(?:[-\u2013\u2014]|,|and|&)\s*[a-zA-Z](?![a-zA-Z0-9]))*/;
const PANEL_MAX = 16;

/* "b–d" as b, c, d; "a,b" and "C and D" as they are. A range that runs backwards or past a dozen letters is two letters.
   Panels are named in order, so a letter listed after a later one ("4c, a schematic") is a word, and is left out. */
function expandPanelRun(chain) {
  const out = [];
  let prev = '', range = false;
  for (const part of String(chain || '').match(/[a-zA-Z]+|[-\u2013\u2014]/g) || []) {
    if (/^[-\u2013\u2014]$/.test(part)) { range = true; continue; }
    if (part.length !== 1) { range = false; continue; }
    if (prev && part.toLowerCase() <= prev.toLowerCase()) { range = false; continue; }
    if (range && prev) {
      const from = prev.charCodeAt(0), to = part.charCodeAt(0);
      if (to > from && to - from <= 12) for (let c = from + 1; c < to; c++) out.push(String.fromCharCode(c));
    }
    out.push(part);
    prev = part;
    range = false;
  }
  return [...new Set(out)];
}

/* The panel letters a mention names for one of its figure numbers. text is the mention with what follows it on the line
   (the mention's own run stops before ",d" in "Fig. 4c,d"): "Fig. 4c" → ['c'], "Figs. 2b–d" → ['b', 'c', 'd'],
   "Figs. 2b and 3c" → ['b'] for 2 and ['c'] for 3, "Figures 4C and 4D" → ['C', 'D'], "Fig. 2, A and B" → ['A', 'B'],
   "Fig. 4" → []. */
function panelLetters(text, number) {
  const want = Number(number);
  if (!(want > 0)) return [];
  // Science's "Fig. 2, A and B" only where the letters end the mention (a bracket, a comma, a stop): "Fig. 2, I found" names no panel.
  const re = new RegExp(`(?:^|[^\\dA-Za-z])S?(\\d{1,3})(?:([a-zA-Z](?![a-zA-Z0-9])${PANEL_CHAIN})|,\\s*([A-Z](?![a-zA-Z0-9])(?:\\s*(?:[-\u2013\u2014]|,|and|&)\\s*[A-Z](?![a-zA-Z0-9]))*)(?=\\s*(?:[)\\],;.]|$)))?`, 'g');
  const source = String(text || '');
  const out = [];
  for (let m = re.exec(source); m; m = re.exec(source)) {
    if (Number(m[1]) !== want) continue;
    for (const letter of expandPanelRun(m[2] || m[3] || '')) if (!out.includes(letter)) out.push(letter);
  }
  return out;
}

/* Where the panels of a figure are on its page, from the letters printed on it. words: what pdf.js reads on the page,
   {str, x0, y0, x1, y1, font, size} in PDF points with y up; box: the figure's box [x0, y0, x1, y1] in the same points.
   The panel letters are the lone letters near the box ("a", "B", "(c)") of the one style (font and size) whose letters
   run a, b, c, … from a, at least two of them. The box is then cut along the rows and the columns the letters stand on
   into one part per letter: of all such cuttings, the one that leaves the least room above and to the left of the letter
   in each part (a letter heads its panel at the top left). {letters: ['a', …], rects: {a: [x0, y0, x1, y1], …}} in PDF
   points with y up, or null: no such letters (a figure that is a picture has none), more than PANEL_MAX, or no cutting
   that puts every letter at the top left of its part. */
function panelLayout(words, box, {slack = 8} = {}) {
  if (!Array.isArray(box) || box.length < 4 || !box.slice(0, 4).every(Number.isFinite)) return null;
  const bx0 = Math.min(box[0], box[2]), bx1 = Math.max(box[0], box[2]);
  const by0 = Math.min(box[1], box[3]), by1 = Math.max(box[1], box[3]);
  if (!(bx1 - bx0 > 20 && by1 - by0 > 20)) return null;
  const groups = new Map();
  for (const w of Array.isArray(words) ? words : []) {
    if (!w) continue;
    const m = /^\(?([a-zA-Z])\)?[.:]?$/.exec(String(w.str || '').trim());
    if (!m) continue;
    const x0 = Number(w.x0), y0 = Number(w.y0), x1 = Number(w.x1), y1 = Number(w.y1);
    if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    if (cx < bx0 - slack || cx > bx1 + slack || cy < by0 - slack || cy > by1 + slack) continue;
    const size = Number(w.size) > 0 ? Number(w.size) : Math.abs(y1 - y0);
    const key = String(w.font || '') + '|' + (Math.round(size * 2) / 2);
    if (!groups.has(key)) groups.set(key, {size, words: []});
    groups.get(key).words.push({letter: m[1], x: Math.min(x0, x1), top: Math.max(y0, y1), bottom: Math.min(y0, y1)});
  }
  let best = null;
  for (const g of groups.values()) {
    for (const upper of [false, true]) {
      const pick = new Map();
      for (const w of g.words) {
        if ((w.letter !== w.letter.toLowerCase()) !== upper) continue;
        const k = w.letter.toLowerCase(), had = pick.get(k);
        // The same letter twice in one style: the higher one, then the one further left, heads a panel.
        if (!had || w.top > had.top + 1 || (Math.abs(w.top - had.top) <= 1 && w.x < had.x)) pick.set(k, w);
      }
      let run = 0;
      while (run < 26 && pick.has(String.fromCharCode(97 + run))) run++;
      if (run < 2) continue;
      if (!best || run > best.run || (run === best.run && g.size > best.size)) best = {run, size: g.size, pick, upper};
    }
  }
  if (!best || best.run > PANEL_MAX) return null;
  // From here y runs down the page (y = −top), so the top of a part is its smallest y.
  const labels = [];
  for (let i = 0; i < best.run; i++) {
    const k = String.fromCharCode(97 + i), w = best.pick.get(k);
    labels.push({letter: best.upper ? k.toUpperCase() : k, x: w.x, y: -w.top, h: Math.max(1, w.top - w.bottom)});
  }
  const X0 = Math.min(bx0, ...labels.map(l => l.x)), X1 = bx1, Y0 = Math.min(-by1, ...labels.map(l => l.y)), Y1 = -by0;
  const height = labels.reduce((sum, l) => sum + l.h, 0) / labels.length;
  const rowTol = Math.max(3, height * 0.8), colTol = Math.max(4, height * 1.2), PAD = 2;
  const memo = new Map();
  const solve = (idx, x0, y0, x1, y1) => {
    const key = idx.join(',') + '@' + [x0, y0, x1, y1].map(v => Math.round(v)).join(',');
    if (memo.has(key)) return memo.get(key);
    let out = {cost: Infinity, parts: null};
    if (idx.length === 1) {
      const l = labels[idx[0]];
      out = {cost: Math.max(0, l.x - x0 - colTol) + Math.max(0, l.y - y0 - rowTol), parts: [{i: idx[0], rect: [x0, y0, x1, y1]}]};
    } else {
      const tryCut = (first, second) => {
        if (!first.parts || !second.parts) return;
        const cost = first.cost + second.cost;
        if (cost < out.cost) out = {cost, parts: first.parts.concat(second.parts)};
      };
      const byY = idx.slice().sort((a, b) => labels[a].y - labels[b].y);
      for (let k = 1; k < byY.length; k++) {
        if (labels[byY[k]].y - labels[byY[k - 1]].y <= rowTol) continue;
        const cut = labels[byY[k]].y - PAD;
        if (!(cut > y0 && cut < y1)) continue;
        tryCut(solve(byY.slice(0, k).sort((a, b) => a - b), x0, y0, x1, cut), solve(byY.slice(k).sort((a, b) => a - b), x0, cut, x1, y1));
      }
      const byX = idx.slice().sort((a, b) => labels[a].x - labels[b].x);
      for (let k = 1; k < byX.length; k++) {
        if (labels[byX[k]].x - labels[byX[k - 1]].x <= colTol) continue;
        const cut = labels[byX[k]].x - PAD;
        if (!(cut > x0 && cut < x1)) continue;
        tryCut(solve(byX.slice(0, k).sort((a, b) => a - b), x0, y0, cut, y1), solve(byX.slice(k).sort((a, b) => a - b), cut, y0, x1, y1));
      }
    }
    memo.set(key, out);
    return out;
  };
  const found = solve(labels.map((_, i) => i), X0, Y0, X1, Y1);
  if (!found.parts || found.cost / labels.length > 15) return null;
  const rects = {};
  for (const part of found.parts) {
    const [x0, y0, x1, y1] = part.rect;
    rects[labels[part.i].letter] = [x0, -y1, x1, -y0];
  }
  return {letters: labels.map(l => l.letter), rects};
}

/* The panels a mention in text names for the figure it was matched to: hit is mentionSpans' {start, end}. The mention's
   own run stops before ",d" in "Fig. 4c,d" and before ", A and B" in "Fig. 2, A and B"; what follows it is read as far
   as it goes on naming letters, and on up to the next number to see how it ends: never into the next mention. */
function mentionPanels(text, hit, number) {
  const source = String(text || '');
  const start = Number(hit && hit.start), end = Number(hit && hit.end);
  if (!(end > start) || !(start >= 0)) return [];
  const after = source.slice(end, end + 48), chain = (PANEL_TAIL.exec(after) || [''])[0];
  const rest = after.slice(chain.length), digit = rest.search(/\d/);
  // The number itself is kept: a letter cut off before it ("Fig. 2, A549") is a word's, not a panel's.
  return panelLetters(source.slice(start, end) + chain + (digit < 0 ? rest : rest.slice(0, digit + 1)), number);
}

// The box around the panels named (any case), in the layout's points; null when the layout has none of them.
function panelRect(layout, letters) {
  if (!layout || !layout.rects) return null;
  const want = new Set((Array.isArray(letters) ? letters : [letters]).map(x => String(x || '').toLowerCase()).filter(Boolean));
  const hits = Object.keys(layout.rects).filter(k => want.has(k.toLowerCase())).map(k => layout.rects[k]);
  if (!hits.length) return null;
  return [Math.min(...hits.map(r => r[0])), Math.min(...hits.map(r => r[1])), Math.max(...hits.map(r => r[2])), Math.max(...hits.map(r => r[3]))];
}

/* What a caption says about a panel, from its letter (or the words that lead in to it) to the next panel's. '' when the
   caption does not name the panel. */
const PANEL_WORDS = 320;
function panelCaption(caption, letters) {
  const text = String(caption || '').replace(/\s+/g, ' ').trim();
  const want = new Set((Array.isArray(letters) ? letters : [letters]).map(x => String(x || '')).filter(x => /^[a-zA-Z]$/.test(x)).map(x => x.toLowerCase()));
  if (!text || !want.size) return '';
  const {panels} = captionPanels(text), i = panels.findIndex(p => p.letters.some(x => want.has(x.toLowerCase())));
  if (i < 0) return '';
  const part = text.slice(panels[i].from, i + 1 < panels.length ? panels[i + 1].from : text.length).trim();
  if (part.length <= PANEL_WORDS) return part;
  const cut = part.slice(0, PANEL_WORDS), stop = cut.lastIndexOf('. ');
  return stop > 120 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, '') + '…';
}

/* The panels of a caption, in the caption as printed or in its translation in any language, so the translation column
   can set each one apart: {panels: [{from, at, mark, end, letters}], mentions: [{at, end, letters}]}.

   A panel is named in one of three ways, and a caption keeps to one: a letter in brackets ("(a) A sphere", "(B and C)",
   "(d)–(f)", "(a): A sphere"), with a sign ("a, A sphere", "b,c, Two", "a) A sphere", "a. A sphere", "a、球"), or bare,
   before a capital ("a Sphere on a plate. b Its charge."). What stands before the letter says how sure it is: the start of
   the caption, its label ("Fig. 3 (a)") or a sentence, with or without a space ("Set-up.(a) A sphere"); a comma or an
   "and" ("(a) glass, (b) quartz and (c) mica"); or a word ("at (a) 90 A (b) 110 A"), which counts only while no letter
   stands behind its words. A letter behind its words ("glass (a) and quartz (b)", "the trace in (a)", "Q(t)") names a
   panel and begins none: it is a mention.
   A caption names its panels in order from a (from the letter after `after`, for a caption that goes on from the block
   before), a step or two at a time or past letters it mentions; of all runs in order the one that names most letters,
   most surely and first is taken, so "Scale bars: a, 1 mm; b, 2 mm" after the panels stays a sentence.

   `from` is where the panel's words begin, `at` to `mark` its letters as printed with their sign, `end` where the space
   after them ends. `from` comes before `at` where a sentence leads in to its letter ("Its charge at (c) 1 N"). Letters
   mentioned in a sentence of their own between two panels are one panel, with no letters of its own to print (at -1).
   `letters`: the only letters to look for (those of the original, in its translation). */
// A regular expression's source: 및, 와 and 과 are words of a caption, matched as printed, and no sentence to translate.
const PANEL_JOIN = /(?:[,\uff0c\u3001\u2013\u2014~\uff5e-]|and|&|to|\ubc0f|\uc640|\uacfc)/.source;
const panelRun = (one) => `${one}(?:\\s*${PANEL_JOIN}\\s*${one})*`;
// A run of letters keeps to one case: "b, E. coli on glass" names b.
const LETTER_RUN = ['a-z', 'A-Z'].map(x => panelRun(`[${x}](?![\\p{L}\\p{N}])`)).join('|'), BRACKET_RUN = `[(\uff08]\\s*${panelRun('[a-zA-Z]\\d{0,2}(?![\\p{L}\\p{N}])')}\\s*[)\uff09]`;
const IN_BRACKETS = new RegExp(`${BRACKET_RUN}(?:\\s*${PANEL_JOIN}?\\s*${BRACKET_RUN})*`, 'gu');
const WITH_SIGN = new RegExp(`(?<![\\p{L}\\p{N}(\uff08])(${LETTER_RUN})\\s*([,\uff0c\u3001:\uff1a)\uff09.])(?=\\s*[^\\s,.;:)\\]\u3001\uff0c])`, 'gu');
const BARE_LETTER = new RegExp(`(?<![\\p{L}\\p{N}(\uff08])(${LETTER_RUN})\\s+(?=[^\\sa-z,.;:)\\]\u3001\uff0c&-])`, 'gu');
// Letters before a comma begin a list ("(a), (c)"); what else stands in brackets there ("(at 20 °C), (c)") does not.
const LISTED = new RegExp(`${BRACKET_RUN}\\s*[,\uff0c\u3001\u00b7]\\s*$`, 'u');
const ONE_BRACKET = new RegExp(BRACKET_RUN, 'gu'), ONLY_JOIN = new RegExp(`^\\s*${PANEL_JOIN}\\s*$`);
const LABEL_HEAD = '^\\s*(?:(?:[Ss]upplementa(?:ry|l)|SUPPLEMENTA(?:RY|L)|[Ee]xtended\\s+[Dd]ata|[Ss]ource\\s+[Dd]ata)\\s+)?[\\p{L}.]{1,14}\\s*\\.?\\s*(?:S\\s*)?(?:\\d+(?:[.\\-\u2013]\\d+)*|[IVX]+)[A-Za-z]?\\s*[|.:\uff1a\uff5c)\\]\u2013\u2014-]*\\s*';
const CAPTION_HEAD = new RegExp(LABEL_HEAD, 'u'), ONLY_HEAD = new RegExp(LABEL_HEAD + '$', 'u');
const AFTER_AND = /(?:^|[\s,])(?:and|or|&|\ubc0f|\uadf8\ub9ac\uace0|\ub610\ub294)$/i;
// A particle glued to a letter ("(c)의") closes the words before it.
const PARTICLE = /^(?:\uc758|\uc5d0|\uc640|\uacfc|\uc740|\ub294|\uc774|\uac00|\uc744|\ub97c|\ub85c|\uc73c\ub85c|\uc77c|\ub3c4|\ub9cc|\ubd80\ud130|\uae4c\uc9c0|\ubcf4\ub2e4|\ucc98\ub7fc|\uc778)/;
// A stop after one of these, or after an initial, ends no sentence.
const SHORT_FORM = /(?:^|[\s(.])(?:figs?|eqs?|refs?|nos?|vs|e\.g|i\.e|al|ca|cf|approx|resp|incl|suppl|sec|st|dr|vol|pp|[A-Z])$/i;
const letterCode = letter => letter.toLowerCase().charCodeAt(0);
// The letters of a run as printed, in one case ("(a–c)" and "a to c" as a, b, c).
function runLetters(run) {
  const letters = expandPanelRun(String(run).replace(/[~\uff5e]|\bto\b/g, '\u2013').replace(/[\uff0c\u3001]/g, ','));
  const upper = letters.length > 0 && letters[0] !== letters[0].toLowerCase();
  return letters.filter(x => (x !== x.toLowerCase()) === upper);
}
/* The runs of letters in brackets: {at, to}. Two brackets with no sign between them are one run when their letters go on in
   order: "(a) (b) Two spheres" names a and b, "(b) (a)의 확대도" names b and says what it shows of a. "(b) (c)의 확대도" can say
   either: it is about b alone when c has words of its own elsewhere in the caption, and those are not the end of a list
   ("(a), (c) 모두 같다"). "(b) (c)는" is always about the two. */
function* bracketRuns(text) {
  const apart = (letters, from) => [...text.matchAll(ONE_BRACKET)].some(m => m.index !== from
    && runLetters(m[0]).some(letter => letters.includes(letter)) && panelBefore(text, m.index) > 1 && !LISTED.test(text.slice(0, m.index)) && panelBegins(text, m.index + m[0].length, panelBefore(text, m.index)) && !PARTICLE.test(text.slice(m.index + m[0].length)));
  for (const m of text.matchAll(IN_BRACKETS)) {
    let at = m.index, to = at, last = '';
    for (const one of m[0].matchAll(ONE_BRACKET)) {
      const from = m.index + one.index, end = from + one[0].length, letters = runLetters(one[0]);
      const goesOn = letters.length > 0 && letterCode(letters[0]) > letterCode(last || '`'), rest = text.slice(end);
      if (to > at && !text.slice(to, from).trim() && (!goesOn || (PARTICLE.test(rest) && !/^[은는]/.test(rest) && apart(letters, from)))) { yield {at, to}; at = from; }
      to = end;
      if (letters.length) last = letters[letters.length - 1];
    }
    yield {at, to};
  }
}
// What stands before a letter: 3 the start, the label or the end of a sentence, 2 a comma or "and", 1 a word, 0 a word it is glued to.
function panelBefore(text, at) {
  const before = text.slice(0, at), said = before.replace(/\s+$/, '');
  if (!said || ONLY_HEAD.test(said)) return 3;
  if (/[.;:!?|\u3002\uff0e\uff01\uff1f\uff1b\uff1a\uff5c]["'\u201d\u2019)\]\uff09]*$/.test(said)) return 3;
  if (/[,\uff0c\u3001]$|\s[\u2013\u2014-]$/.test(said) || AFTER_AND.test(said)) return 2;
  return said.length < before.length ? 1 : 0;
}
// Whether a letter in brackets begins what follows it, and does not close what stands before.
function panelBegins(text, end, before) {
  const rest = text.slice(end), next = rest.replace(/^\s+/, '');
  if (!next) return false;
  if (/^[:\uff1a]/.test(next) || (before === 3 && /^[.,]\s*\S/.test(next))) return true;
  if (/^[,.;)\]\u3001\u3002\uff0c\uff1b\uff09]/.test(next)) return false;
  if (/^(?:and|or|&|\ubc0f|\ub610\ub294|\uadf8\ub9ac\uace0)(?![\p{L}\p{N}])/iu.test(next)) return false;
  return !(next === rest && PARTICLE.test(next));
}
// Whether `at` stands inside brackets: "(top, a: at rest)" lists, and names no panel.
function inBrackets(text, at) {
  let open = 0;
  for (const ch of text.slice(Math.max(0, at - 160), at)) {
    if (ch === '(' || ch === '\uff08') open++;
    else if ((ch === ')' || ch === '\uff09') && open) open--;
  }
  return open > 0 && /^[^(\uff08]*[)\uff09]/.test(text.slice(at));
}
/* The next end of a sentence from `from`: {end, next}, after its stop and where the words after it begin; null without
   one. The next sentence may begin without a space ("Set-up.(a) A sphere"); "Fig. 2" and "vs. time" end none, and a
   stop before a small letter ends one only after a script that has no capitals. */
function sentenceStop(text, from) {
  const re = /[\u3002\uff0e\uff01\uff1f]["'\u201d\u2019)\]]*\s*|[.!?]["'\u201d\u2019)\]]*(?:\s+|$|(?=[A-Z(\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7a3]))/g;
  re.lastIndex = from;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const next = m.index + m[0].length;
    if (m[0][0] === '.' && next < text.length && SHORT_FORM.test(text.slice(0, m.index))) continue;
    const sure = m[0][0] > '\u3000' || /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7a3]["'\u201d\u2019)\]]*$/.test(text.slice(0, m.index));
    if (sure || !/^[a-z]/.test(text.slice(next))) return {end: m.index + m[0].trimEnd().length, next};
  }
  return null;
}
// Where the sentence around `at` begins, no earlier than `from`.
function sentenceFrom(text, from, at) {
  let start = from;
  for (let stop = sentenceStop(text, from); stop && stop.next <= at; stop = sentenceStop(text, stop.next)) start = stop.next;
  return start;
}
function captionPanels(caption, {after = '', letters = null} = {}) {
  const text = String(caption || '');
  const base = /^[a-zA-Z]$/.test(String(after || '')) ? letterCode(String(after)) : 96, goesOn = base > 96;
  const known = letters ? new Set([...letters].map(x => String(x).toLowerCase())) : null;
  const wanted = run => { const out = runLetters(run); return known && !out.every(x => known.has(x.toLowerCase())) ? [] : out; };
  const mark = (at, to, names, sure, before) => ({at, mark: to, end: to + /^\s*/.exec(text.slice(to))[0].length, letters: names, before, weight: sure * names.length});
  const bracketed = [], signed = [], bare = [], said = [], unsure = [];
  let behind = 0;
  for (const {at, to} of bracketRuns(text)) {
    const names = wanted(text.slice(at, to)), before = panelBefore(text, at);
    if (!names.length || (before === 0 && /[A-Za-z0-9]/.test(text[at - 1]))) continue;
    if (before && panelBegins(text, to, before)) {
      const sign = (/^\s*[:\uff1a]/.exec(text.slice(to)) || (before === 3 && /^[.,](?=\s)/.exec(text.slice(to))) || [''])[0];
      (before === 1 ? unsure : bracketed).push(mark(at, to + sign.length, names, before, before));
    } else {
      said.push({at, end: to, letters: names});
      // Behind words; what it stands behind in "(b) (a)의 확대도" is a letter.
      if (before < 2 && !/[)\uff09]\s*$/.test(text.slice(0, at))) behind++;
    }
  }
  if (behind) said.push(...unsure.map(x => ({at: x.at, end: x.mark, letters: x.letters})));
  else bracketed.push(...unsure);
  for (const m of text.matchAll(WITH_SIGN)) {
    // "A, E. coli on glass", "C, D, E. coli": the last capital is a genus.
    const genus = m[2] === '.' && /^[a-z]/.test(text.slice(m.index + m[0].length).trimStart()) ? /^([A-Z].*?)\s*(,)(?=\s*[A-Z]$)/.exec(m[1]) : null;
    const [words, run, sign] = genus || m;
    const at = m.index, to = at + words.length, names = wanted(run), before = panelBefore(text, at);
    const closes = /[)\uff09]/.test(sign), next = text.slice(to).trimStart()[0] || '';
    if (!names.length || inBrackets(text, at) || before < (closes ? 1 : 2)) continue;
    if (before === 2 && /[,\uff0c\u3001]/.test(sign)) continue;
    if (sign === '.' && /[a-z]/.test(next)) continue;
    const x = mark(at, to, names, /\d/.test(next) && !closes ? 1 : before, before);
    signed.push(x);
    if (closes && before > 1) bracketed.push(x);
  }
  for (const m of text.matchAll(BARE_LETTER)) {
    const names = wanted(m[1]);
    if (!names.length || panelBefore(text, m.index) < 3 || /[:\uff1a]\s*$/.test(text.slice(0, m.index))) continue;
    bare.push(mark(m.index, m.index + m[1].length, names, 2, 3));
  }
  for (const list of [bracketed, said]) list.sort((a, b) => a.at - b.at);
  const mentioned = (lo, hi, from, to) => {
    for (let c = lo; c <= hi; c++) if (!said.some(x => x.at >= from && x.at < to && x.letters.some(y => letterCode(y) === c))) return false;
    return true;
  };
  const first = x => letterCode(x.letters[0]), last = x => letterCode(x.letters[x.letters.length - 1]), upper = x => x.letters[0] !== x.letters[0].toLowerCase();
  const follows = (x, y) => {
    if (y.mark > x.at || upper(x) !== upper(y)) return false;
    if (first(x) > last(y)) return first(x) <= last(y) + 2 || mentioned(last(y) + 1, first(x) - 1, y.at, x.at);
    // "(a, c) … and (b, d) …"
    return first(x) > first(y) && last(x) > last(y) && !y.letters.some(l => x.letters.includes(l));
  };
  let best = null;
  for (const list of [bracketed, signed, bare]) {
    const score = [], from = [];
    list.forEach((x, i) => {
      const starts = first(x) > base && (first(x) <= base + (goesOn ? 2 : 1) || mentioned(base + 1, first(x) - 1, 0, x.at));
      score[i] = starts ? x.weight : -1;
      from[i] = -1;
      for (let j = 0; j < i; j++) if (score[j] >= 0 && score[j] + x.weight > score[i] && follows(x, list[j])) { score[i] = score[j] + x.weight; from[i] = j; }
    });
    const top = score.length ? score.indexOf(Math.max(...score)) : -1;
    if (top < 0 || score[top] < 0 || (best && score[top] <= best.score)) continue;
    const marks = [];
    for (let i = top; i >= 0; i = from[i]) marks.unshift(list[i]);
    // A bare letter alone is a word ("A Sphere").
    if (list !== bare || marks.length > 1 || said.length) best = {score: score[top], marks};
  }
  // "b) to e) The mechanism": letters with nothing but a joiner between them begin the same words.
  const marks = [];
  for (const x of best ? best.marks : []) {
    const y = marks[marks.length - 1], between = y ? text.slice(y.mark, x.at) : '';
    if (y && ONLY_JOIN.test(between)) marks[marks.length - 1] = {...y, mark: x.mark, end: x.end, letters: runLetters(last(y) < first(x) ? y.letters.join(',') + between + x.letters.join(',') : [...y.letters, ...x.letters].join(','))};
    else marks.push(x);
  }
  const mentions = said.filter(x => !marks.some(m => x.at < m.mark && m.at < x.end));
  const panels = [], head = (CAPTION_HEAD.exec(text) || [''])[0].length;
  for (let i = 0; i <= marks.length; i++) {
    const x = marks[i], from = i ? marks[i - 1].end : head;
    const begins = x ? (i && x.before < 3 ? sentenceFrom(text, from, x.at) : x.at) : text.length;
    // Letters mentioned here, next in order: a panel of their own, when a sentence of their own says them.
    const names = [];
    let where = -1, code = i ? last(marks[i - 1]) : base;
    for (const m of mentions) {
      if (!marks.length || m.at < from || m.end > begins) continue;
      const more = m.letters.filter(l => letterCode(l) > code && (!x || letterCode(l) < first(x)));
      if (!more.length || letterCode(more[0]) !== code + 1) continue;
      if (where < 0) where = m.at;
      names.push(...more);
      code = letterCode(more[more.length - 1]);
    }
    const sentence = where < 0 ? -1 : sentenceFrom(text, from, where);
    if (where >= 0 && (!i || sentence > from)) panels.push({from: sentence, at: -1, mark: -1, end: -1, letters: names});
    if (x) panels.push({from: begins > from ? begins : x.at, at: x.at, mark: x.mark, end: x.end, letters: x.letters});
  }
  return {panels, mentions};
}
/* A caption's title, in the caption as printed or in its translation: {head, end}, where its label ends with the sign
   and the space after it ("Fig. 1 | ", "그림 S2. ", "図1｜"; 0 without one), and where the first sentence after it does. */
function captionTitle(caption) {
  const text = String(caption || ''), head = (CAPTION_HEAD.exec(text) || [''])[0].length, stop = sentenceStop(text, head);
  return {head, end: stop ? stop.end : text.trimEnd().length};
}

/* How far one turn of the wheel zooms a picture, as a factor. Zotero tells the plugin a mouse wheel's turn in
   lines, and a trackpad's in pixels: many small events, and a tail of them after the fingers have stopped. A fixed step
   for each ran a figure from one end of its zoom to the other with one flick, and counted a wheel's three lines as three
   pixels where only pixels were read. A notch of a wheel is a quarter; a trackpad and a pinch go as far as the fingers
   do. A swipe to the side zooms nothing. */
function wheelFactor(event) {
  const mode = Number(event.deltaMode) || 0, dx = Number(event.deltaX) || 0, dy = Number(event.deltaY) || 0;
  if (!dy || Math.abs(dx) > Math.abs(dy)) return 1;
  const within = most => Math.max(-most, Math.min(most, dy));
  if (mode) return Math.exp(-(mode === 1 ? within(3) / 3 : Math.sign(dy)) * 0.223);
  return Math.exp(-(event.ctrlKey ? within(50) * 0.012 : within(120) * 0.0022));
}
const api = {
  wheelFactor,normalizeRun, rawOffset, parseCaptionText, classifyCaption,
  captionPanels,
  captionTitle,
  panelLetters,
  mentionPanels,
  panelLayout,
  panelRect,
  panelCaption,
  mentionsIn,
  mentionSpans,
  matchMention,
  figuresOf,
  recoverFromPageTexts,
  bodyByPage,
  mentionPagesByItem,
  lastBodyPage,
  keepsFiguresAtEnd,
  figureFor,
  stepTo,
  outlineOf,
  referencesOf,
  citationSpans,
  sentenceRefIds,
  citingSentences,
  gluedCiteRuns,
  expandNumericList,
  isSafeSupContext,
  RANGE_MAX
};
root.CustomStyleReaderFigures = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
