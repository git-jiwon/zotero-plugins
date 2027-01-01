import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import RM from '../src/record-merge.js';

/* ---- reading time: the rules by themselves ---- */
const at = n => new Date(Date.UTC(2030, 0, 1, 0, n)).toISOString();
// One paper's figures: seconds by page in one PDF, and `loose` seconds that no page was counted for.
const row = (pages, {file = 'PDF', loose = 0, l = at(1), k, o} = {}) => RM.makeRows({'u-X': {s: Object.values(pages).reduce((a, b) => a + b, 0) + loose, l, k, o, f: {[file]: {p: pages, n: 20, i: Number(Object.keys(pages).at(-1)) || 0, l}}}})['u-X'];
const computer = (id, born, rows, starts = [id]) => ({id, born, starts: starts.map(mark => ({id: mark})), compared: {}, inherited: {}, claims: {}, own: rows, kept: {}});
const publish = (c, heads = []) => ({v: 1, id: c.id, born: c.born, starts: c.starts.map(one => one.id), compared: {...c.compared}, rows: RM.contribution(RM.addRows(c.own, c.kept), RM.taken(c, heads)), ai: {}});
const shown = (c, heads, home) => {
  const more = RM.beside({me: c, own: c.own, kept: c.kept, heads, home});
  return ref => Math.round(((c.own[ref]?.s || 0) + (more[ref]?.s || 0)) * 1000) / 1000;
};
// The files of all of them, each without what those before it have.
const published = (...all) => [...all].sort((a, b) => a.born - b.born).reduce((heads, c) => [...heads, publish(c, heads)], []);
// Every computer meets the ones before it, and all see what the others have published.
function meet(...all) {
  for (const c of all) RM.settle(c, c.own, published(...all).filter(head => head.id !== c.id));
  return all.map(c => shown(c, published(...all)));
}

test('a paper read on two computers has the seconds of both on each of them', () => {
  const a = computer('aaaaaaaa', 1, {'u-P': row({0: 10.5, 1: 20.25})}), b = computer('bbbbbbbb', 2, {'u-P': row({1: 5.125, 2: 7}, {l: at(9)}), 'g7-Q': row({0: 3})});
  for (const see of meet(a, b)) { assert.equal(see('u-P'), 42.875); assert.equal(see('g7-Q'), 3); }
  const more = RM.beside({me: a, own: a.own, heads: [publish(a), publish(b)]});
  assert.deepEqual(more['u-P'].f.PDF.p, {1: 5.125, 2: 7}, 'page by page');
  assert.equal(more['u-P'].l, at(9), 'and when it was read last');
  // Read again and again, in any order, it stays what it is.
  for (let i = 0; i < 3; i++) for (const see of meet(b, a)) assert.equal(see('u-P'), 42.875);
  a.own = {'u-P': row({0: 11.5, 1: 20.25})};
  for (const see of meet(a, b)) assert.equal(see('u-P'), 43.875);
});

test('a data folder copied to a second computer is counted once, and what each has read since is added', () => {
  const history = {'u-P': row({0: 100.123, 1: 50.457}), 'u-Q': row({3: 33.333, 4: 12.345}, {loose: 2.001}), 'u-R': row({0: 9.875})};
  const a = computer('aaaaaaaa', 1, {...history, 'u-P': row({0: 100.123, 1: 50.457, 2: 30})}), b = computer('bbbbbbbb', 2, {...history, 'u-P': row({0: 100.123, 1: 50.457, 3: 40}), 'u-S': row({0: 6})});
  // The second has published and not looked yet: the first takes the common part off what it reads.
  assert.equal(shown(a, [publish(a), publish(b)])('u-P'), 220.58);
  for (const see of meet(a, b)) {
    assert.equal(see('u-P'), 220.58, 'pages read apart since the copy count for both');
    assert.equal(see('u-Q'), 47.679);assert.equal(see('u-R'), 9.875);assert.equal(see('u-S'), 6);
  }
  assert.deepEqual(Object.keys(publish(b).rows).sort(), ['u-P', 'u-S'], 'the second publishes only its own reading');
  b.own['u-Q'] = row({3: 40.333, 4: 12.345}, {loose: 2.001});
  for (const see of meet(a, b)) assert.equal(see('u-Q'), 54.679);
});

test('what was found to be another computer\'s, and is a third one\'s by now, counts once', () => {
  // All three come of one folder, or have another plugin's history.
  for (const k of [undefined, 1]) {
    const old = {'u-P': row({0: 50.125}, {k})}, past = () => k ? null : old;
    const a = computer('aaaaaaaa', 1, {'u-P': row({0: 50.125, 1: 4}, {k})}, ['start001', 'start00a']), b = computer('bbbbbbbb', 2, old, ['start001', 'start00b']), c = computer('cccccccc', 3, {'u-P': row({0: 60.125}, {k})}, ['start001', 'start00c']);
    const settle = (one, ...others) => RM.settle(one, one.own, published(...others), undefined, past);
    // The last hears of the second before either has heard of the first.
    settle(c, b); settle(b, a); settle(c, a, b);
    assert.deepEqual(published(a, b, c).map(({rows}) => rows['u-P']?.s || 0), [54.125, 0, 10]);
    for (const one of [a, b, c]) assert.equal(shown(one, published(a, b, c))('u-P'), 64.125);
  }
});

test('a computer that was away for more starts of the other than are kept still knows it', () => {
  const old = {'u-P': row({0: 50.125, 1: 7})}, past = starts => starts.includes('start001') ? old : null;
  const a = computer('aaaaaaaa', 1, {'u-P': row({0: 90.125, 1: 7})}, ['start001', 'start00a']), b = computer('bbbbbbbb', 2, {'u-P': row({0: 60.125, 1: 7})}, ['start001', 'start00b']);
  const look = () => { RM.settle(b, b.own, published(a), undefined, past); for (const one of [a, b]) assert.equal(shown(one, published(a, b))('u-P'), 107.125); };
  look();
  a.starts = Array.from({length: RM.MARKS}, (_, i) => ({id: 'later' + String(i).padStart(3, '0')}));
  look(); look();
});

test('the history both computers took from another plugin is counted once, whenever each of them took it', () => {
  const old = {0: 60, 1: 30};
  const a = computer('aaaaaaaa', 1, {'u-P': row({...old, 2: 10.5}, {k: 1}), 'u-Q': row({0: 12})}), b = computer('bbbbbbbb', 2, {'u-Q': row({0: 7})});
  for (const see of meet(a, b)) { assert.equal(see('u-P'), 100.5); assert.equal(see('u-Q'), 19, 'reading of their own is added up'); }
  // The second takes it in days after the two have met.
  b.own['u-P'] = row({...old, 3: 4.25}, {k: 1});
  assert.equal(shown(a, [publish(a), publish(b)])('u-P'), 104.75, 'before the second has looked');
  for (const see of meet(a, b)) assert.equal(see('u-P'), 104.75);
  assert.equal(publish(b).rows['u-P'].k, undefined, 'it is the first one\'s to publish');
  b.own['u-P'] = row({...old, 2: 8, 3: 4.25}, {k: 1});
  for (const see of meet(a, b)) assert.equal(see('u-P'), 112.75, 'what comes after is all counted');
  // Under another PDF of the paper, or under none, it is the same history.
  for (const other of [row(old, {k: 1, file: 'PDF2'}), row({}, {k: 1, loose: 90})]) {
    const c = computer('cccccccc', 3, {'u-P': other});
    for (const see of meet(a, b, c)) assert.equal(see('u-P'), 112.75);
  }
});

test('where it is known how much another plugin\'s file had, all that was read since counts, of one page on both computers too', () => {
  // `o` seconds of the file, for no page, and the pages read since.
  const holds = (pages, o = 100) => row(pages, {k: 1, o, loose: o}), notes = row({0: 60, 1: 47}, {k: 1});
  const a = computer('aaaaaaaa', 1, {'u-P': holds({1: 20})}), b = computer('bbbbbbbb', 2, {'u-P': holds({1: 30, 2: 4})});
  assert.equal(shown(a, [publish(a), publish(b)])('u-P'), 154, 'before the second has looked');
  for (const see of meet(a, b)) assert.equal(see('u-P'), 154);
  assert.deepEqual([publish(a), publish(b)].map(({rows}) => [rows['u-P'].s, rows['u-P'].k, rows['u-P'].o]), [[120, 1, 100], [34, undefined, undefined]], 'the first one\'s to publish');
  b.own['u-P'] = holds({1: 35, 2: 4});
  for (const see of meet(a, b)) assert.equal(see('u-P'), 159);
  // A third has taken the same history out of the notes, where nobody can say any more how much it was. It may be the first of them, too.
  for (const born of [3, 0]) {
    const [c, ...others] = [['cccccccc', born, {'u-P': notes}], ['aaaaaaaa', 1, a.own], ['bbbbbbbb', 2, b.own]].map(one => computer(...one));
    for (const see of meet(...[...others, c].sort((x, y) => x.born - y.born))) assert.equal(see('u-P'), 166, 'born ' + born);
  }
  // Of papers put together it is known where it is of each of them.
  const sum = (...rows) => RM.addRows(...rows.map(one => ({'u-Q': one})))['u-Q'];
  assert.equal(sum(holds({1: 1}), holds({1: 2}, 12), row({1: 3})).o, 112); assert.equal(sum(holds({1: 1}), notes).o, undefined); assert.equal(sum(holds({1: 1}), notes).k, 1);
});

