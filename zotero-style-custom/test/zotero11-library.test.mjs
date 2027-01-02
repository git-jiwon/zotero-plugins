/* In Zotero 11 the library is in tabs: a window can hold several, each with a list, an item pane and a toolbar of its own,
   or none at all. What the plugin does in a list has to be there in each, once, and has to go on without any. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {parseHTML} from 'linkedom';
import {zotero11} from './zotero11.mjs';
const require = createRequire(import.meta.url);
const Runtime = require('../src/runtime.js'), Model = require('../src/data.js'), Library = require('../src/library.js');

// `running`: Zotero runs without the plugin until the test calls begin(), as when a plugin is installed.
async function scene({running = false} = {}) {
  const z = zotero11(parseHTML), {Z} = z, prefs = new Map([['extensions.style-custom.language', 'ko-KR'], ['extensions.style-custom.hoverColumn', true]]), shown = [], files = [];
  Object.assign(Z, {
    locale: 'ko-KR', debug() {},
    Libraries: {userLibraryID: 1, get: () => ({editable: true, libraryType: 'user'})},
    Collections: {get: id => ({id, libraryID: 1})},
    ItemTypes: {getName: id => id},
    Attachments: {LINK_MODE_LINKED_URL: 3},
    ItemTreeManager: {registerColumn: options => 'namespaced-' + options.dataKey, unregisterColumn() {}, refreshColumns() {}},
    PreferencePanes: {register: async () => 'pane', unregister() {}},
    Prefs: {get: name => prefs.get(name), set: (name, value) => prefs.set(name, value), registerObserver: () => 1, unregisterObserver() {}},
    FileHandlers: {open: async (item, params) => { files.push([item.id, params]); }}
  });
  Z.Items.getAsync = async key => Z.items.get(key);
  const paper = (id, kind = 'journalArticle', file = null) => Z.items.set(id, {id, key: 'KEY' + id, libraryID: 1, itemTypeID: kind, isRegularItem: () => true, getField: name => name === 'title' ? 'Paper ' + id : '', getTags: () => [], getBestAttachment: async () => file ? Z.items.get(file) : false});
  const pdf = (id, here = true) => Z.items.set(id, {id, key: 'PDF' + id, libraryID: 1, isAttachment: () => true, isRegularItem: () => false, attachmentLinkMode: 0, getFilePathAsync: async () => here ? '/made/up.pdf' : false});
  const plugin = new Runtime({Zotero: Z, model: Model, marquee: {attach: () => () => {}}, reading: {attach: () => () => {}}, storage: {read: async () => ({schema: 1, items: {}}), write: async () => {}}});
  await plugin.start({id: 'made@up', version: '0.1', rootURI: 'file:///made-up/'});
  plugin.readerTools = {attach: () => () => {}, tabs: () => [], stop() {}};
  plugin.Library = Library; plugin.libraries = [];
  plugin.Workbench = {attach: (win, {library}) => { plugin.libraries.push(library); return {state: {}, show: async tab => { shown.push([win, tab, plugin.windows.get(win).workbench.state.type]); }, followed: 0, followLibrary() { this.followed++; }, destroy() {}}; }};
  // The observers of a window, so that a test can say what is still being watched.
  const watched = [];
  const ready = win => { win.MutationObserver = class { constructor(fn) { this.fn = fn; } observe(node) { watched.push([this, node]); } disconnect() { for (let n = watched.length; n--;) if (watched[n][0] === this) watched.splice(n, 1); } }; win.requestAnimationFrame = fn => { fn(); return 1; }; win.CSS = {escape: s => String(s)}; win.getComputedStyle = () => ({}); return win; };
  const begin = () => { z.onLoad(win => plugin.addWindow(ready(win))); z.onView((win, view, gone) => plugin.onLibraryView(win, view, gone)); for (const win of Z.getMainWindows()) plugin.addWindow(ready(win)); };
  if (!running) begin();
  return {...z, begin, plugin, paper, pdf, shown, files, watched, prefs,
    // Without a library in it: a window with one note open.
    bare() { const win = this.window({tabs: []}); win.Zotero_Tabs.add({type: 'note', title: 'A note', select: true}); return win; },
    window(options) { const win = ready(z.openWindow(options)); plugin.addWindow(win); return win; },
    list: view => view.getElement('zotero-items-tree'),
    row: (view, n) => view.getElement('zotero-items-tree').querySelectorAll('.row')[n],
    // A right click there, and one of the entries it puts on top of Zotero's menu.
    async choose(win, node, label) {
      const popup = win.document.getElementById('zotero-itemmenu'); z.fire(win, node, 'contextmenu'); z.fire(win, popup, 'popupshowing');
      const entry = [...popup.querySelectorAll('[data-sc-cell-menu]')].filter(found => found.getAttribute('label') === label); assert.equal(entry.length, 1, label);
      z.fire(win, entry[0], 'command'); z.fire(win, popup, 'popuphidden'); await z.settle();
    },
    point(win, node) { z.fire(win, node, 'mouseover'); return [...win.document.querySelectorAll('[data-sc-hover-col]')].map(tree => tree.id); }};
}
const library = (win, papers, options = {}) => win.Zotero_Tabs.addLibraryTab({papers, ...options});

test('a list has its cells, its type icons, its item pane and its button from the plugin when its tab is in front, each once', async () => {
  const s = await scene();
  s.paper(1, 'journalArticle'); s.paper(2, 'book'); s.paper(3, 'thesis');
  const win = s.window({tabs: []}), first = library(win, [1, 2]); await s.settle();
  const state = s.plugin.windows.get(win), a = win.ZoteroPane.getLibraryView(first);
  assert.ok(state.library === a, 'taken up when Zotero says it has loaded');
  assert.deepEqual(s.point(win, s.row(a, 0).querySelector('.cell-text')), ['zotero-items-tree']);
  s.fire(win, s.row(a, 1).querySelector('.cell-icon'), 'click', {button: 0});
  assert.deepEqual(s.shown.map(([, tab, type]) => [tab, type]), [['explore', 'book']]);

  const second = library(win, [3]); await s.settle();
  const b = win.ZoteroPane.getLibraryView(second);
  assert.ok(state.library === b);
  assert.notEqual(s.list(b).id, 'zotero-items-tree', 'the ids of a second library have an ending');
  assert.deepEqual(s.point(win, s.row(b, 0).querySelector('.cell-text')), [s.list(b).id], 'the mark is on the list pointed at, and gone from the other');
  s.shown.length = 0;
  s.fire(win, s.row(b, 0).querySelector('.cell-icon'), 'click', {button: 0});
  assert.deepEqual(s.shown.map(([, tab, type]) => [tab, type]), [['explore', 'thesis']], 'the paper of this list, opened once');
  const edited = [];
  for (const [name, view] of [['first', a], ['second', b]]) view.getElement('zotero-editpane-info-box').focusField = field => edited.push([name, field]);
  await s.choose(win, s.row(b, 0).querySelector('.cell-text'), '이 항목 편집');
  assert.deepEqual(edited, [['second', 'title']], 'a field is edited in the item pane beside this list');
  assert.ok(s.watched.every(([, node]) => b.contains(node)), 'only what is in front is watched');
  assert.ok(s.watched.some(([, node]) => node === b.getElement('zotero-item-pane')), 'its item pane too');

  for (let round = 0; round < 3; round++) { win.Zotero_Tabs.select(first); win.Zotero_Tabs.select(second); }
  win.Zotero_Tabs.select(first); await s.settle();
  assert.ok(state.library === a);
  s.shown.length = 0;
  s.fire(win, s.row(a, 0).querySelector('.cell-icon'), 'click', {button: 0});
  assert.deepEqual(s.shown.map(([, tab, type]) => [tab, type]), [['explore', 'journalArticle']], 'going back and forth does not add a second click');
  assert.equal(s.watched.filter(([, node]) => node === a.getElement('zotero-item-pane')).length, 1);
  assert.equal(win.document.querySelectorAll('#style-custom-cells').length, 1, 'one set of rules for the window');
  assert.deepEqual(s.errors, []);
});

test('a library on its way is waited for, a closed one is let go of, and a window without any goes on', async () => {
  const s = await scene(); s.paper(1); s.paper(2);
  const win = s.bare(), state = s.plugin.windows.get(win); await s.settle();
  assert.equal(win.ZoteroPane.libraryView, null);
  assert.deepEqual(s.plugin.listRows(win), []); await state.poll(); await s.plugin.refreshWindows();
  assert.ok(!state.library);
  const first = library(win, [1]);
  assert.equal(win.ZoteroPane.libraryView.loaded, false); s.plugin.followLibrary(win, state);
  assert.ok(!state.library, 'nothing is there to hold on to while it loads');
  await s.settle();
  assert.ok(state.library === win.ZoteroPane.getLibraryView(first)); assert.equal(s.plugin.listRows(win).length, 1);
  const second = library(win, [2]); await s.settle();
  // The one in front closed: Zotero goes to the one that is left, and so does the plugin.
  win.Zotero_Tabs.close(second); await s.settle();
  assert.ok(state.library === win.ZoteroPane.getLibraryView(first));
  assert.deepEqual(s.point(win, s.row(win.ZoteroPane.getLibraryView(first), 0).querySelector('.cell-text')), ['zotero-items-tree']);
  win.Zotero_Tabs.close(first); await s.settle();
  assert.equal(win.ZoteroPane.libraryView, null); assert.equal(state.library, null); assert.deepEqual(s.watched, []);
  await state.poll(); await s.plugin.refreshWindows(); assert.deepEqual(s.errors, []);
});

test('a library opened behind the one in front waits for its turn', async () => {
  const s = await scene(); s.paper(1); s.paper(2);
  const win = s.window({tabs: []}), first = library(win, [1]); await s.settle();
  const state = s.plugin.windows.get(win), second = library(win, [2], {select: false}); await s.settle();
  assert.ok(state.library === win.ZoteroPane.getLibraryView(first)); assert.equal(win.ZoteroPane.getLibraryView(second), null, 'Zotero makes it when it is first shown');
  win.Zotero_Tabs.select(second); await s.settle();
  assert.ok(state.library === win.ZoteroPane.getLibraryView(second));
  // Shown again while it had been drawn for the other list: its rows are made again.
  const drawn = win.ZoteroPane.getLibraryView(first).itemsView.drawn; win.Zotero_Tabs.select(first); await s.settle();
  assert.ok(win.ZoteroPane.getLibraryView(first).itemsView.drawn > drawn);
});

test('installed into a running Zotero: the libraries that are open are taken up, each once', async () => {
  const s = await scene({running: true});
  s.paper(1, 'journalArticle'); s.paper(2, 'book'); s.paper(3, 'thesis'); s.pdf(11);
  Object.assign(s.Z, {File: {getResourceAsync: async () => '/* a sheet */'}, DataDirectory: {dir: '/made/up'}});
  Object.assign(s.plugin, {paths: {join: (...parts) => parts.join('/')}, io: {exists: async () => false, stat: async () => { throw new Error('no such file'); }}});
  const a = s.openWindow({tabs: []}), one = library(a, [1]), two = library(a, [2]); s.reader(a, 11);
  const b = s.openWindow({tabs: []}), three = library(b, [3]); s.reader(b, 11); await s.settle();
  assert.equal(s.plugin.windows.size, 0, 'nothing of the plugin is there yet');
  s.begin(); await s.settle();
  assert.equal(s.plugin.windows.size, 2);
  for (const [win, tab, type] of [[a, two, 'book'], [a, one, 'journalArticle'], [b, three, 'thesis'], [a, two, 'book']]) {
    win.Zotero_Tabs.select(tab); await s.settle();
    const view = win.ZoteroPane.getLibraryView(tab);
    assert.ok(s.plugin.windows.get(win).library === view, 'the library in front is the one held');
    assert.deepEqual(s.point(win, s.row(view, 0).querySelector('.cell-text')), [s.list(view).id]);
    s.shown.length = 0; s.fire(win, s.row(view, 0).querySelector('.cell-icon'), 'click', {button: 0});
    assert.deepEqual(s.shown.map(([where, tab, kind]) => [where === win, tab, kind]), [[true, 'explore', type]], 'pressed once, opened once, in its own window');
  }
  const four = library(b, [1]); await s.settle();
  assert.ok(s.plugin.windows.get(b).library === b.ZoteroPane.getLibraryView(four), 'one opened later as well');
  for (const win of [a, b]) { await s.plugin.windows.get(win).poll(); assert.equal(win.document.querySelectorAll('#style-custom-cells').length, 1); }
  assert.deepEqual(s.errors, []);
});

