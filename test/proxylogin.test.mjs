import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import P from "../content/proxy.js";
import I18N from "../content/i18n.js";
import { paper, uiHarness } from "./helpers/search-ui-harness.mjs";

/* The library sign-in window (content/proxylogin.js), run against a model of what Gyeongsang's
   library and its proxy do with an address. The model is what the two sites answered and what
   the library's own page script says:

   - the proxy's entry address hops to its rewritten host; without a session that host sends the
     browser to the campus check and on to the library's sign-in form (#/login?url=...);
   - the library shows that form only to a reader it does not know. One it knows is sent to its
     front page, and the proxy is never told;
   - the library's hand-over page (#/proxy) posts a reader it knows to the proxy, which then has
     a session, and sends a reader it does not know to the sign-in form.

   Nothing here signs in anywhere: what the real proxy does once it has a session is not known
   to these tests, only what the window does with each answer. */
const SOURCE = fs.readFileSync(new URL("../content/proxylogin.js", import.meta.url), "utf8");
const GNU = P.PRESETS.gnu.prefix;
const YONSEI = P.PRESETS.yonsei.prefix;
const START = GNU + "https://www.sciencedirect.com/";
const DIRECT = "https://www-sciencedirect-com.libproxy.gnu.ac.kr/";
const FRONT = "https://lib.gnu.ac.kr/#/";
const FORM = "https://lib.gnu.ac.kr/#/login?url=http:~2F~2Fwww.sciencedirect.com";
const CARRY = "https://lib.gnu.ac.kr/#/proxy";
const REFUSED = "<html><head><META HTTP-EQUIV=Refresh CONTENT=\"0; URL='http://www.remotecheck.co.kr/proxy/gnu/proxy_check.asp?off_campus=y?off_campus_url=http://lps3.www.sciencedirect.com.libproxy.gnu.ac.kr/'\"></head></html>";
const ko = I18N.make("ko");

