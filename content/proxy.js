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
	const PRESETS = {
		yonsei: { prefix: "https://access.yonsei.ac.kr/link.n2s?url=", loginAt: "origin" },
		gnu: { prefix: "https://libproxy.gnu.ac.kr/_Lib_Proxy_Url/", loginAt: "proxied" }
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

	// A hop that leaves for the campus's sign-in: the session is missing or has run out.
	function isLoginHop(url, rawPrefix) {
		let u = String(url || "");
		if (/remotecheck\.|off_campus|proxy_check|[?&/](?:login|signin|sso|auth)\b/i.test(u)) return true;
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
	 * request ended at. Returns { url, login, page }.
	 */
	async function pdfBehind(url, rawPrefix, getPage, { max = 5 } = {}) {
		let prefix = normalizePrefix(rawPrefix);
		let out = { url: null, login: false, page: url };
		if (!prefix || typeof getPage !== "function") return out;
		let proxyHost = hostOf(prefix), at = url;
		for (let i = 0; i < max; i++) {
			let page;
			try { page = await getPage(at); }
			catch (e) { out.error = e; return out; }
			let here = (page && page.url) || at, text = (page && page.text) || "";
			out.page = here;
			// Sent on to the campus sign-in by an HTTP redirect: no session.
			if (here !== at && isLoginHop(here, prefix)) { out.login = true; return out; }
			let next = hopTarget(text, here);
			if (next && next !== at && next !== here) {
				if (isLoginHop(next, prefix)) { out.login = true; return out; }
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

	return { PRESETS, LOGIN_TARGET, hostOf, isHopProxy, normalizePrefix, proxify, viaProxy, hopTarget, isLoginHop, resolveHops, pdfLinkIn, pdfBehind, loginStartURL };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ZotPoPProxy;