test('two windows each have their own library', async () => {
  const s = await scene(); s.paper(1, 'book'); s.paper(2, 'thesis');
  const left = s.window({tabs: []}), right = s.window({tabs: []}), a = library(left, [1]), b = library(right, [2]); await s.settle();
  s.fire(right, s.row(right.ZoteroPane.getLibraryView(b), 0).querySelector('.cell-icon'), 'click', {button: 0});
  assert.equal(s.shown.length, 1); assert.ok(s.shown[0][0] === right); assert.equal(s.shown[0][2], 'thesis');
  left.close(); await s.settle();
  assert.equal(s.plugin.windows.size, 1); assert.ok(s.plugin.windows.get(right).library === right.ZoteroPane.getLibraryView(b));
  assert.deepEqual(s.errors, []);
});

test('taken out, the plugin leaves every list as Zotero lays it out', async () => {
  const s = await scene(); s.paper(1); s.paper(2);
  const win = s.window({tabs: []}), tabs = [library(win, [1])]; await s.settle();
  const state = s.plugin.windows.get(win); s.plugin.rollTable(win, state);
  tabs.push(library(win, [2])); await s.settle(); s.plugin.rollTable(win, state);
  const lists = tabs.map(id => win.ZoteroPane.getLibraryView(id)), wide = view => s.list(view).querySelector('.windowed-list').style.minWidth;
  assert.deepEqual(lists.map(wide), ['560px', '560px'], 'wider than the list: both roll sideways');
  const room = view => [s.list(view).querySelector('.virtualized-table').style.contain, view.getElement('zotero-trees').style.minWidth];
  assert.deepEqual(lists.map(room), [['inline-size', '0px'], ['inline-size', '0px']], 'and neither makes its tab any wider');
  assert.deepEqual(lists.map(view => view.itemsView.tree._jsWindow.overscanCount), [2, 16], 'the one in front draws ahead of a scroll');
  await s.plugin.removeWindow(win);
  assert.deepEqual(lists.map(wide), ['', '']);
  assert.deepEqual(lists.map(room), [['', ''], ['', '']]);
  assert.deepEqual(lists.map(view => s.list(view).querySelector('.virtualized-table-header').style.width), ['', '']);
  assert.deepEqual(lists.map(view => view.itemsView.tree._jsWindow.overscanCount), [2, 2]);
  assert.equal(win.document.querySelector('#style-custom-cells'), null); assert.deepEqual(s.watched, []);
  assert.deepEqual(s.errors, []);
});

