/* global Zotero, ZotPoPI18N, ZotPoPProxy, Services, ResizeObserver */
"use strict";

(function () {
	const args = (window.arguments && window.arguments[0]) || {};
	if (typeof Zotero === "undefined" && args.Zotero) window.Zotero = args.Zotero;
	const $ = id => document.getElementById(id);
	const PREF = k => Zotero.Prefs.get("extensions.zotpop." + k, true);
	const pause = ms => new Promise(done => setTimeout(done, ms));
	const INK = { ok: "var(--ok)", warn: "var(--warn)", err: "var(--err)" };
	// A DOI every campus licence covers, asked of the proxies that answer with real redirects.
	const LINK_PROBE = "https://doi.org/10.1126/science.aaf5573";

	let t = ZotPoPI18N.make("en");
	let browser = null;
	let checking = false;
	// What this window has learned, kept for the report it can copy.
	//   direct   the proxy's rewritten address for the page the session is asked about
	//   carried  how many times the library's sign-in was passed on to the proxy from here
	//   path     the addresses the page area stayed at, in order, with the time since opening
	let known = { direct: "", probe: null, signedIn: false, viewer: false, pinned: false, start: "", carried: 0, path: [] };

	function hostOf(url) {
		let m = String(url || "").match(/^https?:\/\/([^/?#]+)/i);
		return m ? m[1].replace(/:\d+$/, "").toLowerCase() : "";
	}

	const proxyPrefix = () => ZotPoPProxy.normalizePrefix(PREF("proxyPrefix") || "");

	// Where signing in starts. A portal (Yonsei) signs readers in at its own front page; a
	// rewriting proxy (Gyeongsang's libproxy) shows an error there and only asks for the
	// sign-in when it is handed a page to fetch, so it is started from a proxied address.
	// An address in extensions.zotpop.proxyLoginURL always wins.
	function proxyBase() {
		return ZotPoPProxy.loginStartURL(proxyPrefix(), PREF("proxyLoginURL") || "");
	}

	function say(kind, text) {
		let line = $("pl-status");
		line.textContent = text || "";
		line.style.color = INK[kind] || "";
	}

	// Where the page area is now.
	function address() {
		try { return (browser && browser.currentURI && browser.currentURI.spec) || ""; }
		catch (e) { return ""; }
	}
	function busy() {
		try { return Boolean(browser.webProgress && browser.webProgress.isLoadingDocument); }
		catch (e) { return false; }
	}
	function load(url) {
		browser.loadURI(Services.io.newURI(url), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
	}

	// The sheet stretches the page over its host. Should the page ever come out another size (a
	// XUL <browser> inside an HTML box is not everyday layout), it is given the host's own size
	// in pixels, and again whenever the host changes. The host's size never depends on the page.
	let born = 0;
	function fit() {
		try {
			// Not before the first layout has settled: a page area measured too early has no size
			// yet, and would be pinned for nothing.
			if (!known.pinned && Date.now() - born < 250) return;
			let want = $("pl-browser-host").getBoundingClientRect(), have = browser.getBoundingClientRect();
			if (want.width < 1 || want.height < 1) return;
			if (!known.pinned && Math.abs(want.width - have.width) <= 2 && Math.abs(want.height - have.height) <= 2) return;
			known.pinned = true;
			browser.style.setProperty("flex", "none", "important");
			browser.style.setProperty("width", Math.floor(want.width) + "px", "important");
			browser.style.setProperty("height", Math.floor(want.height) + "px", "important");
		}
		catch (e) { /* a window that is closing */ }
	}

	const scholarMode = args.mode === "scholar";
	function init() {
		let locale = ZotPoPI18N.resolveLocale(PREF("language") || "en", Zotero.locale);
		t = ZotPoPI18N.make(locale);
		document.title = t(scholarMode ? "scholarSessionTitle" : "loginTitle");
		for (let [id, key] of [["pl-back", "loginBack"], ["pl-reload", "loginReload"]]) {
			$(id).title = t(key);
			$(id).setAttribute("aria-label", t(key));
		}
		$("pl-check").textContent = t("loginCheck");
		$("pl-close").textContent = t("loginClose");
		$("pl-report").textContent = t("loginReport");
		$("pl-report").title = t("loginReportTip");
		$("pl-report").hidden = scholarMode;
		$("pl-intro").textContent = t(scholarMode ? "scholarSessionIntro" : "loginIntro");
		say("", "");
		$("pl-close").addEventListener("click", () => window.close());

		let base = scholarMode ? (args.url || "https://scholar.google.com/") : proxyBase();
		if (!base) {
			say("", t("proxyNotSet"));
			$("pl-check").disabled = true;
			$("pl-report").disabled = true;
			return;
		}

		// A XUL <browser> is a real content docshell, so the cookies it receives land in
		// Zotero's own jar — which is exactly what the headless PDF downloads need.
		browser = document.createXULElement("browser");
		browser.setAttribute("type", "content");
		// From Zotero 11 on the attribute alone, whatever it says, makes a browser a remote one.
		if (parseInt(Zotero.version, 10) < 11) browser.setAttribute("remote", "false");
		// Zotero loads a web page in a content process: a browser that may not change
		// process has the load dropped and stays on about:blank. Zotero's own viewer
		// (basicViewer.xhtml) says the same of its browser.
		browser.setAttribute("maychangeremoteness", "true");
		browser.setAttribute("messagemanagergroup", "zotpop-proxylogin");
		browser.setAttribute("disablehistory", "false");
		browser.setAttribute("flex", "1");
		browser.id = "pl-browser";
		$("pl-browser-host").appendChild(browser);
		born = Date.now();
		window.addEventListener("resize", fit);
		try { if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe($("pl-browser-host")); }
		catch (e) { /* the resize listener and the two timers below still size it */ }
		setTimeout(fit, 300);
		setTimeout(fit, 1500);

		$("pl-back").addEventListener("click", () => { try { browser.goBack(); } catch (e) {} });
		$("pl-reload").addEventListener("click", () => { try { browser.reload(); } catch (e) {} });
		$("pl-check").addEventListener("click", () => { checkSession().catch(oops); });
		$("pl-report").addEventListener("click", () => { copyReport().catch(oops); });
		setInterval(tick, 1000);
		opened = Date.now();
		setInterval(sample, 250);

		open(base);
		// A rewriting proxy is asked straight away, so a reader who is signed in already is told
		// so before doing anything.
		if (!scholarMode && ZotPoPProxy.isHopProxy(proxyPrefix())) checkSession({ opening: true }).catch(oops);
	}

	function oops(e) {
		try { Zotero.logError(e); } catch (ignored) {}
	}

	// The first page. Still blank after a few seconds: this window could not start it. Zotero's
	// own viewer shares the same cookies, so the page is opened there instead, and "Check
	// session" here still tells whether signing in worked.
	function open(url) {
		known.start = url;
		try { load(url); }
		catch (e) { oops(e); }
		setTimeout(() => {
			let at = address();
			if (at && at !== "about:blank") return;
			try {
				Zotero.openInViewer(url);
				known.viewer = true;
				if (!known.signedIn) say("warn", t("loginOpenedInViewer"));
			}
			catch (e) {
				oops(e);
				say("err", t("loginCheckFailed", e.message || String(e)));
			}
		}, 6000);
	}

	// Parked at the library's own site and not at its sign-in form: the library knows this
	// reader. Gyeongsang's library tells its proxy about a reader only straight after its
	// sign-in form; one it knows already is sent to its front page and the proxy is never told,
	// which is where a reader stands after restarting Zotero (the library remembers a sign-in
	// across a restart, the proxy does not). The library's hand-over page does the telling.
	function parked() {
		let carry = ZotPoPProxy.carryURL(proxyPrefix()), at = address();
		return Boolean(carry) && !known.viewer && hostOf(at) === hostOf(carry) && !ZotPoPProxy.signInAddress(at);
	}

	// Four times a second: where the page area is, kept when it has moved. The last twenty are
	// what the report shows; a redirect that never became a page is not among them.
	let opened = 0;
	function sample() {
		let at = address();
		if (!at || at === "about:blank") return;
		let last = known.path[known.path.length - 1];
		if (last && last.url === at) return;
		known.path.push({ at: Date.now() - opened, url: at });
		if (known.path.length > 20) known.path.shift();
	}

	// Once a second: the address line, and for a rewriting proxy a check by itself whenever the
	// page has come to rest somewhere new, so a reader who has just signed in is told without
	// pressing anything. A sign-in form is left alone: there is nothing to ask yet.
	let seen = "", rest = 0, asked = "";
	function tick() {
		let at = address();
		try { $("pl-url").textContent = at; $("pl-url").title = at; }
		catch (e) { /* a window that is closing */ }
		if (scholarMode || known.signedIn || known.viewer || checking || !at || at === "about:blank") return;
		if (!ZotPoPProxy.isHopProxy(proxyPrefix())) return;
		if (at !== seen) { seen = at; rest = 0; asked = ""; return; }
		rest++;
		// The library's hand-over page is a step on the way, not a place to rest: after a sign-in the
		// library passes the reader on from there by itself, and loading the page again would cut
		// that short. Only one that has stayed there is asked about.
		let patience = at === ZotPoPProxy.carryURL(proxyPrefix()) ? 8 : 2;
		if (rest < patience || asked === at || busy() || ZotPoPProxy.signInAddress(at)) return;
		asked = at;
		checkSession({ quiet: true }).catch(oops);
	}

	// Scholar: one small search; a CAPTCHA, a 429 or the sign-in page mean not yet.
	async function checkScholar() {
		$("pl-check").disabled = true;
		say("", t("loginChecking"));
		try {
			let xhr = await askPage("https://scholar.google.com/scholar?hl=en&q=zotero", 45000);
			let html = xhr.responseText || "";
			let walled = xhr.status === 429 || /gs_captcha|recaptcha|unusual traffic|accounts\.google\.com\/(?:v3\/)?signin/i.test(html);
			if (!walled && !(xhr.status >= 200 && xhr.status < 300)) throw new Error(xhr.status ? "HTTP " + xhr.status : t("reactNoAnswer"));
			say(walled ? "warn" : "ok", walled ? t("scholarSessionNotYet") : t("scholarSessionOk"));
		}
		catch (e) {
			say("err", t("loginCheckFailed", e.message || String(e)));
		}
		finally { $("pl-check").disabled = false; }
	}

	// A page as it comes, whatever its status. When none came because of the server's certificate,
	// Zotero says so in words of its own, and those are what the window shows.
	async function askPage(url, timeout) {
		let xhr = await Zotero.HTTP.request("GET", url, { responseType: "text", timeout, errorDelayMax: 0, successCodes: false });
		if (!xhr.status) Zotero.HTTP.checkSecurity?.(xhr.channel);
		return xhr;
	}

	// One page of the session check. The proxy's own pages are a few hundred bytes, so twenty
	// seconds is a proxy that is not answering; the button is not held longer than that.
	async function getPage(url) {
		let xhr = await askPage(url, 20000);
		return { text: xhr.responseText || "", status: xhr.status, url: xhr.responseURL || url };
	}

	// A link proxy answers with real redirects, so the request is simply followed. It is judged
	// from where the request ended up, never from the address asked: the DOI is part of that
	// address, so matching it back would always look like success. A live session leaves the
	// proxy host; a sign-in page keeps the request on it.
	async function askLinkProxy(prefix) {
		let target = prefix.includes("%URL%") ? prefix.replace("%URL%", encodeURIComponent(LINK_PROBE)) : prefix + LINK_PROBE;
		let xhr = await askPage(target, 45000);
		if (!(xhr.status >= 200 && xhr.status < 300)) throw new Error(xhr.status ? "HTTP " + xhr.status : "no answer from the proxy");
		let html = xhr.responseText || "", ended = xhr.responseURL || target;
		let proxyHost = hostOf(prefix);
		let stillOnProxy = Boolean(proxyHost) && hostOf(ended) === proxyHost;
		let looksLikeForm = /<form[^>]*(password|login|signin|sso)/i.test(html) || /type=["']password["']/i.test(html);
		let loggedOut = stillOnProxy && looksLikeForm;
		let step = { url: target, status: xhr.status, bytes: html.length };
		if (ended !== target) step.ended = ended;
		return { signedIn: !loggedOut, login: loggedOut, steps: [step] };
	}

	// Ask the proxy for something a licence covers and see whether it hands back the publisher or
	// the way to its sign-in. Never throws: resolves { signedIn, login, steps, error }.
	async function ask() {
		let prefix = proxyPrefix(), res;
		try {
			if (ZotPoPProxy.isHopProxy(prefix)) {
				res = await ZotPoPProxy.sessionProbe(prefix, getPage, { direct: known.direct });
				if (res.direct) known.direct = res.direct;
			}
			else res = await askLinkProxy(prefix);
		}
		catch (e) { res = { signedIn: false, login: false, steps: [], error: e }; }
		known.probe = res;
		return res;
	}

	// The library's hand-over page in the page area, and a wait until what it started has come
	// to rest: two seconds at least, then an address that has left the hand-over page and held
	// for a second and a half, fifteen seconds at the most. A sign-in form ends the wait: from
	// there it is the reader's turn.
	async function carryOver(carry) {
		try { if (address() === carry) browser.reload(); else load(carry); }
		catch (e) { oops(e); return; }
		let last = "", still = 0;
		for (let i = 0; i < 30; i++) {
			await pause(500);
			let at = address();
			if (at === last) still++; else { last = at; still = 0; }
			if (still >= 2 && ZotPoPProxy.signInAddress(at)) return;
			if (i >= 3 && still >= 3 && at !== carry && !busy()) return;
		}
	}

	/**
	 * Whether the proxy has a session, said in the status line. Three callers:
	 *   the button      says every outcome, and passes the library's sign-in on whenever the
	 *                   reader is parked at the library;
	 *   opening         the window's first question: "already signed in", or what to do;
	 *   quiet (tick)    speaks up only for a yes, and passes the sign-in on once per window, so
	 *                   a hand-over that does not help is not repeated behind the reader's back.
	 */
	async function checkSession({ quiet = false, opening = false } = {}) {
		if (scholarMode) { if (!quiet && !opening) await checkScholar(); return; }
		if (checking || !proxyPrefix()) return;
		checking = true;
		$("pl-check").disabled = true;
		if (!quiet) say("", t("loginChecking"));
		try {
			let res = await ask(), carried = false;
			// Not while the window is opening: the first page is still on its way, and where it
			// comes to rest is what tells a reader the library knows from one it does not.
			if (!res.signedIn && !res.error && !opening && parked() && !(quiet && known.carried)) {
				known.carried++;
				carried = true;
				say("", t("loginCarrying"));
				await carryOver(ZotPoPProxy.carryURL(proxyPrefix()));
				res = await ask();
			}
			let loud = !quiet || carried;
			if (res.signedIn) {
				known.signedIn = true;
				// The PDFs the item list's PDF button is waiting on are fetched now: the window need not be closed first.
				let fetching = false;
				try { fetching = Boolean(args.plugin?.signInSeen?.()); } catch (e) { Zotero.logError(e); }
				say("ok", fetching ? t("loginFetching") : t(opening ? "loginAlready" : "loginOk"));
			}
			else if (res.error) {
				if (loud) say("err", t("loginCheckFailed", res.error.message || String(res.error)));
			}
			else {
				known.signedIn = false;
				// The page is in Zotero's viewer: what was said about that stays.
				if (opening) { if (!known.viewer) say("", t("loginWaiting")); }
				else if (carried && !ZotPoPProxy.signInAddress(address())) say("warn", t("loginCarryFailed"));
				else if (loud) say("warn", t("loginNotYet"));
			}
		}
		finally {
			checking = false;
			$("pl-check").disabled = false;
		}
	}

	// The cookies of the proxy's and the library's site, by name. A value is never read.
	function cookieNames() {
		try {
			let prefix = proxyPrefix();
			let hosts = new Set([hostOf(prefix), hostOf(ZotPoPProxy.carryURL(prefix) || "")].filter(Boolean));
			let list = [], had = new Set();
			for (let host of hosts) {
				for (let cookie of Services.cookies.getCookiesFromHost(host, {})) {
					let key = cookie.host + "\n" + cookie.name + "\n" + cookie.path;
					if (had.has(key)) continue;
					had.add(key);
					// Seconds in older engines, milliseconds in newer ones.
					let expiry = Number(cookie.expiry) || 0;
					list.push({ host: cookie.host, name: cookie.name, session: Boolean(cookie.isSession), expires: expiry > 1e11 ? expiry : expiry * 1000 });
				}
			}
			return list.sort((a, b) => String(a.host).localeCompare(String(b.host)) || String(a.name).localeCompare(String(b.name)));
		}
		catch (e) { return null; }
	}

	function layout() {
		try {
			let host = $("pl-browser-host").getBoundingClientRect();
			let page = browser ? browser.getBoundingClientRect() : { width: 0, height: 0 };
			return { window: [window.innerWidth, window.innerHeight], host: [host.width, host.height], page: [page.width, page.height], pinned: known.pinned };
		}
		catch (e) { return null; }
	}

	// What this window saw, as text on the clipboard, for when signing in or a download does not
	// work and someone else has to be told what happened (see report() in proxy.js for what is
	// left out). The proxy is asked once more first, so the report is about now.
	async function copyReport() {
		let button = $("pl-report");
		button.disabled = true;
		try {
			let prefix = proxyPrefix();
			if (prefix && !checking) {
				checking = true;
				try {
					let res = await ask();
					if (!res.error) known.signedIn = Boolean(res.signedIn);
				}
				finally { checking = false; }
			}
			let plugin = Zotero.ZotPoP || {};
			let text = ZotPoPProxy.report({
				plugin: plugin.version || "", app: Zotero.version || "",
				platform: Zotero.isWin ? "Windows" : Zotero.isMac ? "macOS" : "Linux", when: Date.now(),
				prefix, start: known.start, carry: ZotPoPProxy.carryURL(prefix), carried: known.carried, at: address(), path: known.path,
				layout: layout(), viewer: known.viewer, probe: known.probe, cookies: cookieNames(),
				trail: Array.isArray(plugin._trail) ? plugin._trail : []
			});
			Zotero.Utilities.Internal.copyTextToClipboard(text);
			say(known.signedIn ? "ok" : "", t("loginReportCopied"));
		}
		catch (e) {
			oops(e);
			say("err", t("loginReportFailed", e.message || String(e)));
		}
		finally { button.disabled = false; }
	}

	window.addEventListener("load", init);
})();
