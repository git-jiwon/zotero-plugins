/*
 * ZotPoP library proxy helpers.
 * Environment-agnostic: loaded in the search window, the sign-in window and Node (tests).
 *
 * Two kinds of campus proxy are handled:
 *
 *  - Link proxies (Yonsei's link.n2s, EZproxy's /login?url=): the proxied URL answers with
 *    real HTTP redirects, so a headless download just follows them.
 *
 *  - Rewriting proxies of the "Lib Proxy" kind (Gyeongsang National University:
 *    https://libproxy.gnu.ac.kr/_Lib_Proxy_Url/<url>): the proxied URL answers 200 with a page
 *    whose script sets window.location to a rewritten host (www-nature-com.libproxy...), and a
 *    reader who is not signed in is then sent on by a META refresh. A headless download runs
 *    neither, so those hops are read out of the page and followed here (hopTarget, resolveHops).
 *    The proxy's own front page is an error page ("비정상적인 접근입니다"), so signing in has to
 *    start from a proxied address, never from the bare host (loginStartURL).
 */
var ZotPoPProxy = (function () {
	"use strict";

	const enc = encodeURIComponent;

	// One entry per campus the settings pane offers a button for.
	//   loginAt  where signing in starts: the proxy's own front page ("origin") or a proxied page.
	//   carryAt  the library's own page that passes a reader who is signed in at the library on to
	//            the proxy. Gyeongsang's library signs readers in on its own site and posts them
	//            to the proxy from this page. Its sign-in form goes there only straight after a
	//            sign-in; a reader who is already signed in is sent to the library's front page
	//            instead, and the proxy is never told (lib.gnu.ac.kr, read on 2026-12-17). The
	//            library keeps its sign-in for half an hour and across a restart, the proxy does
	//            not, so that is the state a reader is in after restarting Zotero.
	const PRESETS = {
		yonsei: { prefix: "https://access.yonsei.ac.kr/link.n2s?url=", loginAt: "origin" },
		gnu: { prefix: "https://libproxy.gnu.ac.kr/_Lib_Proxy_Url/", loginAt: "proxied", carryAt: "https://lib.gnu.ac.kr/#/proxy" }
	};

	// A page every campus licence covers and no proxy refuses: where a sign-in is started from.
	const LOGIN_TARGET = "https://www.sciencedirect.com/";

	function hostOf(url) {
		let m = String(url || "").match(/^https?:\/\/([^/?#]+)/i);
		return m ? m[1].replace(/:\d+$/, "").toLowerCase() : "";
	}

	// The rewriting kind, recognised by its path.
	function isHopProxy(prefix) {
		return /^https?:\/\/[^/?#]+\/_Lib_Proxy_Url\//i.test(String(prefix || "").trim());
	}

	/**
	 * What the reader typed or pasted, as the prefix the rest of the plugin uses.
	 * - A bookmarklet's tail is dropped: http://libproxy.gnu.ac.kr/_Lib_Proxy_Url/'+location.href
	 *   is the same proxy as the address before the quote.
	 * - A rewriting proxy is always asked over https. Its rewritten hosts are https anyway, and a
	 *   browser quietly upgrades the http:// form, which Zotero's own requests do not: the http://
	 *   address a bookmarklet carries simply times out there.
	 */
	function normalizePrefix(value) {
		let prefix = String(value || "").trim();
		if (!prefix) return "";
		prefix = prefix.replace(/^javascript:\s*/i, "").replace(/^(?:void\s*\(\s*)?(?:window\.|document\.)?location(?:\.href)?\s*=\s*/i, "");
		prefix = prefix.replace(/^["'`]+/, "");
		// '+location.href, " + encodeURIComponent(location.href) and the like
		let tail = /["'`]\s*\+\s*(encodeURIComponent\s*\(\s*)?(?:window\.|document\.)?location(?:\.href)?/i.exec(prefix);
		if (tail) prefix = prefix.slice(0, tail.index) + (tail[1] && !prefix.slice(0, tail.index).includes("%URL%") ? "%URL%" : "");
		prefix = prefix.replace(/["'`;)\s]+$/, "");
		if (isHopProxy(prefix)) prefix = prefix.replace(/^http:/i, "https:");
		return prefix;
	}

	/**
	 * Wrap a URL in an institutional proxy.
	 * `prefix` is either a plain prefix the target is appended to
	 * (e.g. "https://access.yonsei.ac.kr/link.n2s?url=") or a template
	 * containing %URL%, in which case the target is percent-encoded.
	 */
	function proxify(url, rawPrefix) {
		let prefix = normalizePrefix(rawPrefix);
		if (!url || !prefix) return null;
		if (url.startsWith(prefix)) return url;
		let proxyHost = hostOf(prefix);
		if (proxyHost && hostOf(url) === proxyHost) return url;
		if (isHopProxy(prefix) && viaProxy(url, prefix)) return url;      // already one of its rewritten hosts
		return prefix.includes("%URL%") ? prefix.replace("%URL%", enc(url)) : prefix + url;
	}

	// Whether a URL goes through this proxy: one proxify() made, or one of the proxy's own
	// rewritten hosts (www-nature-com.libproxy.gnu.ac.kr). A %URL% template rewrites the target
	// into the middle of the proxy URL, so a startsWith() test on the prefix alone is wrong.
	function viaProxy(url, rawPrefix) {
		let prefix = normalizePrefix(rawPrefix);
		if (!url || !prefix) return false;
		let host = hostOf(prefix), at = hostOf(url);
		if (!host || !at) return false;
		if (isHopProxy(prefix)) return at === host || at.endsWith("." + host);
		if (!prefix.includes("%URL%")) return url.startsWith(prefix);
		return at === host;
	}

	/**
	 * The address a proxy page sends the browser to without an HTTP redirect, or null.
	 * Only a page that is nothing but the hop counts: a real article page that happens to
	 * assign window.location somewhere in its scripts must not be mistaken for one.
	 */
	function hopTarget(html, baseURL) {
		let text = String(html || "");
		if (!text || text.length > 4096) return null;
		let m = /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["']?\s*\d+\s*;\s*url\s*=\s*['"]?([^'">\s]+)/i.exec(text)
			|| /(?:window\.|document\.|top\.|self\.)?location(?:\.href)?\s*=\s*(["'])(.+?)\1/i.exec(text)
			|| /location\.(?:replace|assign)\(\s*(["'])(.+?)\1\s*\)/i.exec(text);
		if (!m) return null;
		let target = (m[2] || m[1] || "").replace(/&amp;/g, "&").trim();
		if (!target) return null;
		try { return new URL(target, baseURL || undefined).href; }
		catch (e) { return /^https?:\/\//i.test(target) ? target : null; }
	}

	// An address that is a sign-in step by its own wording: the reader is being asked, or about to be.
	function signInAddress(url) {
		return /remotecheck\.|off_campus|proxy_check|[?&/#](?:login|signin|sso|auth)\b/i.test(String(url || ""));
	}

	// A hop that leaves for the campus's sign-in: the session is missing or has run out.
	function isLoginHop(url, rawPrefix) {
		let u = String(url || "");
		if (signInAddress(u)) return true;
		return Boolean(u) && !viaProxy(u, rawPrefix) && isHopProxy(normalizePrefix(rawPrefix));
	}

	/**
	 * Follow a rewriting proxy's script hops for a proxied URL.
	 * `getText(url)` resolves the page text (or rejects). Returns
	 * { url, login, hops }: the last address that is not itself a hop page, and whether the
	 * chain ran into the sign-in. Only the first, always-tiny page is read for an ordinary
	 * request; `deep` also reads the rewritten address (a session check, where the body is small).
	 */
	async function resolveHops(url, rawPrefix, getText, { deep = false, max = 4 } = {}) {
		let prefix = normalizePrefix(rawPrefix);
		let out = { url, login: false, hops: [] };
		if (!isHopProxy(prefix) || typeof getText !== "function") return out;
		let depth = deep ? max : 1;
		for (let i = 0; i < depth; i++) {
			let page;
			try { page = await getText(out.url); }
			catch (e) { out.error = e; break; }
			let next = hopTarget(page, out.url);
			if (!next || next === out.url) break;
			out.hops.push(next);
			if (isLoginHop(next, prefix)) { out.login = true; break; }
			out.url = next;
		}
		return out;
	}

	// The PDF an article page names for itself (<meta name="citation_pdf_url">, which Google
	// Scholar asks publishers for, so nearly every journal page carries it), or null.
	function pdfLinkIn(html, baseURL) {
		let text = String(html || "");
		let tag = /<meta\b[^>]*\bname\s*=\s*["']citation_pdf_url["'][^>]*>/i.exec(text);
		if (!tag) return null;
		let m = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag[0]);
		let link = ((m && (m[1] || m[2])) || "").replace(/&amp;/g, "&").trim();
		if (!link) return null;
		try { return new URL(link, baseURL || undefined).href; }
		catch (e) { return /^https?:\/\//i.test(link) ? link : null; }
	}

	/**
	 * A proxied article page (a DOI, a landing page) is HTML, not the PDF. Read it with the
	 * library session, through whatever script hops lie before it, and return the PDF it names,
	 * routed through the proxy. `getPage(url)` resolves { text, url } with the address the
	 * request ended at. Returns { url, login, left, page }.
	 *   login  the chain ran into the campus sign-in: there is no session.
	 *   left   a rewriting proxy sent the request out to an address that is not its own and not a
	 *          sign-in (it need not carry every resolver on the way to a publisher): that address,
	 *          for the caller to hand back to the proxy. This is not a missing session.
	 */
	async function pdfBehind(url, rawPrefix, getPage, { max = 5 } = {}) {
		let prefix = normalizePrefix(rawPrefix);
		let out = { url: null, login: false, page: url };
		if (!prefix || typeof getPage !== "function") return out;
		let proxyHost = hostOf(prefix), at = url;
		let leaves = where => {
			if (signInAddress(where)) { out.login = true; return true; }
			if (isHopProxy(prefix) && !viaProxy(where, prefix)) { out.left = where; return true; }
			return false;
		};
		for (let i = 0; i < max; i++) {
			let page;
			try { page = await getPage(at); }
			catch (e) { out.error = e; return out; }
			let here = (page && page.url) || at, text = (page && page.text) || "";
			out.page = here;
			// Where an HTTP redirect ended, then where the page itself sends the browser.
			if (here !== at && leaves(here)) return out;
			let next = hopTarget(text, here);
			if (next && next !== at && next !== here) {
				if (leaves(next)) return out;
				at = next;
				continue;
			}
			let pdf = pdfLinkIn(text, here);
			if (!pdf) return out;
			let host = hostOf(pdf);
			out.url = (host === proxyHost || host.endsWith("." + proxyHost)) ? pdf : proxify(pdf, prefix);
			return out;
		}
		return out;
	}

	/**
	 * Whether a rewriting proxy holds a session for this reader, asked the way a download asks:
	 * no script runs, the pages are read. `getPage(url)` resolves { text, status, url }.
	 * The proxy's entry address answers with a script hop to its rewritten host. That host answers
	 * with the publisher's page when there is a session and with a refresh to the campus sign-in
	 * when there is none. `direct` is the rewritten address when an earlier call already learned
	 * it: the entry address is then left alone (it clears a cookie on every visit).
	 * Returns { signedIn, login, steps, direct, error }; each step is { url, status, bytes, next }.
	 * "Signed in" is only ever said of a page that came back with something in it: no answer, an
	 * empty answer, a failing proxy and a chain that never ends are errors, and say nothing about
	 * the session either way.
	 */
	async function sessionProbe(rawPrefix, getPage, { direct = "", target = LOGIN_TARGET, max = 4 } = {}) {
		let prefix = normalizePrefix(rawPrefix);
		let out = { signedIn: false, login: false, steps: [], direct: direct || "" };
		if (!isHopProxy(prefix) || typeof getPage !== "function") return out;
		let at = out.direct || proxify(target, prefix), learning = !out.direct;
		for (let i = 0; i < max; i++) {
			let page;
			try { page = await getPage(at); }
			catch (e) { out.error = e; return out; }
			let here = (page && page.url) || at, text = (page && page.text) || "";
			let step = { url: at, status: (page && page.status) || 0, bytes: text.length };
			if (here !== at) step.ended = here;
			out.steps.push(step);
			// Sent on to the campus sign-in by an HTTP redirect.
			if (here !== at && isLoginHop(here, prefix)) { out.login = true; return out; }
			// Nothing came back, or the proxy itself is failing.
			if (!step.status) { out.error = new Error("no answer from the proxy"); return out; }
			if (step.status >= 500) { out.error = new Error("HTTP " + step.status); return out; }
			let next = hopTarget(text, here);
			if (!next || next === at || next === here) {
				if (!text.trim()) { out.error = new Error("the proxy answered with an empty page"); return out; }
				// The proxy's own refusal, as its front page words it: not a publisher's page.
				if (text.length < 4096 && /비정상적인\s*접근/.test(text)) { out.error = new Error("the proxy refused the request"); return out; }
				out.signedIn = true;
				return out;
			}
			step.next = next;
			if (isLoginHop(next, prefix)) { out.login = true; return out; }
			if (learning && i === 0) out.direct = next;
			at = next;
		}
		out.error = new Error("the proxy kept sending the request on");
		return out;
	}

	// The campus entry this prefix belongs to, with its name, or null.
	function presetFor(rawPrefix) {
		let host = hostOf(normalizePrefix(rawPrefix));
		if (!host) return null;
		for (let [name, preset] of Object.entries(PRESETS)) {
			if (hostOf(preset.prefix) === host) return Object.assign({ name }, preset);
		}
		return null;
	}

	// The library page that passes a signed-in reader on to this proxy, when one is known.
	function carryURL(rawPrefix) {
		let preset = presetFor(rawPrefix);
		return (preset && preset.carryAt) || null;
	}

	/**
	 * An address as a report may show it. Query values, a user name, and any path or fragment
	 * segment long or random enough to be a token are left out: any of them can carry a session.
	 */
	function publicURL(url) {
		let text = String(url || "").trim();
		let m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(text);
		if (!m) return text.length > 60 ? text.slice(0, 60) + "…" : text;
		let tokenish = seg => seg.length > 40 || (/^[A-Za-z0-9_-]{24,}$/.test(seg) && /\d/.test(seg) && /[A-Za-z]/.test(seg));
		let path = part => part.split("/").map(seg => { let s = seg.split(";")[0]; return tokenish(s) ? "…" : s; }).join("/");
		let names = query => query.split(/[&;]/).map(pair => pair.split("=")[0]).filter(Boolean).slice(0, 8).map(name => name.length > 24 ? "…" : name).join("&");
		let query = m[3] && m[3].length > 1 ? "?" + names(m[3].slice(1)) : "";
		let hash = "";
		if (m[4] && m[4].length > 1) {
			let at = m[4].indexOf("?");
			hash = "#" + path(at < 0 ? m[4].slice(1) : m[4].slice(1, at)) + (at < 0 ? "" : "?" + names(m[4].slice(at + 1)));
		}
		return m[1].replace(/\/\/[^@/]*@/, "//") + path(m[2]) + query + hash;
	}

	/**
	 * What the sign-in window copies for a reader to pass on when signing in or a download fails:
	 * plain text, in the order the questions come up (which build, which proxy, which pages were
	 * shown, what the page area measures, what the session check saw, which cookies exist, what
	 * the last downloads logged).
	 * Nothing in it can sign anyone in: cookies are listed by name, and every address goes through
	 * publicURL().
	 */
	function report(info = {}) {
		let prefix = normalizePrefix(info.prefix), preset = presetFor(prefix), probe = info.probe || null;
		let two = n => String(n).padStart(2, "0");
		let clock = ms => { let d = new Date(ms); return two(d.getHours()) + ":" + two(d.getMinutes()) + ":" + two(d.getSeconds()); };
		let day = ms => { let d = new Date(ms); return two(d.getMonth() + 1) + "-" + two(d.getDate()) + " " + two(d.getHours()) + ":" + two(d.getMinutes()); };
		let size = pair => Array.isArray(pair) ? Math.round(pair[0]) + "x" + Math.round(pair[1]) : "?";
		let tidy = line => String(line || "").replace(/https?:\/\/[^\s"'<>)]+/g, found => publicURL(found));
		let out = [];
		out.push("ZotPoP " + (info.plugin || "?") + " | Zotero " + (info.app || "?") + (info.platform ? " | " + info.platform : "") + (info.when ? " | " + day(info.when) : ""));
		out.push("proxy: " + (prefix ? publicURL(prefix) + (isHopProxy(prefix) ? " (rewriting)" : " (link)") + (preset ? ", preset " + preset.name : "") : "(none)"));
		if (info.start) out.push("starts at: " + publicURL(info.start));
		if (info.carry) out.push("hand-over page: " + publicURL(info.carry) + ", used " + (Number(info.carried) || 0) + " time" + (Number(info.carried) === 1 ? "" : "s"));
		out.push("page shown: " + (info.at ? publicURL(info.at) : "(none)"));
		// Where the page area stayed, in order, with the seconds since the window opened.
		let path = Array.isArray(info.path) ? info.path.slice(-20) : [];
		if (path.length) out.push("pages, in order:");
		for (let stop of path) out.push("  +" + (Number(stop.at) / 1000).toFixed(1) + "s " + publicURL(stop.url));
		if (info.layout) {
			out.push("layout: window " + size(info.layout.window) + ", page area " + size(info.layout.host) + ", page " + size(info.layout.page)
				+ (info.layout.pinned ? " (sized in pixels)" : ""));
		}
		if (info.viewer) out.push("the page was opened in Zotero's own viewer instead");
		if (!probe) out.push("session: not asked");
		else if (probe.error) out.push("session: not checked (" + tidy(probe.error.message || probe.error) + ")");
		else out.push("session: " + (probe.signedIn ? "yes" : probe.login ? "no, sent to the sign-in" : "no"));
		for (let step of (probe && probe.steps) || []) {
			out.push("  " + (step.status || "-") + " " + step.bytes + " B  " + publicURL(step.url)
				+ (step.ended ? " (ended at " + publicURL(step.ended) + ")" : "") + (step.next ? "  ->  " + publicURL(step.next) : ""));
		}
		if (info.cookies === null) out.push("cookies: not readable");
		else if (Array.isArray(info.cookies)) {
			let byHost = new Map();
			for (let cookie of info.cookies) {
				let host = String(cookie.host || "?");
				if (!byHost.has(host)) byHost.set(host, []);
				let name = String(cookie.name || "?");
				byHost.get(host).push((name.length > 32 ? name.slice(0, 32) + "…" : name) + (cookie.session ? "" : cookie.expires ? " (until " + day(cookie.expires) + ")" : ""));
			}
			out.push("cookies, names only: " + (byHost.size ? "" : "none"));
			for (let [host, list] of [...byHost].slice(0, 12)) out.push("  " + host + ": " + list.slice(0, 16).join(", ") + (list.length > 16 ? ", …" : ""));
		}
		let trail = Array.isArray(info.trail) ? info.trail.slice(-30) : [];
		out.push("recent downloads: " + (trail.length ? "" : "none logged"));
		for (let entry of trail) out.push("  " + clock(entry.at) + " " + tidy(entry.line));
		return out.join("\n");
	}

	// Where the sign-in window starts.
	function loginStartURL(rawPrefix, own = "") {
		let chosen = String(own || "").trim();
		if (/^https?:\/\//i.test(chosen)) return chosen;
		let prefix = normalizePrefix(rawPrefix);
		if (!prefix) return null;
		let origin = (prefix.match(/^https?:\/\/[^/?#]+/i) || [null])[0];
		if (!origin) return null;
		// A portal signs readers in at its own front page; every other proxy asks for the
		// sign-in when it is handed something to fetch.
		for (let preset of Object.values(PRESETS)) {
			if (preset.loginAt === "origin" && hostOf(preset.prefix) === hostOf(prefix)) return origin;
		}
		return proxify(LOGIN_TARGET, prefix);
	}

	return { PRESETS, LOGIN_TARGET, hostOf, isHopProxy, normalizePrefix, proxify, viaProxy, hopTarget, signInAddress, isLoginHop, resolveHops, pdfLinkIn, pdfBehind, sessionProbe, presetFor, carryURL, publicURL, report, loginStartURL };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ZotPoPProxy;
