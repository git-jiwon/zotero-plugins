/* The hand-over between Style Custom and Zotelier (src/predecessor.js).

   Zotero is a stand-in that keeps the order of Zotero's own code (chrome/content/zotero/xpcom/plugins.js and Gecko's
   XPIDatabase): turning a plugin off makes it inactive and returns, its own ending runs and is waited for, and only then
   are the observers told. Every library value here is made up. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Predecessor = require('../src/predecessor.js');
const i18n = require('../src/i18n.js');
const strings = require('../src/strings.js');
const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

const OLD = 'style-custom@sungjaeyoon.dev', NEW = manifest.applications.zotero.id;
const REASON = { quit: 2, enable: 3, disable: 4, install: 5, uninstall: 6, upgrade: 7 };
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

function world({ installed = true, on = true, answer = 'later', disk = {}, lists = [], eleven = null, prefs = {}, language = 'ko-KR' } = {}) {
  const log = [], questions = [], timers = [], errors = [], writes = [];
  const observers = new Set(), listeners = new Set(), files = new Map(Object.entries(disk)), chosen = new Map(Object.entries(prefs));
  const state = { answer };
  let ready;
  const uiReadyPromise = new Promise(resolve => { ready = resolve; });
  const tell = (method, addon) => { for (const listener of listeners) listener[method]?.(addon); };
  const observed = (method, reason) => { for (const observer of observers) observer[method]?.({ id: OLD, version: '0.59.67', rootURI: 'file:///old/' }, reason); };

  const addon = {
    id: OLD, isActive: on,
    // As in Gecko: inactive at once, and the caller goes on while the plugin is still ending.
    async disable() { addon.isActive = false; void styleCustom.end(REASON.disable); }
  };
  const styleCustom = {
    addon,
    async end(reason) {
      log.push('Style Custom ends');
      await new Promise(resolve => setImmediate(resolve));
      log.push('Style Custom has written');
      observed('shutdown', reason);
    },
    async turnedOff() { addon.isActive = false; await styleCustom.end(REASON.disable); },
    // XPIInstall.uninstallAddon waits for Zotero's listener, which tells the observers, and takes the plugin off after it.
    async removed() { await styleCustom.end(REASON.uninstall); for (let i = 0; i < 30; i++) await null; addon.isActive = false; },
    turnedOn() { log.push('Style Custom starts'); tell('onEnabling', addon); addon.isActive = true; },
    installed(active = true) { log.push('Style Custom starts'); addon.isActive = active; tell('onInstalled', addon); },
    broughtBack() { log.push('Style Custom starts'); addon.isActive = true; tell('onOperationCancelled', addon); }
  };

  /* `eleven`: the lists of each window of Zotero 11, one for every library view. It reads the file of the columns once, for
     all windows, and writes all of what it holds; a window keeps a copy of its own of every part it has shown. */
  let holds = null;
  const TreePrefs = eleven && {
    all: () => holds ||= JSON.parse(files.get('/profile/treePrefs.json') || '{}'),
    get: async part => structuredClone(TreePrefs.all()[part] || {}),
    set: async (part, columns) => { TreePrefs.all()[part] = structuredClone(columns); files.set('/profile/treePrefs.json', JSON.stringify(holds)); }
  };
  const windows = eleven ? eleven.map(views => {
    const own = new Map(views.map(list => [list.prefsId, structuredClone(list._columnPrefs)]));
    return { ZoteroPane: { libraryViews: views.map(itemsView => ({ itemsView })), itemsView: views[0] || null,
      getItemTreeColumnPrefs: part => own.has(part) ? structuredClone(own.get(part)) : null, setItemTreeColumnPrefs: (part, columns) => { own.set(part, structuredClone(columns)); } } };
  }) : lists.map(itemsView => ({ ZoteroPane: { itemsView } }));

  const Zotero = {
    uiReadyPromise, Profile: { dir: '/profile' }, locale: language, logError: error => errors.push(error),
    getMainWindow: () => ({ name: 'main window' }), getMainWindows: () => windows,
    Prefs: { get: key => chosen.get(key), set: (key, value) => { chosen.set(key, value); } },
    Plugins: { addObserver: observer => observers.add(observer), removeObserver: observer => observers.delete(observer) }
  };
  const Services = {
    wm: { getMostRecentWindow: () => ({ name: 'the plugin list' }) },
    prompt: {
      BUTTON_POS_0: 1, BUTTON_POS_1: 256, BUTTON_TITLE_IS_STRING: 127,
      confirmEx(window, title, text, flags, yes, later) {
        questions.push({ window: window?.name, title, text, flags, yes, later });
        log.push('asks');
        return state.answer === 'yes' ? 0 : 1;
      }
    }
  };
  const guard = Predecessor.create({
    Zotero, Services, id: NEW,
    io: {
      exists: async path => { await new Promise(resolve => setImmediate(resolve)); return files.has(path); }, readUTF8: async path => files.get(path),
      writeUTF8: async (path, text, options) => { writes.push([path, options?.tmpPath]); files.set(path, text); }
    },
    paths: { join: (...parts) => parts.join('/') },
    addons: {
      getAddonByID: async id => id === OLD && installed ? addon : null,
      addAddonListener: listener => listeners.add(listener), removeAddonListener: listener => listeners.delete(listener)
    },
    words: () => { i18n.load(strings.en); i18n.use(language, {}); return text => i18n.t(text); },
    // As bootstrap.js does: it asks once more whether Style Custom is on before anything of Zotelier is there.
    start: async () => {
      if (await guard.isOn()) { log.push('Zotelier stands aside'); await guard.standAside(); return; }
      log.push('Zotelier starts'); if (state.fails) throw new Error('no start');
    },
    stop: async () => { log.push('Zotelier ends'); await new Promise(resolve => setImmediate(resolve)); log.push('Zotelier has written'); },
    later: (work, ms) => timers.push({ work, ms }),
    ...(eleven ? { modules: url => { assert.equal(url, 'chrome://zotero/content/modules/treePrefs.mjs'); return { TreePrefs }; } } : {})
  });
  return { TreePrefs, windows, guard, styleCustom, addon, log, questions, timers, errors, writes, files, prefs: chosen, state, observers, listeners, ready: async () => { ready(); await settle(); } };
}