function world({ version = "10.0.11", prefix = GNU, library = false, proxy = false, mode, blank = false, offline = false, distrusted = "", refuses = false, own = "", cookies = [], trail = [], page = null, plugin } = {}) {
	// A clock the test moves: the window's timers and its Date.now() both run on it.
	let now = 0, seq = 0, timers = [];
	const setTimeout = (fn, ms = 0) => { timers.push({ at: now + ms, id: ++seq, fn }); return seq; };
	const setInterval = (fn, ms) => { const id = ++seq; const arm = () => timers.push({ at: now + ms, id, fn: () => { arm(); fn(); } }); arm(); return id; };
	const settle = () => new Promise(done => setImmediate(done));
	async function run(ms) {
		const end = now + ms;
		for (;;) {
			await settle();
			timers.sort((a, b) => a.at - b.at || a.id - b.id);
			if (!timers.length || timers[0].at > end) break;
			const next = timers.shift();
			now = next.at;
			next.fn();
		}
		now = end;
		await settle();
	}

	const site = { library, proxy };          // the library knows the reader / the proxy has a session
	const rect = { host: { width: 1000, height: 664, top: 84, left: 0 }, page: page || { width: 1000, height: 664, top: 84, left: 0 } };
	const made = {};
	const element = id => made[id] || (made[id] = {
		id, textContent: "", title: "", hidden: false, disabled: false, attrs: {}, listeners: {}, children: [],
		style: { color: "", set: {}, setProperty(name, value) { this.set[name] = value; } },
		setAttribute(name, value) { this.attrs[name] = String(value); },
		addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
		appendChild(child) { this.children.push(child); return child; },
		getBoundingClientRect: () => rect.host,
		press() { for (const fn of this.listeners.click || []) fn(); }
	});

	// The page area: where an address leads, by the model above.
	const loads = [];
	function go(url) {
		if (url === START || url === DIRECT) return site.proxy ? DIRECT : site.library ? FRONT : FORM;
		if (url === CARRY) {
			if (!site.library) return "https://lib.gnu.ac.kr/#/login";
			if (!refuses) site.proxy = true;
			return FRONT;
		}
		return url;
	}
	const browser = Object.assign(element("the page"), {
		currentURI: { spec: "about:blank" },
		webProgress: { isLoadingDocument: false },
		loadURI(uri) { loads.push(uri.spec); if (!blank) this.currentURI = { spec: go(uri.spec) }; },
		reload() { loads.push("reload " + this.currentURI.spec); this.currentURI = { spec: go(this.currentURI.spec) }; },
		goBack() {},
		getBoundingClientRect: () => rect.page
	});

	const asked = [], viewer = [], clipboard = [], errors = [];
	const prefs = { "extensions.zotpop.proxyPrefix": prefix, "extensions.zotpop.language": "ko", "extensions.zotpop.proxyLoginURL": own };
	const Zotero = {
		locale: "ko-KR", version, isWin: true,
		Prefs: { get: key => prefs[key] },
		HTTP: {
			// What Zotero says of a server whose certificate it does not trust; for any other want of an answer, nothing.
			checkSecurity(channel) { if (channel?.broken) throw new Error(distrusted); },
			async request(method, url) {
				asked.push(url);
				if (offline || distrusted) return { status: 0, responseText: "", responseURL: url, channel: { broken: Boolean(distrusted) } };
				if (url === START) return { status: 200, responseText: "<script>\nwindow.location='" + DIRECT + "';\n</script>", responseURL: url };
				if (url === DIRECT) return { status: 200, responseText: site.proxy ? "<html>" + "journals and books ".repeat(400) + "</html>" : REFUSED, responseURL: url };
				if (url.startsWith(YONSEI)) return { status: 200, responseText: "<html><title>Science</title></html>", responseURL: "https://www.science.org/doi/10.1126/science.aaf5573" };
				return { status: 200, responseText: "<html><title>Scholar</title></html>", responseURL: url };
			}
		},
		openInViewer: url => { viewer.push(url); },
		logError: e => { errors.push(e); },
		debug() {},
		ZotPoP: { version: "0.58.6", _trail: trail },
		Utilities: { Internal: { copyTextToClipboard: text => { clipboard.push(text); } } }
	};
	const Services = {
		io: { newURI: spec => ({ spec }) },
		scriptSecurityManager: { getSystemPrincipal: () => ({}) },
		cookies: { getCookiesFromHost: () => cookies }
	};
	const window = {
		arguments: [{ Zotero, mode, plugin }], innerWidth: 1000, innerHeight: 781, closed: false, listeners: {},
		addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
		close() { this.closed = true; }
	};
	const document = { title: "", getElementById: element, createXULElement: () => browser };
	vm.runInContext(SOURCE, vm.createContext({ window, document, Zotero, Services, ZotPoPI18N: I18N, ZotPoPProxy: P, setTimeout, setInterval, Date: { now: () => 1797500000000 + now } }));
	window.listeners.load[0]();

	const status = () => [element("pl-status").textContent, element("pl-status").style.color];
	return { run, site, browser, loads, asked, viewer, clipboard, errors, element, status, document, window, rect };
}

test("a reader the library knows and the proxy does not is passed on without doing anything", async () => {
	/* Where a reader stands after restarting Zotero within half an hour of signing in: the
	   library still knows them, the proxy's session went with the restart. The sign-in address
	   then ends at the library's front page, where asking again only ever says "still signed out". */
	const w = world({ library: true, proxy: false });
	await w.run(400);
	assert.deepEqual(w.loads, [START], "it starts where every browser starts");
	assert.equal(w.browser.currentURI.spec, FRONT);
	assert.deepEqual(w.status(), [ko("loginWaiting"), ""]);
	await w.run(8000);
	assert.deepEqual(w.loads, [START, CARRY], "once the page has come to rest at the library, its hand-over page is opened");
	assert.deepEqual(w.status(), [ko("loginOk"), "var(--ok)"]);
	assert.equal(w.asked.filter(url => url === START).length, 1, "the proxy's entry address is asked once; it clears a cookie every time");
	assert.ok(w.asked.length >= 3 && w.asked.slice(1).every(url => url === DIRECT));
	// Signed in: nothing more is asked or opened.
	const asked = w.asked.length;
	await w.run(20000);
	assert.equal(w.asked.length, asked);
	assert.deepEqual(w.loads, [START, CARRY]);
	assert.equal(w.element("pl-url").textContent, FRONT, "the address line follows the page");
});

