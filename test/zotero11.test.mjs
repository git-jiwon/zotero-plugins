/* Zotero 11 has several main windows, each with its own tab bar and with any number of library tabs. The search is one
   tab in one of them; the buttons are in every library. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseHTML } from "linkedom";
import I18N from "../content/i18n.js";
import Sources from "../content/sources.js";
import { uiHarness, paper } from "./helpers/search-ui-harness.mjs";
import { zotero11 } from "../zotero-style-custom/test/zotero11.mjs";

const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");
function scene() {
	const z = zotero11(parseHTML), errors = [];
	const Zotero = { ...z.Z, ZotPoPI18N: I18N, locale: "en-US", Prefs: { get: () => undefined }, debug() {}, logError: e => errors.push(e), PreferencePanes: { unregister() {} } };
	vm.runInContext(read("src/zotpop.js"), vm.createContext({ Zotero }));
	return { ...z, Zotero, plugin: Zotero.ZotPoP, errors, types: win => win.Zotero_Tabs._tabs.map(t => t.type.replace(/^library-.*/, "library")) };
}

test("the search is one tab: asked for from another window, the window it is in comes forward with it", () => {
	const s = scene(), left = s.openWindow(), right = s.openWindow();
	const id = s.plugin.openSearch(left);
	assert.deepEqual([s.types(left), s.types(right)], [["library", "zotpop-search"], ["library"]]);
	const told = [], browser = left.document.getElementById(id).querySelector("browser");
	browser.contentWindow = { CustomEvent: class { constructor(type) { this.type = type; } }, dispatchEvent: e => told.push(e.type) };
	left.Zotero_Tabs.select(left.Zotero_Tabs._tabs[0].id);
	assert.equal(s.plugin.openSearch(right, { title: "A paper" }), id);
	assert.deepEqual([s.types(left), s.types(right)], [["library", "zotpop-search"], ["library"]], "no second one");
	assert.equal(left.Zotero_Tabs.selectedID, id); assert.equal(left.focused, 1); assert.deepEqual(told, ["zotpop-prefill"], "with the paper it was asked for");
	s.plugin.openSearch(left); assert.equal(left.focused, 1, "in its own window nothing is brought forward");
	// Closed by the user, or gone with its window, it is opened anew where it is asked for.
	left.Zotero_Tabs.close(id); assert.equal(s.plugin.searchTab(), null);
	s.plugin.openSearch(right); assert.equal(s.plugin.searchTab().win === right, true);
	right.close(); assert.equal(s.plugin.searchTab(), null);
	s.plugin.openSearch(left); assert.equal(s.plugin.searchTab().win === left, true);
	assert.deepEqual(s.errors, []);
});

test("the plugin turned off or updated closes its tab in whichever window it is, and never the window with it", () => {
	for (const [reason, stays] of [["ADDON_DISABLE", true], ["ADDON_UPGRADE", true], ["APP_SHUTDOWN", false], [2, false]]) {
		const s = scene(), other = s.openWindow(), win = s.openWindow(), last = s.openWindow();
		s.plugin.openSearch(win); win.Zotero_Tabs.close(win.Zotero_Tabs._tabs[0].id);
		assert.deepEqual(s.types(win), ["zotpop-search"], "the search is all that window has");
		assert.equal(s.Zotero.getMainWindow() === last, true);
		const context = vm.createContext({ Zotero: s.Zotero }); vm.runInContext(read("bootstrap.js"), context);
		context.shutdown({}, reason);
		// While Zotero quits, its windows close with their tabs by themselves: closing this one first would only load a library for nobody.
		assert.equal(win.closed, false); assert.deepEqual(s.types(win), stays ? ["library"] : ["zotpop-search"]); assert.deepEqual(win.Zotero_Tabs.history.length, 1, "the search is not one to reopen");
		assert.deepEqual([other.closed, last.closed], [false, false]); assert.deepEqual([s.types(other), s.types(last)], [["library"], ["library"]]);
		assert.equal(s.Zotero.ZotPoP, undefined); assert.deepEqual(s.errors, []);
	}
});