test('three computers, two of them copies, agree on every paper', () => {
  const first = {'u-P': row({0: 100.123, 1: 50.457}), 'u-Q': row({0: 8.765, 1: 9.876})};
  const a = computer('aaaaaaaa', 1, {...first}), b = computer('bbbbbbbb', 2, {...first, 'u-R': row({0: 21.111, 1: 22.222}, {loose: 0.5})});
  const c = computer('cccccccc', 3, {...b.own, 'u-Q': row({0: 8.765, 1: 9.876, 2: 5})});
  const want = {'u-P': 150.58, 'u-Q': 23.641, 'u-R': 43.833};
  for (const see of meet(a, b, c)) for (const [ref, seconds] of Object.entries(want)) assert.equal(see(ref), seconds, ref);
  a.own['u-R'] = row({0: 1.5});
  for (const see of meet(a, b, c)) assert.equal(see('u-R'), 45.333);
});

test('independent reading is never taken for a copy', () => {
  // The same papers and pages on both, whole seconds and short looks the same by chance.
  const a = computer('aaaaaaaa', 1, {'u-P': row({0: 60, 1: 30, 2: 1.234}), 'u-Q': row({0: 45, 1: 15.5})});
  const b = computer('bbbbbbbb', 2, {'u-P': row({0: 60, 1: 30, 2: 1.234}), 'u-Q': row({0: 45, 1: 15.501})});
  for (const see of meet(a, b)) { assert.equal(see('u-P'), 182.468); assert.equal(see('u-Q'), 121.001); }
});

test('a paper another one took the place of is shown there, and the two are reckoned together', () => {
  const home = ref => ref === 'u-PRE' ? 'u-PUB' : ref;
  const pre = row({0: 40.123, 1: 20.321}), pub = row({0: 10.111}, {file: 'PDF2'});
  const a = computer('aaaaaaaa', 1, {'u-PRE': pre, 'u-PUB': pub, 'u-Q': row({0: 7.777, 1: 8.888})});
  // The second is a copy in which the preprint was merged: its time stands under the published paper.
  const b = computer('bbbbbbbb', 2, {'u-PRE': RM.makeRows({'u-PRE': {s: 0}})['u-PRE'], 'u-PUB': RM.addRows({x: pre}, {x: pub}).x, 'u-Q': a.own['u-Q']});
  RM.settle(b, b.own, [publish(a)], home);
  const heads = [publish(a), publish(b)];
  assert.equal(shown(a, heads, home)('u-PUB'), 70.555, 'the first has both, one under each name');
  assert.equal(shown(b, heads, home)('u-PUB'), 70.555);
  b.own['u-PUB'] = RM.addRows({x: b.own['u-PUB']}, {x: row({5: 3})}).x;
  for (const c of [a, b]) assert.equal(shown(c, [publish(a), publish(b)], home)('u-PUB'), 73.555);
});

test('of two papers that are one on this computer, each is right by itself for the others, where they still are two', () => {
  // The preprint's time is another computer's; the published paper was read here only.
  const home = ref => ref === 'u-PRE' ? 'u-PUB' : ref, pre = row({0: 40.5}), pub = row({3: 6.25}, {file: 'PDF2'});
  const a = computer('aaaaaaaa', 1, {'u-PRE': pre}), b = computer('bbbbbbbb', 2, {'u-PRE': pre, 'u-PUB': pub}), left = RM.contribution(b.own, {aaaaaaaa: {'u-PUB': pre}}, home);
  assert.deepEqual(Object.entries(left).map(([ref, {s, f}]) => [ref, s, f.PDF2.p]), [['u-PUB', 6.25, {3: 6.25}]]);
  // Without its pages (the PDF is gone) the preprint gives the seconds that no page was counted for.
  assert.deepEqual(RM.contribution({'u-PRE': row({}, {loose: 40.5}), 'u-PUB': pub}, {aaaaaaaa: {'u-PUB': pre}}, home), left);
  // And what neither has as pages or loose seconds comes off all the same.
  assert.equal(RM.contribution({'u-PRE': row({1: 30}), 'u-PUB': pub}, {aaaaaaaa: {'u-PUB': row({}, {loose: 33})}}, home)['u-PRE'].s, 3.25);
});

test('what the store lets go of with a deleted paper stays counted for the others', () => {
  const a = computer('aaaaaaaa', 1, {'u-P': row({0: 30})}), b = computer('bbbbbbbb', 2, {'u-P': row({0: 12})});
  meet(a, b);
  b.kept = {'u-P': b.own['u-P']};b.own = {};
  assert.equal(shown(a, [publish(a), publish(b)])('u-P'), 42);
  // The paper comes back to the second and is read there again.
  b.own = {'u-P': row({1: 5})};
  for (const see of meet(a, b)) assert.equal(see('u-P'), 47);
});

test('a store that was copied with its marks counts once what was in it then, and all of what came after', () => {
  const a = computer('aaaaaaaa', 1, {'u-P': row({0: 100.5, 1: 50}), 'u-Q': row({0: 9}), 'u-S': row({2: 6.5})}, ['start001']);
  const then = structuredClone(a.own), sent = publish(a);
  // Both read on, on the same page too.
  a.own = {...a.own, 'u-P': row({0: 130.5, 1: 50})};
  const b = computer('bbbbbbbb', 2, {...then, 'u-P': row({0: 110.5, 1: 50}), 'u-R': row({0: 4})}, ['start001', 'start002']);
  // The first had not sent its reading of one paper when it was copied: until it does, the second sends it.
  delete sent.rows['u-S'];
  const past = starts => starts.includes('start001') ? structuredClone(then) : null;
  RM.settle(b, b.own, [sent], undefined, past);
  assert.deepEqual(Object.entries(publish(b, [sent]).rows).map(([ref, {s}]) => [ref, s]), [['u-P', 10], ['u-S', 6.5], ['u-R', 4]]);
  assert.equal(shown(b, [sent, publish(b, [sent])])('u-S'), 6.5);
  RM.settle(b, b.own, [publish(a)], undefined, past);
  assert.deepEqual(Object.keys(publish(b, published(a)).rows), ['u-P', 'u-R']);
  for (const see of meet(a, b)) { assert.equal(see('u-P'), 190.5); assert.equal(see('u-Q'), 9); assert.equal(see('u-R'), 4); assert.equal(see('u-S'), 6.5); }
  // A third sees from the marks that the two were one before the second has looked.
  const fresh = {...computer('bbbbbbbb', 2, b.own, ['start001', 'start002'])}, c = computer('cccccccc', 3, {});
  assert.equal(shown(c, [publish(a), publish(fresh)])('u-Q'), 9);
});

test('a file from before the two went ways of their own makes nothing count twice once the later one is there', () => {
  // The folder was copied after a second start, with much read in between. What the other computer has under its name is first seen as it was the day before.
  const day = {'u-P': row({0: 10.5})}, then = {'u-P': row({0: 1010.5})}, past = starts => structuredClone(starts.includes('start002') ? then : day);
  const before = publish(computer('aaaaaaaa', 1, day, ['start001'])), a = computer('aaaaaaaa', 1, {'u-P': row({0: 1010.5, 1: 4})}, ['start001', 'start002', 'start00a']);
  const b = computer('bbbbbbbb', 2, {'u-P': row({0: 1010.5, 2: 8})}, ['start001', 'start002', 'start00b']), fresh = computer('cccccccc', 3, {});
  RM.settle(b, b.own, [before], undefined, past);
  assert.deepEqual(b.claims.aaaaaaaa, day); assert.equal(b.compared.aaaaaaaa, 'start001');
  // Somebody who reads the two before the second has looked again sees from the marks that they have more in common.
  assert.equal(shown(fresh, [publish(a), publish(b, [before])])('u-P'), 1022.5);
  for (let i = 0; i < 2; i++) { RM.settle(b, b.own, published(a), undefined, past); assert.deepEqual(b.claims.aaaaaaaa, then); }
  assert.equal(publish(b, published(a)).rows['u-P'].s, 8);
  for (const c of [a, b, fresh]) assert.equal(shown(c, published(a, b))('u-P'), 1022.5);
});