test("the report shows where the page area has been, in order", async () => {
	const w = world({ library: false, proxy: false });
	await w.run(1000);
	w.browser.currentURI = { spec: "https://lib.gnu.ac.kr/#/login" };
	await w.run(1000);
	w.site.library = true; w.site.proxy = true;
	w.browser.currentURI = { spec: DIRECT + "science/article/pii/S0001?via=ihub&token=SECRET" };
	await w.run(3000);
	w.element("pl-report").press();
	await w.run(300);
	const lines = w.clipboard[0].split("\n"), at = lines.indexOf("pages, in order:");
	assert.deepEqual(lines.slice(at + 1, at + 4).map(line => line.replace(/^ {2}\+[\d.]+s /, "")),
		["https://lib.gnu.ac.kr/#/login?url", "https://lib.gnu.ac.kr/#/login", DIRECT + "science/article/pii/S0001?via&token"]);
	assert.ok(!w.clipboard[0].includes("SECRET"));
	// Twenty at the most, the latest kept.
	for (let i = 0; i < 30; i++) { w.browser.currentURI = { spec: "https://lib.gnu.ac.kr/#/page/" + i }; await w.run(300); }
	w.element("pl-report").press();
	await w.run(300);
	const all = w.clipboard[1].split("\n").filter(line => /^ {2}\+[\d.]+s /.test(line));
	assert.equal(all.length, 20);
	assert.ok(all[19].endsWith("https://lib.gnu.ac.kr/#/page/29") && all[0].endsWith("https://lib.gnu.ac.kr/#/page/10"));
});

test("a reader nobody knows gets the sign-in form and is left alone until it has been used", async () => {
	const w = world({ library: false, proxy: false });
	await w.run(15000);
	assert.equal(w.browser.currentURI.spec, FORM);
	assert.deepEqual(w.loads, [START], "the form is never replaced by another page");
	assert.deepEqual(w.asked, [START, DIRECT], "and while it is up the proxy is not asked again");
	assert.deepEqual(w.status(), [ko("loginWaiting"), ""]);
	// Pressing the button on the form asks, says so, and still leaves the form where it is.
	w.element("pl-check").press();
	await w.run(500);
	assert.deepEqual(w.loads, [START]);
	assert.deepEqual(w.status(), [ko("loginNotYet"), "var(--warn)"]);
	assert.equal(w.element("pl-check").disabled, false);
	// The reader signs in: the library posts them to the proxy, which shows the publisher.
	w.site.library = true;
	w.site.proxy = true;
	w.browser.currentURI = { spec: DIRECT };
	await w.run(4000);
	assert.deepEqual(w.status(), [ko("loginOk"), "var(--ok)"], "said by the window itself, without the button");
	assert.deepEqual(w.loads, [START]);
});

test("the library's own hand-over after a sign-in is left to finish; one that stays is taken up once", async () => {
	const w = world({ library: false, proxy: false });
	await w.run(3000);
	assert.equal(w.browser.currentURI.spec, FORM);
	// The reader signs in, and the library's page spends five seconds on its hand-over page.
	w.site.library = true;
	w.browser.currentURI = { spec: CARRY };
	await w.run(5000);
	assert.deepEqual(w.loads, [START], "nothing is loaded over a hand-over in progress");
	assert.deepEqual(w.asked, [START, DIRECT], "and the proxy is not asked in the middle of it");
	w.site.proxy = true;
	w.browser.currentURI = { spec: DIRECT };
	await w.run(4000);
	assert.deepEqual(w.loads, [START]);
	assert.deepEqual(w.status(), [ko("loginOk"), "var(--ok)"]);

	// A hand-over page that never moves on: after eight seconds the window loads it again, once.
	const stuck = world({ library: false, proxy: false });
	await stuck.run(3000);
	stuck.site.library = true;
	stuck.browser.currentURI = { spec: CARRY };
	await stuck.run(7500);
	assert.deepEqual(stuck.loads, [START]);
	await stuck.run(8000);
	assert.deepEqual(stuck.loads, [START, "reload " + CARRY]);
	assert.deepEqual(stuck.status(), [ko("loginOk"), "var(--ok)"]);
});

test("a reader the proxy already has a session for is told so at once", async () => {
	const w = world({ library: true, proxy: true });
	await w.run(300);
	assert.deepEqual(w.status(), [ko("loginAlready"), "var(--ok)"]);
	assert.equal(w.browser.currentURI.spec, DIRECT, "and sees a subscribed site through the proxy");
	await w.run(20000);
	assert.deepEqual(w.asked, [START, DIRECT]);
	assert.deepEqual(w.loads, [START]);
});

