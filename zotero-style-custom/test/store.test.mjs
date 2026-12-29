import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const Store = require('../src/store.js');

const FILE = '/data/style-custom.json', BAK = FILE + '.bak', OLD = FILE + '.1.bak';
const HOUR = 3600_000, DAY = 24 * HOUR;
const whole = (memo, extra = {}) => JSON.stringify({schema: 1, items: {'1:AAAA': {remark: memo}}, ...extra});

/* A disk that answers as Gecko's IOUtils does: a copy keeps the time of what it was made from (as on Windows and a
   Mac), a move writes over what is there, text that is no UTF-8 is refused, and a file another program holds cannot
   be opened at all (`locked`: how many times it is refused). A day is one of the computer's own calendar. */
function disk(start = {}) {
  const files = new Map(), calls = [], locked = new Map();
  let clock = new Date(2026, 11, 29, 9).getTime();
  const put = (path, text, at = clock) => files.set(path, {text, at});
  for (const [path, text] of Object.entries(start)) put(path, text);
  const open = path => {
    if (!files.has(path)) throw Object.assign(new Error('Could not open `' + path + "': file does not exist"), {name: 'NotFoundError'});
    const left = locked.get(path) || 0;
    if (left) { locked.set(path, left - 1); throw Object.assign(new Error('Could not open `' + path + "'"), {name: 'NotAllowedError'}); }
    return files.get(path);
  };
  const io = {
    exists: async path => files.has(path),
    stat: async path => { const f = files.get(path); return {size: f.size ?? f.text?.length ?? 9, lastModified: f.at}; },
    readUTF8: async path => { const f = open(path); if (f.text === null) throw Object.assign(new Error('file is not UTF-8 encoded'), {name: 'NotReadableError'}); return f.text; },
    read: async path => { const f = open(path); return f.text === null ? Uint8Array.of(0x7b, 0xff, 0xfe, 0x22) : new TextEncoder().encode(f.text); },
    copy: async (from, to) => { calls.push(['copy', from, to]); files.set(to, {...open(from)}); },
    move: async (from, to) => { calls.push(['move', from, to]); files.set(to, open(from)); files.delete(from); },
    setModificationTime: async (path, at) => { files.get(path).at = at ?? clock; return files.get(path).at; },
    writeUTF8: async (path, text, options) => { calls.push(['write', path, options]); put(path, text); return text.length; }
  };
  const logged = [], waited = [];
  const store = Store.create({io, path: FILE, now: () => clock, wait: async ms => { waited.push(ms); }, log: error => logged.push(error)});
  return {files, calls, locked, logged, waited, store, io, put, text: path => files.get(path)?.text, at: path => files.get(path)?.at,
    get now() { return clock; }, pass: ms => { clock += ms; }};
}

test('a file that is whole is read as it is: nothing is copied, moved or said', async () => {
  const d = disk({[FILE]: whole('mine')});
  assert.equal((await d.store.read()).items['1:AAAA'].remark, 'mine');
  assert.equal(d.store.recovered, null);
  assert.deepEqual(d.calls, []);
  const empty = disk();
  assert.deepEqual(await empty.store.read(), {schema: 1, items: {}}, 'the very first start');
  assert.equal(empty.store.recovered, null);
});

test('a save goes beside the file and over it once the disk has it; the day\'s first save keeps the file as it stood', async () => {
  const d = disk({[FILE]: whole('yesterday')});
  const yesterday = d.now;
  d.pass(15 * HOUR);
  await d.store.read();
  await d.store.write(whole('today, first'));
  assert.deepEqual(d.calls.at(-1), ['write', FILE, {tmpPath: FILE + '.tmp', flush: true}]);
  assert.equal(d.text(BAK), whole('yesterday'));
  assert.equal(d.at(BAK), yesterday, 'the copy says up to when it has the records');
  assert.equal(d.text(OLD), undefined);
  d.pass(HOUR);
  await d.store.write(whole('today, second'));
  assert.equal(d.text(BAK), whole('yesterday'), 'one copy a day');
  d.pass(DAY);
  await d.store.write(whole('tomorrow'));
  assert.equal(d.text(BAK), whole('today, second'));
  assert.equal(d.text(OLD), whole('yesterday'), 'and the one before it stays as well');
  assert.equal(d.text(FILE), whole('tomorrow'));
  assert.ok(![...d.files.keys()].some(name => name.endsWith('.tmp')), 'nothing half done is left');
  assert.deepEqual(d.logged, []);
});