test('of two copies of one store neither counts what is under neither\'s first name twice', () => {
  // The folder of `x` was copied to `a`, and some days later to `b`; what it read in between never reached the server.
  const x = publish(computer('xxxxxxxx', 1, {'u-P': row({0: 20})}, ['start001', 'start00x']));
  const first = {'u-P': row({0: 20})}, later = {'u-P': row({0: 20, 1: 30})};
  const a = computer('aaaaaaaa', 2, {'u-P': row({0: 20, 1: 30, 2: 5})}, ['start001', 'start002', 'start00a']), b = computer('bbbbbbbb', 3, {'u-P': row({0: 20, 1: 37})}, ['start001', 'start002', 'start00b']);
  const past = starts => structuredClone(starts.includes('start002') ? later : first);
  for (let i = 0; i < 3; i++) for (const [c, other] of [[a, b], [b, a]]) {
    const heads = [x, publish(other, [x])];
    RM.settle(c, c.own, heads, undefined, past);
  }
  const heads = [x, publish(a, [x]), publish(b, [x, publish(a, [x])])];
  for (const c of [a, b, computer('cccccccc', 4, {})]) assert.equal(shown(c, heads)('u-P'), 62);
});

test('a history that was copied counts once when its PDF is gone from one of the two, and what was read since is no part of it', () => {
  // The folder of `a` was copied to `b`; then each read on. On one of them the PDF was put in the bin: its pages are gone, the seconds are not.
  const then = {'u-P': row({0: 40.5, 1: 20})}, gone = (rows, more) => RM.makeRows({'u-P': {s: rows['u-P'].s + more, l: at(5)}});
  const past = one => starts => starts.includes('start001') ? structuredClone(one) : null;
  for (const [own, other, claim] of [[gone(then, 12), {'u-P': row({0: 47.5, 1: 20})}, gone(then, 0)], [{'u-P': row({0: 52.5, 1: 20})}, gone(then, 7), then]]) {
    const a = computer('aaaaaaaa', 1, other, ['start001', 'start00a']), b = computer('bbbbbbbb', 2, own, ['start001', 'start00b']);
    RM.settle(b, b.own, published(a), undefined, past(claim));
    for (const c of [a, b, computer('cccccccc', 3, {})]) assert.equal(shown(c, published(a, b))('u-P'), 79.5);
    // Before the second has looked, whoever reads the two has to do without what it knows.
    const fresh = computer('bbbbbbbb', 2, own, ['start001', 'start00b']);
    assert.ok(shown(computer('cccccccc', 3, {}), [publish(a), publish(fresh)])('u-P') >= 72.5);
    assert.ok(shown(computer('cccccccc', 3, {}), [publish(a), publish(fresh)])('u-P') <= 79.5);
  }
});

test('of a history that two others have in parts, what the first of them has is taken off the second\'s part only as far as it is in that', () => {
  // `c` was one store with `b`, and for some days longer with `a`, which has not sent one page of it; `b` has.
  const c = computer('cccccccc', 3, {'u-P': row({0: 30.5, 1: 21, 2: 8, 3: 6})}), heads = [{...computer('aaaaaaaa', 1), rows: {'u-P': row({0: 30.5, 1: 21})}}, {...computer('bbbbbbbb', 2), rows: {'u-P': row({2: 8})}}];
  c.claims = {aaaaaaaa: {'u-P': row({0: 30.5, 1: 21, 2: 8})}, bbbbbbbb: {'u-P': row({0: 30.5, 2: 8})}};
  const taken = RM.taken(c, heads); assert.deepEqual([taken.aaaaaaaa['u-P'].s, taken.bbbbbbbb['u-P'].s], [51.5, 8]);
  assert.deepEqual(RM.contribution(c.own, taken)['u-P'].f.PDF.p, {3: 6}); assert.equal(RM.contribution(c.own, taken)['u-P'].s, 6);
});

test('two copies that have not met lose nothing of the same page when one of them has met the store they came from', () => {
  // `b` and `c` are copies of `a`. `c` never heard of `b`: its name was not in the list at the time, and `c` does not run any more.
  const then = {'u-P': row({0: 50.5})}, past = starts => starts.includes('start001') ? structuredClone(then) : null;
  const a = computer('aaaaaaaa', 1, then, ['start001', 'start00a']), b = computer('bbbbbbbb', 2, {'u-P': row({0: 50.5, 3: 33.5})}, ['start001', 'start00b']), c = computer('cccccccc', 3, {'u-P': row({0: 50.5, 3: 41.25})}, ['start001', 'start00c']);
  RM.settle(b, b.own, published(a), undefined, past); RM.settle(c, c.own, published(a), undefined, past);
  for (const one of [a, b, computer('dddddddd', 4, {})]) assert.equal(shown(one, published(a, b, c))('u-P'), 125.25);
  // Neither has met anybody: their history is one, and counts once.
  const [x, y] = ['bbbbbbbb', 'cccccccc'].map((id, i) => computer(id, 2 + i, {'u-P': row({0: 50.5, [3 + i]: 10})}, ['start001', 'start00' + id[0]]));
  assert.equal(shown(computer('dddddddd', 4, {}), [publish(x), publish(y)])('u-P'), 70.5);
});

test('a head file that is cut off, of another computer or of a later version is none', () => {
  const good = {v: 1, id: 'aaaaaaaa', born: 5, starts: ['start001', '../x', 7], compared: {bbbbbbbb: 'start00b', '../x': 'start00b', cccccccc: 7, dddddddd: '../y'}, rows: {'u-P': {s: 3, f: {PDF: {p: {0: 3, x: 4, 1: -2, 2: 'a'}, n: 'z', i: 2}}}, '../../etc': {s: 9}, 'u-Q': 'no', 'u-N': {s: NaN}}, ai: {'u-PDF': 'tag', 'no good': 'x', 'u-Z': 7}};
  const head = RM.head(good, 'aaaaaaaa');
  assert.deepEqual(head.rows, {'u-P': {s: 3, f: {PDF: {p: {0: 3}, i: 2}}}, 'u-N': {s: 0}});
  assert.deepEqual(RM.head({...good, rows: {'u-P': {s: 9, k: 1, o: 4}, 'u-Q': {s: 9, k: 1, o: 'many'}, 'u-R': {s: 9, o: 4}}}, 'aaaaaaaa').rows, {'u-P': {s: 9, k: 1, o: 4}, 'u-Q': {s: 9, k: 1}, 'u-R': {s: 9}});
  assert.deepEqual(head.compared, {bbbbbbbb: 'start00b'});assert.deepEqual(head.starts, ['start001']);assert.deepEqual(head.ai, {'u-PDF': 'tag'});
  assert.equal(head.n, 0);assert.equal(RM.head({...good, n: 12}, 'aaaaaaaa').n, 12);assert.equal(RM.head({...good, n: 'many'}, 'aaaaaaaa').n, 0);
  for (const bad of [null, [], 'text', {...good, v: 2}, {...good, id: 'bbbbbbbb'}, {...good, born: 'now'}, {...good, starts: []}, {...good, starts: undefined}]) assert.equal(RM.head(bad, 'aaaaaaaa'), null);
});

test('the store\'s own figures become rows that name nothing of this computer', () => {
  const keys = {11: 'PDFKEY01', 12: 'PDFKEY02'};
  const items = {
    '1:AAAA1111': {seconds: 75.00049, lastRead: at(3), readingAttachmentID: 11, readingAttachments: {11: {pageTimes: {0: 50, 4: 25.0004}, totalPages: 9, lastPageIndex: 4, lastRead: at(3)}, 99: {pageTimes: {0: 1}}, 12: {pageTimes: {}, totalPages: 3}}},
    '1:BBBB2222': {metrics: {seconds: 20}, legacyReadingKey: 'BBBB2222'},
    '1:CCCC3333': {seconds: 8, metrics: {seconds: 30}, pageTimes: {2: 8}, totalPages: 5, readingAttachmentID: 12, lastRead: at(2)},
    '5:DDDD4444': {seconds: 6}, '9:EEEE5555': {seconds: 6}, '1:FFFF6666': 'damaged'
  };
  const refOf = identity => { const [library, key] = identity.split(':'); return {1: 'u-', 5: 'g77-'}[library] ? ({1: 'u-', 5: 'g77-'}[library]) + key : null; };
  const rows = RM.ownRows(items, {refOf, fileKey: id => keys[id] || null, older: identity => identity === '1:DDDD' ? 1 : 0});
  assert.deepEqual(rows, {
    'u-AAAA1111': {s: 75, l: at(3), f: {PDFKEY01: {p: {0: 50, 4: 25}, n: 9, i: 4, l: at(3)}}},
    'u-BBBB2222': {s: 20, k: 1},
    'u-CCCC3333': {s: 8, l: at(2), f: {PDFKEY02: {p: {2: 8}, n: 5, l: at(2)}}},
    'g77-DDDD4444': {s: 6}
  });
});