test('a paper opened from the panel in a window without a library: its file at once, in that window; otherwise a library is asked', async () => {
  const s = await scene(); s.pdf(21); s.pdf(22, false); s.paper(1, 'book', 21); s.paper(2, 'book', 22);
  const bare = s.bare(); await s.settle();
  const open = s.plugin.libraries[0].openItem;
  await open(1, {pageIndex: 4});
  assert.equal(s.files.length, 1); assert.equal(s.files[0][0], 21); assert.ok(s.files[0][1].window === bare); assert.deepEqual(s.files[0][1].location, {pageIndex: 4});
  assert.equal(bare.Zotero_Tabs._tabs.length, 1, 'no library is opened for it');
  // Its file is not here: Zotero's own way fetches it, and that needs a library. None is open, so this window gets one.
  await open(2); await s.settle();
  assert.equal(s.files.length, 1); assert.deepEqual(bare.viewed.map(([id]) => id), [2]); assert.ok(bare.ZoteroPane.libraryView.loaded);
  // With a library open elsewhere that one is asked, and this window is left as it is.
  bare.Zotero_Tabs.close(bare.ZoteroPane.libraryView.tabID);
  const other = s.window({tabs: ['library']}); await s.settle(); await open(2);
  assert.deepEqual(other.viewed.map(([id]) => id), [2]); assert.equal(bare.ZoteroPane.libraryView, null);
  assert.deepEqual(s.errors, []);
});