test("a sign-in the window sees fetches the PDFs the item list's button waits on, and the window says so", async () => {
	let seen = 0;
	const w = world({ library: true, proxy: true, plugin: { signInSeen: () => { seen++; return seen === 1; } } });
	await w.run(300);
	assert.equal(seen, 1, "told once it sees the session");
	assert.deepEqual(w.status(), [ko("loginFetching"), "var(--ok)"]);
	assert.equal(w.window.closed, false, "the window stays: closing it is the reader's");
	// Nothing waiting: the window says what it said before.
	const plain = world({ library: true, proxy: true, plugin: { signInSeen: () => false } });
	await plain.run(300);
	assert.deepEqual(plain.status(), [ko("loginAlready"), "var(--ok)"]);
});

test("no answer from the proxy is never read as signed in", async () => {
	const w = world({ library: true, proxy: true, offline: true });
	await w.run(300);
	const [text, colour] = w.status();
	assert.equal(colour, "var(--err)");
	assert.equal(text, ko("loginCheckFailed", "no answer from the proxy"));
	await w.run(10000);
	assert.notEqual(w.status()[1], "var(--ok)");
	assert.deepEqual(w.loads, [START], "and nothing is passed on while the proxy cannot be asked");
});

test("a server whose certificate Zotero does not trust: the window says so in Zotero's words, and Scholar is not said to answer", async () => {
	const distrusted = "Zotero could not make a secure connection to the server.";
	for (const kind of [{ prefix: GNU }, { prefix: YONSEI }, { mode: "scholar" }]) for (const why of ["distrusted", "offline"]) {
		const w = world({ ...kind, [why]: why === "offline" || distrusted });
		await w.run(400);
		w.element("pl-check").press();
		await w.run(2000);
		const words = why === "distrusted" ? distrusted : kind.mode ? ko("reactNoAnswer") : "no answer from the proxy";
		assert.deepEqual(w.status(), [ko("loginCheckFailed", words), "var(--err)"], JSON.stringify([kind, why]));
	}
});

test("a hand-over that does not help is made once by the window, and again only when the button is pressed", async () => {
	const w = world({ library: true, proxy: false, refuses: true });
	await w.run(30000);
	assert.deepEqual(w.loads, [START, CARRY]);
	assert.deepEqual(w.status(), [ko("loginCarryFailed"), "var(--warn)"], "it says the sign-in was not passed on, not that the reader is signed out");
	w.element("pl-check").press();
	await w.run(6000);
	assert.deepEqual(w.loads, [START, CARRY, CARRY]);
	assert.deepEqual(w.status(), [ko("loginCarryFailed"), "var(--warn)"]);
	// The same press works once the proxy takes it.
	w.site.proxy = true;
	w.element("pl-check").press();
	await w.run(1000);
	assert.deepEqual(w.status(), [ko("loginOk"), "var(--ok)"]);
	assert.deepEqual(w.loads, [START, CARRY, CARRY], "a session that is there needs no hand-over");
});

test("the hand-over page of a reader the library does not know is its sign-in form, and the window says to use it", async () => {
	const w = world({ library: false, proxy: false });
	await w.run(1500);
	// The reader leaves the form for the library's front page without signing in.
	w.browser.currentURI = { spec: FRONT };
	await w.run(8000);
	assert.deepEqual(w.loads, [START, CARRY]);
	assert.equal(w.browser.currentURI.spec, "https://lib.gnu.ac.kr/#/login");
	assert.deepEqual(w.status(), [ko("loginNotYet"), "var(--warn)"]);
	await w.run(20000);
	assert.deepEqual(w.loads, [START, CARRY], "the form is then left alone");
});