test('what was read of one PDF under two numbers is one row, and a name every object has is no key', () => {
  const items = {'1:AAAA': {seconds: 9, readingAttachments: {5: {pageTimes: {0: 2, 1: 3}, totalPages: 8, lastPageIndex: 1, lastRead: '2030-01-01T00:00:00.000Z'}, 6: {pageTimes: {1: 4}, totalPages: 9, lastPageIndex: 7, lastRead: '2030-01-02T00:00:00.000Z', key: 'FIRST001'}}}};
  const rows = fileKey => RM.ownRows(items, {refOf: identity => 'u-' + identity.slice(2), fileKey});
  assert.deepEqual(rows((id, bucket) => bucket.key || 'FIRST001')['u-AAAA'].f, {FIRST001: {p: {0: 2, 1: 7}, n: 9, i: 7, l: '2030-01-02T00:00:00.000Z'}}, 'with the page last on, and when');
  const file = {p: {0: 5}, n: 3}, names = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', 'CONSTRUCTOR', 'ABCD2345'];
  assert.deepEqual(Object.keys(RM.makeRows({'u-AAAA': {s: 5, f: Object.fromEntries(names.map(name => [name, file]))}})['u-AAAA'].f), ['CONSTRUCTOR', 'ABCD2345']);
  assert.ok(!RM.COMPUTER.test('constructor') && RM.COMPUTER.test('constructors'));
});

test('what another plugin\'s own file has of a paper counts with it, and goes with its reading to the paper that replaced it', () => {
  const older = identity => ({'1:OLDER001': 100, '1:MOVED001': 60})[identity] || 0, rows = items => RM.ownRows(items, {refOf: identity => 'u-' + identity.slice(2), fileKey: () => null, older});
  assert.deepEqual(rows({'1:OLDER001': {}, '1:PAPER001': {}}), {'u-OLDER001': {s: 100, k: 1, o: 100}, 'u-PAPER001': {s: 0}});
  assert.deepEqual(rows({'1:OLDER001': {seconds: 130}, '1:MOVED001': {seconds: 0}}), {'u-OLDER001': {s: 130, k: 1, o: 100}, 'u-MOVED001': {s: 0, k: 1, o: 60}});
  assert.deepEqual(rows({'1:OLDER001': {seconds: 130, legacyReadingKey: 'OLDER001'}}), {'u-OLDER001': {s: 130, k: 1}}, 'from the notes as well: how much is not known');
});

/* ---- AI records: the rules by themselves ---- */
// A computer with one PDF: what its reader holds, its file on the server and the others' it has read. (`by`: its start of Zotero.)
const reader = (me, data = {}, pdf = {size: 1000, x: '5'}) => ({me, pdf, data: {v: 1, ...data}, file: null});
const REF = 'u-PDFKEY01';
const fetched = c => c.file && RM.readPaper(JSON.parse(JSON.stringify(c.file)), c.me, REF);
// The paper is opened (or is open): what the files say goes into it.
function look(c, all, {now = c.now || 1e6, hold} = {}) {
  const others = all.filter(other => other !== c).map(fetched).filter(Boolean), own = fetched(c);
  return RM.takeIn(c.data, own ? [...others, own] : others, {me: c.me, by: c.by, now, ...c.pdf, hold});
}
// What is in the reader goes up. True when the file changed.
function send(c, all, now = c.now || 1e6) {
  RM.stamp(c.data, {me: c.me, by: c.by, now});
  const file = RM.paper(RM.publish(c.data, {mine: fetched(c), others: all.filter(other => other !== c).map(fetched).filter(Boolean), ...c.pdf}), c.me, REF);
  if (c.file && c.file.t === file.t) return false;
  c.file = JSON.parse(JSON.stringify(file));
  return true;
}
// Each in turn opens the paper and sends, until nothing changes any more.
function meetings(...all) {
  for (let i = 0; i < 12; i++) {
    let moved = false;
    for (const c of all) { c.now = (c.now || 1e6) + 1; moved = look(c, all).changed || moved; moved = send(c, all) || moved; }
    if (!moved) return i;
  }
  assert.fail('the files never come to rest');
}
const question = (at, text, answer = 'A: ' + text, more = {}) => [{role: 'user', content: text, at, ...more}, {role: 'assistant', content: answer, at: at + 1, ...more}];
const asked = c => c.data.chat.filter(m => m.role === 'user').map(m => m.content);
// What a reader holds, without the record of its versions and what is this computer's own.
const holds = c => RM.canonical([...RM.elements(c.data).all].map(([id, {c: value}]) => [id, value]).filter(([id]) => !id.startsWith('chat:')).sort((a, b) => a[0] < b[0] ? -1 : 1)) + RM.canonical(c.data.chat || []);

test('two computers used in turn have one conversation, one summary and one set of translations', () => {
  const a = reader('aaaaaaaa', {chat: [...question(100, 'one')], summary: {S: {text: 'sum', at: 50}}, tr: {'ai|ko|1': 'ㄱ'}}), b = reader('bbbbbbbb');
  meetings(a, b);
  assert.deepEqual(asked(b), ['one']);assert.equal(b.data.summary.S.text, 'sum');assert.equal(b.data.tr['ai|ko|1'], 'ㄱ');
  b.data.chat.push(...question(200, 'two'));b.data.tr['ai|ko|2'] = 'ㄴ';
  meetings(a, b);
  a.data.chat.push(...question(300, 'three'));
  meetings(a, b);
  for (const c of [a, b]) assert.deepEqual(asked(c), ['one', 'two', 'three']);
  assert.equal(holds(a), holds(b));
  // Each thing is in one file only.
  const names = [a, b].flatMap(c => Object.keys(c.file.e));
  assert.equal(new Set(names).size, names.length);
  assert.equal(meetings(a, b), 0, 'nothing is sent again when nothing changed');
});

test('what both make at the same time is all there, once', () => {
  const a = reader('aaaaaaaa', {chat: question(100, 'from a'), ex: [{id: 'x1', kind: 'explain', thread: [{role: 'assistant', content: 'X1'}], at: 90}], pins: ['ref:1'], summary: {S: {text: 'by a', at: 120}}});
  const b = reader('bbbbbbbb', {chat: question(99, 'from b'), ex: [{id: 'x2', kind: 'explain', thread: [{role: 'assistant', content: 'X2'}], at: 95}], pins: ['ref:2', 'ref:1'], summary: {S: {text: 'by b', at: 121}}});
  send(a, [a, b]);send(b, [a, b]);
  meetings(a, b);
  for (const c of [a, b]) {
    assert.deepEqual(asked(c), ['from b', 'from a']);assert.deepEqual(c.data.ex.map(r => r.id), ['x2', 'x1']);
    assert.deepEqual([...c.data.pins].sort(), ['ref:1', 'ref:2']);assert.equal(c.data.summary.S.text, 'by b', 'of two summaries of one kind the later stands');
  }
});

test('an exchange or the whole conversation deleted on one computer goes from the other, but not what was asked there since', () => {
  const a = reader('aaaaaaaa', {chat: [...question(100, 'one'), ...question(200, 'two'), ...question(300, 'three')]}), b = reader('bbbbbbbb');
  meetings(a, b);
  a.data.chat.splice(2, 2);
  meetings(b, a);
  for (const c of [a, b]) assert.deepEqual(asked(c), ['one', 'three']);
  // The second asks something while the first clears the conversation.
  b.data.chat.push(...question(400, 'four'));
  a.data.chat.length = 0;
  send(a, [a, b]);send(b, [a, b]);
  meetings(a, b);
  for (const c of [a, b]) assert.deepEqual(asked(c), ['four']);
  assert.ok(!JSON.stringify([a.file, b.file]).includes('three'), 'its words leave the server too');
  // Brought back where it was deleted (되돌리기), it is back everywhere.
  const gone = b.data.chat.splice(0, 2);
  meetings(b, a);assert.deepEqual(asked(a), []);
  b.data.chat.push(...gone);b.now = 2e6;
  meetings(b, a);
  for (const c of [a, b]) assert.deepEqual(asked(c), ['four']);
});

