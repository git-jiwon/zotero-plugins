/* A small Zotero 11 for the tests: several main windows, each with a tab bar of its own, and open PDFs that move from
   one window to another with their page. Only the rules the plugin meets are kept, the way Zotero 11.0's tabs.js,
   tabBar.js and reader.js have them. Nothing here is a real library: the papers are named Paper 11, Paper 12 and so on.
   `parseHTML` is linkedom's, handed in so that the other plugin's tests can use this file with their own copy. */
const BAR = 36, TAB = 200;

export function zotero11(parseHTML) {
  // Each document has a plain window object of its own around it, so that two windows share nothing.
  const page = html => { const {window, document} = parseHTML(html); document.createXULElement = tag => document.createElement(tag); return {document, Event: window.Event}; };
  const windows = [], loads = [], unloads = [], views = [], opened = [], later = [], errors = [];
  let made = 0, held = null;
  const id = what => what + '-' + (++made);
  // Every library that loads from now on stops half way, its list there and its tree not, until the test lets it go on.
  const hold = () => { let go; held = new Promise(done => { go = () => { held = null; done(); }; }); return go; };

  const Z = {
    rtl: false, platformMajorVersion: 153,
    logError: error => errors.push(error),
    Notifier: {seen: new Map(), registerObserver(ref) { const n = this.seen.size + 1; this.seen.set(n, ref); return n; }, unregisterObserver(n) { this.seen.delete(n); },
      trigger(event, type, ids, extra) { for (const ref of [...this.seen.values()]) ref.notify(event, type, ids, extra); }},
    items: new Map(),
    Items: {get: key => Z.items.get(key), getByLibraryAndKeyAsync: async (library, key) => [...Z.items.values()].find(i => i.libraryID === library && i.key === key)},
    // The window used last; when that one has no library, the one used last of those that have.
    getMainWindow: () => { const open = Z.getMainWindows().sort((a, b) => b.used - a.used); return (open[0]?.ZoteroPane.libraryView ? open[0] : open.find(win => win.ZoteroPane.libraryView) || open[0]) || null; },
    getMainWindows: () => windows.filter(win => !win.closed),
    Reader: {
      _readers: [], _registeredListeners: [],
      registerEventListener(type, handler, pluginID) { this._registeredListeners.push({type, handler, pluginID}); },
      _unregisterEventListenerByPluginID(which) { this._registeredListeners = this._registeredListeners.filter(l => l.pluginID !== which); },
      getByTabID: tabID => Z.Reader._readers.find(r => r.tabID === tabID) || null,
      async open(itemID, location, options = {}) {
        const win = options.window || Z.getMainWindow();
        opened.push({itemID, location, ...options, window: win});
        return reader(win, itemID, {index: options.tabIndex, select: !options.openInBackground});
      }
    },
    // A new main window: its plugins are told first, and only then does it open its tabs.
    openMainWindow(args = {}) {
      const win = openWindow({tabs: [], geometry: args.geometry});
      win.args = args;
      later.push(async () => {
        for (const load of loads) load(win);
        if (args.movedTab) {
          const from = windows.find(w => w.Zotero_Tabs.windowID === args.movedTab.windowID);
          if (!await from?.Zotero_Tabs.moveToWindow(args.movedTab.tabID, win)) win.Zotero_Tabs.addLibraryTab();
        } else if (args.readerTabState) reader(win, args.readerTabState.itemID);
        else win.Zotero_Tabs.addLibraryTab();
      });
      return win;
    }
  };

  function openWindow({tabs = ['library'], geometry} = {}) {
    const {document, Event} = page('<!DOCTYPE html><html><head></head><body><div id="tab-bar-container"><div class="tab-bar-inner-container"><div class="pinned-tabs"><div class="tabs"></div></div>' +
      '<div class="tabs-wrapper"><div class="tabs"></div></div></div></div><div id="tabs-deck"></div><menupopup id="zotero-itemmenu"></menupopup><menupopup id="menu_ToolsPopup"></menupopup></body></html>');
    const timers = new Map(), waiting = new Set(), listeners = []; let closing = false;
    const win = {document, Event, closed: false, timers, used: ++made,
      screenX: geometry?.screenX ?? 100, screenY: geometry?.screenY ?? 30, outerWidth: geometry?.width ?? 1400, outerHeight: geometry?.height ?? 900, mozInnerScreenX: geometry?.screenX ?? 100,
      get mozInnerScreenY() { return this.screenY + 6; },
      setInterval(fn) { const n = ++made; timers.set(n, fn); return n; }, clearInterval: n => timers.delete(n),
      setTimeout(fn) { const n = ++made; waiting.add(n); later.push(() => waiting.delete(n) && !win.closed ? fn() : undefined); return n; }, clearTimeout: n => waiting.delete(n),
      addEventListener(type, fn) { listeners.push([type, fn]); }, removeEventListener(type, fn) { const at = listeners.findIndex(([t, f]) => t === type && f === fn); if (at >= 0) listeners.splice(at, 1); },
      moveTo(x, y) { this.screenX = x; this.screenY = y; win.moves.push([x, y]); }, moves: [],
      focus() { win.focused = (win.focused || 0) + 1; win.used = ++made; },
      tick() { for (const fn of [...timers.values()]) fn(); },
      /* In Zotero's order: its libraries go, then the plugins hear of the window, then every tab is closed with it, and
         whoever listens to the window itself comes last. What was timed on it is never heard of again. */
      close() {
        if (win.closed || closing) return; closing = true;
        for (const view of win.ZoteroPane.libraryViews) win.ZoteroPane.unregisterLibraryView(view);
        for (const unload of unloads) unload(win);
        win.Zotero_Tabs.closeAll();
        for (const [type, fn] of [...listeners]) if (type === 'unload') fn();
        win.closed = true; timers.clear(); waiting.clear();
      }};
    win.window = win;
    win.Zotero_Tabs = tabsOf(win);
    win.ZoteroPane = paneOf(win);
    windows.push(win);
    for (const kind of tabs) if (kind === 'library') win.Zotero_Tabs.addLibraryTab(); else reader(win, kind);
    return win;
  }

  function tabsOf(win) {
    const doc = win.document, deck = doc.getElementById('tabs-deck'), bar = doc.getElementById('tab-bar-container');
    const [pinnedRow, row] = bar.querySelectorAll('.tabs');
    const rect = (left, top, width, height) => ({left, top, width, height, right: left + width, bottom: top + height});
    const tabs = {
      windowID: id('win'), selectedID: null, _tabs: [], get numTabs() { return this._tabs.length; },
      parseTabType(type) { const [tabContentType, tabState] = String(type || '').split('-'); return {tabContentType, tabState}; },
      // The work panel's and other plugins' tabs have none of these, so Zotero leaves them where they are.
      _hasHook: (type, action) => ['reader', 'note', 'library'].includes(type) && ['moveToNewWindow', 'transfer', 'restoreState'].includes(action),
      _getTab(which) { const tabIndex = this._tabs.findIndex(t => t.id === which); return {tab: this._tabs[tabIndex], tabIndex}; },
      isLibraryTab(which) { return this.parseTabType(this._getTab(which).tab?.type).tabContentType === 'library'; },
      get selectedIsLibrary() { return this.isLibraryTab(this.selectedID); },
      get selectedType() { return this._getTab(this.selectedID).tab?.type; },
      getTabIDByItemID(itemID) { return this._tabs.find(t => t.data?.itemID === itemID)?.id; },
      _getFirstUnpinnedIndex() { const at = this._tabs.findIndex(t => !t.pinned); return at === -1 ? this._tabs.length : at; },
      canClose(which) { const {tab} = this._getTab(which || this.selectedID); return !!tab && tab.closable && !tab.pinned && (this._tabs.length > 1 || Z.getMainWindows().some(w => w !== win)); },
      getLoadPromise(which) { return this._getTab(which).tab?.loading || null; },
      add({id: given, type, title = '', data = {}, index, select, onClose, pinned = false}) {
        const first = this._getFirstUnpinnedIndex(), tab = {id: given || id('tab'), type, title, data, onClose, pinned, closable: true, movable: true};
        index = index === undefined ? (pinned ? first : this._tabs.length) : pinned ? Math.min(index, first) : Math.max(index, first);
        const container = doc.createElement('tab-content'); container.id = tab.id; deck.appendChild(container);
        this._tabs.splice(index, 0, tab); this._update();
        Z.Notifier.trigger('add', 'tab', [tab.id], {[tab.id]: {windowID: this.windowID, type}});
        if (select) this.select(tab.id);
        return {id: tab.id, container};
      },
      // A library tab gets its library when it is first shown.
      addLibraryTab({title = 'My Library', select = true, index, pinned, papers} = {}) { return this.add({type: 'library-unloaded', title, select, index, pinned, data: papers ? {papers} : {}}).id; },
      selectLibraryTab() { const tab = this._getTab(win.ZoteroPane.libraryView?.tabID).tab || this._tabs.find(t => this.isLibraryTab(t.id)); if (tab) this.select(tab.id); else win.ZoteroPane.newLibraryTab(); },
      select(which) {
        const {tab} = this._getTab(which); if (!tab) throw new Error('no such tab');
        if (tab.type === 'library-unloaded') { tab.type = 'library-loading'; tab.loading = libraryView(win, tab).then(() => { tab.type = 'library'; }); }
        this.selectedID = which; tab.used = ++made;
        const view = win.ZoteroPane.getLibraryView(which); if (view) win.ZoteroPane.setActiveLibraryView(view);
        this._update(); Z.Notifier.trigger('select', 'tab', [which], {});
      },
      // What is saved of the tabs, and what of it a window opened again can make: a tab of a type of its own is passed over.
      getState() { return this._tabs.map(tab => ({type: tab.type.replace(/-(unloaded|loading)$/, ''), title: tab.title, data: tab.data, ...(tab.id === this.selectedID ? {selected: true} : {})})); },
      restoreState(saved) { for (const tab of saved) if (this._hasHook(this.parseTabType(tab.type).tabContentType, 'restoreState')) this.add({type: tab.type + '-unloaded', title: tab.title, data: tab.data}); },
      // A library not shown for long is taken out of its tab, and made again when the tab is next shown.
      unload(which) { const {tab, tabIndex} = this._getTab(which); this.close(which, {skipHistory: true, skipWindowClose: true}); this.add({id: which, type: tab.type + '-unloaded', title: tab.title, data: tab.data, index: tabIndex, pinned: tab.pinned}); },
      closeAll() { this.close(this._tabs.filter(tab => tab.closable).map(tab => tab.id), {skipHistory: true, skipWindowClose: true}); },
      // The tabs that can be opened again, as Zotero remembers them: by what was closed together.
      history: [],
      // Closing a window's last tab closes the window.
      close(ids, {skipHistory = false, skipWindowClose = false} = {}) {
        ids = Array.isArray(ids) ? ids : [ids || this.selectedID];
        for (const which of ids) { const {tab} = this._getTab(which); if (tab && !tab.closable) throw new Error(`Tab '${which}' cannot be closed`); }
        for (const which of ids) {
          const {tab, tabIndex} = this._getTab(which); if (!tab) continue;
          if (which === this.selectedID) { const next = [...this._tabs.slice(tabIndex + 1), ...this._tabs.slice(0, tabIndex).reverse()].find(t => !ids.includes(t.id)); if (next) this.select(next.id); }
          this._tabs.splice(this._tabs.indexOf(tab), 1); tab.onClose?.();
          const view = win.ZoteroPane.getLibraryView(which); if (view) win.ZoteroPane.unregisterLibraryView(view);
          later.push(() => doc.getElementById(which)?.remove());
        }
        if (!skipHistory) this.history.push([...ids]);
        this._update();
        Z.Notifier.trigger('close', 'tab', [ids], {});
        if (!skipWindowClose && !this._tabs.length) win.close();
      },
      // Pinned tabs move among the pinned ones, the others after them; `to` is the place to put it before.
      move(which, to) {
        const {tab, tabIndex} = this._getTab(which); if (!tab) return; if (!tab.movable) throw new Error('cannot be moved');
        const first = this._getFirstUnpinnedIndex(); to = tab.pinned ? Math.min(to, first) : Math.max(to, first);
        if (to === tabIndex) return; if (to > tabIndex) to--;
        this._tabs.splice(tabIndex, 1); this._tabs.splice(to, 0, tab); this._update();
      },
      setPinned(which, pinned) { const {tab, tabIndex} = this._getTab(which); this._tabs.splice(tabIndex, 1); tab.pinned = pinned; this._tabs.splice(this._getFirstUnpinnedIndex(), 0, tab); this._update(); },
      // A loaded PDF goes with its page, at once; one not yet loaded is made anew in the other window, a moment later.
      async moveToWindow(which, target, index) {
        const {tab} = this._getTab(which); if (!tab || tab.pinned || target === win || !this._hasHook(this.parseTabType(tab.type).tabContentType, 'transfer')) return null;
        const open = Z.Reader.getByTabID(which); let moved;
        if (open) moved = open.moveToWindow(target, index);
        else { await null; moved = target.Zotero_Tabs.add({type: tab.type, title: tab.title, data: {...tab.data}, index, select: true}).id; }
        this.close(which); target.focus(); return moved;
      },
      _onTabTearOff(which, screenX, screenY) {
        const {tab} = this._getTab(which); if (!tab) return;
        tabs.tornOff.push([which, screenX, screenY]);
        if (this._tabs.length === 1) { win.moveTo(screenX, screenY); return; }
        const type = this.parseTabType(tab.type).tabContentType; if (tab.pinned || !this._hasHook(type, 'moveToNewWindow')) return;
        const geometry = {screenX, screenY, width: win.outerWidth, height: win.outerHeight};
        // The tab stays in this window until the new one is up.
        if (Z.Reader.getByTabID(which)) { Z.openMainWindow({movedTab: {windowID: this.windowID, tabID: which}, geometry}); return; }
        this.close(which); Z.openMainWindow(type === 'reader' ? {readerTabState: {...tab.data}, geometry} : {geometry});
      },
      tornOff: [],
      _onTabDropFromWindow(windowID, which, index) { return Z.getMainWindows().find(w => w.Zotero_Tabs.windowID === windowID)?.Zotero_Tabs.moveToWindow(which, win, index).catch(Z.logError); },
      // The tab bar drawn: every tab in the row, and a pinned one in the pinned row as well. A tab keeps its node.
      _update() {
        for (const [host, list] of [[pinnedRow, this._tabs.filter(t => t.pinned)], [row, this._tabs]]) {
          const had = new Map([...host.children].map(n => [n.getAttribute('data-id'), n]));
          for (const [n, tab] of list.entries()) {
            const node = had.get(tab.id) || doc.createElement('div'); had.delete(tab.id);
            node.className = 'tab' + (tab.id === this.selectedID ? ' selected' : '') + (tab.pinned ? ' pinned' : ''); node.setAttribute('data-id', tab.id); node.setAttribute('draggable', 'true');
            node.getBoundingClientRect = () => rect(80 + n * TAB, 0, TAB, BAR); host.appendChild(node);
          }
          for (const gone of had.values()) gone.remove();
        }
      }
    };
    bar.getBoundingClientRect = () => rect(0, 0, win.outerWidth, BAR + 6);
    row.getBoundingClientRect = pinnedRow.getBoundingClientRect = () => rect(80, 0, Math.max(TAB, tabs._tabs.length * TAB), BAR);
    // Zotero's own drag handlers, on the row: they come after whatever listens on the bar while the event goes down.
    let held = null, grab = null;
    const types = event => [...(event.dataTransfer?.types || [])];
    bar.addEventListener('dragstart', event => {
      const node = event.target.closest('.tab'), at = node.getBoundingClientRect(), strip = row.getBoundingClientRect(); held = node.getAttribute('data-id');
      grab = {x: event.clientX - at.left + strip.left + win.mozInnerScreenX - win.screenX, y: event.clientY + win.mozInnerScreenY - win.screenY};
      event.dataTransfer.setData(tabs._getTab(held).tab.pinned ? 'zotero/pinned-tab' : 'zotero/tab', JSON.stringify({windowID: tabs.windowID, id: held}));
    });
    bar.addEventListener('dragend', event => {
      const which = held; held = null; const {dataTransfer: data, screenX: x, screenY: y} = event;
      if (!which || data.mozUserCancelled || data.dropEffect !== 'none') return;
      const strip = row.getBoundingClientRect();
      if (x > win.screenX && x < win.screenX + win.outerWidth && y > win.screenY && y < win.mozInnerScreenY + strip.bottom + strip.height * 1.5) return;
      tabs._onTabTearOff(which, x - grab.x, y - grab.y);
    });
    bar.addEventListener('drop', event => {
      if (!types(event).includes('zotero/tab')) return;
      event.preventDefault(); const from = JSON.parse(event.dataTransfer.getData('zotero/tab'));
      if (from.windowID !== tabs.windowID) tabs._onTabDropFromWindow(from.windowID, from.id, tabs._tabs.length);
    });
    return tabs;
  }

  /* The library of a window is in its tabs, and ZoteroPane speaks for the one shown last; with every library tab closed
     there is none. */
  function paneOf(win) {
    const all = []; let active = null;
    const used = view => win.Zotero_Tabs._getTab(view.tabID).tab?.used || 0, latest = list => list.reduce((a, b) => a && used(a) > used(b) ? a : b, null);
    const pane = {
      get libraryView() { return active; }, get libraryViews() { return [...all]; },
      getLibraryView: tabID => all.find(view => view.tabID === tabID) || null,
      getLibraryViewForLibrary(libraryID) {
        const ready = all.filter(view => view.loaded), shows = view => view.collectionsView.getSelectedLibraryIDs().includes(libraryID), now = ready.includes(active) ? active : null;
        return now && shows(now) ? now : latest(ready.filter(shows)) || now;
      },
      async openLibraryViewForLibrary(libraryID) { let view = pane.getLibraryViewForLibrary(libraryID); if (!view) { win.Zotero_Tabs.selectLibraryTab(); view = await pane.waitForLibraryView(win.Zotero_Tabs.selectedID); } return view; },
      async waitForLibraryView(tabID) { await win.Zotero_Tabs.getLoadPromise(tabID); return pane.getLibraryView(tabID); },
      registerLibraryView(view) { all.push(view); active ||= view; },
      // Plugins are told while ZoteroPane still speaks for the one that goes.
      unregisterLibraryView(view) { all.splice(all.indexOf(view), 1); for (const tell of views) tell(win, view, true); if (active === view) active = latest(all); },
      setActiveLibraryView(view) { active = view; },
      newLibraryTab: () => win.Zotero_Tabs.addLibraryTab(),
      getSelectedCollections: () => pane.collectionsView.getSelectedCollections(),
      getSelectedItems(asIDs, {libraryTabOnly = false} = {}) {
        if (libraryTabOnly || win.Zotero_Tabs.selectedType === 'library') return pane.itemsView ? pane.itemsView.getSelectedItems(asIDs) : [];
        const open = Z.Reader.getByTabID(win.Zotero_Tabs.selectedID); return open ? [asIDs ? open.itemID : Z.items.get(open.itemID)] : [];
      },
      selectItem: (itemID, options) => pane.selectItems([itemID], options),
      async selectItems(ids, {noTabSwitch} = {}) {
        const view = await pane.openLibraryViewForLibrary(Z.items.get(ids[0]).libraryID);
        view.itemsView.chosen = [...ids]; view.itemsView.tree.invalidate(); if (!noTabSwitch) win.Zotero_Tabs.select(view.tabID); return true;
      },
      async viewItems(items, event, options = {}) {
        // It asks the library shown whether it can be edited, and there has to be one.
        if (!pane.collectionsView.editable) return;
        for (const item of items) win.viewed.push([item.id, options]);
      }
    };
    win.viewed = [];
    for (const part of ['itemsView', 'collectionsView', 'itemPane']) Object.defineProperty(pane, part, {configurable: true, get: () => active?.[part] ?? null});
    return pane;
  }

  /* The library in a tab: a toolbar, a list of papers and an item pane, all in one row. The window's first one has Zotero's plain ids;
     each further one ends every id with its tab's, and all have the plain id as a class. */
  const PARTS = ['zotero-items-toolbar', 'zotero-tb-add', 'zotero-tb-lookup', 'zotero-tb-attachment-add', 'zotero-tb-note-add', 'zotero-tb-search', 'zotero-items-tree', 'zotero-item-pane', 'zotero-editpane-info-box', 'zotero-trees'];
  async function libraryView(win, tab) {
    const doc = win.document, view = doc.createElement('library-view'), ending = win.ZoteroPane.libraryViews.length ? '-' + tab.id : '', named = part => `id="${part + ending}" class="${part}"`;
    view.innerHTML = `<hbox ${named('zotero-trees')}><hbox ${named(PARTS[0])}>${PARTS.slice(1, 6).map(part => `<toolbarbutton ${named(part)}></toolbarbutton>`).join('')}</hbox><div ${named('zotero-items-tree')}></div><div ${named('zotero-item-pane')}><div ${named('zotero-editpane-info-box')}></div></div></hbox>`;
    Object.assign(view, {loaded: false, getElement: part => view.querySelector('#' + (PARTS.includes(part) ? part + ending : part))});
    Object.defineProperty(view, 'tabID', {value: tab.id});
    doc.getElementById(tab.id).appendChild(view); win.ZoteroPane.registerLibraryView(view);
    if (win.Zotero_Tabs.selectedID === tab.id) win.ZoteroPane.setActiveLibraryView(view);
    await null;
    // Its list comes first, then the tree on the left, and only then has it loaded.
    view.itemsView = listOf(win, view, 'item-tree-main-default' + ending, tab.data.papers || []);
    await held;
    view.collectionsView = {editable: true, chosen: [], getSelectedLibraryIDs: () => [1], getSelectedCollections() { return this.chosen; }, async selectCollection(id) { this.chosen = [{id}]; }};
    view.itemPane = view.getElement('zotero-item-pane');
    await null;
    if (!doc.contains(view)) return;
    view.loaded = true; for (const tell of views) tell(win, view, false);
  }

  /* Its list. The rows are made of what the plugins' columns say, and made again when the list is told to. */
  const COLUMNS = [{dataKey: 'title'}, {dataKey: 'year', staticWidth: true, width: 60}, {dataKey: 'venue'}];
  function listOf(win, view, id, papers) {
    const doc = win.document, host = view.getElement('zotero-items-tree');
    host.innerHTML = `<div id="${id}" class="virtualized-table"><div class="virtualized-table-header">${COLUMNS.map(c => `<div class="cell ${c.dataKey}"><span>${c.dataKey}</span></div>`).join('')}</div>` +
      '<div class="virtualized-table-body"><div class="windowed-list"></div></div></div>';
    const list = host.querySelector('.windowed-list'), body = host.querySelector('.virtualized-table-body');
    Object.defineProperty(body, 'clientWidth', {value: 516, configurable: true});
    const rules = {title: {flexBasis: '284px'}, year: {minWidth: '60px'}, venue: {flexBasis: '184px'}};
    const itemsView = {
      id, collectionTreeRows: [{}], chosen: [], drawn: 0,
      getRow: n => ({ref: Z.items.get(papers[n])}), getSelectedItems: asIDs => itemsView.chosen.map(key => asIDs ? key : Z.items.get(key)), invalidateRowCache() {},
      async refreshAndMaintainSelection() { itemsView.tree.invalidate(); },
      tree: {props: {id}, _jsWindow: {overscanCount: 2}, _getVisibleColumns: () => COLUMNS,
        _columns: {onResize() {}, _columns: COLUMNS, _stylesheet: {sheet: {cssRules: [{style: rules.title}, {style: rules.year}, {style: rules.venue}]}}, _columnStyleMap: {title: 0, year: 1, venue: 2}},
        invalidate() {
          itemsView.drawn++;
          list.replaceChildren(...papers.map((key, n) => { const row = doc.createElement('div'), item = Z.items.get(key); row.id = `${id}-row-${n}`; row.className = 'row' + (itemsView.chosen.includes(key) ? ' selected' : '');
            row.innerHTML = `<span class="cell title"><span class="cell-icon"></span><span class="cell-text">${item.getField?.('title') || ''}</span></span><span class="cell year"></span><span class="cell venue"></span>`; return row; }));
        }}
    };
    itemsView.tree.invalidate();
    return itemsView;
  }

  /* An open PDF: its page has a toolbar the plugins are asked about once, when it is drawn, and one page of paper. */
  function reader(win, itemID, {index, select = true} = {}) {
    const inner = page('<!DOCTYPE html><html><body><div class="toolbar"><div class="custom-sections"></div></div><div class="page" data-page-number="1"></div></body></html>'), doc = inner.document;
    // linkedom's <select> has no value setter; the plugin's menu sets one.
    const make = doc.createElement.bind(doc);
    doc.createElement = tag => { const el = make(tag); if (tag === 'select') Object.defineProperty(el, 'value', {value: '', writable: true}); return el; };
    // linkedom's styles know no priorities; a page of the PDF has one that does.
    const style = new Map();
    Object.defineProperty(doc.querySelector('.page'), 'style', {value: {getPropertyValue: k => style.get(k)?.[0] || '', getPropertyPriority: k => style.get(k)?.[1] || '', setProperty: (k, v, p = '') => { style.set(k, [v, p]); }, removeProperty: k => { style.delete(k); }}});
    const core = {_state: {colorScheme: null, lightTheme: {id: 'snow'}, darkTheme: {id: 'black'}, customThemes: [], annotations: [], sidebarOpen: true, primaryViewStats: {pageIndex: 3, pagesCount: 10}},
      toggleSidebar(on) { this._state.sidebarOpen = on; }, setColorScheme(v) { this._state.colorScheme = v; }, setCustomThemes(v) { this._state.customThemes = v; },
      setLightTheme(v) { this._state.lightTheme = v ? {id: v} : null; }, setDarkTheme(v) { this._state.darkTheme = v ? {id: v} : null; }, _updateState() {}};
    core._primaryView = {_iframeWindow: {document: doc}};
    if (!Z.items.has(itemID)) Z.items.set(itemID, {id: itemID, key: 'PDF' + itemID, libraryID: 1, isAttachment: () => true});
    const self = {itemID, type: 'pdf', _window: win, _iframeWindow: {document: doc, closed: false, Event: inner.Event}, _internalReader: core, navigations: [], navigate: async at => { self.navigations.push(at); },
      /* The page goes along as it is: the new tab is added, the reader is that window's from here on, nobody is asked
         about its toolbar again, and the tab it had is closed by the caller. */
      moveToWindow(target, at) {
        const {tab} = self._window.Zotero_Tabs._getTab(self.tabID); tab.onClose = null;
        const added = target.Zotero_Tabs.add({type: 'reader', title: tab.title, data: {...tab.data}, index: at, onClose, select: false});
        self._window = target; self.tabID = added.id; target.Zotero_Tabs.select(added.id); return added.id;
      }};
    const onClose = () => { Z.Reader._readers = Z.Reader._readers.filter(r => r !== self); };
    self.tabID = win.Zotero_Tabs.add({type: 'reader', title: 'Paper ' + itemID, data: {itemID}, index, onClose, select}).id;
    Z.Reader._readers.push(self);
    self.draw = () => { const box = doc.querySelector('.custom-sections'); box.replaceChildren();
      for (const {type, handler} of Z.Reader._registeredListeners) if (type === 'renderToolbar') { const section = doc.createElement('div'); section.className = 'section'; box.appendChild(section); handler({reader: self, doc, params: {}, append: (...nodes) => section.append(...nodes)}); } };
    self.draw();
    return self;
  }

  const fire = (win, node, type, props = {}) => { const event = new win.Event(type, {bubbles: true, cancelable: true}); for (const [k, v] of Object.entries(props)) Object.defineProperty(event, k, {value: v, configurable: true}); node.dispatchEvent(event); return event; };
  // Everything that was put off: new windows coming up, tabs' contents taken out, timers.
  const settle = async () => { for (let turn = 0; turn < 12; turn++) { while (later.length) await later.shift()(); await new Promise(done => setImmediate(done)); } };
  /* A tab dragged from where it is held and let go: `over` is what it is let go on. A PDF page takes every drag, a tab
     bar takes a tab, and anything else takes nothing. */
  async function drag(win, tabID, {x, y, over = null, cancelled = false}) {
    const node = win.document.querySelector(`.tabs-wrapper .tab[data-id="${tabID}"]`), at = node.getBoundingClientRect(), data = new Map();
    const dataTransfer = {effectAllowed: 'move', dropEffect: 'none', mozUserCancelled: cancelled, get types() { return [...data.keys()]; }, setData: (k, v) => data.set(k, v), getData: k => data.get(k) || ''};
    fire(win, node, 'dragstart', {dataTransfer, clientX: at.left + 50, clientY: 20});
    if (over === 'page') dataTransfer.dropEffect = 'move';
    if (over?.document && !cancelled) { dataTransfer.dropEffect = 'move'; fire(over, over.document.querySelector('.tabs-wrapper .tabs'), 'drop', {dataTransfer}); }
    // A node that has left the page (its tab moved at once) is told nothing.
    if (win.document.contains(node)) fire(win, node, 'dragend', {dataTransfer, screenX: x, screenY: y});
    await settle();
  }
  return {Z, windows, opened, errors, later, openWindow, reader, drag, fire, settle, hold, onLoad: fn => loads.push(fn), onUnload: fn => unloads.push(fn), onView: fn => views.push(fn), open: () => Z.getMainWindows()};
}
