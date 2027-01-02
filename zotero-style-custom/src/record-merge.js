/* What the records of several computers come to together. Rules only: no file, no request, nothing of Zotero's.
   record-sync.js carries the records from computer to computer through the WebDAV folder Zotero keeps its files in.

   Every computer writes files of its own and reads the others'. Nothing read is ever added into a computer's own
   figures, so the result is the same however often the files are read and in whatever order they come.

   A paper, or a PDF, is named by its library and its key: `u-ABCD1234` in the reader's own library, `g123-ABCD1234` in
   group 123. Zotero's own numbers (libraryID, itemID) differ from one computer to the next and are never written. */
(function (root) {
  'use strict';
  const VERSION = 1;
  // No name that every object has something under already.
  const KEY = /^(?!(?:constructor|hasOwnProperty|isPrototypeOf|toLocaleString|toString|valueOf)$)[A-Za-z0-9]{1,16}$/, REF = /^(?:u|g\d{1,12})-[A-Za-z0-9]{1,16}$/;
  // What stands for a computer: letters and figures drawn by chance, never its name or its user's.
  const COMPUTER = /^(?!constructor$)[a-z0-9]{8,20}$/;
  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  // Whether two values hold the same, whatever order their keys were set in. A key with nothing under it is none.
  function alike(a, b) {
    if (a === b) return true;
    if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, i) => alike(value, b[i]));
    if (!isObject(a) || !isObject(b)) return false;
    for (const key of Object.keys(a)) if (a[key] !== undefined && !(has(b, key) && alike(a[key], b[key]))) return false;
    return Object.keys(b).every(key => b[key] === undefined || has(a, key) && a[key] !== undefined);
  }

  /* ---- reading time --------------------------------------------------------

     A row is what one computer read of one paper:
       {s: seconds, l: when last, k: 1 if it holds another plugin's history, o: the seconds of that, where they are known,
        f: {PDF's key: file}}
     and a file is {p: {page from 0: seconds}, n: pages it has, i: the page last on, l: when last}.

     A computer publishes its own reading and no more. A paper's time is the sum over the computers, a page's too, and
     the one that read it last says when and where. */
  const amount = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
  const round = value => Math.round(value * 1000) / 1000;
  const time = value => Date.parse(typeof value === 'string' ? value : '') || 0;
  const whole = (value, least, most) => Number.isInteger(value) && value >= least && value <= most;
  const PAGES = 100000;

  function makeFile({p, n, i, l}) {
    const pages = {};
    for (const [page, seconds] of Object.entries(isObject(p) ? p : {})) {
      if (!/^\d{1,5}$/.test(page)) continue;
      const counted = round(amount(seconds));
      if (counted) pages[page] = counted;
    }
    const file = {p: pages};
    if (whole(n, 1, PAGES)) file.n = n;
    if (whole(i, 0, PAGES)) file.i = i;
    if (time(l)) file.l = l;
    return file;
  }
  const empty = file => !Object.keys(file.p).length;
  function makeRow({s, l, k, o, f}) {
    const row = {s: round(amount(s))}, known = k ? round(amount(o)) : 0, files = {};
    if (time(l)) row.l = l;
    if (k) row.k = 1;
    if (known) row.o = known;
    for (const [key, value] of Object.entries(isObject(f) ? f : {})) {
      const file = KEY.test(key) && isObject(value) ? makeFile(value) : null;
      if (file && (!empty(file) || file.l)) files[key] = file;
    }
    if (Object.keys(files).length) row.f = files;
    return row;
  }
  // A row with no time in it says nothing of reading: a PDF that was opened and closed again leaves one.
  const counts = row => !!row && (row.s > 0 || Object.values(row.f || {}).some(file => !empty(file)));
  function makeRows(value) {
    const rows = {};
    for (const [ref, row] of Object.entries(isObject(value) ? value : {})) if (REF.test(ref) && isObject(row)) rows[ref] = makeRow(row);
    return rows;
  }

  const newer = (a, b) => time(b.l) > time(a.l) ? [b, a] : [a, b];
  function addFile(a, b) {
    const [last, before] = newer(a, b), p = {...a.p};
    for (const [page, seconds] of Object.entries(b.p)) p[page] = round((p[page] || 0) + seconds);
    return makeFile({p, n: last.n || before.n, i: last.i ?? before.i, l: last.l || before.l});
  }
  function addRow(a, b) {
    if (!a || !b) return a || b;
    const f = {...a.f};
    for (const [key, file] of Object.entries(b.f || {})) f[key] = f[key] ? addFile(f[key], file) : file;
    const known = [a, b].every(row => !row.k || row.o);
    return makeRow({s: a.s + b.s, l: newer(a, b)[0].l, k: a.k || b.k, o: known && (a.o || 0) + (b.o || 0), f});
  }
  function addRows(...all) {
    const sum = {};
    for (const rows of all) for (const [ref, row] of Object.entries(rows || {})) sum[ref] = addRow(sum[ref], row);
    return sum;
  }
  /* `home` names the paper another one was replaced by (a preprint merged into its published version, duplicates
     merged in Zotero). Rows stay under the name they were read under, and papers with one home are reckoned together. */
  const same = ref => ref;
  function gather(rows, home = same) {
    const together = {};
    for (const [ref, row] of Object.entries(rows || {})) { const at = home(ref); together[at] = addRow(together[at], row); }
    return together;
  }
  // {page: seconds}, whatever the file.
  function pagesOf(row) {
    const pages = {};
    for (const file of Object.values(row.f || {})) for (const [page, seconds] of Object.entries(file.p)) pages[page] = (pages[page] || 0) + seconds;
    return pages;
  }
  const total = pages => Object.values(pages).reduce((a, b) => a + b, 0);
  const least = (a, b) => Object.fromEntries(Object.keys(a).filter(page => b[page]).map(page => [page, Math.min(a[page], b[page])]));

  /* What two rows have in common when both hold one history and each was read on after it: of a page, as much as both
     have. The paper's seconds are its pages' and what was counted for no page, so reading done since on other pages is
     not taken for the same. Another plugin's history is under the PDF each computer found first, which may not be the
     same one, or under none. Of a PDF that is gone from one of them only the seconds are left there, for no page: where all
     of the one is known to be in the other (`all`) they may be those of any page. */
  function leastRow(a, b, {all = false, old = false} = {}) {
    if (!a || !b || old && !(a.k && b.k)) return null;
    // Nothing but the other plugin's history is meant, and one of them knows how much that was. What was read since is its own.
    if (old && (a.o || b.o)) { const row = makeRow({s: Math.min(a.o || a.s, b.o || b.s, a.s, b.s), k: 1}); return row.s ? row : null; }
    const f = {}, older = !!(a.k && b.k), pages = [pagesOf(a), pagesOf(b)], rest = [a, b].map((row, i) => Math.max(0, row.s - total(pages[i])));
    for (const [key, file] of Object.entries(a.f || {})) {
      const p = b.f?.[key] ? least(file.p, b.f[key].p) : {};
      if (Object.keys(p).length) f[key] = {p};
    }
    const both = total(older ? least(...pages) : pagesOf({f})), loose = all ? Math.min(rest[0] + rest[1], Math.max(0, a.s - both), Math.max(0, b.s - both)) : Math.min(...rest);
    const s = older && !(total(pages[0]) && total(pages[1])) ? Math.min(a.s, b.s) : Math.min(a.s, b.s, both + loose);
    // No more in the pages than in the seconds: some of `a` may have gone to another computer for no page (taken).
    let over = all ? total(pagesOf({f})) - s : 0;
    if (over > 0.01) for (const {p} of Object.values(f)) for (const page of Object.keys(p)) { const cut = Math.min(p[page], over); p[page] -= cut; over -= cut; }
    const row = makeRow({s, k: older, f});
    return counts(row) ? row : null;
  }
  function common(mine, theirs, home = same, how) {
    const a = gather(mine, home), b = gather(theirs, home), out = {};
    for (const ref of Object.keys(a)) {
      const row = leastRow(a[ref], b[ref], how);
      if (row) out[ref] = row;
    }
    return out;
  }
  /* `rows` with `taken` off, no figure below nothing. What has no time left in it is left out. Of papers with one home the
     seconds come off where the pages do, then off what was counted for no page, then off what there is: the home of them may
     not be known to everybody yet, and each has to be right by itself. */
  function less(rows, taken, home = same) {
    const left = {}, out = {}, cuts = [];
    for (const [ref, row] of Object.entries(gather(taken, home))) left[ref] = {s: row.s, k: row.k, f: Object.fromEntries(Object.entries(row.f || {}).map(([key, file]) => [key, {...file.p}]))};
    // The paper that stands for the others gives first.
    for (const ref of Object.keys(rows || {}).sort((a, b) => (home(a) === a ? 0 : 1) - (home(b) === b ? 0 : 1))) {
      const row = rows[ref], off = left[home(ref)], f = {};
      if (!off) { cuts.push({ref, row}); continue; }
      let paged = 0, rest = 0;
      for (const [key, file] of Object.entries(row.f || {})) {
        const p = {...file.p}, pages = off.f[key] || {};
        for (const page of Object.keys(p)) { const cut = Math.min(p[page], pages[page] || 0); if (cut) { p[page] -= cut; pages[page] -= cut; paged += cut; } rest += p[page]; }
        f[key] = {...file, p};
      }
      const s = Math.min(row.s, off.s, paged);
      off.s -= s;
      cuts.push({ref, row, off, f, s: row.s - s, rest});
    }
    for (const loose of [true, false]) for (const one of cuts) if (one.off) {
      const s = Math.min(one.off.s, loose ? Math.max(0, one.s - one.rest) : one.s);
      one.s -= s; one.off.s -= s;
    }
    for (const {ref, row, off, f, s} of cuts) {
      // The older history in it is another computer's to publish from here on.
      const rest = off ? makeRow({...row, s, k: row.k && !off.k, f}) : row;
      if (counts(rest)) out[ref] = rest;
    }
    return out;
  }

  /* This computer's own figures, out of the plugin's store (`items`: {libraryID:key: entry}).
       refOf(identity)      the paper's name, or null
       fileKey(id, bucket)  the key that what was read of the PDF with that itemID is written under, or null when it is gone
       older(identity)      seconds another plugin's own file still has for the paper, 0 for none
     A paper whose reading went to the one that replaced it has 0 written down: that file's seconds went with the rest. */
  function ownRows(items, {refOf, fileKey, older = () => 0}) {
    const rows = {};
    for (const [identity, entry] of Object.entries(items || {})) {
      const ref = isObject(entry) ? refOf(identity) : null;
      if (!ref) continue;
      const file = amount(older(identity)), before = entry.seconds === 0 ? 0 : file, f = {};
      const take = (id, bucket) => {
        const key = isObject(bucket) ? fileKey(id, bucket) : null, file = key && makeFile({p: bucket.pageTimes, n: bucket.totalPages, i: bucket.lastPageIndex, l: bucket.lastRead});
        if (key) f[key] = f[key] ? addFile(f[key], file) : file;
      };
      for (const [id, bucket] of Object.entries(isObject(entry.readingAttachments) ? entry.readingAttachments : {})) take(id, bucket);
      // Pages counted before each PDF had a record of its own.
      if (entry.pageTimes && entry.readingAttachmentID && !entry.readingAttachments?.[entry.readingAttachmentID]) take(entry.readingAttachmentID, entry);
      const seconds = typeof entry.seconds === 'number' ? entry.seconds : entry.metrics?.seconds;
      rows[ref] = addRow(rows[ref], makeRow({s: Math.max(amount(seconds), before), l: entry.lastRead, k: entry.legacyReadingKey || file, o: !entry.legacyReadingKey && file, f}));
    }
    return rows;
  }

  // What this computer adds to everybody's: its own figures less those that are another computer's too ({computer: rows}).
  const contribution = (own, taken, home = same) => less(own, addRows(...Object.values(taken || {})), home);
  // Of two computers with one history the one that joined first keeps it, and the other takes it off its own.
  const joined = (a, b) => a.born - b.born || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  /* Zotero's data folder may be copied to a second computer, or brought back from an earlier day. Every start of Zotero
     leaves a mark in the plugin's store (`starts`, the last MARKS of them), and two stores that were one have those up to
     the copying in common. */
  const MARKS = 200;
  const related = (a, b) => a.starts.some(mark => b.starts.includes(mark));
  /* Whether `me` has compared itself with this one (settle): `compared` has its name, and a mark of its store. On a server
     that was emptied a name may be another copy's from then on. Of a store that has dropped its oldest marks, and has none
     left that is this one's too, that mark may be among them. Of two that were one, the file that was looked at may have been
     from before they parted: then a later mark of both comes with the next one, and what they have in common is more. */
  function met(me, other) {
    const mark = me.compared[other.id], at = me.starts.indexOf(mark);
    if (!mark || !other.starts.includes(mark)) return !!mark && other.starts.length >= MARKS && !related(me, other);
    return at < 0 || !me.starts.slice(at + 1).some(later => other.starts.includes(later));
  }
  /* What of this computer's figures is another one's too, {the other: rows}. Of a history that was copied (`claims`, {the
     other: this one's rows as they were when the two were one}) it is as much as stands under the other's name by now: what
     had not been sent when it was copied is sent by the other one day, or by nobody but this one. Whose it is may change
     when more computers come to know of each other, so this is worked out anew each time, from the one that joined first:
     what several of them have in common with this one is the first one's, and the next has the rest.
     Without marks it is what was found when the two met (`inherited`, settle). */
  function taken(me, heads, home = same) {
    const all = {...me.inherited};
    for (const there of heads.filter(head => me.claims?.[head.id]).sort(joined)) {
      // Of what is another one's by now, as much as was there then: it may hold what was read or taken in since.
      const claim = me.claims[there.id], rest = less(claim, common(claim, addRows(...Object.values(all)), home, {all: true}), home);
      all[there.id] = addRows(all[there.id], common(rest, there.rows, home, {all: true}));
    }
    return all;
  }

  /* A folder that was copied before the stores had marks, and both have published all of it: the same seconds, to the
     thousandth, in three places are no chance. Another plugin's history says nothing here: both computers take it from the
     same synced notes. */
  function copied(a, b) {
    const equal = (x, y) => x === y && x >= 5 && x % 1 !== 0 ? 1 : 0;
    let found = 0;
    for (const [ref, row] of Object.entries(a)) {
      const other = b[ref];
      if (!other || row.k || other.k) continue;
      found += equal(row.s, other.s);
      for (const [key, file] of Object.entries(row.f || {})) for (const [page, seconds] of Object.entries(file.p)) found += equal(seconds, other.f?.[key]?.p[page]);
      if (found >= 3) return true;
    }
    return false;
  }
  const shared = (mine, theirs, known, home, one = false) => common(mine, theirs, home, !known && (one || copied(mine, theirs)) ? {all: one} : {old: true});

  /* Everybody's rows, each without what one that joined before it has published too. A computer does this for itself when it
     meets another (settle) and lists it under `compared`; until it has, whoever reads the two does it. */
  function settled(heads, home = same) {
    const rows = {}, before = [];
    /* Two that were one store and have not met, one of which has met a third that was the same store too, whatever name that
       one goes by now: what the three had is the third's and off both, as far as it has been sent. What is left is the same
       history only where the figures say so (copied), and not for being of the same page. */
    const third = (head, other) => {
      const last = head.starts.findLast(mark => other.starts.includes(mark)), marks = Object.values(head.compared);
      return !!last && heads.some(one => one !== head && one !== other && one.starts.includes(last) && marks.some(mark => one.starts.includes(mark)));
    };
    for (const head of [...heads].sort(joined)) {
      let own = head.rows;
      for (const other of before) own = less(own, shared(own, rows[other.id], met(head, other), home, related(head, other) && !third(head, other)), home);
      rows[head.id] = own;
      before.push(head);
    }
    return rows;
  }
  /* This computer meets the others that joined before it. `me` is {id, born, compared, inherited, claims} and is brought up
     to date; true when anything in it changed. `past(starts)` gives its rows as they were when its store and the one with
     these marks were one, or null when they never were. */
  function settle(me, own, heads, home = same, past = () => null) {
    const others = heads.filter(head => head.id !== me.id && joined(head, me) < 0).sort(joined), net = settled(others, home);
    const self = {compared: me.compared, starts: me.starts.map(one => one.id)};
    let changed = false, left = null;
    for (const other of others) {
      const known = met(self, other), then = known ? null : past(other.starts);
      if (!known) {
        // What was found in the store that had the name before is not said of the one that has it now.
        delete me.inherited[other.id]; delete me.claims[other.id];
        if (then) me.claims[other.id] = then;
        left = null;
      }
      // Long before the other one drops that mark, a later one is taken.
      if (!known || other.starts.indexOf(me.compared[other.id]) < other.starts.length - MARKS / 2) { me.compared[other.id] = other.starts.at(-1); changed = true; }
      left ||= contribution(own, taken(me, heads, home), home);
      const part = shared(left, net[other.id], known || !!then, home);
      if (!Object.keys(part).length) continue;
      me.inherited[other.id] = addRows(me.inherited[other.id], part);
      changed = true; left = null;
    }
    return changed;
  }
  /* What is to be shown beside this computer's own figures, {paper: row}: the others' reading, and this one's of papers
     that `here` does not show by themselves (let go of by the store, or replaced by another paper). `own` are the rows of
     the papers themselves, `kept` those the store has let go of. */
  function beside({me, own, kept = {}, heads, home = same}) {
    const theirs = taken(me, heads, home), mine = {id: me.id, born: me.born, compared: me.compared, starts: me.starts.map(one => one.id), rows: contribution(addRows(own, kept), theirs, home)};
    const others = heads.filter(head => head.id !== me.id), net = settled([mine, ...others], home), all = of => addRows(...others.map(head => of[head.id]));
    // What is in this one's figures too comes off all of theirs together: what was one's when the two met may have been found to be another's since.
    const more = addRows(less(gather(all(net), home), all(theirs), home), gather(kept, home), gather(Object.fromEntries(Object.entries(own).filter(([ref]) => home(ref) !== ref)), home));
    return Object.fromEntries(Object.entries(more).filter(([, row]) => counts(row)));
  }

  /* A computer's head file, read from JSON, or null when it is not one: cut off on its way, of another computer, or of a
     later version. */
  function head(value, id) {
    if (!isObject(value) || value.v !== VERSION || value.id !== id || !COMPUTER.test(String(id))) return null;
    const starts = (Array.isArray(value.starts) ? value.starts : []).filter(mark => COMPUTER.test(String(mark)));
    if (!Number.isFinite(value.born) || !starts.length) return null;
    const tags = (map, name) => Object.fromEntries(Object.entries(isObject(map) ? map : {}).filter(([key, tag]) => name.test(key) && typeof tag === 'string' && tag).map(([key, tag]) => [key, tag.slice(0, 40)]));
    return {v: VERSION, id, born: value.born, n: whole(value.n, 0, Infinity) ? value.n : 0, starts, at: time(value.at) ? value.at : '',
      compared: Object.fromEntries(Object.entries(tags(value.compared, COMPUTER)).filter(([, mark]) => COMPUTER.test(mark))), rows: makeRows(value.rows), ai: tags(value.ai, REF), lacks: tags(value.lacks, /^[\w.-]{1,80}$/),
      // The tag of the file with what its list shows (record-sync.js), '' where there is none.
      figures: typeof value.figures === 'string' ? value.figures.slice(0, 40) : ''};
  }

  /* ---- AI records ----------------------------------------------------------

     What the reader keeps with a PDF (`data`, the session.data of reader-assist.js) is taken apart into elements, each
     with a name of its own:
       summary:<settings>   brief:<which>:<language>   chat:<when asked>-<words>   ex:<id>   cite:<reference>:why|worth
       tr:<text>   hl:<annotation>   marked   pin:<reference>   quiz   note
     An element has a version, the time of its last change, and always more than the version it was changed from. Of two
     versions the later one stands. What the reader deletes leaves a mark that names the version deleted: a later change
     made on another computer is stronger than that, and the rest stays deleted everywhere.

     `data.sync` says what each element was when it was last looked at (stamp):
       {v, e: {element: {v: version, h: hash of what it holds, o: place, b: seen}}, d: {element: version deleted},
        x: {element: version}, what had no room here}
     `o` is where an exchange stands in the conversation, when that is not by its time. `b` is kept for what two readers
     may put right at the same time, {a start of Zotero on a computer: the last version made there that is in this one}: of
     two that each lack something of the other, neither is simply the later one (choose). */
  const KINDS = {
    // part: what the reader draws again. file: it tells of the PDF as it is, and goes to the same PDF only. text: its name
    // comes from how the PDF's text was read. both: kept with what it has seen (`b`). gone: the reader can delete it.
    summary: {part: 'summary', file: true, both: true},
    brief: {part: 'brief', file: true, both: true},
    chat: {part: 'chat', gone: true},
    ex: {part: 'ex', file: true, both: true, gone: true},
    cite: {part: 'cites', file: true, text: true},
    quiz: {part: 'quiz', file: true, both: true},
    tr: {part: '', file: true},
    hl: {part: 'marks', gone: true},
    marked: {part: 'marks', gone: true},
    pin: {part: 'cites', gone: true},
    note: {part: 'note', both: true}
  };
  // As many as the reader keeps itself (reader-assist.js, paper-study.js); a limit is no deletion.
  const MOST = {chat: 200, ex: 150, pin: 200, tr: 4000, summary: 20, seen: 400, marks: 2000};
  const words = value => typeof value === 'string';
  const kindOf = id => { const at = id.indexOf(':'); return at < 0 ? id : id.slice(0, at); };
  const restOf = id => id.slice(id.indexOf(':') + 1);
  const known = id => has(KINDS, kindOf(id)) && id.length <= 400 && !/(?:^|:)(?:__proto__|constructor|prototype)(?::|$)/.test(id);

  // The same text for the same content, whatever order its keys were set in, and whether it was written and read since or not.
  function canonical(value) {
    if (Array.isArray(value)) return '[' + Array.from(value, one => canonical(one)).join(',') + ']';
    if (isObject(value)) return '{' + Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
    return JSON.stringify(value) ?? 'null';
  }
  function hash(text) {
    let a = 0x811c9dc5, b = 0x01000193;
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c + i, 0x85ebca6b); }
    return (a >>> 0).toString(36).padStart(7, '0') + (b >>> 0).toString(36).padStart(7, '0');
  }

  /* The conversation by exchange: a question and the answers under it. One being written, or a question whose answer is
     still out, is `open`; what went before the first question (its own went at the limit) has no name. */
  function exchangesOf(chat) {
    const out = [], names = new Set();
    for (const message of Array.isArray(chat) ? chat : []) {
      if (!isObject(message)) continue;
      if (!out.length || message.role === 'user') out.push({id: null, messages: []});
      out[out.length - 1].messages.push(message);
    }
    for (const group of out) {
      const first = group.messages[0];
      group.at = Math.round(amount(first.at));
      group.open = group.messages.some(message => message.streaming);
      if (first.role !== 'user') continue;
      const name = 'chat:' + group.at + '-' + hash(String(first.content || '')).slice(0, 7);
      group.id = name;
      for (let n = 2; names.has(group.id); n++) group.id = name + '.' + n;
      names.add(group.id);
    }
    return out;
  }
  const askedAt = id => Number(restOf(id).split('-')[0]) || 0;
  const general = messages => messages[0].mode === 'general';
  const kept = ({prior, replaced, streaming, ...message}) => message;
  const without = ({prior, ...value}) => value;
  const noteOf = ({text, at, savedAt, noteKey, noteHTML}) => ({text: String(text || ''), at, savedAt, noteKey, noteHTML: noteKey ? noteHTML : undefined});

  /* The elements in `data`: {all: {name: {c: content, at}}, held, talk}. `held` are names that stand for something and are
     left as they are for now: an exchange being written, one that waits to come back (`replaced`), and what was made before
     pages were taken out of the PDF (`prior`), which goes when the paper is opened next. */
  function elements(data) {
    const all = new Map(), held = new Set(), talk = exchangesOf(data.chat);
    const entries = map => Object.entries(isObject(map) ? map : {});
    const add = (id, value, at) => {
      if (!known(id)) return;
      if (value.prior) held.add(id);
      else all.set(id, {c: isObject(value) ? without(value) : value, at});
    };
    for (const [key, entry] of entries(data.summary)) if (isObject(entry)) add('summary:' + key, entry, entry.editedAt || entry.at);
    for (const [which, languages] of entries(data.brief)) for (const [language, entry] of entries(languages)) if (isObject(entry)) add('brief:' + which + ':' + language, entry, entry.editedAt || entry.at);
    for (const [ref, entry] of entries(data.cite)) for (const part of ['why', 'worth']) if (isObject(entry?.[part])) add('cite:' + ref + ':' + part, entry[part], entry[part].at);
    for (const [key, text] of entries(data.tr)) if (words(text) && text) add('tr:' + key, text);
    for (const record of Array.isArray(data.ex) ? data.ex : []) if (isObject(record) && record.id) add('ex:' + record.id, record, record.at);
    for (const id of Array.isArray(data.pins) ? data.pins : []) add('pin:' + id, 1);
    for (const [key, entry] of entries(data.hl?.keys)) if (isObject(entry)) add('hl:' + key, entry, entry.at);
    if (isObject(data.hl?.last)) add('marked', data.hl.last, data.hl.last.at);
    if (isObject(data.quiz)) add('quiz', data.quiz, data.quiz.at);
    // The tab makes an empty note as it is built: nothing was written in that one.
    if (isObject(data.note) && (data.note.text || data.note.at)) add('note', noteOf(data.note), data.note.at);
    for (const group of talk) {
      for (const message of group.messages) if (Array.isArray(message.replaced)) for (const old of exchangesOf(message.replaced)) if (old.id) held.add(old.id);
      if (!group.id) continue;
      if (group.open || group.messages[0].prior) held.add(group.id);
      else all.set(group.id, {c: group.messages.map(kept), at: group.at});
    }
    for (const id of all.keys()) held.delete(id);
    return {all, held, talk};
  }

  function ledger(value) {
    const sync = {v: VERSION, e: {}, d: {}, x: {}}, good = isObject(value) && value.v === VERSION;
    for (const [id, entry] of Object.entries(good && isObject(value.e) ? value.e : {})) if (known(id) && isObject(entry) && amount(entry.v) && words(entry.h)) sync.e[id] = entry;
    for (const key of ['d', 'x']) for (const [id, version] of Object.entries(good && isObject(value[key]) ? value[key] : {})) if (known(id) && amount(version)) sync[key][id] = version;
    return sync;
  }
  // Every mark is small and there are never many; of more than `most` the oldest go.
  function fewer(marks, most = MOST.marks) {
    const ids = Object.keys(marks);
    if (ids.length > most) for (const id of ids.sort((a, b) => marks[a] - marks[b] || (a < b ? -1 : 1)).slice(0, ids.length - most)) delete marks[id];
    return marks;
  }

  /* Each exchange comes after the one before it. Its time says so by itself, but for a question put right, which is asked
     later and stands where the old one stood. */
  function arrange(sync, talk, fresh, now) {
    const list = talk.filter(group => group.id && sync.e[group.id]), place = group => sync.e[group.id].o ?? group.at;
    let before = -Infinity;
    list.forEach((group, i) => {
      const isNew = fresh.has(group.id), next = list.slice(i + 1).find(other => !fresh.has(other.id)), after = next ? place(next) : Infinity;
      let at = place(group);
      // Two asked on two computers can have one place: their names say which comes first, and nothing is moved for that.
      if (at < before || isNew && (at === before || at >= after)) {
        at = before === -Infinity ? after - 1 : after > before && after < Infinity ? (before + after) / 2 : before + 1;
        const entry = sync.e[group.id];
        entry.o = at;
        if (!isNew) entry.v = Math.max(now, entry.v + 1);
      }
      before = at;
    });
  }
  /* Whether there is no room for an element that is not in `data`: the conversation, the explanations or the summaries are
     full, and it is older than all of them, or there are as many pins or translations as the reader keeps. What went for
     that reason was not deleted. */
  function crowded(id, entry, data, sync) {
    const kind = kindOf(id), older = of => Object.entries(sync.e).every(([other, its]) => kindOf(other) !== kind || of(id, entry) < of(other, its));
    if (kind === 'tr') return Object.keys(data.tr || {}).length >= MOST.tr;
    if (kind === 'pin') return (data.pins || []).length >= MOST.pin;
    if (kind === 'ex') return (data.ex || []).length >= MOST.ex && older((_, {v}) => v);
    if (kind === 'summary') return Object.keys(data.summary || {}).length >= MOST.summary && older((_, {v}) => v);
    return kind === 'chat' && (data.chat || []).length >= MOST.chat && older((name, {o}) => o ?? askedAt(name));
  }

  /* `data.sync` is brought up to what is in `data` now: what is new or changed gets its version, and what is gone its
     mark. `me` is this computer, `by` this start of Zotero on it: another computer can have the same name for a while, when
     the data folder was copied. What was there before any of this was kept has the time it was made itself, so that two
     computers with one copied folder say the same of it. `last` is this computer's own last file of the PDF: what it sent
     of a paper that was not opened since has its version there only, and is not made later by being looked at again. */
  function stamp(data, {me, now, by = me, last = null}) {
    const begun = isObject(data.sync) && data.sync.v === VERSION, sync = ledger(data.sync), {all, held, talk} = elements(data), fresh = new Set();
    for (const [id, {c, at}] of all) {
      const h = hash(canonical(c)), was = sync.e[id], gone = sync.d[id], sent = last?.e.get(id);
      if (was && was.h === h) continue;
      if (sent && sent.h === h && sent.v > Math.max(was?.v || 0, gone || 0)) {
        const {v, o, b} = sent;
        sync.e[id] = {v, h, ...(o !== undefined && {o}), ...(b && {b: {...b}})};
        delete sync.d[id];delete sync.x[id];
        continue;
      }
      // What came since is later than any mark that another computer has for one of its name: a pin has no time of its own.
      const v = was || gone ? Math.max(now, (was ? was.v : gone) + 1) : begun ? now : Math.round(amount(at)) || 1;
      sync.e[id] = {...was, v, h};
      if (KINDS[kindOf(id)].both) sync.e[id].b = fewer({...was?.b, [by]: v}, MOST.seen);
      delete sync.d[id];delete sync.x[id];
      if (!was) fresh.add(id);
    }
    const left = Object.entries(sync.e).filter(([id]) => !all.has(id) && !held.has(id));
    for (const [id] of left) delete sync.e[id];
    // The oldest of a full conversation goes for one asked behind the others. One that was put right is asked anew where it stood.
    const pushed = talk.filter(group => group.id).some(({id}, i) => i && fresh.has(id));
    for (const [id, entry] of left) if (KINDS[kindOf(id)].gone) {
      if (crowded(id, entry, data, sync) && (pushed || kindOf(id) !== 'chat')) sync.x[id] = entry.v; else sync.d[id] = Math.max(entry.v, last?.e.get(id)?.v || 0);
    }
    // The conversation, or the explanations, were cleared: what had no room here goes with them.
    for (const [id, v] of Object.entries(sync.x)) if (['chat', 'ex'].includes(kindOf(id)) && !data[kindOf(id)]?.length) { sync.d[id] = v; delete sync.x[id]; }
    arrange(sync, talk, fresh, now);
    fewer(sync.d);fewer(sync.x);
    data.sync = sync;
    return {all, held};
  }
  /* What is no longer in `data` although the reader deleted nothing: the PDF is another one now, and what was made from
     the old one went with it (reader-assist.js fitWork). No mark is left. */
  function forget(data) {
    const sync = ledger(data.sync), {all, held} = elements(data);
    for (const id of Object.keys(sync.e)) if (!all.has(id) && !held.has(id)) delete sync.e[id];
    data.sync = {...sync, x: {}};
  }

  // The later of two versions. One version with two contents can come of a copied folder: the same one is taken everywhere.
  const later = (a, b) => a.v - b.v || (a.gone ? 1 : 0) - (b.gone ? 1 : 0) || (a.h === b.h ? (a.o || 0) - (b.o || 0) : a.h > b.h ? 1 : -1);
  const equal = (a, b) => a.v === b.v && a.h === b.h && a.o === b.o;
  const all = seen => Object.entries(seen || {});
  const includes = (a, b) => all(b.b).every(([id, v]) => (a.b?.[id] || 0) >= v);
  const seenBy = list => { const seen = {}; for (const {b} of list) for (const [id, v] of all(b)) seen[id] = Math.max(seen[id] || 0, v); return fewer(seen, MOST.seen); };

  // Which lines two texts have in common, in order: pairs of their places.
  function inBoth(a, b) {
    const n = a.length, m = b.length, pairs = [];
    if (!n || !m || n * m > 4e6) return pairs;
    const most = new Uint32Array((n + 1) * (m + 1)), at = (i, j) => i * (m + 1) + j;
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) most[at(i, j)] = a[i] === b[j] ? most[at(i + 1, j + 1)] + 1 : Math.max(most[at(i + 1, j)], most[at(i, j + 1)]);
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[i] === b[j]) pairs.push([i++, j++]);
      else if (most[at(i + 1, j)] >= most[at(i, j + 1)]) i++;
      else j++;
    }
    return pairs;
  }
  /* Two texts that were one, each written on since: every line of both, and a line both have once. Between two lines they
     share, those of the first come before those of the second. */
  function joinText(first, second) {
    const a = first.trim() ? first.split('\n') : [], b = second.trim() ? second.split('\n') : [], out = [], more = new Map();
    for (const line of b) more.set(line, (more.get(line) || 0) + 1);
    for (const line of a) more.set(line, (more.get(line) || 0) - 1);
    let i = 0, j = 0;
    for (const [x, y] of [...inBoth(a, b), [a.length, b.length]]) {
      out.push(...a.slice(i, x), ...b.slice(j, y).filter(line => more.get(line) > 0 && more.set(line, more.get(line) - 1)));
      if (x < a.length) out.push(a[x]);
      i = x + 1;j = y + 1;
    }
    return out.join('\n');
  }
  const sayings = record => (record.thread || []).map(message => message.role + '\n' + message.content);

  /* Which of several versions of one element stands. One that has all the others' changes in it does. Of two made without
     knowing of each other: a note keeps the words of both, and so does a summary put right by hand on both, which stays
     before one the AI made; an explanation gone on with on both computers stays beside the later one (`beside`); of two
     quizzes the one made last stands, whatever was answered in the other since, and one quiz has the answers given to it on
     both. Every computer comes to the same. */
  function choose(id, list) {
    const kind = kindOf(id), sorted = [...list].sort(later);
    if (!KINDS[kind].both) return {best: sorted[sorted.length - 1], beside: []};
    const open = sorted.filter((one, i) => !sorted.some((other, j) => j !== i && includes(other, one) && (!includes(one, other) || j > i)));
    let best = open[open.length - 1];
    const beside = [], others = open.filter(one => one !== best), b = seenBy(list);
    if (!others.length) return {best: {...best, b}, beside};
    // `of` with what the others add to it, later than all of them.
    const joined = (of, more) => {
      const c = {...of.c, ...more}, h = hash(canonical(c));
      return {best: h === of.h ? {...of, b} : {v: best.v + 1, h, c, b}, beside};
    };
    const textOf = some => some.map(one => one.c.text).reduce(joinText);
    if (kind === 'note') {
      const sent = open.filter(one => one.c.noteKey).sort((x, y) => amount(x.c.savedAt) - amount(y.c.savedAt)).pop()?.c || {};
      return joined(best, {text: textOf(open), savedAt: sent.savedAt ?? best.c.savedAt, noteKey: sent.noteKey, noteHTML: sent.noteHTML});
    }
    if (kind === 'quiz') {
      const last = open.reduce((x, y) => amount(y.c.at) < amount(x.c.at) ? x : y), same = open.filter(one => one.c.at === last.c.at);
      if (same.length < 2) return {best: {...last, b}, beside};
      const picked = last.c.questions.map((_, i) => same.map(one => one.c.picked?.[i]).findLast(Number.isInteger) ?? null);
      return joined(last, {picked: picked.slice(0, picked.findLastIndex(Number.isInteger) + 1)});
    }
    if (kind === 'ex') {
      const said = new Set(sayings(best.c));
      for (const one of others) if (!sayings(one.c).every(text => said.has(text))) {
        const c = {...one.c, id: one.c.id + '-' + one.h.slice(0, 6)};
        beside.push({id: 'ex:' + c.id, v: one.v, h: hash(canonical(c)), c, b: one.b});
      }
    } else {
      const edited = open.filter(one => one.c.editedAt);
      if (edited.length > 1) return joined(edited[edited.length - 1], {text: textOf(edited)});
      best = edited[0] || best;
    }
    return {best: {...best, b}, beside};
  }

  const into = (data, key) => isObject(data[key]) ? data[key] : (data[key] = {});
  // An object that the reader may be holding on to becomes what another one is.
  const become = (object, value) => { for (const key of Object.keys(object)) if (!(key in value)) delete object[key]; return Object.assign(object, value); };
  const set = (map, key, value) => { if (value === undefined) delete map[key]; else map[key] = value; };
  // One element put into `data`, or taken out of it. The conversation is put together as a whole (talkOver).
  function put(data, id, value) {
    const kind = kindOf(id), rest = restOf(id);
    if (kind === 'summary' || kind === 'tr') set(into(data, kind), rest, value);
    else if (kind === 'brief') { const at = rest.indexOf(':'); set(into(into(data, 'brief'), rest.slice(0, at)), rest.slice(at + 1), value); }
    else if (kind === 'cite') { const at = rest.lastIndexOf(':'); set(into(into(data, 'cite'), rest.slice(0, at)), rest.slice(at + 1), value); }
    else if (kind === 'hl') set(into(into(data, 'hl'), 'keys'), rest, value);
    else if (kind === 'marked') set(into(data, 'hl'), 'last', value);
    else if (kind === 'quiz') data.quiz = value && isObject(data.quiz) && data.quiz.at === value.at ? become(data.quiz, value) : value ?? null;
    else if (kind === 'pin') data.pins = [...(Array.isArray(data.pins) ? data.pins : []).filter(other => String(other) !== rest), ...(value ? [rest] : [])].slice(-MOST.pin);
    else if (kind === 'ex') data.ex = [...(value ? [value] : []), ...(Array.isArray(data.ex) ? data.ex : []).filter(record => String(record?.id) !== rest)];
    else if (kind === 'note') {
      // The number of the Zotero note is this computer's own, and stands for the same note as long as its key does.
      const number = value.noteKey && data.note?.noteKey === value.noteKey ? data.note.noteID : undefined;
      data.note = become(isObject(data.note) ? data.note : {}, number ? {...value, noteID: number} : value);
    }
  }
  /* The conversation with the exchanges of `changes` in it ({name: messages, or null for one that goes}), each at its
     place. It stays the array it is and a message the object it is, for what is being written or put right holds on to
     them. An exchange being written stays behind the one it followed. With an answer that broke off goes only itself: what
     it was to take the place of (`replaced`) stands again, unless that was deleted too. Of more than there is room for the
     latest stay, and none is passed over for an older one. Returns whether the conversation is another than before. */
  function talkOver(data, sync, changes) {
    const before = exchangesOf(data.chat), place = group => sync.e[group.id]?.o ?? group.at, here = new Set(before.map(group => group.id));
    const list = [], waiting = [], rest = before[0] && !before[0].id ? before[0].messages : null, names = () => exchangesOf(data.chat).map(group => group.id).join(), was = names();
    let changed = false;
    before.forEach((group, i) => {
      // What was left of an exchange whose question had no room goes when all of it comes back.
      if (!i && rest && [...changes.values()].some(messages => messages && rest.every(({content}, n) => messages.at(n - rest.length)?.content === content))) return;
      const next = group.id ? changes.get(group.id) : undefined;
      if (next === null) {
        for (const old of group.messages.flatMap(({replaced}) => exchangesOf(replaced))) if (old.id && !here.has(old.id) && !sync.d[old.id]) { here.add(old.id); list.push(old); }
        return;
      }
      if (next) {
        const old = group.messages;
        group.messages = next.map((message, n) => become(old[n] || {}, message));
        changed = true;
      }
      if (!group.id || group.open || !sync.e[group.id]) waiting.push([group, before[i - 1]]); else list.push(group);
    });
    for (const [id, messages] of changes) if (messages && !here.has(id)) list.push({id, at: askedAt(id), messages: messages.map(message => ({...message}))});
    list.sort((a, b) => place(a) - place(b) || (a.id < b.id ? -1 : 1));
    for (const [group, ahead] of waiting) list.splice(ahead ? list.indexOf(ahead) + 1 || list.length : 0, 0, group);
    let count = list.reduce((n, group) => n + group.messages.length, 0);
    while (count > MOST.chat && list.length > 1 && !list[0].open) { const [out] = list.splice(0, 1); count -= out.messages.length; if (out.id && sync.e[out.id]) { sync.x[out.id] = sync.e[out.id].v; delete sync.e[out.id]; } }
    if (!Array.isArray(data.chat)) data.chat = [];
    data.chat.splice(0, data.chat.length, ...list.flatMap(group => group.messages));
    return changed || names() !== was;
  }

  // Whether what a file says of an element is about the PDF here: {size: bytes of the PDF, x: how its text was read}.
  const sameFile = (a, b) => !a.size || !b.size || a.size === b.size;
  const sameText = (a, b) => sameFile(a, b) && (!a.x || !b.x || a.x === b.x);
  const fits = (id, c, file, here) => { const kind = KINDS[kindOf(id)]; return kind.text ? sameText(file, here) : !(kind.file || kind === KINDS.chat && !general(c)) || sameFile(file, here); };

  /* What the other computers have of this PDF goes into `data` (`files`: theirs, and this one's own last, which brings back
     what a lost file held). `hold(name)` is true for what is being changed here at this moment: it waits for the next
     time. Returns whether anything changed, and the parts that the reader has to draw again. */
  function takeIn(data, files, {me, now, by = me, size = 0, x = '', hold = () => false}) {
    const {all: own, held} = stamp(data, {me, now, by, last: files.find(file => file.id === me)}), sync = data.sync, said = new Map(), here = {size, x}, talk = new Map(), drawn = new Set();
    let changed = false;
    const hear = (id, one) => { if (!said.has(id)) said.set(id, []); said.get(id).push(one); };
    for (const file of files) {
      for (const [id, one] of file.e) if (fits(id, one.c, file, here)) hear(id, one);
      for (const [id, v] of file.d) hear(id, {v, gone: true});
    }
    let room = MOST.tr - Object.keys(data.tr || {}).length;
    const take = (id, one) => {
      const kind = kindOf(id);
      if (!sync.e[id] && kind !== 'chat' && (kind === 'tr' ? room-- <= 0 : crowded(id, one, data, sync))) { if (KINDS[kind].gone) sync.x[id] = one.v; return; }
      const entry = sync.e[id] = {v: one.v, h: one.h};
      if (one.o !== undefined) entry.o = one.o;
      if (one.b) entry.b = {...one.b};
      delete sync.d[id];delete sync.x[id];
      own.set(id, {c: one.c});
      if (kind === 'chat') { talk.set(id, one.c); return; }
      put(data, id, one.c);
      drawn.add(KINDS[kind].part);changed = true;
    };
    for (const [id, others] of said) {
      if (hold(id)) continue;
      const mine = sync.e[id], gone = Math.max(sync.d[id] || 0, ...others.map(one => one.gone ? one.v : 0));
      // Deleted elsewhere, what waits here to come back is a new one if it does.
      if (held.has(id)) { if (mine && gone >= mine.v) { delete sync.e[id]; sync.d[id] = gone; } continue; }
      const list = others.filter(one => !one.gone && one.v > gone);
      if (mine && mine.v > gone) list.push({...mine, c: own.get(id).c, mine: true});
      if (!list.length) {
        if (!mine) continue;
        delete sync.e[id];sync.d[id] = gone;
        if (kindOf(id) === 'chat') { talk.set(id, null); continue; }
        put(data, id, undefined);
        drawn.add(KINDS[kindOf(id)].part);changed = true;
        continue;
      }
      const {best, beside} = choose(id, list);
      if (!mine || !equal(best, mine)) take(id, best);
      else if (best.b) mine.b = best.b;
      for (const one of beside) if (!sync.e[one.id] && !(sync.d[one.id] >= one.v) && !others.some(other => other.gone && other.v >= one.v)) take(one.id, one);
    }
    if (talk.size && talkOver(data, sync, talk)) { drawn.add('chat'); changed = true; }
    // Of more than there is room for the latest stay.
    for (const kind of ['ex', 'summary']) if (drawn.has(KINDS[kind].part)) {
      const ids = Object.keys(sync.e).filter(id => kindOf(id) === kind).sort((a, b) => sync.e[b].v - sync.e[a].v || (a < b ? -1 : 1));
      for (const id of ids.slice(MOST[kind])) { put(data, id, undefined); if (KINDS[kind].gone) sync.x[id] = sync.e[id].v; delete sync.e[id]; }
    }
    if (drawn.has('ex')) data.ex.sort((a, b) => amount(b.at) - amount(a.at));
    drawn.delete('');fewer(sync.d);fewer(sync.x);
    return {changed, drawn};
  }

  /* What this computer's own file of the PDF is to hold: what is here and no other computer's file says already. What was
     in its last one (`mine`) stays as long as nothing later took its place, so two computers never each leave a thing to the other. */
  function publish(data, {mine = null, others = [], size = 0, x = ''}) {
    const sync = ledger(data?.sync), {all: own} = elements(data || {}), here = {size, x}, e = {}, d = {};
    const fitting = id => one => fits(id, one.c, one.file, here);
    const theirs = id => others.filter(file => file.e.has(id)).map(file => ({...file.e.get(id), file})).filter(fitting(id));
    const gone = id => Math.max(0, ...others.map(file => file.d.get(id) || 0));
    // A note or a summary that lacks something of this one does not take its place, however late it is: whoever opens the paper next puts them together.
    const over = (id, one) => gone(id) >= one.v || theirs(id).some(other => KINDS[kindOf(id)].both ? includes(other, one) && (later(other, one) > 0 || !includes(one, other)) : later(other, one) > 0);
    const write = (id, one, c) => { e[id] = {v: one.v, c}; if (one.o !== undefined) e[id].o = one.o; if (one.b) e[id].b = one.b; };
    for (const [id, {c}] of own) {
      const one = sync.e[id], last = mine?.e.get(id);
      if (!one || over(id, one)) continue;
      if (!(last && equal(last, one)) && theirs(id).some(other => equal(other, one))) continue;
      write(id, one, JSON.parse(canonical(c)));
    }
    for (const [id, one] of mine?.e || []) {
      if (own.has(id) || sync.d[id] >= one.v || over(id, one) || !fits(id, one.c, mine, here) || crowded(id, one, data || {}, sync)) continue;
      write(id, one, one.c);
    }
    const marks = Object.fromEntries(mine?.d || []);
    for (const [id, v] of Object.entries(sync.d)) marks[id] = Math.max(v, marks[id] || 0);
    for (const [id, v] of Object.entries(marks)) {
      if (e[id]?.v > v || sync.e[id]?.v > v || others.some(file => file.e.get(id)?.v > v)) continue;
      const said = gone(id);
      if (said > v || said === v && mine?.d.get(id) !== v) continue;
      d[id] = v;
    }
    return {size, x, e, d: fewer(d)};
  }

  // The file as it is written: {v, id: the computer, ref: the PDF, t: tag, size, x, e, d}. Its tag stands for what is in it.
  function paper({size, x, e, d}, id, ref) {
    const file = {v: VERSION, id, ref, t: '', size, x, e, d};
    file.t = hash(canonical(file));
    return file;
  }
  const spoken = message => isObject(message) && (message.role === 'user' || message.role === 'assistant') && words(message.content);
  const SOUND = {
    summary: c => isObject(c) && words(c.text), brief: c => isObject(c) && words(c.text), cite: c => isObject(c) && words(c.text), note: c => isObject(c) && words(c.text),
    chat: c => Array.isArray(c) && c.length > 0 && c.every((message, i) => spoken(message) && (message.role === 'user') === (i === 0)),
    ex: (c, rest) => isObject(c) && c.id === rest && Array.isArray(c.thread) && c.thread.every(spoken),
    quiz: c => isObject(c) && Array.isArray(c.questions) && c.questions.every(isObject),
    tr: c => words(c) && !!c, hl: (c, rest) => isObject(c) && KEY.test(rest), marked: isObject, pin: c => c === 1
  };
  /* A computer's file of one PDF, read from JSON, with its elements and marks by name, or null when it is not one. What is
     not whole in it is left out. */
  function readPaper(value, id, ref) {
    if (!isObject(value) || value.v !== VERSION || value.id !== id || value.ref !== ref || !words(value.t) || !isObject(value.e) || !isObject(value.d)) return null;
    const file = {id, ref, t: value.t, size: amount(value.size), x: words(value.x) ? value.x : '', e: new Map(), d: new Map()};
    for (const [name, one] of Object.entries(value.e)) {
      if (!known(name) || !isObject(one) || !amount(one.v) || !SOUND[kindOf(name)](one.c, restOf(name))) continue;
      const element = {v: one.v, h: hash(canonical(one.c)), c: one.c};
      if (Number.isFinite(one.o)) element.o = one.o;
      if (isObject(one.b)) element.b = Object.fromEntries(Object.entries(one.b).filter(([computer, v]) => COMPUTER.test(computer) && amount(v)));
      file.e.set(name, element);
    }
    for (const [name, v] of Object.entries(value.d)) if (known(name) && amount(v)) file.d.set(name, v);
    return file;
  }

  const api = Object.freeze({VERSION, REF, COMPUTER, MARKS, alike, ownRows, contribution, taken, settled, settle, beside, head, addRows, makeRows, counts,
    MOST, elements, stamp, forget, takeIn, publish, paper, readPaper, joinText, hash, canonical});
  root.CustomStyleRecordMerge = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