test('with Style Custom absent or turned off nothing is in the way, and nothing is asked', async () => {
  for (const options of [{ installed: false }, { on: false }]) {
    const w = world(options);
    assert.equal(await w.guard.isOn(), false);
    await w.ready();
    assert.deepEqual([w.log, w.questions, w.errors], [[], [], []]);
  }
});

test('while Style Custom is on Zotelier stands aside: one question once the window is there, and "later" changes nothing', async () => {
  const w = world({ answer: 'later' });
  assert.equal(await w.guard.isOn(), true);
  await w.guard.standAside();
  await settle();
  // Zotero waits for each plugin's start before its window opens: a question put earlier would hold up Zotero itself.
  assert.deepEqual(w.log, []);
  await w.ready();
  assert.deepEqual(w.log, ['asks']);
  assert.equal(w.addon.isActive, true);
  assert.equal(w.timers.length, 0);
  const [question] = w.questions;
  assert.equal(question.window, 'the plugin list', 'over the window the plugin was installed from');
  assert.equal(question.title, 'Zotelier');
  assert.match(question.text, /한 번에 하나만 켤 수 있습니다/);
  assert.match(question.text, /설정과 읽은 기록, 열 배치는 그대로 이어집니다/);
  assert.deepEqual([question.flags, question.yes, question.later], [127 + 256 * 127, 'Style Custom 끄고 시작', '나중에']);
  // Turned off in Zotero's list after that: Zotelier starts by itself.
  await w.styleCustom.turnedOff(); await settle();
  assert.deepEqual(w.log, ['asks', 'Style Custom ends', 'Style Custom has written', 'Zotelier starts']);
  assert.deepEqual(w.errors, []);
});

test('the question about Style Custom is asked in English too', async () => {
  const w = world({ language: 'en-US' });
  await w.guard.standAside(); await w.ready();
  const [question] = w.questions;
  assert.match(question.text, /^Style Custom is on, so Zotelier is standing by\./);
  assert.deepEqual([question.yes, question.later], ['Turn off Style Custom and start', 'Later']);
  assert.doesNotMatch(question.text + question.yes + question.later, /[가-힣]/);
});