test("Zotero 9 and 10 bring back every paper of a window that had the search in a tab: what they save of the tabs leaves the search out", () => {
	const { document } = parseHTML('<html><body></body></html>'); document.createXULElement = tag => document.createElement(tag);
	const make = { library: () => "library", reader: data => data.itemID };
	const Tabs = {
		_tabs: [{ id: "library", type: "library" }, { id: "a", type: "reader", data: { itemID: 11 } }],
		add({ type, data, onClose }) { const container = document.body.appendChild(document.createElement("div")); container.id = "search"; this._tabs.push({ id: "search", type, data, onClose }); return { id: "search", container }; }, select() {},
		_getTab(id) { return { tab: this._tabs.find(t => t.id === id) }; },
		close(id) { const tab = this._tabs.find(t => t.id === id); this._tabs = this._tabs.filter(t => t !== tab); tab.onClose?.(); document.getElementById(id)?.remove(); },
		getState() { return this._tabs.map(({ type, data }) => ({ type, data })); },
		// One by one, each by its kind: the first that cannot be made ends it.
		back() { const made = []; try { for (const { type, data } of this.getState()) made.push(make[type](data)); } catch (e) { /* the rest stay closed */ } return made; }
	}, own = Tabs.getState;
	const s = scene(), win = { document, Zotero_Tabs: Tabs, ZoteroPane: {} };
	s.Zotero.getMainWindow = () => win; s.Zotero.getMainWindows = () => [win];
	s.plugin.openSearch(win); Tabs._tabs.push({ id: "b", type: "reader", data: { itemID: 12 } });
	assert.deepEqual(Tabs.back(), ["library", 11, 12], "the paper after the search comes back too"); assert.equal(Tabs._tabs.length, 4);
	// Closed on the tab bar, or with the plugin: Zotero's own way of saving is back. What another add-on put on top stays.
	Tabs.close("search"); assert.equal(Tabs.getState === own, true);
	s.plugin.openSearch(win); assert.equal(Tabs.getState === own, false); s.plugin.closeSearchTab(); assert.equal(Tabs.getState === own, true);
	s.plugin.openSearch(win); const under = Tabs.getState, theirs = function () { return under.call(this); }; Tabs.getState = theirs;
	s.plugin.closeSearchTab({ leaving: true }); assert.equal(Tabs.getState === theirs, true); assert.deepEqual(Tabs.back(), ["library", 11, 12]);
	// Zotero 11 passes over a tab it cannot make.
	const eleven = scene(), newer = eleven.openWindow(), kept = newer.Zotero_Tabs.getState; eleven.plugin.openSearch(newer); assert.equal(newer.Zotero_Tabs.getState === kept, true);
	assert.deepEqual([...s.errors, ...eleven.errors], []);
});

test("the page acts on the window it is a tab in: a paper opens there, and its library is that window's, if it has one", async () => {
	const opened = [], picked = [], asked = [];
	const win = (name, libraryView) => ({ name, Zotero_Tabs: { select: id => picked.push([name, "tab", id]) }, focus: () => picked.push([name, "focus"]), ZoteroPane: { libraryView, selectItem: async id => { picked.push([name, "item", id]); return true; } } });
	const own = win("own", {}), other = win("other", {});
	const importer = { findByTitle: async () => null, getLibraryDOIMap: async () => new Map(), forgetTitleIndex() {}, getCurrentTarget: w => { asked.push(w?.name); return { libraryID: 1, collectionID: null }; },
		localPDF: async (libraryID, rec, itemID) => itemID === 5 ? { itemID, attachmentID: 905, path: "/zotero/storage/AAAA/paper.pdf" } : null };
	const ui = uiHarness({ realRows: true, importer, search: async () => [paper("held", { inLibrary: true, libraryItemID: 5 }), paper("no-file", { inLibrary: true, libraryItemID: 6 })],
		zotero: { ZotPoP: { searchTab: () => ({ id: "tab-1", win: own }) }, getMainWindow: () => other, Reader: { open: async (id, location, options) => { opened.push([id, options.window?.name]); } } } });
	await ui.runSearch();
	for (const r of ui.state.records) { r.inLibrary = true; r.libraryItemID = r.key === "held" ? 5 : 6; }
	ui.render();
	const press = async key => { ui.get("results-body").children.find(tr => tr.dataset.key === key).emit("dblclick"); await new Promise(done => setTimeout(done, 0)); };
	await press("held"); assert.deepEqual(opened, [[905, "own"]]);
	// Zotero 11 brings its library tab forward by itself; "zotero-pane" may not be the one.
	await press("no-file"); assert.deepEqual(picked, [["own", "item", 6]]);
	own.ZoteroPane.libraryView = null; picked.length = 0;
	await press("no-file"); assert.deepEqual(picked, [["other", "focus"], ["other", "item", 6]], "no library in this window: the one Zotero names, brought forward");
	ui.populateTargets?.(); if (asked.length) assert.equal(asked.at(-1), "other");
});