test("the copied report names cookies and never carries a value or a full address", async () => {
	const w = world({
		library: true, proxy: true,
		cookies: [
			{ host: ".libproxy.gnu.ac.kr", name: "LPSESSION", path: "/", value: "PROXY-SECRET-VALUE", isSession: true, expiry: 0 },
			{ host: "lib.gnu.ac.kr", name: "LOPEPYXIS2GNU", path: "/", value: "LIBRARY-SECRET-VALUE", isSession: false, expiry: 1797501800 },
			{ host: "lib.gnu.ac.kr", name: "LOPEPYXIS2GNU", path: "/", value: "LIBRARY-SECRET-VALUE", isSession: false, expiry: 1797501800 }
		],
		trail: [{ at: 1797499000000, line: "PDF attached (proxy): https://pdf-sciencedirectassets-com.libproxy.gnu.ac.kr/1-s2.0-S0001/main.pdf?X-Amz-Signature=SIGNATURE-VALUE" }]
	});
	await w.run(300);
	w.element("pl-report").press();
	await w.run(300);
	assert.equal(w.clipboard.length, 1);
	const text = w.clipboard[0], lines = text.split("\n");
	assert.match(lines[0], /^ZotPoP 0\.58\.6 \| Zotero 10\.0\.11 \| Windows \| \d\d-\d\d \d\d:\d\d$/);
	assert.ok(lines.includes("proxy: " + GNU + " (rewriting), preset gnu"));
	assert.ok(lines.includes("starts at: " + START));
	assert.ok(lines.includes("hand-over page: " + CARRY + ", used 0 times"));
	assert.ok(lines.includes("page shown: " + DIRECT));
	assert.deepEqual(lines.slice(lines.indexOf("pages, in order:") + 1, lines.indexOf("pages, in order:") + 2), ["  +0.3s " + DIRECT]);
	assert.ok(lines.includes("layout: window 1000x781, page area 1000x664, page 1000x664"));
	assert.ok(lines.includes("session: yes"));
	assert.ok(lines.includes("  .libproxy.gnu.ac.kr: LPSESSION"));
	assert.equal(lines.filter(line => line.includes("LOPEPYXIS2GNU")).length, 1, "the same cookie is listed once");
	assert.match(lines.find(line => line.includes("LOPEPYXIS2GNU")), /^  lib\.gnu\.ac\.kr: LOPEPYXIS2GNU \(until \d\d-\d\d \d\d:\d\d\)$/);
	assert.ok(lines.some(line => line.endsWith("PDF attached (proxy): https://pdf-sciencedirectassets-com.libproxy.gnu.ac.kr/1-s2.0-S0001/main.pdf?X-Amz-Signature")));
	for (const secret of ["PROXY-SECRET-VALUE", "LIBRARY-SECRET-VALUE", "SIGNATURE-VALUE"]) assert.ok(!text.includes(secret), secret);
	assert.deepEqual(w.status(), [ko("loginReportCopied"), "var(--ok)"]);
	assert.equal(w.element("pl-report").disabled, false);
	assert.equal(w.element("pl-report").textContent, ko("loginReport"));
	assert.equal(w.element("pl-report").hidden, false);
});

test("a link proxy is asked only when the button is pressed, as before", async () => {
	const w = world({ prefix: YONSEI });
	await w.run(15000);
	assert.deepEqual(w.loads, ["https://access.yonsei.ac.kr"]);
	assert.deepEqual(w.asked, [], "nothing is asked behind the reader's back");
	assert.deepEqual(w.status(), ["", ""]);
	w.element("pl-check").press();
	await w.run(300);
	assert.deepEqual(w.asked, [YONSEI + "https://doi.org/10.1126/science.aaf5573"]);
	assert.deepEqual(w.status(), [ko("loginOk"), "var(--ok)"]);
	assert.deepEqual(w.loads, ["https://access.yonsei.ac.kr"], "and no hand-over page is opened: it has none");
});

test("the reader's own sign-in address is where the window starts", async () => {
	const w = world({ own: "https://lib.gnu.ac.kr/#/login", library: false, proxy: false });
	await w.run(10000);
	assert.deepEqual(w.loads, ["https://lib.gnu.ac.kr/#/login"]);
});

test("a page area that did not take its row's size is given it in pixels; one that did is left to the sheet", async () => {
	const fine = world({ library: true, proxy: true });
	await fine.run(3000);
	assert.deepEqual(fine.browser.style.set, {}, "the sheet's own layout is not overridden");
	assert.equal(fine.browser.attrs.flex, "1");
	assert.equal(fine.browser.id, "pl-browser");
	assert.equal(fine.element("pl-browser-host").children[0], fine.browser);
	for (const [name, value] of [["type", "content"], ["maychangeremoteness", "true"], ["remote", "false"]]) assert.equal(fine.browser.attrs[name], value, name);
	// Zotero 11 takes the attribute itself for a yes, whatever stands in it.
	const eleven = world({ version: "11.0", library: true, proxy: true });
	await eleven.run(3000);
	assert.deepEqual([eleven.browser.attrs.maychangeremoteness, "remote" in eleven.browser.attrs], ["true", false]);

	const strip = world({ library: true, proxy: true, page: { width: 1000, height: 150, top: 84, left: 0 } });
	await strip.run(400);
	assert.deepEqual(strip.browser.style.set, { flex: "none", width: "1000px", height: "664px" });
	// And it follows the row from then on.
	strip.rect.host = { width: 1400, height: 800, top: 84, left: 0 };
	for (const fn of strip.window.listeners.resize) fn();
	assert.deepEqual(strip.browser.style.set, { flex: "none", width: "1400px", height: "800px" });
});