test('"turn it off and start": Zotelier starts when Style Custom has written its file, and once', async () => {
  const w = world({ answer: 'yes' });
  await w.guard.standAside(); await w.ready();
  assert.equal(w.addon.isActive, false);
  assert.deepEqual(w.log, ['asks', 'Style Custom ends', 'Style Custom has written', 'Zotelier starts']);
  // The wait has an end, for a Style Custom that never says it is done. Here it did, so the timer finds nothing to do.
  assert.equal(w.timers.length, 1);
  assert.equal(w.timers[0].ms, 30000);
  w.timers[0].work(); await settle();
  assert.equal(w.log.filter(line => line === 'Zotelier starts').length, 1);
  assert.deepEqual(w.errors, []);
});

test('a Style Custom that never says it has ended is waited for thirty seconds, and one that stays on for good', async () => {
  const silent = world({ answer: 'yes' });
  silent.addon.disable = async () => { silent.addon.isActive = false; };
  await silent.guard.standAside(); await silent.ready();
  assert.deepEqual(silent.log, ['asks']);
  silent.timers[0].work(); await settle();
  assert.deepEqual(silent.log, ['asks', 'Zotelier starts']);

  const stays = world({ answer: 'yes' });
  stays.addon.disable = async () => {};
  await stays.guard.standAside(); await stays.ready();
  stays.timers[0].work(); await settle();
  assert.deepEqual(stays.log, ['asks'], 'never the two at once');
});

test('Style Custom removed starts Zotelier; its own update and Zotero closing do not', async () => {
  const w = world();
  await w.guard.standAside(); await w.ready();
  await w.styleCustom.end(REASON.upgrade); await w.styleCustom.end(REASON.quit); await settle();
  assert.ok(!w.log.includes('Zotelier starts'));
  await w.styleCustom.removed(); await settle();
  // Told of the removal while Style Custom still counts as on: Zotelier stands aside once more, and asks nobody again.
  assert.deepEqual(w.log.slice(-3), ['Style Custom has written', 'Zotelier stands aside', 'Zotelier starts']);
  assert.equal(w.questions.length, 1);
  assert.deepEqual(w.errors, []);
});

test('Style Custom turned on, installed or brought back while Zotelier runs: Zotelier writes and ends, then asks', async () => {
  for (const comes of ['turnedOn', 'installed', 'broughtBack']) {
    const w = world({ on: false, answer: 'later' });
    await w.ready();
    w.styleCustom[comes](); await settle();
    assert.deepEqual(w.log, ['Style Custom starts', 'Zotelier ends', 'Zotelier has written', 'asks'], comes);
    // Told twice (an install that is turned on at once): ended and asked once.
    w.styleCustom[comes](); await settle();
    assert.equal(w.questions.length, 1, comes);
    await w.styleCustom.turnedOff(); await settle();
    assert.equal(w.log.at(-1), 'Zotelier starts', comes);
    assert.deepEqual(w.errors, [], comes);
  }
  // Installed but turned off, and any other plugin: nothing to give way to.
  const w = world({ on: false });
  await w.ready();
  w.styleCustom.installed(false);
  for (const listener of w.listeners) { listener.onEnabling({ id: 'other@example.org' }); listener.onInstalled({ id: 'other@example.org', isActive: true }); }
  await settle();
  assert.deepEqual(w.log, ['Style Custom starts']);
});

test('turned on again within the thirty seconds: the timer does not start Zotelier beside it', async () => {
  const w = world({ answer: 'yes' });
  await w.guard.standAside(); await w.ready();
  w.state.answer = 'later';
  w.styleCustom.turnedOn(); await settle();
  w.timers[0].work(); await settle();
  assert.equal(w.log.filter(line => line === 'Zotelier starts').length, 1);
  assert.equal(w.log.at(-1), 'asks');
});

test('Zotelier turned off itself: nothing is left listening, and nothing starts it from here', async () => {
  const w = world();
  await w.guard.standAside();
  w.guard.end(); w.guard.end();
  assert.deepEqual([w.observers.size, w.listeners.size], [0, 0]);
  await w.ready();
  assert.deepEqual([w.log, w.questions], [[], []]);
  // A start that fails is Zotero's to know about, and leaves the watch as it was.
  const failing = world({ answer: 'yes' });
  failing.state.fails = true;
  await failing.guard.standAside(); await failing.ready();
  assert.equal(failing.errors.length, 1);
});