test("where papers are saved: the selected collection, and with several selected their library", () => {
	const context = vm.createContext({ Zotero: { Libraries: { userLibraryID: 1 } } }); vm.runInContext(read("content/importer.js"), context);
	const target = pane => ({ ...context.ZotPoPImporter.getCurrentTarget({ ZoteroPane: pane }) }), refuse = () => { throw new Error("Multiple rows selected"); };
	const pane = (libraries, collections) => ({ getSelectedLibraryID: libraries.length > 1 || collections.length > 1 ? refuse : () => libraries[0], getSelectedCollection: collections.length > 1 ? refuse : () => collections[0],
		getSelectedLibraryIDs: () => libraries, getSelectedCollections: () => collections });
	assert.deepEqual(target(pane([4], [{ id: 40 }])), { libraryID: 4, collectionID: 40 });
	assert.deepEqual(target(pane([4], [{ id: 40 }, { id: 41 }])), { libraryID: 4, collectionID: null }, "not My Library without a word");
	assert.deepEqual(target(pane([4], [])), { libraryID: 4, collectionID: null });
	assert.deepEqual(target(pane([], [])), { libraryID: 1, collectionID: null });
	// Zotero 9 has the calls for one row only.
	assert.deepEqual(target({ getSelectedLibraryID: () => 4, getSelectedCollection: () => undefined }), { libraryID: 4, collectionID: null });
	assert.deepEqual(target({ getSelectedLibraryID: () => 4, getSelectedCollection: () => ({ id: 42 }) }), { libraryID: 4, collectionID: 42 });
	// Zotero 11: a window without a library has no list on the left.
	assert.deepEqual(target({ getSelectedLibraryIDs: () => [], getSelectedCollections: refuse }), { libraryID: 1, collectionID: null });
});

const BUTTONS = ["zotpop-toolbar-button", "zotpop-pdf-button"];
const inToolbar = view => [...view.querySelector(".zotero-items-toolbar").children].map(n => n.className.replace("zotero-tb-button ", ""));
test("every library tab has the two buttons, whenever it is opened, and they go with the plugin", async () => {
	const s = scene(), context = vm.createContext({ Zotero: s.Zotero }); vm.runInContext(read("bootstrap.js"), context);
	s.onLoad(window => context.onMainWindowLoad({ window })); s.onView((window, libraryView, gone) => { if (!gone) context.onLibraryViewLoad({ window, libraryView }); });
	// A new window has no library yet when the plugin is told of it.
	const win = s.Zotero.openMainWindow(); assert.equal(s.plugin.addToLibraries(win), "no library yet"); await s.settle();
	const [first] = win.ZoteroPane.libraryViews;
	assert.deepEqual(inToolbar(first).slice(3), ["zotero-tb-note-add", ...BUTTONS, "zotero-tb-search"], "after Zotero's own tools");
	win.ZoteroPane.newLibraryTab(); await s.settle();
	const [, second] = win.ZoteroPane.libraryViews; assert.deepEqual(inToolbar(second), inToolbar(first));
	for (const name of BUTTONS) {
		assert.equal(win.document.querySelectorAll("#" + name).length, 1, "an id stands once in a window"); assert.equal(first.querySelector("." + name).id, name);
		assert.equal(second.querySelector("." + name).hasAttribute("id"), false);
	}
	context.onLibraryViewLoad({ window: win, libraryView: second }); assert.equal(win.document.querySelectorAll("." + BUTTONS[0]).length, 2, "told twice, added once");
	// Pressed in the second library: the paper chosen there, in the tab of that window.
	const asked = []; s.plugin.openSearch = (window, prefill) => asked.push([window === win, prefill?.title]); s.plugin.fetchPDFs = async window => { asked.push([window === win, "PDF"]); };
	win.ZoteroPane.getSelectedItems = () => [{ id: 1, isRegularItem: () => true, getField: name => name === "title" ? "A paper" : "", getCreators: () => [] }];
	for (const name of BUTTONS) s.fire(win, second.querySelector("." + name), "command");
	await s.settle(); assert.deepEqual(asked, [[true, "A paper"], [true, "PDF"]]);
	// The first library closed, the next one opened has the ids again.
	win.Zotero_Tabs.close(first.tabID); await s.settle(); win.ZoteroPane.newLibraryTab(); await s.settle();
	assert.deepEqual(win.ZoteroPane.libraryViews.map(view => view.querySelector("." + BUTTONS[1]).id), ["", BUTTONS[1]]);
	context.onMainWindowUnload({ window: win }); assert.equal(win.document.querySelectorAll(BUTTONS.map(name => "." + name).join()).length, 0);
	assert.deepEqual(s.errors, []);
});