test("a window that cannot show the page opens it in Zotero's own viewer and passes nothing on by itself", async () => {
	const w = world({ library: true, proxy: false, blank: true });
	await w.run(5900);
	assert.deepEqual(w.viewer, []);
	await w.run(200);
	assert.deepEqual(w.viewer, [START]);
	assert.deepEqual(w.status(), [ko("loginOpenedInViewer"), "var(--warn)"]);
	await w.run(20000);
	assert.deepEqual(w.loads, [START]);
	w.element("pl-check").press();
	await w.run(300);
	assert.deepEqual(w.loads, [START], "the button still asks the proxy, and opens nothing in a page area that shows nothing");
	assert.deepEqual(w.status(), [ko("loginNotYet"), "var(--warn)"]);
});

test("the Scholar window is the same window without the proxy's parts", async () => {
	const w = world({ mode: "scholar", library: true, proxy: false });
	await w.run(10000);
	assert.equal(w.document.title, ko("scholarSessionTitle"));
	assert.deepEqual(w.loads, ["https://scholar.google.com/"]);
	assert.deepEqual(w.asked, []);
	assert.equal(w.element("pl-report").hidden, true);
	w.element("pl-check").press();
	await w.run(300);
	assert.deepEqual(w.asked, ["https://scholar.google.com/scholar?hl=en&q=zotero"]);
	assert.deepEqual(w.status(), [ko("scholarSessionOk"), "var(--ok)"]);
});

test("without a proxy the window says so and offers nothing to press but Close", async () => {
	const w = world({ prefix: "" });
	await w.run(2000);
	assert.deepEqual(w.status(), [ko("proxyNotSet"), ""]);
	assert.equal(w.element("pl-check").disabled, true);
	assert.equal(w.element("pl-report").disabled, true);
	assert.deepEqual(w.loads, []);
	w.element("pl-close").press();
	assert.equal(w.window.closed, true);
});

/* The search window's side of it: a paper whose PDF the proxy withheld is saved without it, the
   banner says why and opens the sign-in window, and closing that window fetches the PDFs. */
