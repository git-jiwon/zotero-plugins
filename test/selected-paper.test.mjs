/* The search window's keys in its real (XHTML) document, its shortcuts said for the keyboard in
   front of the reader, "Show in library" from the tab, the tab opened on the paper selected in Zotero, and
   the selected papers' PDFs fetched from the item menu without opening the tab. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseHTML } from "linkedom";
import I18N from "../content/i18n.js";
import Sources from "../content/sources.js";
import { uiHarness, paper, mockElement } from "./helpers/search-ui-harness.mjs";

const read = name => fs.readFileSync(new URL("../" + name, import.meta.url), "utf8");
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

// ------------------------------------------------------------ keys
const rows = () => [paper("a", { title: "Alpha" }), paper("b", { title: "Beta" }), paper("c", { title: "Gamma" })];
async function loaded(options = {}) {
	const ui = uiHarness({ realRows: true, search: async () => rows(), ...options });
	await ui.runSearch(); ui.wireEvents(); ui.render();
	return ui;
}
// An element as the XHTML window has it: tagName in the lowercase it was written in.
function xhtml(tag) {
	const node = mockElement(tag);
	node.tagName = tag; node.localName = tag; node.connected = true;
	return node;
}
function press(ui, key, extra = {}) {
	let prevented = false;
	ui.onKeyDown({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault() { prevented = true; }, stopPropagation() {}, ...extra });
	return prevented;
}

test("keys typed in a query box of the XHTML window stay in that box: Ctrl+A, Backspace, Space, P, S and ?", async () => {
	const ui = await loaded();
	ui.state.focusKey = "b";
	ui.state.selected.add("b");
	for (const tag of ["input", "textarea", "select"]) {
		mockElement.active = xhtml(tag);
		assert.equal(press(ui, "a", { ctrlKey: true }), false, `Ctrl+A in a ${tag} selects its text`);
		assert.deepEqual([...ui.state.selected], ["b"], "and no result row");
		assert.equal(press(ui, "Backspace"), false, `Backspace in a ${tag} deletes a character`);
		assert.equal(press(ui, "Delete"), false);
		assert.ok(ui.state.selected.has("b"), "the focused row stays ticked");
		for (const key of [" ", "p", "s", "?"]) assert.equal(press(ui, key), false, `${JSON.stringify(key)} is typed into the ${tag}`);
	}
	assert.equal(ui.state.preview.on, false, "P did not open the preview");
	// A field that is editable without being a form control counts as well.
	const editable = xhtml("div"); editable.isContentEditable = true;
	mockElement.active = editable;
	assert.equal(press(ui, "a", { ctrlKey: true }), false);
	// The window's own uppercase test (an HTML document) is still a field.
	mockElement.active = mockElement("input");
	assert.equal(press(ui, "a", { ctrlKey: true }), false);
	// On the results table the same keys still work the rows.
	mockElement.active = ui.get("table-wrap");
	assert.equal(press(ui, "a", { ctrlKey: true }), true);
	assert.deepEqual([...ui.state.selected].sort(), ["a", "b", "c"], "Ctrl+A on the table selects every visible row");
	assert.equal(press(ui, "Backspace"), true);
	assert.equal(ui.state.selected.has("b"), false, "Backspace on the table unticks the focused row");
});

test("the keyboard test reads the tag in any case, and the card's opener is found the same way", () => {
	const source = read("content/ui.js");
	assert.doesNotMatch(source, /\/INPUT\|SELECT\|TEXTAREA\/\.test/, "the case-sensitive test is gone");
	assert.doesNotMatch(source, /tagName === "BUTTON"/);
	assert.match(source, /if \(isTypingField\(document\.activeElement\)\) return;/);
	assert.match(source, /\/\^\(input\|select\|textarea\)\$\/i\.test\(String\(el\.localName \|\| el\.tagName \|\| ""\)\)/);
});

// ------------------------------------------------------------ shortcut wording
test("off a Mac every shortcut in the strings is said with Ctrl+, on a Mac with ⌘", () => {
	for (const locale of ["en", "ko"]) {
		const pc = I18N.make(locale, { mac: false }), mac = I18N.make(locale, { mac: true });
		const said = [];
		for (const [key, value] of Object.entries(I18N.STRINGS[locale])) {
			if (typeof value === "string") said.push([key, pc(key)]);
		}
		assert.deepEqual(said.filter(([, text]) => /\u2318/.test(text)).map(([key]) => key), [], `${locale}: no ⌘ left on Windows`);
		for (const key of ["filterTip", "chkAllTip", "detailEmpty", "welcome"]) {
			assert.match(mac(key), /\u2318/, `${locale} ${key}: the Mac keeps ⌘`);
			assert.match(pc(key), /Ctrl\+/, `${locale} ${key}: Windows says Ctrl+`);
		}
	}
	assert.equal(I18N.make("ko", { mac: false })("detailEmpty"),
		"행을 클릭하거나 ↓를 누르면 상세 · Space 선택 · P 미리보기 · Enter는 내 PDF(없으면 논문 페이지) · Ctrl+C 인용 복사 · 오른쪽 클릭에 메뉴 · ?에 단축키 전체");
	assert.equal(I18N.make("en", { mac: false })("chkAllTip"), "Select every visible result (Ctrl+A)");
	assert.equal(I18N.make("ko", { mac: false })("welcome").includes("어느 칸에서든 Ctrl+Enter"), true);
	// A string that is not a string (the CSV header) passes through untouched.
	assert.ok(Array.isArray(I18N.make("en", { mac: false })("csvHead")));
	// The window says which keyboard it has; Zotero's own flag is the same answer.
	assert.match(read("content/ui.js"), /t = ZotPoPI18N\.make\(locale, \{ mac: isMacKeys\(\) \}\);/);
	const context = vm.createContext({ Zotero: { isMac: false } });
	vm.runInContext(read("content/i18n.js"), context);
	assert.match(vm.runInContext('ZotPoPI18N.make("en")("filterTip")', context), /Ctrl\+F/);
});

// ------------------------------------------------------------ show in library from the tab
function zoteroWindow() {
	const calls = [];
	return {
		calls,
		win: {
			Zotero_Tabs: { select: id => calls.push(["tab", id]) },
			ZoteroPane: { selectItem: id => { calls.push(["item", id]); return Promise.resolve(true); } }
		}
	};
}

test("in the tab (no window arguments), Show in library brings the library tab forward and picks the paper", () => {
	const { calls, win } = zoteroWindow();
	const ui = uiHarness({ zotero: { getMainWindow: () => win } });
	ui.showInLibrary({ title: "Held", libraryItemID: 42 });
	assert.deepEqual(calls, [["tab", "zotero-pane"], ["item", 42]], "the library tab first, then the item");
	ui.selectHeld(7);
	assert.deepEqual(calls.slice(2), [["tab", "zotero-pane"], ["item", 7]]);
	// Nothing to show: nothing is switched.
	ui.showInLibrary({ title: "Not held" });
	assert.equal(calls.length, 4);
	assert.equal(ui.selectInLibrary(null), false);
	// No Zotero window at all: said, never thrown.
	const lone = uiHarness({ zotero: { getMainWindow: () => null } });
	assert.doesNotThrow(() => lone.showInLibrary({ libraryItemID: 3 }));
	assert.equal(lone.selectInLibrary(3), false);
});

test("a search window opened as a window keeps using the window that opened it", () => {
	const { calls, win } = zoteroWindow();
	const other = zoteroWindow();
	const ui = uiHarness({ mainWindow: win, zotero: { getMainWindow: () => other.win } });
	ui.showInLibrary({ libraryItemID: 5 });
	assert.deepEqual(calls, [["tab", "zotero-pane"], ["item", 5]]);
	assert.deepEqual(other.calls, []);
	// No way left in the window to reach the pane but through the one function.
	assert.doesNotMatch(read("content/ui.js"), /mainWindow\?\.ZoteroPane/);
});

// ------------------------------------------------------------ the tab opened on one paper
const DOI = "10.1038/s41467-020-19056-6";
function prefillHarness({ pre, results, source = "openalex", engine } = {}) {
	const asked = [];
	let pending = pre;
	const ui = uiHarness({
		realRows: true,
		search: async (src, query) => { asked.push({ src, ...query }); return results(query); },
		sources: { looksUpIdentifiers: Sources.looksUpIdentifiers },
		zotero: { ZotPoP: { takePrefill: () => { const p = pending; pending = null; return p; } } }
	});
	ui.get("source").value = source;
	if (engine) ui.get("engine").value = engine;
	// Whatever the last search left in the boxes.
	ui.get("venue").value = "Cell"; ui.get("authors").value = "Someone Else"; ui.get("title").value = "Old title"; ui.get("yearFrom").value = "1990";
	return { ui, asked, give: next => { pending = next; } };
}
async function settle(ui) { for (let i = 0; i < 20 && ui.state.searching; i++) await tick(5); await tick(5); }

test("a paper with a DOI is looked up by it, the old query is emptied, and its detail opens", async () => {
	const target = paper("openalex:W1", { title: "Attention and transport in bacteria", doi: DOI, year: 2020 });
	const { ui, asked } = prefillHarness({
		pre: { title: "Attention and transport in bacteria", authors: "Smith", year: "2020", doi: "https://doi.org/" + DOI.toUpperCase() },
		results: () => [paper("openalex:W9", { title: "Something near it" }), target]
	});
	assert.equal(ui.applyPrefill(), true);
	await settle(ui);
	assert.equal(asked.length, 1);
	assert.equal(asked[0].keywords, DOI, "the DOI, in the box that looks identifiers up");
	assert.deepEqual([asked[0].title, asked[0].authors, asked[0].venue || "", asked[0].yearFrom], ["", "", "", null], "nothing left from the last search");
	assert.equal(ui.state.detailKey, "openalex:W1", "the paper itself is open in the detail pane");
	assert.equal(ui.state.focusKey, "openalex:W1");
	assert.equal(ui.applyPrefill(), false, "read once");
});

test("a DOI no source knows falls back to the title, and the title finds the paper", async () => {
	const { ui, asked } = prefillHarness({
		pre: { title: "<i>Bacillus</i> transport, revisited", authors: "Kim Lee", year: "2021", doi: DOI },
		results: query => query.keywords ? [] : [paper("x:1", { title: "Bacillus Transport Revisited" }), paper("x:2", { title: "Other" })]
	});
	ui.applyPrefill();
	await settle(ui);
	assert.equal(asked.length, 2);
	assert.equal(asked[1].keywords, "");
	assert.equal(asked[1].title, "Bacillus transport, revisited", "markup taken off the title");
	assert.equal(asked[1].authors, "Kim Lee");
	assert.deepEqual([asked[1].yearFrom, asked[1].yearTo], [2020, 2022], "the year, one on either side");
	assert.equal(ui.state.detailKey, "x:1", "same words, any case or punctuation");
});

test("a source that cannot look a DOI up is searched by title; a journal or keywords handed over are searched as they are", async () => {
	const scholar = prefillHarness({ source: "scholar", pre: { title: "A title", doi: DOI }, results: () => [] });
	scholar.ui.applyPrefill();
	await settle(scholar.ui);
	assert.deepEqual([scholar.asked[0].keywords, scholar.asked[0].title], ["", "A title"]);
	assert.equal(scholar.ui.state.detailKey, null, "nothing found, nothing opened");
	const journal = prefillHarness({ pre: { venue: "Nature Methods" }, results: () => [paper("j:1")] });
	journal.ui.applyPrefill();
	await settle(journal.ui);
	assert.deepEqual([journal.asked[0].venue, journal.asked[0].title, journal.asked[0].authors, journal.asked[0].keywords], ["Nature Methods", "", "", ""]);
	const words = prefillHarness({ pre: { keywords: "CRISPR base editing" }, results: () => [] });
	words.ui.applyPrefill();
	await settle(words.ui);
	assert.equal(words.asked[0].keywords, "CRISPR base editing", "Style Custom's self-check hands over keywords");
});

// ------------------------------------------------------------ the plugin side
function fakeItem(id, fields = {}, { creators = [], regular = true, parent = null, attachments = [], deleted = false } = {}) {
	return {
		id, libraryID: 1, deleted,
		isRegularItem: () => regular, parentItemID: parent,
		getField: name => fields[name] ?? "",
		getCreators: () => creators,
		getAttachments: () => attachments,
		loadDataType: async () => {}
	};
}
function pluginContext({ items = [], language = "ko", extra = {} } = {}) {
	const byID = new Map(items.map(item => [item.id, item]));
	const notices = [];
	class ProgressWindow {
		constructor() { this.lines = []; notices.push(this); }
		changeHeadline(text) { this.headline = text; }
		addDescription(text) { this.lines.push(text); }
		show() { this.shown = true; return true; }
		startCloseTimer(ms) { this.closesIn = ms; }
		close() { this.closed = true; }
	}
	const prefs = { "extensions.zotpop.language": language, ...extra.prefs };
	const Zotero = {
		ZotPoPI18N: I18N, locale: "ko-KR", isMac: false,
		Prefs: { get: key => prefs[key] },
		Items: { get: id => byID.get(id) || null, getAsync: async ids => Array.isArray(ids) ? ids.map(id => byID.get(id)) : byID.get(ids) },
		ProgressWindow, debug() {}, logError: e => { throw e; },
		...extra.zotero
	};
	vm.runInContext(read("src/zotpop.js"), vm.createContext({ Zotero, ...extra.globals }));
	return { plugin: Zotero.ZotPoP, Zotero, notices, prefs };
}

test("what a Zotero item says about itself: DOI in its field or in Extra, PubMed lines, arXiv, the year", () => {
	const { plugin } = pluginContext();
	const article = fakeItem(1, { title: "Self-powered electrospinning", DOI: "https://doi.org/10.1016/J.NANOEN.2020.1", date: "March 2021", url: "https://example.org/a" },
		{ creators: [{ lastName: "Qin", firstName: "C." }, { name: "Lab Group" }, { lastName: "Third" }] });
	assert.deepEqual({ ...plugin.recordOf(article) }, { title: "Self-powered electrospinning", authors: "Qin Lab Group", year: "2021", doi: "10.1016/j.nanoen.2020.1", pmid: "", pmcid: "", arxiv: "", url: "https://example.org/a" });
	const preprint = fakeItem(2, { title: "A preprint", extra: "DOI: 10.48550/arXiv.2301.00001\nPMID: 123456\nPMCID: pmc99", date: "2023-01-02" });
	const rec = plugin.recordOf(preprint);
	assert.deepEqual([rec.doi, rec.arxiv, rec.pmid, rec.pmcid, rec.year], ["10.48550/arxiv.2301.00001", "2301.00001", "123456", "PMC99", "2023"]);
	assert.equal(plugin.recordOf(fakeItem(3, { url: "https://arxiv.org/abs/2105.01234v2" })).arxiv, "2105.01234");
	assert.equal(plugin.recordOf(fakeItem(4, { DOI: "not a doi" })).doi, "", "an empty field, not a guess");
});

test("the selected rows as papers: a PDF row stands for its paper, a paper is counted once, a lone note is none", () => {
	const paperA = fakeItem(10, { title: "Paper A", DOI: "10.1000/a", date: "2020" }, { creators: [{ lastName: "Kim" }] });
	const pdfOfA = fakeItem(11, {}, { regular: false, parent: 10 });
	const paperB = fakeItem(12, { title: "Paper B" });
	const lonely = fakeItem(13, {}, { regular: false });
	const gone = fakeItem(14, { title: "Deleted" }, { deleted: true });
	const { plugin } = pluginContext({ items: [paperA, pdfOfA, paperB, lonely, gone] });
	const win = selection => ({ ZoteroPane: { getSelectedItems: () => selection } });
	assert.deepEqual([...plugin.selectedPapers(win([pdfOfA, paperA, lonely, gone, paperB])).map(p => p.id)], [10, 12]);
	assert.equal(plugin.selectedPapers(win([lonely])).length, 0);
	assert.equal(plugin.selectedPapers({}).length, 0, "no pane, no papers");
	assert.deepEqual({ ...plugin.prefillOf(pdfOfA) }, { title: "Paper A", authors: "Kim", year: "2020", doi: "10.1000/a" });
	assert.equal(plugin.prefillOf(lonely), null);
	// The toolbar button: one paper opens the tab on it, several (or none) open it as it was.
	const opened = [];
	plugin.openSearch = (w, prefill) => { opened.push(prefill ? prefill.title : null); return "tab"; };
	plugin.openFromSelection(win([pdfOfA]));
	plugin.openFromSelection(win([paperA, paperB]));
	plugin.openFromSelection(win([]));
	assert.deepEqual(opened, ["Paper A", null, null]);
	const { document, Event } = parseHTML('<html><body><toolbar id="zotero-items-toolbar"><toolbarbutton id="zotero-tb-note-add"></toolbarbutton></toolbar><menupopup id="menu_ToolsPopup"></menupopup></body></html>');
	document.createXULElement = tag => document.createElement(tag);
	const place = { document, ...win([paperA]) };
	assert.deepEqual([plugin._addToolbarButton(place), plugin._addMenuItem(place)], ["ok", "ok"]);
	const button = document.getElementById("zotpop-toolbar-button");
	button.dispatchEvent(new Event("command")); assert.deepEqual(opened.splice(3), ["Paper A"], "the toolbar button");
	document.getElementById("zotpop-menuitem").dispatchEvent(new Event("command")); assert.deepEqual(opened.splice(3), [null], "the Tools menu still opens a plain search");
	assert.equal(button.getAttribute("tooltiptext"), plugin.t("toolbarButtonTip"));
});

test("the item menu: shown for papers, Show in ZotPoP for exactly one, and taken away with the window", () => {
	const { document, Event } = parseHTML('<html><body><menupopup id="zotero-itemmenu"><menuitem id="zotero-own"/></menupopup></body></html>');
	document.createXULElement = tag => document.createElement(tag);
	const paperA = fakeItem(1, { title: "A" }), paperB = fakeItem(2, { title: "B" }), note = fakeItem(3, {}, { regular: false });
	const { plugin } = pluginContext({ items: [paperA, paperB, note] });
	let selection = [];
	const win = { document, ZoteroPane: { getSelectedItems: () => selection } };
	assert.equal(plugin._addItemMenu(win), "ok");
	assert.equal(plugin._addItemMenu(win), "already");
	const popup = document.getElementById("zotero-itemmenu");
	const [sep, open, pdf] = ["sep", "open", "pdf"].map(id => document.getElementById("zotpop-itemmenu-" + id));
	assert.equal(open.getAttribute("label"), "ZotPoP에서 이 논문 보기");
	assert.equal(pdf.getAttribute("label"), "ZotPoP으로 PDF 받기");
	assert.match(open.getAttribute("image"), /^data:image\/svg\+xml/);
	const show = () => popup.dispatchEvent(new Event("popupshowing"));
	selection = [note]; show();
	assert.deepEqual([sep.hidden, open.hidden, pdf.hidden], [true, true, true], "a note alone is no paper");
	selection = [paperA]; show();
	assert.deepEqual([open.hidden, open.disabled, pdf.hidden, pdf.disabled], [false, false, false, false]);
	selection = [paperA, paperB]; show();
	assert.deepEqual([open.disabled, pdf.disabled], [true, false], "several papers: their PDFs, not one tab");
	plugin._fetching = true; show();
	assert.equal(pdf.disabled, true, "not twice at once");
	plugin._fetching = false;
	const removed = [], remove = popup.removeEventListener.bind(popup);
	popup.removeEventListener = (type, fn) => { removed.push(type); return remove(type, fn); };
	plugin.removeFromWindow(win);
	assert.deepEqual(removed, ["popupshowing"], "the menu's listener goes with the plugin");
	assert.deepEqual(["sep", "open", "pdf"].map(id => document.getElementById("zotpop-itemmenu-" + id)), [null, null, null]);
	assert.ok(document.getElementById("zotero-own"), "Zotero's own entries stay");
	assert.doesNotThrow(show, "the listener went with the entries");
});

test("the PDF button beside the magnifier fetches the selected papers' PDFs without the search tab; with none selected it says so", async () => {
	const { document, Event } = parseHTML('<html><body><toolbar id="zotero-items-toolbar"><toolbarbutton id="zotero-tb-note-add"></toolbarbutton><toolbarbutton id="zotpop-toolbar-button"></toolbarbutton><toolbarbutton id="style-custom-workbench-button"></toolbarbutton><spacer></spacer></toolbar></body></html>');
	document.createXULElement = tag => document.createElement(tag);
	const paperA = fakeItem(1, { title: "A" }), note = fakeItem(3, {}, { regular: false });
	const { plugin, notices } = pluginContext({ items: [paperA, note] });
	let selection = [];
	const win = { document, ZoteroPane: { getSelectedItems: () => selection } };
	assert.equal(plugin._addPdfButton(win), "ok");
	assert.equal(plugin._addPdfButton(win), "already");
	const ids = [...document.getElementById("zotero-items-toolbar").children].map(n => n.id || n.localName);
	assert.deepEqual(ids, ["zotero-tb-note-add", "zotpop-toolbar-button", "zotpop-pdf-button", "style-custom-workbench-button", "spacer"],
		"right after the magnifier");
	const button = document.getElementById("zotpop-pdf-button");
	assert.equal(button.getAttribute("image"), "chrome://zotpop/content/icons/zotpop-pdf.svg");
	assert.notEqual(button.getAttribute("image"), "chrome://zotpop/content/icons/zotpop-toolbar.svg", "a sign of its own");
	assert.equal(button.getAttribute("aria-label"), "ZotPoP으로 PDF 받기");
	assert.match(button.getAttribute("tooltiptext"), /검색 창은 열지 않음/);
	assert.match(read("content/icons/zotpop-pdf.svg"), /context-fill/, "painted in the toolbar's ink");
	const fetched = [];
	// Copied into this realm's arrays: the plugin runs in its own context, where an array is another Array.
	plugin.fetchPDFs = async (w, papers) => { fetched.push(Array.from(papers ?? plugin.selectedPapers(w), p => p.id)); return { got: 1 }; };
	const press = async () => { button.dispatchEvent(new Event("command")); await tick(5); };
	selection = [note]; await press();
	assert.deepEqual(fetched, [], "a note alone is no paper");
	assert.equal(document.querySelector("#zotpop-notice .zotpop-notice-line").textContent, "목록에서 논문을 먼저 선택하세요.",
		"said in the card of the window the button is in");
	assert.equal(notices.length, 0, "not in Zotero's corner notice");
	selection = [paperA]; await press();
	assert.deepEqual(fetched, [[1]], "the selected paper's PDF, and no tab opened");
	plugin.removeFromWindow(win);
	assert.equal(document.getElementById("zotpop-pdf-button"), null, "taken away with the window");
	assert.equal(document.getElementById("zotpop-notice"), null, "and the card with it");
	assert.equal(document.getElementById("zotpop-notice-style"), null);
	// A toolbar without the magnifier still gets it, after Zotero's own tools.
	const other = parseHTML('<html><body><toolbar id="zotero-items-toolbar"><toolbarbutton id="zotero-tb-note-add"></toolbarbutton><spacer></spacer></toolbar></body></html>').document;
	other.createXULElement = tag => other.createElement(tag);
	assert.equal(plugin._addPdfButton({ document: other }), "ok");
	assert.deepEqual([...other.getElementById("zotero-items-toolbar").children].map(n => n.id || n.localName), ["zotero-tb-note-add", "zotpop-pdf-button", "spacer"]);
});

// The importer, the sources and the proxy helpers loaded as Zotero loads them: into a scope object.
function loaderGlobals(loads = []) {
	return {
		Services: {
			scriptloader: {
				loadSubScriptWithOptions(url, { target: scope }) {
					const name = url.replace(/^.*\/content\//, "content/");
					loads.push(name);
					const context = vm.isContext(scope) ? scope : vm.createContext(scope);
					vm.runInContext(read(name), context, { filename: name });
				}
			}
		}
	};
}

test("Find PDF with ZotPoP runs the search tab's own PDF lookup on the selected papers, without the tab", async () => {
	const fresh = fakeItem(1, { title: "Needs a PDF", extra: "arXiv: 2301.00001" });
	const done = fakeItem(2, { title: "Has one" }, { attachments: [20] });
	const theirPdf = { id: 20, deleted: false, attachmentContentType: "application/pdf" };
	const imported = [], loads = [];
	const mainWindow = { setTimeout, clearTimeout, URL, IOUtils: { read: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]) } };
	const { plugin, notices, Zotero } = pluginContext({
		items: [fresh, done],
		extra: {
			globals: loaderGlobals(loads),
			zotero: {
				getMainWindow: () => mainWindow,
				Libraries: { get: () => ({ filesEditable: true }), userLibraryID: 1 },
				HTTP: { request: async () => { throw new Error("no network in this test"); } },
				Attachments: {
					addAvailableFile: async () => null,
					importFromURL: async opts => { imported.push(opts); return { id: 30, getFilePathAsync: async () => "C:/pdf/x.pdf" }; }
				}
			}
		}
	});
	Zotero.Items.getAsync = async ids => ids.map(id => (id === 20 ? theirPdf : null));
	plugin.rootURI = "jar:file:///zotpop.xpi!/";
	plugin.openProxyLogin = () => { throw new Error("no sign-in was needed"); };
	const tally = await plugin.fetchPDFs({ ZoteroPane: { getSelectedItems: () => [fresh, done] } });
	assert.deepEqual([tally.got, tally.had, tally.none, tally.denied, tally.login.length], [1, 1, 0, 0, 0]);
	assert.equal(imported.length, 1);
	assert.deepEqual([imported[0].url, imported[0].parentItemID, imported[0].contentType], ["https://arxiv.org/pdf/2301.00001", 1, "application/pdf"]);
	// The corner notice: one while it works, which goes, and the count.
	assert.equal(notices[0].lines[0], "PDF 2편 찾는 중…");
	assert.equal(notices[0].closed, true);
	assert.equal(notices.at(-1).lines[0], "PDF 1편 받음 · 이미 있음 1편");
	assert.equal(notices.at(-1).headline, "ZotPoP · PDF");
	assert.equal(notices.at(-1).closesIn, 8000);
	assert.ok(plugin._trail.some(entry => /PDF attached \(oa\)/.test(entry.line)), "the import's lines are kept for the sign-in window's report");
	// The modules are loaded once, in the search window's order.
	assert.deepEqual(loads, ["content/proxy.js", "content/sources.js", "content/importer.js"]);
	const scope = plugin._fetchScope;
	const again = await plugin.fetchPDFs({ ZoteroPane: { getSelectedItems: () => [done] } });
	assert.equal(again.had, 1);
	assert.equal(plugin._fetchScope, scope);
	assert.equal(loads.length, 3, "not loaded again for the second press");
	assert.equal(typeof scope.ZotPoPSources.pdfCandidates, "function");
});

test("a PDF the library proxy withheld: counted apart, the sign-in window opens, and closing it fetches those papers once more", async () => {
	const a = fakeItem(1, { title: "A" }), b = fakeItem(2, { title: "B" }), c = fakeItem(3, { title: "C" }), d = fakeItem(4, { title: "D" });
	const answers = { 1: ["pdf:proxy"], 2: ["no pdf", true], 3: ["no permission"], 4: ["no pdf"] };
	const { plugin, notices } = pluginContext({ items: [a, b, c, d], language: "en", extra: { zotero: { getMainWindow: () => ({ setTimeout, clearTimeout }) } } });
	const runs = [];
	plugin._fetchModules = () => ({ ZotPoPImporter: { fillPDF: async (item, rec, opts) => {
		runs.push(item.id);
		const [got, login] = answers[item.id];
		if (login) opts.told.proxyLogin = true;
		return got;
	} } });
	const signIn = { closed: false };
	let opened = 0;
	plugin.openProxyLogin = () => { opened++; return signIn; };
	const tally = await plugin.fetchPDFs({ ZoteroPane: { getSelectedItems: () => [a, b, c, d] } });
	assert.deepEqual([tally.got, tally.had, tally.none, tally.denied, [...tally.login.map(item => item.id)]], [1, 0, 1, 1, [2]]);
	assert.deepEqual([...notices.at(-1).lines], ["1 PDF attached · 1 not found · 1 in a library you cannot edit · 1 need the library sign-in",
		"Sign in to the library in the window that opened. Once the sign-in is seen, or the window is closed, that PDF is fetched again."]);
	assert.equal(notices.at(-1).closesIn, undefined, "kept up while the sign-in is pending");
	const asking = notices.at(-1);
	assert.equal(opened, 1);
	await tick(1200);
	assert.deepEqual(runs, [1, 2, 3, 4], "nothing fetched again while the window is open");
	assert.equal(asking.closed, undefined, "the notice waits with the window");
	answers[2] = ["pdf:proxy"];
	signIn.closed = true;
	await tick(1200);
	assert.deepEqual(runs, [1, 2, 3, 4, 2], "only the withheld paper, once");
	assert.equal(opened, 1, "a second pass does not open the window again");
	assert.equal(asking.closed, true, "the notice that asked for the sign-in goes when the retry starts");
	assert.ok(notices.some(n => n.lines[0] === "Fetching 1 PDF again…" && n.closed), "the retry says it is fetching again");
	assert.deepEqual([...notices.at(-1).lines], ["1 PDF attached"]);
	assert.equal(notices.at(-1).closesIn, 8000);
	assert.equal(notices.filter(n => !n.closed && n.closesIn === undefined).length, 0, "nothing is left up");
	// Still withheld after the sign-in: said, and the window is not opened a second time for it.
	answers[2] = ["no pdf", true];
	await plugin.fetchPDFs({ ZoteroPane: { getSelectedItems: () => [b] } });
	assert.equal(opened, 2, "a new press asks for the sign-in again");
	await tick(1200);
	assert.deepEqual(runs.slice(5), [2, 2], "the press and its one retry");
	assert.equal(opened, 2, "the retry does not open the window again");
	assert.deepEqual([...notices.at(-1).lines], ["1 need the library sign-in"]);
	await tick(1200);
	assert.deepEqual(runs.slice(5), [2, 2], "and nothing loops");
	// A second press while one runs is told so.
	plugin._fetching = true;
	assert.equal(await plugin.fetchPDFs({ ZoteroPane: { getSelectedItems: () => [a] } }), null);
	assert.equal(notices.at(-1).lines[0], "ZotPoP is still fetching PDFs. Try again when it is done.");
});

// The main window as the card sees it: a document and a clock the test moves.
function cardWindow(selection) {
	const { document } = parseHTML("<html><head></head><body><div id='zotero-item-pane'></div></body></html>");
	let seq = 0;
	const timers = new Map();
	return {
		document, timers,
		ZoteroPane: { getSelectedItems: () => selection() },
		setTimeout(fn, ms) { timers.set(++seq, { fn, ms }); return seq; },
		clearTimeout(id) { timers.delete(id); },
		// Runs the timers set for `ms` that are waiting now (not the ones they set in turn).
		due(ms) { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); } }
	};
}

test("one card at the window's corner says a whole pass in place: looking, the sign-in it waits for, the retry when the sign-in is seen, and the result, which goes by itself", async () => {
	const a = fakeItem(1, { title: "A" }), b = fakeItem(2, { title: "B" });
	let selection = [a, b];
	const main = cardWindow(() => selection);
	const { plugin, notices } = pluginContext({ items: [a, b], language: "en", extra: { zotero: { getMainWindow: () => main } } });
	const answers = { 1: ["pdf:oa"], 2: ["no pdf", true] }, runs = [];
	let gate = null;
	plugin._fetchModules = () => ({ ZotPoPImporter: { fillPDF: async (item, rec, opts) => {
		runs.push(item.id);
		if (gate) await gate.promise;
		const [got, login] = answers[item.id];
		if (login) opts.told.proxyLogin = true;
		return got;
	} } });
	const hold = () => { let open; const promise = new Promise(done => { open = done; }); gate = { promise, open }; };
	const signIn = { closed: false };
	let opened = 0;
	plugin.openProxyLogin = () => { opened++; return signIn; };
	const doc = main.document;
	const card = () => doc.getElementById("zotpop-notice");
	const lines = () => [...card().querySelectorAll(".zotpop-notice-line")].map(n => n.textContent);
	const state = () => card().getAttribute("data-state");

	// Looking: the card, a turning sign, and a second press said under it.
	hold();
	const first = plugin.fetchPDFs(main);
	await tick(5);
	const looking = card();
	assert.ok(looking, "a card in the main window");
	assert.equal(looking.parentNode, doc.documentElement, "over the window, at its corner");
	assert.equal(state(), "working");
	assert.deepEqual(lines(), ["Looking for 2 PDFs…"]);
	assert.equal(looking.querySelector(".zotpop-notice-head").textContent, "ZotPoP · PDF");
	assert.ok(looking.querySelector(".zotpop-notice-sign svg"), "a sign drawn here");
	assert.equal(looking.getAttribute("role"), "status");
	assert.equal(await plugin.fetchPDFs(main), null);
	assert.deepEqual(lines(), ["Looking for 2 PDFs…", "ZotPoP is still fetching PDFs. Try again when it is done."], "a second press is said under it");
	assert.equal(state(), "working");
	gate.open(); gate = null;
	await first;

	// The sign-in it waits for: the same card, kept, with a button to fetch now.
	assert.equal(card(), looking, "the same card, said again in place");
	assert.equal(doc.querySelectorAll("#zotpop-notice").length, 1);
	assert.equal(state(), "login");
	assert.deepEqual(lines(), ["1 PDF attached · 1 need the library sign-in",
		"Sign in to the library in the window that opened. Once the sign-in is seen, or the window is closed, that PDF is fetched again."]);
	assert.deepEqual([...main.timers.values()].map(t => t.ms), [1000], "no timer takes a card that waits; the window is looked at once a second");
	const now = card().querySelector(".zotpop-notice-action");
	assert.equal(now.textContent, "Fetch now");
	assert.equal(card().querySelector(".zotpop-notice-actions").hidden, false);
	assert.equal(opened, 1);
	assert.equal(notices.length, 0, "Zotero's corner notice is not used");

	// The sign-in window sees the reader signed in: the withheld paper is fetched at once, in the same card.
	answers[2] = ["pdf:proxy"];
	hold();
	assert.equal(plugin.signInSeen(), true);
	await tick(5);
	assert.equal(card(), looking);
	assert.equal(state(), "working");
	assert.deepEqual(lines(), ["Fetching 1 PDF again…"]);
	assert.equal(card().querySelector(".zotpop-notice-actions").hidden, true);
	gate.open(); gate = null;
	await tick(5);
	assert.deepEqual(runs, [1, 2, 2], "only the withheld paper, once");
	assert.equal(state(), "done");
	assert.deepEqual(lines(), ["1 PDF attached"]);
	assert.equal(plugin.signInSeen(), false, "nothing waits any more");
	signIn.closed = true;
	main.due(1000);
	await tick(5);
	assert.deepEqual(runs, [1, 2, 2], "closing the window afterwards fetches nothing again");
	assert.equal(opened, 1);

	// Done: it goes by itself after eight seconds.
	assert.ok([...main.timers.values()].some(t => t.ms === 8000));
	main.due(8000);
	assert.equal(card(), null, "gone by itself");

	// The close button takes it away at once; an earlier step's timer never takes a later card.
	selection = [a];
	answers[1] = ["has pdf"];
	await plugin.fetchPDFs(main);
	assert.equal(state(), "done");
	assert.deepEqual(lines(), ["1 already had one"]);
	const earlier = [...main.timers.keys()];
	card().querySelector(".zotpop-notice-close").dispatchEvent(new doc.defaultView.Event("click"));
	assert.equal(card(), null, "closed by its button");
	assert.equal(main.timers.size, 0, "and its timer with it");
	answers[1] = ["no pdf"];
	await plugin.fetchPDFs(main);
	assert.equal(state(), "info");
	assert.deepEqual(lines(), ["1 not found"]);
	for (const id of earlier) assert.equal(main.timers.has(id), false);
	assert.equal(card().querySelector(".zotpop-notice-close").getAttribute("aria-label"), "Close");

	// One sheet, taken away with the window's buttons.
	assert.equal(doc.querySelectorAll("#zotpop-notice-style").length, 1);
	plugin.removeFromWindow(main);
	assert.equal(card(), null);
	assert.equal(doc.getElementById("zotpop-notice-style"), null);
});

// One withheld paper, a clock of the plugin's own, and the sign-in window it opened.
function waitingForSignIn(more = {}) {
	const a = fakeItem(1, { title: "A" }), b = fakeItem(2, { title: "B" }), clock = cardWindow(() => []);
	const first = cardWindow(() => [a, b]), second = cardWindow(() => []), open = [first, second], runs = [], errors = [];
	const answers = { 1: ["has pdf"], 2: ["no pdf", true] };
	const { plugin, Zotero } = pluginContext({ items: [a, b], language: "en", extra: {
		globals: { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout },
		zotero: { getMainWindow: () => open[0], getMainWindows: () => [...open], logError: e => errors.push(e), PreferencePanes: { unregister() {} } }
	} });
	const window = () => ({ closed: false, close() { this.closed = true; } });
	plugin._fetchModules = () => ({ ZotPoPImporter: { fillPDF: async (item, rec, opts) => {
		runs.push(item.id); await more.gate; const [got, login] = answers[item.id]; if (login) opts.told.proxyLogin = true; return got;
	} } });
	const signIn = window(); let asked = 0; plugin.openProxyLogin = () => { asked++; return plugin._loginWindow = signIn; };
	const said = win => [...win.document.querySelectorAll("#zotpop-notice .zotpop-notice-line")].map(n => n.textContent);
	return { plugin, Zotero, clock, first, second, open, runs, answers, errors, signIn, window, said, asked: () => asked };
}

test("the sign-in is waited for also when the window with the button has closed: the paper is fetched, and it is said in the window that is open", async () => {
	const s = waitingForSignIn();
	await s.plugin.fetchPDFs(s.first);
	assert.deepEqual(s.runs, [1, 2]); assert.equal(s.asked(), 1); assert.equal(s.said(s.first).length, 2);
	assert.equal(s.first.timers.size, 0, "a window's timers end with it, so none of the wait is on them");
	// It is closed (its document is gone with it), and then the sign-in window.
	s.first.closed = true; s.open.shift(); s.answers[2] = ["pdf:proxy"];
	s.clock.due(1000); await tick(); assert.deepEqual(s.runs, [1, 2], "the sign-in window is still open");
	s.signIn.closed = true; s.clock.due(1000); await tick(5);
	assert.deepEqual(s.runs, [1, 2, 2]); assert.deepEqual(s.said(s.second), ["1 PDF attached"]); assert.deepEqual(s.errors, []);
	assert.deepEqual([...s.clock.timers.values()], [], "nothing is waited for any more");
});

test("turned off or updated, the plugin fetches nothing more and says nothing: not after the sign-in it waited for, nor after the paper it was at", async () => {
	const s = waitingForSignIn(); await s.plugin.fetchPDFs(s.first);
	const scholar = s.plugin._scholarWindow = s.window(), pass = s.plugin._signInPass;
	s.plugin.shutdown();
	assert.deepEqual([s.signIn.closed, scholar.closed], [true, true], "its windows go with it"); assert.deepEqual(s.said(s.first), []);
	for (let n = 0; n < 3; n++) { s.clock.due(1000); await tick(); }
	assert.equal(pass.run(), false); assert.equal(s.plugin.signInSeen(), false); assert.equal(await s.plugin.fetchPDFs(s.first), null);
	assert.deepEqual(s.runs, [1, 2]); assert.deepEqual(s.said(s.first), []);

	// While it is at the first of two papers.
	let goOn; const at = waitingForSignIn({ gate: new Promise(done => { goOn = done; }) }), fetching = at.plugin.fetchPDFs(at.first);
	await tick(); assert.deepEqual(at.runs, [1]); assert.deepEqual(at.said(at.first), ["Looking for 2 PDFs…"]);
	at.plugin.shutdown(); goOn();
	assert.equal(await fetching, null); assert.deepEqual(at.runs, [1]); assert.equal(at.asked(), 0, "no sign-in window comes up"); assert.deepEqual(at.said(at.first), []);
	assert.deepEqual([...s.errors, ...at.errors], []);
});

test("the card's look: an edge and a soft shadow over the white item pane, light and dark, no coloured edge, text of 11px or more that reads at 4.5:1", () => {
	const { plugin } = pluginContext();
	const css = plugin._noticeStyle;
	const card = /#zotpop-notice\{([^}]*)\}/.exec(css)[1];
	assert.match(card, /border:1px solid rgba\(/, "an edge");
	assert.match(card, /box-shadow:0 18px 44px/, "a soft shadow");
	assert.match(card, /border-radius:14px/);
	assert.match(card, /position:fixed;right:16px;bottom:16px/);
	assert.doesNotMatch(css, /border-(left|right|inline-start|inline-end)\s*:/, "no coloured bar along an edge");
	assert.match(css, /@media \(prefers-color-scheme:dark\)\{#zotpop-notice\{background:#2b2b2f/, "its own dark scheme");
	assert.match(css, /prefers-reduced-motion:reduce/);
	for (const [, px] of css.matchAll(/font-size:([\d.]+)px/g)) assert.ok(Number(px) >= 11, px + "px");
	// Contrast of each ink on the card it sits on, light then dark.
	const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	const lum = h => { const [r, g, b] = hex(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
	const ratio = (fg, bg) => { const [x, y] = [lum(fg), lum(bg)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
	const ink = (rule, scope = css) => new RegExp(rule.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\{[^}]*?color:(#[0-9a-f]{6})").exec(scope)[1];
	const dark = css.slice(css.indexOf("@media (prefers-color-scheme:dark)"));
	for (const rule of [".zotpop-notice-head", ".zotpop-notice-line", ".zotpop-notice-line + .zotpop-notice-line"])
		assert.ok(ratio(ink("#zotpop-notice " + rule), "#ffffff") >= 4.5, rule + " in light");
	assert.ok(ratio(ink("#zotpop-notice .zotpop-notice-line", dark), "#2b2b2f") >= 4.5, "line in dark");
	assert.ok(ratio(ink("#zotpop-notice .zotpop-notice-line + .zotpop-notice-line", dark), "#2b2b2f") >= 4.5, "second line in dark");
	assert.ok(ratio("#a9adb5", "#2b2b2f") >= 4.5 && dark.includes("color:#a9adb5"), "head in dark");
	assert.ok(ratio("#176b2f", "#e6f4ea") >= 4.5 && ratio("#8a5300", "#fdf0d8") >= 4.5, "the signs on their chips");
});