test("installed into a running Zotero 11: every library that is open gets the two buttons, each once", async () => {
	const s = scene(), a = s.openWindow({ tabs: ["library", "library", 11] }), b = s.openWindow({ tabs: ["library", 11] }); await s.settle();
	const libraries = [a, b].flatMap(win => win.ZoteroPane.libraryViews); assert.equal(libraries.length, 3);
	for (const view of libraries) assert.equal(view.querySelectorAll("." + BUTTONS[0]).length, 0);
	// As bootstrap.js does at its start.
	for (const win of s.Zotero.getMainWindows()) s.plugin.addToWindow(win);
	await s.settle();
	for (const view of libraries) assert.deepEqual(inToolbar(view).slice(3), ["zotero-tb-note-add", ...BUTTONS, "zotero-tb-search"]);
	for (const win of [a, b]) { s.plugin.addToWindow(win); for (const name of BUTTONS) assert.equal(win.document.querySelectorAll("#" + name).length, 1); }
	for (const view of libraries) assert.equal(view.querySelectorAll("." + BUTTONS[0]).length, 1);
	assert.deepEqual(s.errors, []);
});

test("the window of Zotero 9 and 10 is its library", () => {
	const s = scene(), { document } = parseHTML('<html><body><toolbar id="zotero-items-toolbar"><toolbarbutton id="zotero-tb-lookup"></toolbarbutton><toolbarbutton id="zotero-tb-note-add"></toolbarbutton></toolbar></body></html>');
	document.createXULElement = tag => document.createElement(tag);
	const win = { document, ZoteroPane: {} };
	assert.equal(s.plugin.addToLibraries(win), "toolbar ok, pdf ok"); assert.equal(s.plugin.addToLibraries(win), "toolbar already, pdf already");
	assert.deepEqual([...document.getElementById("zotero-items-toolbar").children].map(n => n.id), ["zotero-tb-lookup", "zotero-tb-note-add", ...BUTTONS]);
	s.plugin.removeFromWindow(win); assert.equal(document.querySelectorAll("toolbarbutton").length, 2);
});

