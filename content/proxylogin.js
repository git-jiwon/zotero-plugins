/* global Zotero, ZotPoPI18N, ZotPoPProxy */
"use strict";

(function () {
	const args = (window.arguments && window.arguments[0]) || {};
	if (typeof Zotero === "undefined" && args.Zotero) window.Zotero = args.Zotero;
	const $ = id => document.getElementById(id);
	const PREF = k => Zotero.Prefs.get("extensions.zotpop." + k, true);

	let t = ZotPoPI18N.make("en");
	let browser = null;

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

	const scholarMode = args.mode === "scholar";
	function init() {
		let locale = ZotPoPI18N.resolveLocale(PREF("language") || "en", Zotero.locale);
		t = ZotPoPI18N.make(locale);
		document.title = t(scholarMode ? "scholarSessionTitle" : "loginTitle");
		$("pl-check").textContent = t("loginCheck");
		$("pl-close").textContent = t("loginClose");
		$("pl-intro").textContent = t(scholarMode ? "scholarSessionIntro" : "loginIntro");
		$("pl-status").textContent = "";

		let base = scholarMode ? (args.url || "https://scholar.google.com/") : proxyBase();
		if (!base) {
			$("pl-status").textContent = t("proxyNotSet");
			$("pl-check").disabled = true;
			return;
		}

		// A XUL <browser> is a real content docshell, so the cookies it receives land in
		// Zotero's own jar — which is exactly what the headless PDF downloads need.
		browser = document.createXULElement("browser");
		browser.setAttribute("type", "content");
		browser.setAttribute("remote", "false");
		// Zotero 10 loads a web page in a content process: a browser that may not change
		// process has the load dropped and stays on about:blank. Zotero's own viewer
		// (basicViewer.xhtml) carries the same two attributes.
		browser.setAttribute("maychangeremoteness", "true");
		browser.setAttribute("messagemanagergroup", "zotpop-proxylogin");
		browser.setAttribute("disablehistory", "false");
		browser.setAttribute("flex", "1");
		browser.id = "pl-browser";
		$("pl-browser-host").appendChild(browser);
		// The page area is given its size in pixels. On Windows neither flex nor a percentage
		// height reached the <browser>: the page was drawn 150 px tall in a much taller window.
		let fit = () => {
			try {
				let host = $("pl-browser-host"), bar = $("statusbar");
				let top = host.getBoundingClientRect().top;
				let below = (bar ? bar.getBoundingClientRect().height : 0) + 16;
				let height = Math.max(240, Math.floor((window.innerHeight || document.documentElement.clientHeight) - top - below));
				let width = Math.max(320, Math.floor(host.getBoundingClientRect().width));
				host.style.setProperty("flex", "0 0 " + height + "px", "important");
				host.style.setProperty("height", height + "px", "important");
				for (let [name, value] of [["height", height], ["min-height", height], ["width", width]]) browser.style.setProperty(name, value + "px", "important");
				browser.setAttribute("height", String(height));
				browser.setAttribute("width", String(width));
			}
			catch (e) { /* a window that is closing */ }
		};
		fit();
		window.addEventListener("resize", fit);
		setTimeout(fit, 300);
		setTimeout(fit, 1500);
		browser.loadURI(Services.io.newURI(base), {
			triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()
		});

		let showURL = () => {
			try { $("pl-url").textContent = browser.currentURI?.spec || ""; }
			catch (e) { /* not loaded yet */ }
		};
		browser.addEventListener("load", showURL, true);
		setInterval(showURL, 1000);
		// Still blank after a few seconds: this window could not start the page. Zotero's own
		// viewer shares the same cookies, so the sign-in is opened there instead, and
		// "Check session" here still tells whether it worked.
		setTimeout(() => {
			let at = "";
			try { at = browser.currentURI?.spec || ""; } catch (e) {}
			if (at && at !== "about:blank") return;
			try {
				Zotero.openInViewer(base);
				$("pl-status").textContent = t("loginOpenedInViewer");
				$("pl-status").style.color = "var(--warn)";
			}
			catch (e) {
				try { Zotero.logError(e); } catch (ignored) {}
				$("pl-status").textContent = t("loginCheckFailed", e.message || String(e));
				$("pl-status").style.color = "var(--err)";
			}
		}, 6000);

		$("pl-back").addEventListener("click", () => { try { browser.goBack(); } catch (e) {} });
		$("pl-reload").addEventListener("click", () => { try { browser.reload(); } catch (e) {} });
		$("pl-close").addEventListener("click", () => window.close());
		$("pl-check").addEventListener("click", checkSession);
	}

	// Scholar: one small search; a CAPTCHA, a 429 or the sign-in page mean not yet.
	async function checkScholar() {
		$("pl-check").disabled = true;
		$("pl-status").textContent = t("loginChecking");
		try {
			let xhr = await Zotero.HTTP.request("GET", "https://scholar.google.com/scholar?hl=en&q=zotero", { responseType: "text", timeout: 45000, errorDelayMax: 0, successCodes: false });
			let html = xhr.responseText || "";
			let walled = xhr.status === 429 || /gs_captcha|recaptcha|unusual traffic|accounts\.google\.com\/(?:v3\/)?signin/i.test(html);
			$("pl-status").textContent = walled ? t("scholarSessionNotYet") : t("scholarSessionOk");
			$("pl-status").style.color = walled ? "var(--warn)" : "var(--ok)";
		}
		catch (e) {
			$("pl-status").textContent = t("loginCheckFailed", e.message || String(e));
			$("pl-status").style.color = "var(--err)";
		}
		finally { $("pl-check").disabled = false; }
	}
	let carried = false;
	// Ask the proxy for a known DOI and see whether it hands back the publisher or its login page
	async function checkSession() {
		if (scholarMode) return checkScholar();
		let prefix = proxyPrefix();
		if (!prefix) return;
		$("pl-check").disabled = true;
		$("pl-status").textContent = t("loginChecking");
		let probe = prefix.includes("%URL%")
			? prefix.replace("%URL%", encodeURIComponent("https://doi.org/10.1126/science.aaf5573"))
			: prefix + "https://doi.org/10.1126/science.aaf5573";
		try {
			// A rewriting proxy answers 200 either way and says where to go in the page itself:
			// on to the publisher with a session, off to the campus sign-in without one.
			if (ZotPoPProxy.isHopProxy(prefix)) {
				let getText = async url => (await Zotero.HTTP.request("GET", url, { responseType: "text", timeout: 45000, errorDelayMax: 0, successCodes: false })).responseText || "";
				let hop = await ZotPoPProxy.resolveHops(probe, prefix, getText, { deep: true });
				if (hop.error && !hop.hops.length) throw hop.error;
				// Signed in at the library but the proxy has not been told: the library's page
				// stays on its own front page after the sign-in instead of going back. The proxy
				// address is opened here once more, so the page's own scripts carry the sign-in
				// over, and the session is asked again.
				if (hop.login && !carried) {
					carried = true;
					$("pl-status").textContent = t("loginCarrying");
					let start = proxyBase();
					browser.loadURI(Services.io.newURI(start), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
					let onProxy = () => { try { let at = browser.currentURI?.spec || ""; return at !== start && ZotPoPProxy.viaProxy(at, prefix); } catch (e) { return false; } };
					for (let i = 0; i < 40 && !onProxy(); i++) await new Promise(done => setTimeout(done, 500));
					if (onProxy()) hop = { login: false, hops: [] };
					else hop = await ZotPoPProxy.resolveHops(probe, prefix, getText, { deep: true });
				}
				else if (!hop.login) carried = false;
				$("pl-status").textContent = hop.login ? t("loginNotYet") : t("loginOk");
				$("pl-status").style.color = hop.login ? "var(--warn)" : "var(--ok)";
				return;
			}
			let xhr = await Zotero.HTTP.request("GET", probe, { responseType: "text", timeout: 45000, errorDelayMax: 0 });
			// Judge from where the request ended up, never from the probe URL: the target DOI
			// is embedded in the request, so matching it back would always look like success.
			// A live session leaves the proxy host; a sign-in page keeps us on it.
			let landed = hostOf(xhr.responseURL || probe);
			let proxyHost = hostOf(prefix);
			let stillOnProxy = Boolean(proxyHost) && landed === proxyHost;
			let looksLikeForm = /<form[^>]*(password|login|signin|sso)/i.test(xhr.responseText || "")
				|| /type=["']password["']/i.test(xhr.responseText || "");
			let loggedOut = stillOnProxy && looksLikeForm;
			$("pl-status").textContent = loggedOut ? t("loginNotYet") : t("loginOk");
			$("pl-status").style.color = loggedOut ? "var(--warn)" : "var(--ok)";
		}
		catch (e) {
			$("pl-status").textContent = t("loginCheckFailed", e.message || String(e));
			$("pl-status").style.color = "var(--err)";
		}
		finally {
			$("pl-check").disabled = false;
		}
	}

	window.addEventListener("load", init);
})();