test('with an answer that broke off goes only itself: what it was to take the place of stands again, and can come back after it was deleted', () => {
  const half = (at, text, old) => [{role: 'user', content: text, at}, {role: 'assistant', content: 'half an ans', at: at + 1, incomplete: 'closed', replaced: old}];
  // Put right on the first, where the new answer breaks off and the old one can be brought back; the second shows both.
  const start = () => {
    const a = reader('aaaaaaaa', {chat: [...question(100, 'old'), ...question(300, 'after')]}), b = reader('bbbbbbbb');
    meetings(a, b); a.data.chat.splice(0, 2, ...half(900, 'better', a.data.chat.slice(0, 2))); meetings(a, b);
    assert.deepEqual(asked(a), ['better', 'after']); assert.deepEqual(asked(b), ['old', 'better', 'after']);
    return [a, b];
  };
  const at = (c, text) => c.data.chat.findIndex(m => m.content === text);
  for (const [what, act, end] of [
    ['the broken one is deleted', (a, b) => b.data.chat.splice(at(b, 'better'), 2), ['old', 'after']],
    ['it is asked again', (a, b) => b.data.chat.splice(at(b, 'better'), 2, ...question(1200, 'better')), ['old', 'better', 'after']],
    ['both are', (a, b) => b.data.chat.splice(0, 4), ['after']],
    ['the old one is, and is brought back', (a, b) => { b.data.chat.splice(0, 2); meetings(b, a); assert.deepEqual(asked(a), ['better', 'after']); a.data.chat.splice(0, 2, ...a.data.chat[1].replaced); }, ['old', 'after']],
    ['the new one is finished', a => { a.data.chat.splice(0, 2, ...question(1300, 'better still')); }, ['better still', 'after']]
  ]) { const [a, b] = start(); act(a, b); meetings(b, a); for (const c of [a, b]) assert.deepEqual(asked(c), end, what); }
});

test('what was taken off before anybody heard of it is not in the way of the same thing made later', () => {
  const a = reader('aaaaaaaa', {chat: [], pins: []}), b = reader('bbbbbbbb', {chat: [], pins: []});
  meetings(a, b);
  // A pin has no time of its own, and an explanation put into the conversation keeps the time it was asked at.
  const put = c => { c.data.pins = ['ref:1']; c.data.chat.push(...question(5000, 'an explanation')); c.now += 10; RM.stamp(c.data, {me: c.me, now: c.now}); };
  put(a); a.data.pins = []; a.data.chat.length = 0; meetings(a, b);
  put(b); meetings(b, a);
  for (const c of [a, b]) { assert.deepEqual(c.data.pins, ['ref:1']); assert.deepEqual(asked(c), ['an explanation']); }
});

test('a change made elsewhere is stronger than the deletion of what was there before it', () => {
  const ex = {id: 'x1', kind: 'explain', thread: [{role: 'assistant', content: 'X'}], at: 90};
  const a = reader('aaaaaaaa', {ex: [ex]}), b = reader('bbbbbbbb');
  meetings(a, b);
  a.data.ex = [];
  b.data.ex = [{...ex, thread: [...ex.thread, {role: 'user', content: 'and?'}, {role: 'assistant', content: 'Y'}], at: 2e6}];b.now = 2e6;
  meetings(a, b);
  for (const c of [a, b]) assert.equal(c.data.ex[0].thread.length, 3);
});

test('a note written on both computers keeps the words of both, and the two settle on one text', () => {
  const a = reader('aaaaaaaa', {note: {text: 'first line\nlast line', at: 100}}), b = reader('bbbbbbbb');
  meetings(a, b);
  assert.equal(b.data.note.text, 'first line\nlast line');
  a.data.note = {...a.data.note, text: 'first line\nfrom a\nlast line', at: 2e6};a.now = 2e6;
  b.data.note = {...b.data.note, text: 'first line\nfrom b\nlast line', at: 2e6 + 50};b.now = 2e6 + 50;
  send(a, [a, b]);send(b, [a, b]);
  meetings(a, b);
  for (const c of [a, b]) assert.equal(c.data.note.text, 'first line\nfrom a\nfrom b\nlast line');
  // One goes on, and takes a line out: no line comes back.
  b.data.note = {...b.data.note, text: 'first line\nfrom b\nlast line\nmore', at: 3e6};b.now = 3e6;
  meetings(a, b);
  for (const c of [a, b]) assert.equal(c.data.note.text, 'first line\nfrom b\nlast line\nmore');
  // Rubbed out on one computer, it is empty on the other.
  a.data.note = {...a.data.note, text: '', at: 4e6};a.now = 4e6;
  meetings(a, b);
  assert.equal(b.data.note.text, '');
});

test('a note of three computers loses no words, also when the later one knew of a third only', () => {
  const a = reader('aaaaaaaa', {note: {text: 'base', at: 10}}), b = reader('bbbbbbbb'), c = reader('cccccccc');
  meetings(a, b, c);
  const write = (who, line, now) => { who.now = now;who.data.note = {...who.data.note, text: who.data.note.text + '\n' + line, at: now}; };
  write(a, 'A', 2e6);
  write(c, 'C', 2e6 + 10);send(c, [c]);
  // The second has read the third's and goes on from there; the first has not been heard of yet.
  look(b, [b, c]);write(b, 'B', 2e6 + 20);send(b, [b, c]);
  send(a, [a]);
  meetings(a, b, c);
  for (const who of [a, b, c]) assert.deepEqual(who.data.note.text.split('\n').sort(), ['A', 'B', 'C', 'base']);
});

test('a summary put right by hand is not replaced by one the other computer made without knowing of it', () => {
  const a = reader('aaaaaaaa', {summary: {S: {text: 'by hand', at: 100, editedAt: 150}}, brief: {tldr: {Korean: {text: 'mine', at: 10, editedAt: 20}}}});
  const b = reader('bbbbbbbb', {summary: {S: {text: 'made later', at: 500}}, brief: {tldr: {Korean: {text: 'new', at: 400}}}});
  send(b, [a, b]);send(a, [a, b]);
  meetings(a, b);
  for (const c of [a, b]) { assert.equal(c.data.summary.S.text, 'by hand');assert.equal(c.data.brief.tldr.Korean.text, 'mine'); }
  // Made again on purpose, where the edited one was seen: that one stands.
  b.data.summary.S = {text: 'made anew', at: 2e6};b.now = 2e6;
  meetings(a, b);
  for (const c of [a, b]) assert.equal(c.data.summary.S.text, 'made anew');
});

test('put right by hand on both, a summary has the lines of both, and a note all its words however long it gets', () => {
  const a = reader('aaaaaaaa', {summary: {S: {text: 'first\nlast', at: 100}}, brief: {keys: {Korean: {text: 'M7: a variant', at: 100}}}, note: {text: Array.from({length: 700}, (_, i) => 'A' + i + ' ' + 'x'.repeat(50)).join('\n'), at: 5}});
  const b = reader('bbbbbbbb', {note: {text: Array.from({length: 700}, (_, i) => 'B' + i + ' ' + 'y'.repeat(50)).join('\n'), at: 6}});
  meetings(a, b);
  for (const c of [a, b]) for (const line of ['A0', 'A699', 'B0', 'B699']) assert.ok(c.data.note.text.split('\n').some(text => text.startsWith(line + ' ')), line);
  for (const [c, summary, keys, now] of [[a, 'first\nby a\nlast', 'M7: the variant', 2e6], [b, 'first\nlast\nby b', 'M7: a variant\nPCR: a reaction', 2e6 + 9]]) {
    c.data.summary.S = {text: summary, at: 100, editedAt: now}; c.data.brief.keys.Korean = {text: keys, at: 100, editedAt: now}; RM.stamp(c.data, {me: c.me, now});
  }
  a.now = b.now = 3e6; meetings(a, b);
  for (const c of [a, b]) { assert.equal(c.data.summary.S.text, 'first\nby a\nlast\nby b'); assert.equal(c.data.brief.keys.Korean.text, 'M7: the variant\nM7: a variant\nPCR: a reaction'); }
});

test('two that go by one name for a while, out of one data folder, do not take each other\'s words for their own', () => {
  const a = reader('aaaaaaaa', {note: {text: 'before', at: 10}}); a.by = 'start001'; meetings(a);
  const b = {...structuredClone(a), by: 'start003'}; a.by = 'start002';
  const write = (c, line, now) => { c.now = now; c.data.note = {...c.data.note, text: 'before\n' + line, at: now}; RM.stamp(c.data, {me: c.me, by: c.by, now}); };
  write(a, 'by a', 2e6); write(b, 'by b', 2e6 + 5);
  // The second has a name of its own from here on.
  b.me = 'bbbbbbbb'; b.file = null; send(a, [a, b]); send(b, [a, b]); meetings(a, b);
  for (const c of [a, b]) assert.equal(c.data.note.text, 'before\nby a\nby b');
  // However many starts of Zotero have gone into a text, it does not carry all of them along.
  for (let i = 0; i < RM.MOST.seen + 50; i++) { a.by = 'start' + (1000 + i); write(a, 'by a ' + i, 3e6 + i); }
  assert.equal(Object.keys(a.data.sync.e.note.b).length, RM.MOST.seen); assert.ok(a.data.sync.e.note.b['start' + (1049 + RM.MOST.seen)]);
});