test("the plugin's files are read in the form that stays, each into the place it is used from", async () => {
	const read11 = [], init = [], Zotero = { getMainWindows: () => [] };
	const context = vm.createContext({ Zotero, Components: { classes: { "@mozilla.org/addons/addon-manager-startup;1": { getService: () => ({ registerChrome: () => ({ destruct() {} }) }) } }, interfaces: {} },
		Services: { io: { newURI: spec => spec }, scriptloader: { loadSubScriptWithOptions(url, { target, allowUnsafeURL }) { read11.push([url, target === Zotero ? "Zotero" : target === vm.runInContext("globalThis", context) ? "the plugin" : "?", allowUnsafeURL]); if (/zotpop\.js$/.test(url)) Zotero.ZotPoP = { init: async what => init.push(what.rootURI), addToWindow() {} }; } } } });
	vm.runInContext(read("bootstrap.js"), context);
	await context.startup({ id: "zotpop", version: "1", rootURI: "jar:x!/" });
	assert.deepEqual(read11, [["jar:x!/content/i18n.js", "Zotero", true], ["jar:x!/content/updater.js", "the plugin", true], ["jar:x!/src/zotpop.js", "the plugin", true]]); assert.deepEqual(init, ["jar:x!/"]);
	for (const file of ["bootstrap.js", "src/zotpop.js"]) assert.doesNotMatch(read(file), /loadSubScript\(/);
});

/* Zotero 10 sleeps for as long as a 429 or a 503 names before it looks at anything else, unless every answer is to be
   handed over as it is. */
const spent = ({ responseType }, wait = "40000") => {
	const said = { error: "Rate limit exceeded", message: "The budget of this day is spent. ".repeat(12), reason: "daily_budget", retryAfter: Number(wait) };
	return { status: 429, responseType, response: responseType === "json" ? said : JSON.stringify(said), getResponseHeader: name => name === "Retry-After" ? wait : null };
};
test("a refusal is told at once: Zotero is not left to wait for as long as the server names", async () => {
	const asked = [], ui = uiHarness({ request: async (method, url, options) => { asked.push(options); return spent(options); } });
	for (const of of [() => ui.http.getJSON("https://api.openalex.org/works"), () => ui.http.getText("https://api.openalex.org/works"), () => ui.http.postJSON("https://api.openalex.org/works", {}, {})])
		await assert.rejects(of, e => { assert.deepEqual([e.status, e.retryAfter, Sources.isQuotaError(e)], [429, "40000", true]); return true; });
	assert.deepEqual(asked.map(o => [o.successCodes, o.errorDelayMax]), [[false, 0], [false, 0], [false, 0]]);
	// A server that asks for longer than half a minute is not tried again either.
	let tries = 0; await assert.rejects(Sources.withRetry(async () => { tries++; throw Object.assign(new Error("HTTP 503"), { status: 503, retryAfter: "3600" }); }, { delay: 1 }), { status: 503 }); assert.equal(tries, 1);
	tries = 0; await assert.rejects(Sources.withRetry(async () => { tries++; throw Object.assign(new Error("HTTP 503"), { status: 503 }); }, { delay: 1 }), { status: 503 }); assert.equal(tries, 4);
});

test("a server whose certificate is not trusted: said as Zotero says it, and not asked again", async () => {
	const looked = []; let broken = true, asked = 0; class SecurityException extends Error {}
	const ui = uiHarness({ request: async () => { asked++; return { status: 0, channel: "its channel", response: null }; }, zotero: {} }), own = ui.Z.HTTP;
	own.checkSecurity = channel => { looked.push(channel); if (broken) throw new SecurityException("The connection to example.org is not secure."); };
	await assert.rejects(Sources.withRetry(() => ui.http.getJSON("https://example.org/works"), { delay: 1 }), /The connection to example\.org is not secure\./);
	assert.equal(asked, 1); assert.deepEqual(looked, ["its channel"]);
	// No answer for any other reason is asked for again, as before; an older Zotero has no such check.
	broken = false; asked = 0; await assert.rejects(Sources.withRetry(() => ui.http.getJSON("https://example.org/works"), { delay: 1 }), { status: 0 }); assert.equal(asked, 4);
	delete own.checkSecurity; await assert.rejects(ui.http.getJSON("https://example.org/works"), { status: 0 });
});

test("a search of one source whose certificate is not trusted says that, and not that there is no connection", async () => {
	for (const broken of [true, false]) {
		const ui = uiHarness({ request: async () => ({ status: 0, channel: "its channel", response: null }), search: async () => ui.http.getJSON("https://example.org/works") });
		ui.Z.HTTP.checkSecurity = () => { if (broken) throw new Error("The connection to example.org is not secure."); };
		ui.get("keywords").value = "made-up words"; await ui.runSearch();
		const said = ui.get("status").textContent;
		if (broken) { assert.match(said, /The connection to example\.org is not secure/); assert.doesNotMatch(said, /searchOffline/); } else assert.match(said, /searchOffline/);
	}
});

test("the filter has one cross: its own button, and not a second one from Zotero 11", () => {
	const page = read("content/search.xhtml"), css = read("content/search.css");
	assert.match(page, /<input id="filter" type="search"/); assert.match(page, /class="[^"]*\bfilter-clear\b/); assert.match(css, /#filter::-moz-search-clear-button \{ display: none; \}/);
	// Another search box would show Zotero's: it needs a button of its own as well, or to be told of a change.
	assert.equal([...page.matchAll(/type="search"/g)].length, 1);
});

test("a spent OpenAlex day is held until the hour its refusal named, for the key it was spent with", async () => {
	let clock = Date.UTC(2027, 0, 14, 3), wait = "40000", sent = 0;
	class Clock extends Date { constructor(...given) { super(...(given.length ? given : [clock])); } static now() { return clock; } }
	const prefs = { openAlexApiKey: "one" }, ui = uiHarness({ prefs, globals: { Date: Clock }, request: async (method, url, options) => { sent++; return spent(options, wait); }, search: async (source, query, http, ctx) => Sources.search(source, query, http, ctx) });
	const search = async () => { const had = sent; await ui.runSearch(); return [sent - had > 0, ui.get("status").textContent.replace(/openAlexBack\|.*/, "openAlexBack")]; };
	assert.deepEqual(await search(), [true, "openAlexQuota openAlexBack"]);
	assert.match(ui.get("status").textContent, new RegExp(new Date(clock + 4e7).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/\s/g, "\\s")));
	clock += 3e7; assert.deepEqual(await search(), [false, "openAlexQuota openAlexBack"], "not asked again before then");
	prefs.openAlexApiKey = "two"; wait = ""; assert.deepEqual(await search(), [true, "openAlexQuota"], "another key has a budget of its own; no hour was named for it");
	clock += 3e6; assert.deepEqual(await search(), [false, "openAlexQuota"]); clock += 1e6; assert.deepEqual(await search(), [true, "openAlexQuota"], "so it is asked once an hour");
	for (const language of ["en", "ko"]) assert.match(I18N.make(language)("openAlexBack", "3:20 PM"), /3:20 PM/);
});