test('after days without Zotero the two copies are of two days still, however many saves the first day back has', async () => {
  const d = disk({[FILE]: whole('Thursday')});
  d.pass(DAY); await d.store.write(whole('Friday'));
  d.pass(3 * DAY);
  for (const memo of ['Monday, 1', 'Monday, 2', 'Monday, 3']) { await d.store.write(whole(memo)); d.pass(60_000); }
  assert.deepEqual([d.text(BAK), d.text(OLD), d.text(FILE)], [whole('Friday'), whole('Thursday'), whole('Monday, 3')]);
  // A start later the same day keeps them too.
  const again = Store.create({io: d.io, path: FILE, now: () => d.now});
  await again.read(); await again.write(whole('Monday, 4'));
  assert.deepEqual([d.text(BAK), d.text(OLD)], [whole('Friday'), whole('Thursday')]);
});

test('the store is written as an object too, and a first save has nothing to keep', async () => {
  const d = disk();
  await d.store.write({schema: 1, items: {}});
  assert.equal(d.text(FILE), '{"schema":1,"items":{}}');
  assert.deepEqual([...d.files.keys()], [FILE]);
});

test('a damaged file is set aside whole, and the start goes on from the copy', async () => {
  const good = whole('two days of memos');
  for (const [what, text] of [['cut off half way', good.slice(0, 30)], ['zeros, as a power cut leaves on NTFS', '\0'.repeat(300)], ['empty', ''],
    ['no UTF-8', null], ['JSON that is no store', '[]'], ['a store without its papers', '{"schema":1}'], ['papers that are a list', '{"schema":1,"items":[]}']]) {
    const d = disk();
    d.put(BAK, good, d.now - 7 * HOUR); d.put(FILE, text);
    const value = await d.store.read();
    assert.equal(value.items['1:AAAA'].remark, 'two days of memos', what);
    const {at, aside} = d.store.recovered;
    assert.equal(at, d.now - 7 * HOUR, what);
    assert.equal(aside, FILE + '.damaged-' + new Date(d.now).toISOString().slice(0, 19).replace(/:/g, '-'), what);
    assert.equal(d.files.get(aside).text, text, 'what was there is kept as it was: ' + what);
    assert.equal(d.text(FILE), good, 'the file stands again, so the next start finds it whole: ' + what);
    await d.store.write(whole('and on'));
    assert.equal(d.text(BAK), good, 'the damaged file never becomes the copy: ' + what);
  }
});

test('a copy that is damaged too gives way to the one before it, and with none the start is a fresh one that keeps the damaged file', async () => {
  const d = disk({[FILE]: 'x', [BAK]: '', [OLD]: whole('older')});
  assert.equal((await d.store.read()).items['1:AAAA'].remark, 'older');
  assert.equal(d.text(FILE), whole('older'));
  const none = disk({[FILE]: '{"schema":1,"items":{"1:A'});
  assert.deepEqual(await none.store.read(), {schema: 1, items: {}});
  assert.equal(none.store.recovered.at, null);
  assert.equal(none.text(none.store.recovered.aside), '{"schema":1,"items":{"1:A');
});

test('a file that is gone while its copy is there is taken from the copy', async () => {
  const d = disk({[BAK]: whole('still here')});
  assert.equal((await d.store.read()).items['1:AAAA'].remark, 'still here');
  assert.deepEqual(d.store.recovered, {at: d.now, aside: null});
  assert.equal(d.text(FILE), whole('still here'));
});

test('a file another program holds for a moment is waited for; one that stays held is left alone', async () => {
  // It is let go of between any two openings: a day is not lost to a virus scanner, and a whole file is not called damaged.
  for (let refused = 1; refused < 8; refused++) for (const files of [{[FILE]: whole('mine'), [BAK]: whole('a day old')}, {[FILE]: whole('mine')}]) {
    const d = disk(files);
    d.locked.set(FILE, refused);
    assert.equal((await d.store.read()).items['1:AAAA'].remark, 'mine', refused + ' refused');
    assert.equal(d.store.recovered, null); assert.deepEqual(d.calls, []);
  }
  const held = disk({[FILE]: whole('mine'), [BAK]: whole('a day old')});
  held.locked.set(FILE, 99);
  await assert.rejects(held.store.read(), {name: 'NotAllowedError'});
  assert.deepEqual(held.calls, [], 'nothing is moved, copied or written over it');
  assert.equal(held.waited.length, 3);
});