test('a note written on for months on one computer does not get back what was rubbed out since, from one where the paper was opened long ago', () => {
  const a = reader('aaaaaaaa', {note: {text: 'kept\nfor now', at: 10}}), b = reader('bbbbbbbb'); a.by = 'start000'; meetings(a, b);
  const write = (c, text, now) => { c.now = now; c.data.note = {...c.data.note, text, at: now}; RM.stamp(c.data, {me: c.me, by: c.by, now}); };
  b.by = 'other000'; write(b, 'kept\nfor now\nfrom b', 2e6); meetings(b, a);
  for (let i = 0; i < 90; i++) { a.by = 'start' + String(i + 1).padStart(3, '0'); write(a, 'kept\nday ' + i, 3e6 + i); }
  meetings(a, b);
  for (const c of [a, b]) assert.equal(c.data.note.text, 'kept\nday 89');
});

test('of two quizzes made without knowing of each other the one made last stands, whatever was answered in the other since, and one quiz has the answers of both', () => {
  const quiz = (at, words, picked = []) => ({at, questions: ['one', 'two', 'three'].map(n => ({q: words + ' ' + n, choices: ['yes', 'no'], answer: 0})), picked}), told = c => [c.data.quiz.questions[0].q, c.data.quiz.picked];
  const a = reader('aaaaaaaa', {quiz: quiz(100, 'first')}), b = reader('bbbbbbbb'), c = reader('cccccccc'); meetings(a, b, c);
  a.now = 2e6; a.data.quiz = quiz(2e6, 'second', [0]); send(a, [a]);
  b.now = 3e6; b.data.quiz.picked[0] = 1; send(b, [b]); look(c, [b, c]); assert.deepEqual(told(c), ['first one', [1]]);
  meetings(c, b, a);
  for (const one of [a, b, c]) assert.deepEqual(told(one), ['second one', [0]]);
  assert.equal([a, b, c].filter(one => one.file.e.quiz).length, 1);
  // Answered on two at once; a question with an answer on both has the later one.
  a.now = 4e6; a.data.quiz.picked = [0, 0]; send(a, [a]); b.now = 4e6 + 5; b.data.quiz.picked = [0, 1, 1]; c.now = 4e6 + 9; c.data.quiz.picked[2] = 0; for (const one of [b, c]) send(one, [one]);
  meetings(a, b, c);
  for (const one of [a, b, c]) assert.deepEqual(told(one), ['second one', [0, 1, 0]]);
  // Begun again where all of it was known, it is begun again everywhere.
  b.now = 5e6; b.data.quiz.picked = []; meetings(b, a, c);
  for (const one of [a, b, c]) assert.deepEqual(told(one), ['second one', []]);
});

test('a question answered before the ones ahead of it is no other answer once it was saved and read again', () => {
  const picked = []; picked[2] = 1;
  const a = reader('aaaaaaaa', {quiz: {at: 100, questions: [{q: 'one'}, {q: 'two'}, {q: 'three'}], picked}}), b = reader('bbbbbbbb'); meetings(a, b);
  const was = JSON.stringify(a.data.sync); a.data = JSON.parse(JSON.stringify(a.data)); a.now = 5e6;
  assert.equal(look(a, [a, b]).changed, false); assert.equal(JSON.stringify(a.data.sync), was); assert.equal(send(a, [a, b]), false);
  assert.deepEqual(b.data.quiz.picked, [null, null, 1]);
});

test('an explanation gone on with on both computers stays as two', () => {
  const first = {role: 'assistant', content: 'X'};
  const a = reader('aaaaaaaa', {ex: [{id: 'x1', kind: 'explain', thread: [first], at: 90}]}), b = reader('bbbbbbbb');
  meetings(a, b);
  const go = (c, words, now) => { c.now = now;c.data.ex = [{...c.data.ex[0], thread: [first, {role: 'user', content: words}, {role: 'assistant', content: 're ' + words}], at: now}]; };
  go(a, 'why', 2e6);go(b, 'how', 2e6 + 5);
  send(a, [a, b]);send(b, [a, b]);
  meetings(a, b);
  for (const c of [a, b]) { assert.deepEqual(c.data.ex.map(r => r.thread[1].content), ['how', 'why']);assert.equal(c.data.ex[0].id, 'x1'); }
  // The one beside is deleted like any other.
  a.data.ex.pop();meetings(a, b);
  for (const c of [a, b]) assert.deepEqual(c.data.ex.map(r => r.id), ['x1']);
});

test('what was made from another PDF file stays where it was made; the reader\'s own goes everywhere', () => {
  const a = reader('aaaaaaaa', {summary: {S: {text: 'old file', at: 5}}, chat: [...question(10, 'paper'), ...question(20, 'general', 'g', {mode: 'general'})], tr: {k: 'v'}, cite: {'ref:1': {work: {title: 'W'}, why: {text: 'because', at: 7}}},
    pins: ['ref:3'], note: {text: 'mine', at: 9}, hl: {keys: {HLKEY001: {cat: 'result', comment: 'c', at: 8}}, last: {at: 8, made: 1}}, quiz: {questions: [{q: 1}], picked: [], at: 6}});
  const b = reader('bbbbbbbb', {}, {size: 2000, x: '5'}), c = reader('cccccccc', {}, {size: 1000, x: '6'});
  meetings(a, b, c);
  assert.deepEqual(asked(b), ['general']);assert.deepEqual([b.data.summary, b.data.tr, b.data.cite, b.data.quiz], [undefined, undefined, undefined, undefined]);
  assert.deepEqual([b.data.note.text, b.data.pins, Object.keys(b.data.hl.keys), b.data.hl.last.made], ['mine', ['ref:3'], ['HLKEY001'], 1]);
  // The same PDF read by another version of the plugin: only the names of its references may be others.
  assert.deepEqual(asked(c), ['paper', 'general']);assert.equal(c.data.summary.S.text, 'old file');assert.equal(c.data.cite, undefined);
  // The second gets the first one's PDF.
  b.pdf = {...a.pdf};meetings(a, b, c);
  assert.deepEqual(asked(b), ['paper', 'general']);assert.equal(b.data.cite['ref:1'].why.text, 'because');assert.equal(b.data.cite['ref:1'].work, undefined, 'what Crossref says is fetched where it is wanted');
});

test('a PDF replaced on one computer starts its own over and deletes nothing elsewhere', () => {
  const a = reader('aaaaaaaa', {summary: {S: {text: 's', at: 5}}, chat: question(10, 'paper')}), b = reader('bbbbbbbb');
  meetings(a, b);
  // As the reader does when it opens the paper again (fitWork), and what goes is forgotten.
  Object.assign(a.data, {summary: {}, chat: []});RM.forget(a.data);a.pdf = {size: 1234, x: '5'};
  meetings(a, b);
  assert.deepEqual(asked(a), []);assert.deepEqual(asked(b), ['paper']);assert.equal(b.data.summary.S.text, 's');
  assert.ok(!JSON.stringify(a.file).includes('paper'), 'it is not sent as if it were of the new PDF');
  // Only the day of the file is another: what there is comes back.
  Object.assign(b.data, {summary: {}, chat: []});RM.forget(b.data);
  meetings(a, b);
  assert.deepEqual(asked(b), ['paper']);
});