/* ---- the columns ---- */
const old = name => 'style-custom\\@sungjaeyoon\\.dev-' + name, own = name => 'zotelier\\@git-jiwon\\.github\\.io-' + name;
const saved = (key, width, more = {}) => ({ [key]: { dataKey: key, width, hidden: false, ordinal: 3, ...more } });
const PREFS = '/profile/treePrefs.json';

test('the prefix of a column is Zotero\'s own: CSS.escape(id + "-" + name)', () => {
  assert.equal(Predecessor.prefixOf(OLD) + 'if', old('if'));
  assert.equal(Predecessor.prefixOf(NEW) + 'if', own('if'));
});

test('widths, order and visibility of Style Custom\'s columns are taken over once, in the file and in the list on screen', async () => {
  const main = { ...saved('title', 400), ...saved(old('if'), 38), ...saved(old('rating'), 70, { hidden: true, ordinal: 9 }), ...saved('other\\@example\\.org-x', 20) };
  const list = { id: 'item-tree-main-default', _columnPrefs: structuredClone(main) };
  // Changed on screen a moment ago and not yet in the file: the list's own copy counts.
  list._columnPrefs[old('if')].width = 44;
  const w = world({ on: false, lists: [list], disk: { [PREFS]: JSON.stringify({ 'item-tree-main-default': main, 'item-tree-main-recentlyRead': saved(old('if'), 51), 'item-tree-search': saved('title', 90) }) } });
  assert.equal(await w.guard.carryColumns(), 3);
  const file = JSON.parse(w.files.get(PREFS));
  assert.deepEqual(file['item-tree-main-default'][own('if')], { dataKey: own('if'), width: 44, hidden: false, ordinal: 3 });
  assert.deepEqual(file['item-tree-main-default'][own('rating')], { dataKey: own('rating'), width: 70, hidden: true, ordinal: 9 });
  assert.equal(file['item-tree-main-recentlyRead'][own('if')].width, 51);
  // Everything that was there is there still: Style Custom's own entries, for whoever goes back, and everybody else's.
  for (const [key, value] of Object.entries(main)) assert.deepEqual(file['item-tree-main-default'][key], value, key);
  assert.deepEqual(file['item-tree-search'], saved('title', 90));
  assert.deepEqual(list._columnPrefs[own('if')], file['item-tree-main-default'][own('if')], 'the list writes its copy back later');
  assert.deepEqual(w.writes, [[PREFS, PREFS + '.tmp']]);
  // Once: a width changed in Zotelier later is Zotelier's.
  list._columnPrefs[own('if')].width = 60;
  assert.equal(await w.guard.carryColumns(), 0);
  assert.equal(list._columnPrefs[own('if')].width, 60);
  assert.equal(w.writes.length, 1);
});

test('Zotero 11 holds the columns itself: they are taken over there, in the copy of every window and in every list on screen', async () => {
  const part = 'item-tree-main-default', main = { ...saved('title', 400), ...saved(old('if'), 38) };
  const list = (id, columns = main) => ({ id, prefsId: part, _columnPrefs: structuredClone(columns) });
  const first = [list(part), list(part + '-tab-2')], second = [list(part)];
  // Read by Zotero before the plugin starts, so a file written past it would be written over with what Zotero holds.
  const w = world({ on: false, eleven: [first, second, []], disk: { [PREFS]: JSON.stringify({ [part]: main, 'item-tree-search': saved('title', 90) }) } });
  await w.TreePrefs.get(part);
  assert.equal(await w.guard.carryColumns(), 1);
  assert.deepEqual(w.writes, [], 'Zotero writes the file');
  await w.TreePrefs.set('item-tree-search', saved('title', 91));
  const file = JSON.parse(w.files.get(PREFS));
  assert.deepEqual(file[part][own('if')], { dataKey: own('if'), width: 38, hidden: false, ordinal: 3 }); assert.deepEqual(file[part][old('if')], main[old('if')]);
  for (const one of [...first, ...second]) assert.equal(one._columnPrefs[own('if')].width, 38, one.id);
  // A list opened later in a window starts from that window's copy. One that has shown none has no copy, and reads what Zotero holds.
  assert.deepEqual(w.windows.map(({ ZoteroPane: pane }) => pane.getItemTreeColumnPrefs(part)?.[own('if')].width), [38, 38, undefined]);
  // Once, and a width of Zotelier's own stays.
  first[0]._columnPrefs[own('if')].width = 60; assert.equal(await w.guard.carryColumns(), 0); assert.equal(first[0]._columnPrefs[own('if')].width, 60);
});