test('a file that is in the reader\'s Google Drive and not here comes first, and opens as one that is here; each window has Zotero\'s opening in hand, and gives it back', async () => {
  const s = await scene(), held = [], asked = []; s.pdf(22, false); s.paper(2, 'book', 22);
  s.plugin.googlePDFs = {...s.plugin.googlePDFs, attach: win => held.push(['attach', win]), detach: win => held.push(['detach', win]), fetch: async (win, ids) => { asked.push([win, ids]); s.Z.Items.get(22).getFilePathAsync = async () => '/made/up.pdf'; }};
  const bare = s.bare(); await s.settle(); await s.plugin.libraries[0].openItem(2);
  assert.ok(asked.length === 1 && asked[0][0] === bare); assert.deepEqual(asked[0][1], [22]); assert.deepEqual(s.files.map(([id]) => id), [22]); assert.equal(bare.Zotero_Tabs._tabs.length, 1, 'no library is opened for it');
  bare.close(); await s.settle(); assert.deepEqual(held.map(([what, win]) => [what, win === bare]), [['attach', true], ['detach', true]]); assert.deepEqual(s.errors, []);
});

test('a paper opened from the panel stays in the window of the panel, whichever window was used last', async () => {
  const s = await scene(); s.pdf(21); s.paper(1, 'book', 21);
  const home = s.window({tabs: ['library']}), last = s.window({tabs: ['library']}); await s.settle();
  assert.ok(s.Z.getMainWindow() === last);
  await s.plugin.libraries[0].openItem(1);
  assert.deepEqual(home.viewed.map(([id]) => id), [1]); assert.deepEqual(last.viewed, []);
  // The window it was made for is gone: the one used last answers.
  home.close(); await s.plugin.libraries[0].openItem(1);
  assert.deepEqual(last.viewed.map(([id]) => id), [1]);
});