test("PDFs withheld for the sign-in are fetched when the sign-in window is closed, whatever 'fill a missing PDF' says", async () => {
	const wait = ms => new Promise(done => setTimeout(done, ms));
	const filled = [], opened = [], notes = [];
	let session = false;
	const signInWindow = () => {
		const listeners = [];
		const win = { closed: false, addEventListener(type, fn) { if (type === "unload") listeners.push(fn); }, fire() { for (const fn of listeners) fn(); }, close() { this.closed = true; this.fire(); } };
		opened.push(win);
		return win;
	};
	const ui = uiHarness({
		zotero: { Items: { get: id => ({ id }) }, ZotPoP: { openProxyLogin: signInWindow, note: line => notes.push(line) } },
		importer: {
			getReadingStates: async () => new Map(), getCollectionPaths: async () => new Map(), getLibraryDOIMap: async () => new Map(), forgetTitleIndex() {}, findByTitle: async () => null,
			importRecord: async (r, opts) => {
				opts.log("PDF for " + r.key);
				return r.key === "open" ? { status: "added", item: { id: 1 }, pdf: "pdf:oa", how: "translator" }
					: { status: "added", item: { id: r.key === "a" ? 11 : 12 }, pdf: "no pdf", how: "translator", proxyLoginNeeded: true };
			},
			fillPDF: async (item, r, opts) => {
				filled.push(item.id + ":" + r.key);
				assert.equal(typeof opts.log, "function");
				if (session) return "pdf:proxy";
				opts.told.proxyLogin = true;
				return "no pdf";
			}
		},
		search: async () => [paper("a", { title: "Alpha" }), paper("b", { title: "Beta" }), paper("open", { title: "Open" })] });
	await ui.runSearch();
	ui.wireEvents();
	ui.get("opt-fillpdf").checked = false;
	await ui.importRecords(ui.state.records.slice());
	assert.equal(ui.get("banner").hidden, false);
	assert.equal(ui.get("banner-text").textContent, "loginNeeded|2", "the sign-in is named, not just 'saved without its PDF'");
	assert.equal(ui.get("banner-action").hidden, false);
	assert.equal(ui.get("banner-action").textContent, "loginOpen");
	assert.deepEqual(notes.slice().sort(), ["PDF for a", "PDF for b", "PDF for open"], "what the import logged is kept for the report");

	// The button opens the sign-in window. Nothing is fetched while it is open, even when its first load fires the same event.
	ui.get("banner-action").emit("click");
	assert.equal(opened.length, 1);
	assert.equal(ui.get("banner").hidden, true);
	opened[0].fire();
	await wait(500);
	assert.deepEqual(filled, []);

	// Closed without signing in: the papers are asked for, the proxy still refuses, and the banner is back.
	opened[0].close();
	await wait(600);
	assert.deepEqual(filled.slice().sort(), ["11:a", "12:b"], "each paper's own item, and not the one that had its PDF");
	assert.equal(ui.get("banner").hidden, false);
	assert.equal(ui.get("banner-text").textContent, "loginNeeded|2");
	assert.equal(ui.get("status").textContent, "pdfFetchDone|0|2");
	assert.deepEqual(ui.state.records.filter(r => r.key !== "open").map(r => [r.status, r.statusClass]), [["statusAddedNoPdf", "warn"], ["statusAddedNoPdf", "warn"]]);

	// Signed in this time.
	session = true;
	ui.get("banner-action").emit("click");
	assert.equal(opened.length, 2);
	opened[1].close();
	opened[1].fire();
	await wait(600);
	assert.equal(filled.length, 4, "once per closing, not once per event");
	assert.equal(ui.get("status").textContent, "pdfFetchDone|2|2");
	assert.equal(ui.get("banner").hidden, true);
	assert.deepEqual(ui.state.records.filter(r => r.key !== "open").map(r => [r.status, r.statusClass]), [["statusExists · statusPdfFilled", "ok"], ["statusExists · statusPdfFilled", "ok"]]);
	assert.deepEqual(ui.state.records.map(r => r.inLibrary), [true, true, true]);
});

test("a sign-in window whose closing is never announced is still noticed, and a busy search window asks again instead of forgetting", async () => {
	const wait = ms => new Promise(done => setTimeout(done, ms));
	const filled = [], opened = [];
	const ui = uiHarness({
		// This window takes no listener at all: only looking at it tells that it has closed.
		zotero: { Items: { get: id => ({ id }) }, ZotPoP: { openProxyLogin: () => { const win = { closed: false, addEventListener() { throw new Error("no listeners here"); } }; opened.push(win); return win; }, note() {} } },
		importer: {
			getReadingStates: async () => new Map(), getCollectionPaths: async () => new Map(), getLibraryDOIMap: async () => new Map(), forgetTitleIndex() {}, findByTitle: async () => null,
			importRecord: async () => ({ status: "added", item: { id: 21 }, pdf: "no pdf", how: "translator", proxyLoginNeeded: true }),
			fillPDF: async (item, r) => { filled.push(item.id + ":" + r.key); return "pdf:proxy"; }
		},
		search: async () => [paper("a", { title: "Alpha" })] });
	await ui.runSearch();
	ui.wireEvents();
	await ui.importRecords(ui.state.records.slice());
	assert.equal(ui.get("banner-text").textContent, "loginNeeded|1");

	// The search window is in the middle of something when the sign-in window closes: the banner comes back.
	ui.get("banner-action").emit("click");
	assert.equal(ui.get("banner").hidden, true);
	ui.state.searching = true;
	opened[0].closed = true;
	await wait(1700);
	assert.deepEqual(filled, []);
	assert.equal(ui.get("banner").hidden, false);
	assert.equal(ui.get("banner-text").textContent, "loginNeeded|1");

	// Free again: the same button, the same closing, and the PDF is fetched.
	ui.state.searching = false;
	ui.get("banner-action").emit("click");
	assert.equal(opened.length, 2);
	await wait(1300);
	assert.deepEqual(filled, [], "nothing while the window is open");
	opened[1].closed = true;
	await wait(1700);
	assert.deepEqual(filled, ["21:a"]);
	assert.equal(ui.get("status").textContent, "pdfFetchDone|1|1");
	assert.equal(ui.get("banner").hidden, true);
});