test('a conversation at its limit drops the oldest on every computer and deletes nothing', () => {
  const many = (from, count) => Array.from({length: count}, (_, i) => question(from + i * 10, 'q' + (from + i * 10))).flat();
  const a = reader('aaaaaaaa', {chat: many(1000, 90)}), b = reader('bbbbbbbb', {chat: many(1005, 90)});
  meetings(a, b);
  for (const c of [a, b]) { assert.equal(c.data.chat.length, 200);assert.equal(asked(c)[0], 'q1400'); }
  assert.equal(holds(a), holds(b));
  // As the reader trims it (trimChat) after one more.
  a.data.chat.push(...question(5000, 'new'));a.data.chat.splice(0, 2);
  RM.stamp(a.data, {me: a.me, now: 6000});
  assert.deepEqual(a.data.sync.d, {}, 'what there was no room for was not deleted');
  meetings(a, b);
  for (const c of [a, b]) { assert.equal(asked(c).at(-1), 'new');assert.equal(c.data.chat.length, 200); }
  // The oldest but one is deleted by the reader: that is a deletion.
  a.data.chat.splice(2, 2);meetings(a, b);
  assert.equal(Object.keys(a.data.sync.d).length, 1);assert.equal(b.data.chat.length, 198 + 2 * (b.data.chat.length > 198));
  // Cleared, it is empty: what there was no room for does not come back out of the other's file.
  a.data.chat.push(...question(6000, 'newer'), ...question(6010, 'newest'));a.data.chat.splice(0, 4);a.now = b.now = 7000;send(a, [a, b]);
  a.data.chat.length = 0;meetings(a, b);
  for (const c of [a, b]) assert.deepEqual(asked(c), []);
});

test('the oldest question of a full conversation, put right or deleted there, does not come back when there is room again', () => {
  const full = () => Array.from({length: RM.MOST.chat / 2}, (_, i) => question(1000 + i * 10, 'q' + i)).flat();
  const putRight = c => { c.data.chat.splice(0, 2, ...question(5000, 'q0, better')); };
  // Deleted, and another one asked before that is saved: the answer to it is still being written then.
  const deleted = c => {
    const next = question(5000, 'new'); next[1].streaming = true;
    c.data.chat.splice(0, 2); c.data.chat.push(...next); send(c, [c]); delete next[1].streaming;
  };
  for (const [act, first, last] of [[putRight, 'q0, better', 'q99'], [deleted, 'q1', 'new']]) {
    const a = reader('aaaaaaaa', {chat: full()}), b = reader('bbbbbbbb');
    meetings(a, b); a.now = b.now = 6000;
    // Room was made on the other computer before it hears of that.
    act(a); b.data.chat.splice(20, 20); meetings(a, b);
    for (const c of [a, b]) { assert.equal(asked(c)[0], first, act.name); assert.equal(asked(c).at(-1), last); assert.equal(c.data.chat.length, RM.MOST.chat - 20); }
  }
});

test('a conversation of questions with one answer or with several comes to rest at its limit, too, and has each of them once', () => {
  const asks = (from, count, answers) => Array.from({length: count}, (_, i) => [{role: 'user', content: 'q' + (from + i), at: from + i * 10}, ...Array.from({length: answers}, (_, n) => ({role: 'assistant', content: `a${from + i}.${n}`, at: from + i * 10 + n + 1}))]).flat();
  // A short one is the oldest, and would fit again where a longer one after it does not.
  const a = reader('aaaaaaaa', {chat: [...question(10, 'first'), ...asks(1000, 66, 2)]}), b = reader('bbbbbbbb');
  meetings(a, b);
  b.data.chat.push(...asks(9000, 1, 2)); b.data.chat.splice(0, b.data.chat.length - RM.MOST.chat); b.now = 1e7;
  meetings(a, b);
  for (const c of [a, b]) { assert.equal(asked(c)[0], 'q1001'); assert.equal(asked(c).at(-1), 'q9000'); assert.equal(c.data.chat.length, 198); }
  // The reader cuts by the message: of the oldest only its answers are left, until there is room for all of it again.
  a.data.chat.push(...asks(9100, 1, 2)); a.data.chat.splice(0, a.data.chat.length - RM.MOST.chat); assert.equal(a.data.chat[0].role, 'assistant');
  b.data.chat.splice(30, 60); a.now = b.now = 2e7;
  meetings(b, a);
  for (const c of [a, b]) for (const message of c.data.chat) assert.equal(c.data.chat.filter(({content}) => content === message.content).length, 1, message.content);
});

test('of more summaries than are kept the latest stay on every computer', () => {
  const made = (name, from, count) => Object.fromEntries(Array.from({length: count}, (_, i) => [name + i, {text: name + ' ' + i, at: from + i * 10}]));
  const a = reader('aaaaaaaa', {summary: made('a', 1000, 8)}), b = reader('bbbbbbbb', {summary: made('b', 1005, 18)}), c = reader('cccccccc');
  meetings(a, b, c);
  const latest = [...Array.from({length: 7}, (_, i) => 'a' + (i + 1)), ...Array.from({length: 18}, (_, i) => 'b' + i)].map(key => [key, (key[0] === 'a' ? 1000 : 1005) + key.slice(1) * 10]).sort((x, y) => y[1] - x[1]).slice(0, RM.MOST.summary).map(([key]) => key).sort();
  for (const one of [a, b, c]) assert.deepEqual(Object.keys(one.data.summary).sort(), latest);
  c.data.summary.new = {text: 'new', at: 5000}; delete c.data.summary[latest.find(key => key[0] === 'b')]; c.now = 6000; meetings(c, a, b);
  for (const one of [a, b, c]) { assert.ok(one.data.summary.new); assert.equal(Object.keys(one.data.summary).length, RM.MOST.summary); }
});

test('a translation that the reader let go for a new one leaves this computer\'s file, too', () => {
  const a = reader('aaaaaaaa', {tr: {}}), most = RM.MOST.tr;
  for (let n = 0; n < most + 300; n++) { a.data.tr['ai|ko|' + n] = 't' + n; if (n >= most) delete a.data.tr['ai|ko|' + (n - most)]; if (n % 400 === 399) send(a, [a]); }
  send(a, [a]);
  assert.deepEqual(Object.keys(a.file.e).sort(), Object.keys(a.data.tr).map(key => 'tr:' + key).sort());
  // One that was lost with the reader's file comes back.
  a.data = {v: 1}; look(a, [a]); assert.equal(Object.keys(a.data.tr).length, most);
});

test('a question put right keeps its place on the other computer', () => {
  const a = reader('aaaaaaaa', {chat: [...question(100, 'one'), ...question(200, 'two'), ...question(300, 'three')]}), b = reader('bbbbbbbb');
  meetings(a, b);
  a.data.chat.splice(2, 2, ...question(900, 'two, better'));
  meetings(a, b);
  assert.deepEqual(asked(b), ['one', 'two, better', 'three']);
  // And again, and one more behind it.
  b.data.chat.splice(2, 2, ...question(1000, 'two, best'));b.data.chat.push(...question(1100, 'four'));
  meetings(a, b);
  for (const c of [a, b]) assert.deepEqual(asked(c), ['one', 'two, best', 'three', 'four']);
});

test('an answer being written is left alone, and so are the objects an open reader holds on to', () => {
  const a = reader('aaaaaaaa', {chat: [...question(100, 'one'), ...question(200, 'two')]}), b = reader('bbbbbbbb');
  meetings(a, b);
  const chat = b.data.chat, first = chat[0], user = {role: 'user', content: 'now', at: 400}, answer = {role: 'assistant', content: 'half', at: 401, streaming: true, replaced: question(150, 'before')};
  chat.splice(2, 0, user, answer);
  a.data.chat.push(...question(300, 'three'));a.data.chat[1].followUps = ['more?'];
  send(a, [a, b]);
  const {drawn} = look(b, [a, b]);
  assert.deepEqual([...drawn], ['chat']);
  assert.equal(b.data.chat, chat);assert.equal(chat[0], first);assert.equal(chat[2], user);assert.equal(chat[3], answer);
  assert.deepEqual(asked(b), ['one', 'now', 'two', 'three']);assert.deepEqual(chat[1].followUps, ['more?']);
  send(b, [a, b]);assert.ok(!JSON.stringify(b.file).includes('half') && !JSON.stringify(b.file).includes('before'), 'nothing unfinished is sent');
  assert.deepEqual(b.data.sync.d, {}, 'and what waits to come back is not deleted');
  // Finished, it goes where it stands.
  delete answer.streaming;delete answer.replaced;answer.content = 'whole';
  meetings(a, b);assert.deepEqual(asked(a), ['one', 'now', 'two', 'three']);
  // What is being typed here waits for the next time.
  a.data.note = {text: 'from a', at: 500};b.data.note = {text: '', at: 0};send(a, [a, b]);
  assert.equal(look(b, [a, b], {hold: id => id === 'note'}).changed, false);assert.equal(b.data.note.text, '');
  const note = b.data.note;
  assert.deepEqual([...look(b, [a, b]).drawn], ['note']);assert.equal(b.data.note.text, 'from a');assert.equal(b.data.note, note, 'the note that is being put into Zotero, too');
});

