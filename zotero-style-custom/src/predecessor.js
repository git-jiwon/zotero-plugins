/* What Zotelier is made from: Style Custom (Jae Yoon Sung, MIT).

   Zotelier keeps its settings, records and files under the names Style Custom gave them, so whoever changes from one to
   the other loses nothing. It also means that only one of the two may run at a time: each holds style-custom.json in
   memory and writes the whole of it, and the second to write would undo the first.

   bootstrap.js loads this file before any other. While Style Custom is on, nothing of Zotelier is started. The user is
   asked once, and Zotelier starts when Style Custom has been turned off, here or in Zotero's plugin list, and has
   written its file. Style Custom turned on later stops Zotelier in the same way.

   One thing does go by a plugin's id: Zotero saves the width, order and visibility of a plugin's columns under it. Those
   entries are copied to Zotelier's id once, before its columns are registered. */
(function (root) {
  'use strict';
  const STYLE_CUSTOM = 'style-custom@sungjaeyoon.dev';
  const CARRIED = 'extensions.style-custom.columnsCarried';
  // Zotero's reasons for ending a plugin that mean it stays off (chrome/content/zotero/xpcom/plugins.js). An update
  // ends a plugin too, and starts it again.
  const DISABLED = 4, UNINSTALLED = 6;
  // How long Style Custom may take to end before Zotelier starts without its word.
  const PATIENCE_MS = 30000;

  /* Zotero's key for a plugin's column is CSS.escape(id + '-' + dataKey). The @ and the dots of an id take a backslash;
     what follows the id is copied as it is. */
  const prefixOf = id => String(id).replace(/[^\w-]/g, '\\$&') + '-';

  /* One item list's saved columns are {key: {dataKey, width, hidden, ordinal, sortDirection}}. Each of `from` that belongs
     to one plugin is written into `into` under the other's key. A key that is there already is the other's own, and the
     old entries stay for whoever goes back. */
  function copyColumns(from, into, oldID, newID) {
    const old = prefixOf(oldID), own = prefixOf(newID);
    let copied = 0;
    for (const [key, saved] of Object.entries(from || {})) {
      if (!key.startsWith(old) || !saved || typeof saved !== 'object') continue;
      const mine = own + key.slice(old.length);
      if (mine in into) continue;
      // Zotero lays the saved entry over the column, its dataKey with it: the old one would make it a column nobody has.
      into[mine] = 'dataKey' in saved ? { ...saved, dataKey: mine } : { ...saved };
      copied++;
    }
    return copied;
  }

  // The column layouts saved in the panel name each column by the same key.
  function renameViews(groups, newID) {
    const old = prefixOf(STYLE_CUSTOM), own = prefixOf(newID);
    let renamed = 0;
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const column of Array.isArray(group?.columns) ? group.columns : []) {
        if (typeof column?.dataKey !== 'string' || !column.dataKey.startsWith(old)) continue;
        column.dataKey = own + column.dataKey.slice(old.length);
        renamed++;
      }
    }
    return renamed;
  }

  const QUESTION = 'Style Custom이 켜져 있어 Zotelier는 멈춰 있습니다. 두 플러그인은 설정과 기록을 같은 곳에 두기 때문에 한 번에 하나만 켤 수 있습니다.\n\nStyle Custom을 끄고 Zotelier를 시작할까요? 설정과 읽은 기록, 열 배치는 그대로 이어집니다. Style Custom은 꺼진 채로 남으며, 도구 → Plugins에서 지우거나 다시 켤 수 있습니다.';
  const YES = 'Style Custom 끄고 시작', LATER = '나중에';

  /* `start` starts Zotelier and `stop` ends it, `words()` gives the translator, `later(fn, ms)` is a timer, and
     `modules(url)` reads one of Zotero's own modules. */
  function create({ Zotero, Services, io, paths, addons, id, words, start, stop, later, modules = () => ({}) }) {
    let aside = false, ended = false;
    const log = error => { try { Zotero.logError(error); } catch (_) { } };
    const styleCustom = () => addons.getAddonByID(STYLE_CUSTOM);
    const isOn = async () => !!(await styleCustom())?.isActive;

    /* ---- one at a time ---- */
    async function standAside() {
      aside = true;
      // Before Style Custom ends: some versions of Zotero forget a column's entry once nobody has the column.
      try { await remember(); } catch (error) { log(error); }
      void ask().catch(log);
    }
    function begin() {
      if (!aside || ended) return;
      aside = false;
      void Promise.resolve().then(start).catch(log);
    }
    function giveWay() {
      if (aside || ended) return;
      aside = true;
      void Promise.resolve().then(stop).catch(log).then(() => ask(true)).catch(log);
    }
    async function ask(turnedOn = false) {
      await Zotero.uiReadyPromise;
      if (!aside || ended) return;
      if (!turnedOn && !await isOn()) { begin(); return; }
      // "Later" leaves Zotelier off until Style Custom is turned off in Zotero's list, or until the next start asks again.
      if (!question()) return;
      const addon = await styleCustom();
      if (addon?.isActive) await addon.disable();
      later(() => void isOn().then(on => { if (!on) begin(); }).catch(log), PATIENCE_MS);
    }
    function question() {
      const prompt = Services.prompt, own = prompt.BUTTON_TITLE_IS_STRING, say = words();
      const window = Services.wm?.getMostRecentWindow?.(null) || Zotero.getMainWindow?.() || null;
      return prompt.confirmEx(window, 'Zotelier', say(QUESTION), prompt.BUTTON_POS_0 * own + prompt.BUTTON_POS_1 * own, say(YES), say(LATER), null, null, {}) === 0;
    }
    // Zotero tells its observers when a plugin's own ending is done, so what Style Custom had to write is written.
    const plugins = { shutdown({ id: which }, reason) { if (which === STYLE_CUSTOM && (reason === DISABLED || reason === UNINSTALLED)) begin(); } };
    // And the add-on manager tells its listeners when a plugin is starting: turned on, installed, or its removal undone.
    const starts = addon => { if (addon?.id === STYLE_CUSTOM && addon.isActive) giveWay(); };
    const changes = { onInstalled: starts, onOperationCancelled: starts, onEnabling(addon) { if (addon?.id === STYLE_CUSTOM) giveWay(); } };
    Zotero.Plugins?.addObserver?.(plugins);
    addons.addAddonListener?.(changes);
    function end() {
      if (ended) return;
      ended = true;
      Zotero.Plugins?.removeObserver?.(plugins);
      addons.removeAddonListener?.(changes);
    }

    /* ---- the columns ---- */
    const kept = new Map();   // an item list's id -> Style Custom's entries in it
    const keep = (list, columns) => {
      const old = prefixOf(STYLE_CUSTOM), own = Object.entries(columns || {}).filter(([key]) => key.startsWith(old));
      if (own.length) kept.set(list, { ...kept.get(list), ...Object.fromEntries(own) });
    };
    const file = () => paths.join(Zotero.Profile.dir, 'treePrefs.json');
    const layouts = async () => await io.exists(file()) ? JSON.parse(await io.readUTF8(file())) : null;
    // A list on screen holds its own copy of its part of the file, and writes it back. A window of Zotero 11 can hold several lists, which share one part.
    const panes = () => (Zotero.getMainWindows?.() || []).map(window => window.ZoteroPane).filter(Boolean);
    const partOf = list => list.prefsId || list.id;
    const lists = () => panes().flatMap(pane => pane.libraryViews ? pane.libraryViews.map(view => view.itemsView) : [pane.itemsView]).filter(list => list && partOf(list) && list._columnPrefs);
    // Zotero 11 reads the file once and holds all of it (TreePrefs), and each window a copy of the parts it shows: they are changed there.
    const held = () => { try { return modules('chrome://zotero/content/modules/treePrefs.mjs').TreePrefs || null; } catch (_) { return null; } };
    async function remember() {
      for (const [list, columns] of Object.entries(await layouts() || {})) keep(list, columns);
      for (const list of lists()) keep(partOf(list), list._columnPrefs);
    }
    async function carryColumns() {
      if (Zotero.Prefs.get(CARRIED, true)) return 0;
      await remember();
      let copied = 0;
      const store = kept.size && panes().some(pane => typeof pane.setItemTreeColumnPrefs === 'function') ? held() : null;
      if (store) for (const [list, columns] of kept) {
        const part = await store.get(list), had = Object.keys(part).length;
        const own = had ? copyColumns(columns, part, STYLE_CUSTOM, id) : 0;
        if (own) { await store.set(list, part); copied += own; }
        for (const pane of panes()) {
          const shown = pane.getItemTreeColumnPrefs?.(list);
          if (shown && copyColumns(columns, shown, STYLE_CUSTOM, id)) pane.setItemTreeColumnPrefs(list, shown);
        }
      }
      const saved = kept.size && !store ? await layouts() : null;
      if (saved) for (const [list, columns] of kept) if (saved[list]) copied += copyColumns(columns, saved[list], STYLE_CUSTOM, id);
      if (copied && saved) await io.writeUTF8(file(), JSON.stringify(saved), { tmpPath: file() + '.tmp' });
      for (const list of lists()) copyColumns(kept.get(partOf(list)), list._columnPrefs, STYLE_CUSTOM, id);
      Zotero.Prefs.set(CARRIED, true, true);
      return copied;
    }
    return Object.freeze({ isOn, standAside, carryColumns, end });
  }

  const api = { create, copyColumns, renameViews, prefixOf, STYLE_CUSTOM };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.StylePredecessor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