test('a column Zotelier has a layout for already keeps it', async () => {
  const w = world({ on: false, disk: { [PREFS]: JSON.stringify({ list: { ...saved(old('if'), 38), ...saved(own('if'), 77), ...saved(old('year'), 30) } }) } });
  assert.equal(await w.guard.carryColumns(), 1);
  const file = JSON.parse(w.files.get(PREFS));
  assert.equal(file.list[own('if')].width, 77);
  assert.equal(file.list[own('year')].width, 30);
});

test('nothing saved, or a file that cannot be read: nothing is written, and an unreadable file is tried again next time', async () => {
  const fresh = world({ on: false });
  assert.equal(await fresh.guard.carryColumns(), 0);
  assert.equal(fresh.writes.length, 0);
  assert.equal(fresh.prefs.get('extensions.style-custom.columnsCarried'), true);
  const broken = world({ on: false, disk: { [PREFS]: '{"list": ' } });
  await assert.rejects(broken.guard.carryColumns(), SyntaxError);
  assert.equal(broken.files.get(PREFS), '{"list": ');
  assert.equal(broken.prefs.get('extensions.style-custom.columnsCarried'), undefined);
});

test('a layout Zotero drops when Style Custom ends was noted before, and is taken over all the same', async () => {
  const w = world({ answer: 'yes', disk: { [PREFS]: JSON.stringify({ list: { ...saved('title', 400), ...saved(old('if'), 38) }, gone: saved(old('if'), 21) }) } });
  await w.guard.standAside(); await w.ready();
  w.files.set(PREFS, JSON.stringify({ list: saved('title', 400) }));
  assert.equal(await w.guard.carryColumns(), 1);
  const file = JSON.parse(w.files.get(PREFS));
  assert.equal(file.list[own('if')].width, 38);
  assert.equal(file.gone, undefined, 'a list Zotero no longer keeps is not made again');
});

test('layouts saved in the panel name their columns by the new id', () => {
  const groups = [{ id: 'a', columns: [{ dataKey: old('if'), width: 38 }, { dataKey: 'title' }, { dataKey: own('rating') }] }, { id: 'b' }, null];
  assert.equal(Predecessor.renameViews(groups, NEW), 1);
  assert.deepEqual(groups[0].columns.map(column => column.dataKey), [own('if'), 'title', own('rating')]);
  assert.equal(Predecessor.renameViews(groups, NEW), 0, 'nothing left to rename at the next start');
  assert.equal(Predecessor.renameViews(undefined, NEW), 0);
});

test('what is on screen says Zotelier; Style Custom is named where the plugin of that name is meant, and in no address of an outside service', () => {
  const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const named = Object.entries(JSON.parse(read('data/strings-en.json'))).filter(pair => pair.some(text => /Style Custom|스타일 커스텀/.test(text))).map(([ko]) => ko);
  const meant = [/^Style Custom이 켜져 있어 Zotelier는 멈춰 있습니다\./, /^Style Custom 끄고 시작$/, /^Style Custom 저장소$/, /^Zotelier는 Jae Yoon Sung이 만든 Style Custom\(MIT\)/];
  assert.deepEqual(named.filter(ko => !meant.some(pattern => pattern.test(ko))), []);
  assert.equal(named.length, meant.length);
  // The name given to services that ask for one, and the page Zotero's own list links to.
  for (const file of ['src/attention.js', 'src/runtime.js']) { const agents = [...read(file).matchAll(/['`]([A-Za-z]+Plugin)[/ ].*?\(Zotero plugin;/g)].map(m => m[1]); assert.ok(agents.length, file); assert.deepEqual([...new Set(agents)], ['ZotelierPlugin'], file); }
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.name, 'Zotelier'); assert.equal(manifest.applications.zotero.id, 'zotelier@git-jiwon.github.io');
  assert.match(manifest.description, /Style Custom by Jae Yoon Sung \(MIT\)/);
  assert.match(read('LICENSES.md'), /Copyright \(c\) 2026 Jae Yoon Sung/);
});
