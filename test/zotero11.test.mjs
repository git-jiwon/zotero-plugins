/* Zotero 11 has several main windows, each with its own tab bar. The search is one tab in one of them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseHTML } from "linkedom";
import I18N from "../content/i18n.js";
import { uiHarness, paper } from "./helpers/search-ui-harness.mjs";
import { zotero11 } from "../zotero-style-custom/test/zotero11.mjs";

const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");
function scene() {
	const z = zotero11(parseHTML), errors = [];
	const Zotero = { ...z.Z, ZotPoPI18N: I18N, locale: "en-US", Prefs: { get: () => undefined }, debug() {}, logError: e => errors.push(e), PreferencePanes: { unregister() {} } };
	vm.runInContext(read("src/zotpop.js"), vm.createContext({ Zotero }));
	return { ...z, Zotero, plugin: Zotero.ZotPoP, errors, types: win => win.Zotero_Tabs._tabs.map(t => t.type) };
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
		// While Zotero quits, no library is loaded into a window that is closing.
		assert.equal(win.closed, !stays); assert.deepEqual(s.types(win), stays ? ["library"] : []);
		assert.deepEqual([other.closed, last.closed], [false, false]); assert.deepEqual([s.types(other), s.types(last)], [["library"], ["library"]]);
		assert.equal(s.Zotero.ZotPoP, undefined); assert.deepEqual(s.errors, []);
	}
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