test('a collection chosen in the panel opens a library where there is none, also while one is loading', async () => {
  const s = await scene(); s.paper(1);
  const win = s.bare(); await s.settle();
  await s.plugin.openCollection(win, '7', 1); await s.settle();
  const view = win.ZoteroPane.libraryView;
  assert.deepEqual(view.collectionsView.chosen, [{id: 7}]); assert.deepEqual(view.itemsView.chosen, [1]); assert.equal(win.Zotero_Tabs.selectedID, view.tabID);
  const again = library(win, [1]); await s.plugin.openCollection(win, 8);
  assert.deepEqual(win.ZoteroPane.getLibraryView(again).collectionsView.chosen, [{id: 8}]);
  assert.deepEqual(view.collectionsView.chosen, [{id: 7}], 'the other one stays where it was'); assert.deepEqual(s.errors, []);
});

test('a collection chosen and a paper opened wait for the library in front while it loads, though another tab has that library already', async () => {
  const s = await scene(); s.pdf(22, false); s.paper(1); s.paper(2, 'book', 22);
  const win = s.window({tabs: []}), first = library(win, [1]); await s.settle();
  const goOn = s.hold(), second = library(win, [1]), view = win.ZoteroPane.getLibraryView(second); await s.settle();
  assert.ok(win.ZoteroPane.libraryView === view); assert.ok(win.ZoteroPane.itemsView); assert.equal(win.ZoteroPane.collectionsView, null, 'its list is there, the tree beside it is not yet');
  const asked = [s.plugin.openCollection(win, 8), s.plugin.libraries[0].openItem(2)]; await s.settle();
  assert.deepEqual(win.viewed, []); assert.deepEqual(win.ZoteroPane.getLibraryView(first).collectionsView.chosen, []);
  goOn(); await Promise.all(asked);
  assert.deepEqual(view.collectionsView.chosen, [{id: 8}]); assert.deepEqual(win.viewed.map(([id]) => id), [2]); assert.equal(win.Zotero_Tabs._tabs.length, 2);
  assert.deepEqual(s.errors, []);
});