test('a data folder that was copied has everything once, and a lost file comes back from the server', () => {
  const data = {chat: [...question(100, 'one'), ...question(900, 'put right'), ...question(300, 'three')], summary: {S: {text: 's', at: 5, editedAt: 8}}, note: {text: 'n', at: 7}, tr: {k: 'v'}, ex: [{id: 'x1', kind: 'explain', thread: [{role: 'assistant', content: 'X'}], at: 90}]};
  const a = reader('aaaaaaaa', structuredClone(data)), b = reader('bbbbbbbb', structuredClone(data));
  send(a, [a, b]);send(b, [a, b]);
  assert.deepEqual(b.file.e, {}, 'the second sends nothing the first has sent');
  meetings(a, b);
  for (const c of [a, b]) { assert.deepEqual(asked(c), ['one', 'put right', 'three']);assert.equal(c.data.ex.length, 1);assert.equal(c.data.note.text, 'n'); }
  a.data = {v: 1};
  assert.equal(look(a, [a]).changed, true);assert.equal(holds(a), holds(b));
  // The first computer is given up and its files are gone: the other sends what nobody has any more.
  a.file = null;send(b, [b]);
  assert.equal(Object.keys(b.file.e).length, 7);
});

test('a file of a PDF that is cut off, of another one or damaged in part gives only what is whole', () => {
  const good = JSON.parse(JSON.stringify(RM.paper({size: 5, x: '1', d: {'chat:5-abc': 7, '__proto__:x': 1, 'hl:AAAA1111': 'x'}, e: {
    'summary:S': {v: 3, c: {text: 'ok'}}, 'summary:T': {v: 3, c: {text: 4}}, 'summary:__proto__': {v: 3, c: {text: 'bad'}}, 'chat:1-a': {v: 1, c: question(1, 'q')}, 'chat:2-a': {v: 1, c: [{role: 'system', content: 'x'}]},
    'chat:3-a': {v: 1, c: []}, 'ex:x1': {v: 1, c: {id: 'other', thread: []}}, 'tr:k': {v: 'x', c: 'v'}, 'tr:l': {v: 1, c: 'v', o: 'no', b: {'../x': 4, aaaaaaaa: 2}}, 'new kind:1': {v: 1, c: 1}, quiz: {v: 1, c: {questions: 'none'}}}}, 'aaaaaaaa', REF)));
  const file = RM.readPaper(good, 'aaaaaaaa', REF);
  assert.deepEqual([...file.e.keys()].sort(), ['chat:1-a', 'summary:S', 'tr:l']);assert.deepEqual([...file.d], [['chat:5-abc', 7]]);assert.deepEqual(file.e.get('tr:l').b, {aaaaaaaa: 2});
  for (const bad of [null, [], {...good, v: 2}, {...good, id: 'bbbbbbbb'}, {...good, ref: 'u-OTHER'}, {...good, e: []}, {...good, d: null}, {...good, t: 5}]) assert.equal(RM.readPaper(bad, 'aaaaaaaa', REF), null);
});

test('whatever three computers do, and in whatever order their files come, they end with the same and lose nothing', () => {
  for (let seed = 1; seed <= 60; seed++) {
    let state = seed * 7919;
    const chance = n => { state = Math.imul(state ^ state >>> 15, 2246822519) + 0x6d2b79f5 | 0;return (state >>> 0) % n; };
    const all = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'].map(me => reader(me)), lines = new Set(), questions = new Set(), dropped = new Set();
    // What goes with an exchange that is deleted: one that waited to come back in its place does, too.
    const drop = messages => { for (const m of messages) for (const one of [m, ...(m.replaced || [])]) dropped.add(one.content); };
    const settle = (d, back) => {
      const at = d.chat.findIndex(m => m.replaced); if (at < 0) return false;
      const [user, answer] = d.chat.slice(at - 1, at + 1);
      if (back) { dropped.add(user.content); d.chat.splice(at - 1, 2, ...answer.replaced); } else { dropped.add(answer.replaced[0].content); d.chat.splice(at, 1, {role: 'assistant', content: 'whole', at: answer.at}); }
      return true;
    };
    let clock = 1e6;
    for (let step = 0; step < 90; step++) {
      const c = all[chance(3)], d = c.data;clock += 1 + chance(50);
      // The clocks of the three are not the same.
      c.now = clock + all.indexOf(c) * 400;
      d.chat = d.chat || [];
      switch (chance(15)) {
        case 0: case 1: { const q = 'q' + step;d.chat.push(...question(c.now, q));questions.add(q);break; }
        case 2: if (d.chat.length) { const at = chance(d.chat.length / 2) * 2;drop(d.chat.slice(at, at + 2));d.chat.splice(at, 2); } break;
        case 3: { const line = 'line' + step;d.note = {text: (d.note?.text ? d.note.text + '\n' : '') + line, at: c.now};lines.add(line);break; }
        case 4: (d.tr = d.tr || {})['k' + chance(6)] = 't' + step;break;
        case 5: (d.summary = d.summary || {})['S' + chance(2)] = {text: 's' + step, at: c.now};break;
        case 6: d.pins = d.pins?.length && chance(2) ? d.pins.slice(1) : [...new Set([...(d.pins || []), 'ref:' + chance(5)])];break;
        case 7: d.ex = [{id: 'x' + step, kind: 'explain', thread: [{role: 'assistant', content: 'e' + step}], at: c.now}, ...(d.ex || [])];break;
        case 8: if (d.chat.length) { const at = chance(d.chat.length / 2) * 2, q = 'put right ' + step;drop(d.chat.slice(at, at + 2));d.chat.splice(at, 2, ...question(c.now, q));questions.add(q); } break;
        // Put right, and the new answer broke off: the old exchange waits with it, and is brought back, or goes when it is asked again.
        case 9: if (d.chat.length) {
          const at = chance(d.chat.length / 2) * 2, was = d.chat.slice(at, at + 2), q = 'broken ' + step;
          if (was[1].replaced) dropped.add(was[0].content);
          d.chat.splice(at, 2, {role: 'user', content: q, at: c.now}, {role: 'assistant', content: 'half', at: c.now + 1, incomplete: 'closed', replaced: was[1].replaced || was}); questions.add(q);
        } break;
        case 10: settle(d, chance(2)); break;
        case 11: if (!chance(4)) { drop(d.chat); d.chat.length = 0; } break;
        // It reads what two of the three had sent, or its own file only.
        case 12: look(c, chance(2) ? all : [c, all[chance(3)]]);break;
        default: send(c, all);
      }
    }
    for (const c of all) c.now = clock + 5000;
    meetings(...all); for (const c of all) { while (settle(c.data, chance(2))); c.now += 1000; }
    meetings(...all);
    const [a, b, c] = all;
    assert.equal(holds(a), holds(b), 'seed ' + seed);assert.equal(holds(b), holds(c), 'seed ' + seed);
    for (const q of questions) if (!dropped.has(q)) assert.ok(asked(a).includes(q), `seed ${seed}: ${q} is lost`);
    for (const line of lines) assert.equal((a.data.note.text.match(new RegExp('\\b' + line + '\\b', 'g')) || []).length, 1, `seed ${seed}: ${line} once`);
    assert.equal(new Set(asked(a)).size, asked(a).length, 'seed ' + seed);
  }
});

test('as much is kept here as the reader keeps', () => {
  const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8'), number = (name, pattern) => Number(pattern.exec(source(name))?.[1]);
  const reader = {
    chat: number('reader-assist.js', /MAX_CHAT=(\d+)/), tr: number('reader-assist.js', /keys\.length>(\d+)\)delete tr\[/), ex: number('paper-study.js', /EXPLAIN_MAX=(\d+)/),
    pin: number('reader-study.js', /data\.pins=[^;]*?slice\(-(\d+)\)/), summary: number('reader-assist.js', /rest\.length>=(\d+)\)delete all\[/)
  };
  for (const [kind, most] of Object.entries(reader)) assert.equal(RM.MOST[kind], most, kind);
});

test('two values are alike when they hold the same', () => {
  const values = [null, 0, 1, '', '1', [], [1], [1, 2], {}, {a: 1}, {a: 1, b: 2}, {a: {b: [1, {c: 2}]}}, {a: {b: [1, {c: 3}]}}, {a: null}, {constructor: 1}, {s: 3, f: {PDF: {p: {0: 3}, i: 2}}}];
  for (const [i, a] of values.entries()) for (const [j, b] of values.entries()) assert.equal(RM.alike(a, structuredClone(b)), i === j, RM.canonical(a) + ' ' + RM.canonical(b));
  assert.ok(RM.alike({a: 1, b: 2}, {b: 2, a: 1})); assert.ok(RM.alike({a: 1, b: undefined}, {a: 1})); assert.ok(RM.alike({a: 1}, {a: 1, b: undefined})); assert.ok(!RM.alike({a: 1, b: undefined}, {a: 1, c: 1})); assert.ok(!RM.alike(undefined, {}));
});