test('a copy another program holds is waited for as the file is; one that stays held stops the start with every file where it is', async () => {
  for (const main of ['x', undefined]) {
    const start = main === undefined ? {} : {[FILE]: main};
    for (let refused = 1; refused < 8; refused++) {
      const d = disk({...start, [BAK]: whole('yesterday'), [OLD]: whole('older')});
      d.locked.set(BAK, refused);
      assert.equal((await d.store.read()).items['1:AAAA'].remark, 'yesterday', refused + ' refused');
    }
    const held = disk({...start, [BAK]: whole('yesterday')});
    held.locked.set(BAK, 99);
    await assert.rejects(held.store.read(), {name: 'NotAllowedError'});
    assert.deepEqual(held.calls, []); assert.equal(held.text(FILE), main);
    const older = disk({...start, [BAK]: whole('yesterday'), [OLD]: whole('older')});
    older.locked.set(BAK, 99);
    assert.equal((await older.store.read()).items['1:AAAA'].remark, 'older');
  }
});

test('with no room on the disk for the copy the start goes on from it all the same, and the next save writes the file', async () => {
  const d = disk({[FILE]: 'x', [BAK]: whole('yesterday')}), copy = d.io.copy;
  d.io.copy = async () => { throw new Error('disk full'); };
  assert.equal((await d.store.read()).items['1:AAAA'].remark, 'yesterday');
  assert.equal(d.text(d.store.recovered.aside), 'x'); assert.equal(d.text(FILE), undefined);
  // A start before anything was saved finds the copy again.
  assert.equal((await Store.create({io: d.io, path: FILE, now: () => d.now}).read()).items['1:AAAA'].remark, 'yesterday');
  d.io.copy = copy; await d.store.write(whole('and on'));
  assert.equal(d.text(FILE), whole('and on')); assert.equal(d.text(BAK), whole('yesterday'));
});

test('the file of a later version is handed over as it is, for the plugin to refuse', async () => {
  const d = disk({[FILE]: '{"schema":2,"papers":{}}', [BAK]: whole('old')});
  assert.equal((await d.store.read()).schema, 2);
  assert.deepEqual(d.calls, []);
});

test('more than a start could read back is not written, and the error says so', async () => {
  const d = disk({[FILE]: whole('before')});
  await assert.rejects(d.store.write('x'.repeat(Store.MOST + 1)), error => error.tooLarge === true);
  assert.equal(d.text(FILE), whole('before'));
  // What may be written may be read, in the worst case three bytes a character; a file beyond that is not this plugin's.
  d.files.get(FILE).size = Store.MOST * 3;
  assert.equal((await d.store.read()).items['1:AAAA'].remark, 'before');
  d.files.get(FILE).size = Store.MOST * 3 + 1;
  assert.deepEqual(await d.store.read(), {schema: 1, items: {}});
  assert.equal(d.files.get(d.store.recovered.aside).text, whole('before'));
});

test('a copy that cannot be made does not hold up the save, and is tried again an hour later', async () => {
  const d = disk({[FILE]: whole('one')});
  const copy = d.io.copy; let tries = 0;
  d.io.copy = async () => { tries++; throw new Error('disk full'); };
  for (const memo of ['two', 'three', 'four']) { await d.store.write(whole(memo)); d.pass(60_000); }
  assert.equal(d.text(FILE), whole('four'));
  assert.equal(tries, 1);
  assert.equal(d.logged.length, 1);
  d.io.copy = copy; d.pass(HOUR);
  await d.store.write(whole('five'));
  assert.equal(d.text(BAK), whole('four'));
  // The day's copy could not be put in place: an hour later the file as it is then stands in for it.
  const move = d.io.move; d.pass(DAY);
  d.io.move = async () => { throw new Error('held'); };
  await d.store.write(whole('six')); d.io.move = move;
  await d.store.write(whole('seven')); assert.equal(d.text(BAK), whole('four'));
  d.pass(HOUR); await d.store.write(whole('eight'));
  assert.deepEqual([d.text(BAK), d.text(OLD)], [whole('seven'), whole('four')]);
});

test('on a disk that takes no time from us there is a copy a day all the same', async () => {
  const d = disk({[FILE]: whole('yesterday')});
  d.io.setModificationTime = async () => { throw new Error('not supported'); };
  d.pass(DAY);
  for (let i = 0; i < 6; i++) { await d.store.write(whole('save ' + i)); d.pass(HOUR + 60_000); }
  assert.deepEqual([d.text(FILE), d.text(BAK), d.text(OLD)], [whole('save 5'), whole('yesterday'), undefined]);
  assert.equal(d.logged.length, 1);
});