test('a library that is closed, or taken out of its tab after a day, is let go of: its list, and the rows drawn anew', async () => {
  const s = await scene(); s.paper(1);
  // A journal the plugin knows has its name in the publisher's colour, and a title can be set in bold.
  s.plugin.journalIdentityOf = () => ({identity: {family: 'science'}}); s.plugin.palette = () => ({dark: false}); s.plugin.journalIdentity = {colours: () => ({ink: '#c00'})};
  const win = s.window({tabs: []}), first = library(win, [1]); await s.settle();
  const state = s.plugin.windows.get(win), journal = view => { const cell = win.document.createElement('span'); cell.className = 'cell publicationTitle'; cell.textContent = 'A journal'; s.row(view, 0).appendChild(cell); };
  const look = async tab => { journal(win.ZoteroPane.getLibraryView(tab)); s.plugin.rollTable(win, state); await state.poll(); };
  const held = () => ['venueColors', 'titleWeights', 'titlePositions', 'highlightRows', 'titleNodes', 'rolledLists'].flatMap(name => [...(state[name]?.keys() || [])].map(node => [name, win.document.contains(node)]));
  await look(first); assert.ok(held().some(([name]) => name === 'venueColors')); assert.ok(held().some(([name]) => name === 'rolledLists'));
  for (const leave of [tab => win.Zotero_Tabs.close(tab), tab => { win.Zotero_Tabs.select(first); win.Zotero_Tabs.unload(tab); }, () => { for (let n = 0; n < 3; n++) win.ZoteroPane.itemsView.tree.invalidate(); win.Zotero_Tabs.select(first); }]) {
    const tab = library(win, [1]); await s.settle(); await look(tab); leave(tab); await s.settle();
    await state.poll(); assert.deepEqual(held().filter(([, there]) => !there), []);
  }
  assert.ok(held().some(([name]) => name === 'rolledLists'), 'what is still there is still known');
  assert.deepEqual(s.errors, []);
});

test('a list searched for one journal: the way of searching is this window\'s, and comes back when the box is cleared', async () => {
  const s = await scene(); s.paper(1);
  const win = s.window({tabs: []}), other = s.window({tabs: ['library']}), tab = library(win, [1]); await s.settle();
  const modes = new Map([[win, 'titleCreatorYear'], [other, 'titleCreatorYear']]), asked = [];
  s.Z.Prefs.getForWindow = (w, name) => name === 'search.quicksearch-mode' ? modes.get(w) : undefined; s.Z.Prefs.setForWindow = (w, name, value) => modes.set(w, value);
  s.plugin.say = () => {};
  const view = win.ZoteroPane.getLibraryView(tab), search = view.getElement('zotero-tb-search'), box = win.document.createElement('input');
  search.searchTextbox = box; let text = ''; Object.defineProperty(box, 'value', {get: () => text, set: value => { text = value; }});
  win.ZoteroPane.search = async () => { asked.push([box.value, modes.get(win)]); };
  await s.plugin.filterListBy(win, 'Journal of "Made Up"');
  assert.deepEqual(asked, [['Journal of Made Up', 'fields']]); assert.equal(modes.get(other), 'titleCreatorYear');
  box.value = ''; s.fire(win, box, 'input');
  assert.equal(modes.get(win), 'titleCreatorYear');
});
