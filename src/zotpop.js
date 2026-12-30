/* global Zotero */
"use strict";

Zotero.ZotPoP = {
	_prefill: null,
	takePrefill() { let p = this._prefill; this._prefill = null; return p; },
	id: null,
	version: null,
	rootURI: null,
	_window: null,
	_tabID: null,
	_tabWindow: null,
	_loginWindow: null,
	_scholarWindow: null,
	_prefPaneID: null,
	// The last lines an import logged (which addresses were tried for a PDF, and what came back),
	// kept in memory for the report the library sign-in window can copy. Never written to disk.
	_trail: [],
	note(line) {
		this._trail.push({ at: Date.now(), line: String(line) });
		if (this._trail.length > 60) this._trail.splice(0, this._trail.length - 60);
	},

	t(key, ...args) {
		try {
			let locale = Zotero.ZotPoPI18N.resolveLocale(
				Zotero.Prefs.get("extensions.zotpop.language", true) || "en",
				Zotero.locale
			);
			return Zotero.ZotPoPI18N.make(locale)(key, ...args);
		}
		catch (e) {
			return key;
		}
	},

	async init({ id, version, rootURI }) {
		this.id = id;
		this.version = version;
		this.rootURI = rootURI;
		// The journal registry shared with Style Custom: a publisher, abbreviation and
		// quartile per journal, so a result whose source says nothing about its
		// publisher still gets the house colour. It is read from the reader's own
		// folder first, because a registry built from licensed figures may not be
		// packaged; the archive carries only the openly licensed one.
		try {
			let registry = null;
			if (typeof IOUtils !== "undefined" && typeof PathUtils !== "undefined" && Zotero.DataDirectory?.dir) {
				let local = PathUtils.join(Zotero.DataDirectory.dir, "zotpop", "journals", "journal-registry.json");
				if (await IOUtils.exists(local)) registry = JSON.parse(await IOUtils.readUTF8(local));
			}
			if (!registry) {
				// Zotero 10's HTTP.request throws on jar: URLs; a channel reads the packaged file.
				registry = JSON.parse(await Zotero.File.getResourceAsync(rootURI + "content/journal-registry.json"));
			}
			if (registry && Zotero.ZotPoPJournalMarks && Zotero.ZotPoPJournalMarks.loadRegistry) {
				Zotero.ZotPoPJournalMarks.loadRegistry(registry);
			}
		}
		catch (e) { Zotero.debug("ZotPoP: journal registry not loaded: " + (e && e.message)); }
		try {
			this._prefPaneID = await Zotero.PreferencePanes.register({
				pluginID: id,
				src: rootURI + "content/preferences.xhtml",
				label: "ZotPoP",
				image: rootURI + "content/icons/zotpop-toolbar.svg"
			});
		}
		catch (e) {
			Zotero.logError(e);
		}
		// A copy installed once from a file keeps itself current from the
		// GitHub feed named in the manifest. See content/updater.js.
		try { this.updater = await this.createUpdater(); if (this.updater) this.updater.start(); }
		catch (e) { Zotero.logError(e); }
		Zotero.debug(`ZotPoP ${version} initialized`);
	},

	async createUpdater() {
		let Updater = typeof PluginUpdater !== "undefined" ? PluginUpdater : null;
		if (!Updater || !this.id || !this.rootURI) return null;
		let manifest = JSON.parse(await Zotero.File.getResourceAsync(this.rootURI + "manifest.json"));
		let updateURL = manifest?.applications?.zotero?.update_url;
		if (!/^https:\/\//.test(String(updateURL || ""))) return null;
		return Updater.create({
			id: this.id, version: this.version, updateURL, appVersion: Zotero.version,
			request: async (url, headers) => {
				// successCodes: false, or Zotero waits out a refusal by itself, silently.
				let answer = await Zotero.HTTP.request("GET", url, { responseType: "json", timeout: 20000, errorDelayMax: 0, successCodes: false, ...(headers ? { headers } : {}) });
				if (answer.status !== 200) throw Object.assign(new Error("HTTP " + answer.status), { status: answer.status });
				return answer.response;
			},
			install: entry => this.installAddon(entry),
			compare: (a, b) => typeof Services !== "undefined" && Services.vc ? Services.vc.compare(a, b) : Updater.compareVersions(a, b),
			prefs: {
				get: name => Zotero.Prefs.get("extensions.zotpop." + name, true),
				set: (name, value) => Zotero.Prefs.set("extensions.zotpop." + name, value, true)
			},
			// An upgrade reloads the plugin and closes its windows: not in the
			// middle of a search or a session the user is signing in to.
			busy: () => !!(this._window && !this._window.closed) || !!this.searchTab()
				|| !!(this._loginWindow && !this._loginWindow.closed) || !!(this._scholarWindow && !this._scholarWindow.closed),
			log: message => Zotero.debug("ZotPoP: " + message)
		});
	},

	// Zotero's own add-on manager fetches the file, checks it against the
	// feed's hash and swaps it in; a bootstrapped plugin needs no restart.
	async installAddon(entry) {
		let { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
		let install = await AddonManager.getInstallForURL(entry.update_link, { hash: entry.update_hash, name: "ZotPoP", version: entry.version });
		await new Promise((resolve, reject) => {
			let fail = what => () => reject(new Error(what + (install.error ? " (" + install.error + ")" : "")));
			install.addListener({
				onInstallEnded: () => resolve(), onInstallFailed: fail("install failed"), onDownloadFailed: fail("download failed"),
				onInstallCancelled: fail("install cancelled"), onDownloadCancelled: fail("download cancelled")
			});
			install.install();
		});
	},

	// The preferences pane: what the last check found, and a check on demand.
	updateStatusText(result) {
		if (!result) return this.t("updateStatusNever");
		let when = result.at ? " · " + new Date(result.at).toLocaleString() : "";
		// A string that takes a value is called by t itself: t(key, value), not t(key)(value).
		let t = this.t.bind(this);
		let text = result.status === "current" ? t("updateStatusCurrent", result.version)
			: result.status === "installed" ? t("updateStatusInstalled", result.latest)
			: result.status === "deferred" ? t("updateStatusDeferred", result.latest)
			: result.status === "error" ? t("updateStatusError", result.message || "")
			: result.status === "off" ? t("updateStatusOff")
			: t("updateStatusNever");
		return text + when;
	},

	async checkUpdatesNow(doc) {
		let label = doc.getElementById("zotpop-update-status");
		if (!this.updater) { if (label) label.value = this.t("updateStatusNoFeed"); return; }
		if (label) label.value = this.t("updateChecking");
		let result = await this.updater.run({ reason: "user", force: true });
		if (label) label.value = this.updateStatusText(result);
	},

	// Fill a preference pane: data-i18n (text), data-i18n-value / data-i18n-label (XUL attributes)
	localizePrefs(doc) {
		try {
			for (let el of doc.querySelectorAll("[data-i18n]")) el.textContent = this.t(el.getAttribute("data-i18n"));
			for (let el of doc.querySelectorAll("[data-i18n-value]")) el.setAttribute("value", this.t(el.getAttribute("data-i18n-value")));
			for (let el of doc.querySelectorAll("[data-i18n-label]")) el.setAttribute("label", this.t(el.getAttribute("data-i18n-label")));
			let status = doc.getElementById("zotpop-update-status");
			if (status) status.value = this.updateStatusText(this.updater ? this.updater.lastResult() : null);
			for (let el of doc.querySelectorAll("[data-i18n-aria]")) el.setAttribute("aria-label", this.t(el.getAttribute("data-i18n-aria")));
			this.showJcrStatus(doc);
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	// Scholar inside Zotero: the page that refused, in a window that shares
	// Zotero's cookies, so a CAPTCHA answered or an account signed in there
	// counts for every request the plugin makes afterwards.
	openScholarSession(url) {
		if (this._scholarWindow && !this._scholarWindow.closed) { this._scholarWindow.focus(); return this._scholarWindow; }
		let opener = Zotero.getMainWindow();
		let target = /^https:\/\/scholar\.google\./i.test(String(url || "")) ? url : "https://scholar.google.com/";
		this._scholarWindow = opener.openDialog(
			"chrome://zotpop/content/proxylogin.xhtml",
			"zotpop-scholar-session",
			"chrome,centerscreen,resizable=yes,dialog=no,width=1000,height=780",
			{ Zotero, plugin: this, mode: "scholar", url: target }
		);
		return this._scholarWindow;
	},

	openProxyLogin() {
		if (this._loginWindow && !this._loginWindow.closed) {
			this._loginWindow.focus();
			return this._loginWindow;
		}
		let opener = Zotero.getMainWindow();
		this._loginWindow = opener.openDialog(
			"chrome://zotpop/content/proxylogin.xhtml",
			"zotpop-proxy-login",
			"chrome,centerscreen,resizable=yes,dialog=no,width=1000,height=780",
			{ Zotero, plugin: this }
		);
		return this._loginWindow;
	},

	/* The JCR export in <data dir>/zotpop/journals: which file, how many journals, which edition. A bare list
	   cannot say its year, so the pane offers to set it; the year is written to jcr.meta.json beside the
	   export, never into the reader's own file. */
	_jcrModule() {
		if (!this._jcr) { let scope = {}; this._readScript("jcr.js", scope); this._jcr = scope.ZotPoPJCR; }
		return this._jcr;
	},
	// One of the content scripts, read into `target` (as bootstrap.js reads the plugin's own).
	_readScript(name, target) {
		Services.scriptloader.loadSubScriptWithOptions(this.rootURI + "content/" + name, { target, allowUnsafeURL: true });
	},
	_journalsDir() {
		return typeof PathUtils !== "undefined" && Zotero.DataDirectory?.dir ? PathUtils.join(Zotero.DataDirectory.dir, "zotpop", "journals") : null;
	},
	async readJcr() {
		let J = this._jcrModule(), dir = this._journalsDir();
		if (!dir || typeof IOUtils === "undefined" || !await IOUtils.exists(dir)) return { J, dir, fileName: null };
		let fileName = J.pickFile(await IOUtils.getChildren(dir));
		if (!fileName) return { J, dir, fileName: null };
		let data = null, meta = null;
		try { data = JSON.parse(await IOUtils.readUTF8(PathUtils.join(dir, fileName))); } catch (e) { return { J, dir, fileName, broken: true }; }
		try { let m = PathUtils.join(dir, J.META_FILE); if (await IOUtils.exists(m)) meta = JSON.parse(await IOUtils.readUTF8(m)); } catch (e) { meta = null; }
		return { J, dir, fileName, data, meta };
	},
	async showJcrStatus(doc, note = "") {
		let label = doc.getElementById("zotpop-jcr-status"), input = doc.getElementById("zotpop-jcr-year"), button = doc.getElementById("zotpop-jcr-year-save");
		if (!label) return;
		try {
			let read = await this.readJcr(), t = (key, ...args) => this.t(key, ...args);
			if (!read.fileName || read.broken) {
				label.value = read.broken ? t("prefJcrBroken", read.fileName) : t("prefJcrNone");
				if (input) input.hidden = true; if (button) button.hidden = true;
				return;
			}
			let st = read.J.statusOf({ fileName: read.fileName, data: read.data, meta: read.meta });
			label.value = t("prefJcrStatus", st.file, st.rows, st.edition.jcrYear ? st.edition.label : "", st.edition.from, st.staleMeta) + (note ? " " + note : "");
			if (input) { input.hidden = !st.canSetYear; if (!input.value) input.value = String(st.edition.jcrYear || st.suggest); }
			if (button) button.hidden = !st.canSetYear;
		}
		catch (e) { Zotero.logError(e); label.value = ""; }
	},
	async saveJcrYear(doc) {
		let input = doc.getElementById("zotpop-jcr-year");
		let read = await this.readJcr(), J = read.J;
		let record = read.fileName && !read.broken ? J.metaRecord(input && input.value, read.fileName, read.data) : null;
		if (!record) { await this.showJcrStatus(doc, this.t("prefJcrYearInvalid")); return; }
		await IOUtils.writeUTF8(PathUtils.join(read.dir, J.META_FILE), JSON.stringify(record, null, 1));
		await this.showJcrStatus(doc, this.t("prefJcrYearSaved"));
	},

	setProxyPrefix(doc, value) {
		Zotero.Prefs.set("extensions.zotpop.proxyPrefix", value, true);
		let input = doc.getElementById("zotpop-proxy");
		if (input) {
			input.value = value;
			input.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
		}
	},

	addToWindow(window) {
		let menu = this._addMenuItem(window);
		let buttons = this.addToLibraries(window);
		let items = this._addItemMenu(window);
		Zotero.debug(`ZotPoP: window UI added (menu=${menu}, buttons=${buttons}, item menu=${items})`);
	},

	/* The two buttons on the items toolbar. Zotero 11 opens the library in tabs: a window holds any number of library
	   views, each with a toolbar of its own, and none yet when the plugin is told of a new window. Before 11 the one
	   library is the window's. Safe to call again: a toolbar that has its buttons keeps them. */
	addToLibraries(window) {
		let views = window.ZoteroPane?.libraryViews;
		return Array.from(views || [window.document], library => {
			let toolbar = this._addToolbarButton(window, library), pdf = this._addPdfButton(window, library);
			return `toolbar ${toolbar}, pdf ${pdf}`;
		}).join("; ") || "no library yet";
	},
	/* An element of a library view by the id Zotero gives it. A window's second view has an ending on every id, which
	   the view adds itself. */
	_inLibrary(library, id) {
		return typeof library.getElement === "function" ? library.getElement(id) : library.getElementById(id);
	},
	_itemsToolbar(library) {
		return this._inLibrary(library, "zotero-items-toolbar") || this._inLibrary(library, "zotero-tb-lookup")?.parentElement;
	},
	// The plugin's own button in a library view: the first of a window has the plain id, and all of them have it as a class.
	_buttonIn(library, id) {
		return library.querySelector("#" + id + ", ." + id);
	},
	_makeButton(window, id, { tip, image, press }) {
		let doc = window.document, btn = doc.createXULElement("toolbarbutton");
		if (!doc.getElementById(id)) btn.id = id;
		btn.className = "zotero-tb-button " + id;
		btn.setAttribute("tooltiptext", tip);
		btn.setAttribute("image", image);
		// A context-fill glyph, painted in the toolbar's ink exactly as
		// Zotero paints its own buttons (#zotero-tb-lookup and the rest).
		btn.style.setProperty("fill", "currentColor");
		btn.style.setProperty("-moz-context-properties", "fill, fill-opacity");
		btn.addEventListener("command", press);
		return btn;
	},

	// A menu entry's small drawn sign, as a data URI: a menuitem takes an image URL and nothing else.
	_glyph(kind) {
		let shapes = kind === "pdf"
			? '<path d="M8 2.5v7.2"/><path d="M5 7l3 3 3-3"/><path d="M3 12.6h10"/>'
			: '<circle cx="7" cy="7" r="4.2"/><line x1="10.1" y1="10.1" x2="13.4" y2="13.4"/>';
		return "data:image/svg+xml;utf8," + encodeURIComponent(
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'
			+ shapes + '</svg>');
	},

	/* ---- From the item list, without searching ----
	   The paper a row stands for. An attachment or a note stands for its parent, so a PDF row or a note row
	   picks its paper; a standalone attachment or note is no paper. */
	paperOf(item) {
		try {
			if (!item || item.deleted) return null;
			if (typeof item.isRegularItem === "function" && !item.isRegularItem()) {
				let parentID = item.parentItemID ?? item.parentID;
				item = parentID ? Zotero.Items.get(parentID) : null;
			}
			return item && !item.deleted && typeof item.isRegularItem === "function" && item.isRegularItem() ? item : null;
		}
		catch (e) { return null; }
	},
	// The papers selected in the item list, each once (a paper and its own PDF row are one paper).
	selectedPapers(window) {
		let items = [];
		try { items = window?.ZoteroPane?.getSelectedItems?.() || []; } catch (e) { items = []; }
		let papers = new Map();
		for (let item of items) {
			let paper = this.paperOf(item);
			if (paper && !papers.has(paper.id)) papers.set(paper.id, paper);
		}
		return [...papers.values()];
	},
	/* What a Zotero item says about itself, in the shape of a search result: the DOI from its field or from a
	   "DOI:" line in Extra, PMID and PMCID lines from Extra, an arXiv number from its address, Extra or arXiv's
	   own DOI, and the year from the date however it is written. */
	recordOf(item) {
		let field = name => { try { return String(item.getField(name) || "").trim(); } catch (e) { return ""; } };
		let normalize = value => {
			let text = String(value || "").trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "").toLowerCase();
			return /^10\.\d{4,9}\/\S+$/.test(text) ? text : "";
		};
		let extra = field("extra"), url = field("url");
		let doi = normalize(field("DOI")) || normalize(/^\s*doi:\s*(\S+)/im.exec(extra)?.[1]);
		let arxiv = /arxiv\.org\/(?:abs|pdf)\/([^\s?#]+?)(?:v\d+)?(?:\.pdf)?(?:[?#].*)?$/i.exec(url)?.[1]
			|| /^\s*arXiv:\s*(\S+?)(?:v\d+)?\s*$/im.exec(extra)?.[1]
			|| /^10\.48550\/arxiv\.(.+)$/i.exec(doi)?.[1] || "";
		let creators = [];
		try { creators = item.getCreators?.() || []; } catch (e) { creators = []; }
		return {
			title: field("title"),
			authors: creators.slice(0, 2).map(c => c.lastName || c.name || "").filter(Boolean).join(" "),
			year: (/\b(1[5-9]\d\d|20\d\d)\b/.exec(field("date")) || [])[1] || "",
			doi,
			pmid: /^\s*PMID:\s*(\d+)\s*$/im.exec(extra)?.[1] || "",
			pmcid: (/^\s*PMCID:\s*(PMC\d+)\s*$/im.exec(extra)?.[1] || "").toUpperCase(),
			arxiv, url
		};
	},
	// The search tab's query for one paper: the tab looks the DOI up, or searches the title.
	prefillOf(item) {
		let paper = this.paperOf(item);
		if (!paper) return null;
		let r = this.recordOf(paper);
		return r.title || r.doi ? { title: r.title, authors: r.authors, year: r.year, doi: r.doi } : null;
	},
	/* The toolbar button and the item menu's "Show in ZotPoP": with one paper selected the tab opens on that
	   paper, instead of on the last search with the paper's title still to be typed in. Nothing selected, or
	   several papers, opens the tab as it was. */
	openFromSelection(window) {
		let papers = this.selectedPapers(window);
		return this.openSearch(window, papers.length === 1 ? this.prefillOf(papers[0]) : null);
	},

	// The window in use now, or the one given.
	_mainWindow(window) { try { return Zotero.getMainWindow() || window; } catch (e) { return window; } },
	/* The clock for a wait that is not to end with a window, whose own timers are gone when it closes: the plugin's own,
	   which Zotero gives a plugin's scope, or a window's where there is none. */
	_clock(window) {
		return typeof setTimeout === "function" ? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) } : this._mainWindow(window);
	},

	/* The PDFs of the selected papers, found the way the search tab finds them (Zotero's own lookup, then the
	   open copies, then the library proxy) without opening the tab. The importer, the sources and the proxy
	   helpers are loaded once into a scope of their own, with the window's URL where the plugin's own scope has none. */
	_fetchModules(window) {
		if (this._fetchScope) return this._fetchScope;
		let host = () => this._mainWindow(window);
		let pick = name => window?.[name] ?? host()?.[name];
		let scope = {
			Zotero,
			IOUtils: typeof IOUtils !== "undefined" ? IOUtils : pick("IOUtils"),
			URL: typeof URL !== "undefined" ? URL : pick("URL"),
			setTimeout: (fn, ms) => this._clock(window).setTimeout(fn, ms),
			clearTimeout: id => this._clock(window).clearTimeout(id)
		};
		// In the search window's order: the sources take the proxy helpers they find already loaded.
		for (let name of ["proxy.js", "sources.js", "importer.js"]) this._readScript(name, scope);
		this._fetchScope = scope;
		return scope;
	},
	/* The search tab's HTTP adapter, as far as the PDF lookup uses it (Unpaywall answers JSON). Every answer is taken as
	   it comes, a refusal too: left to judge one itself, Zotero 10 waits for as long as the server names. */
	_http() {
		let get = async (url, headers, type) => {
			let xhr = await Zotero.HTTP.request("GET", url, { headers, responseType: type, timeout: 30000, errorDelayMax: 0, successCodes: false });
			if (!(xhr.status >= 200 && xhr.status < 300)) throw Object.assign(new Error("HTTP " + xhr.status), { status: xhr.status });
			return xhr;
		};
		return {
			async getJSON(url, headers = {}) { return (await get(url, Object.assign({ Accept: "application/json" }, headers), "json")).response; },
			async getText(url, headers = {}) { return (await get(url, headers, "text")).responseText; }
		};
	},
	/* ---- The PDF notice ----
	   One card at the lower right of the main window says what a press of the PDF button or menu is doing: looking,
	   what came of it, and a library sign-in it waits for. Each step is said in the same card, which goes by itself
	   eight seconds after the work is done; a card that waits for the sign-in stays until the sign-in is seen or its
	   window is closed, and the retry then speaks in it. Zotero's own corner notice had no edge, so it went unseen
	   over the white item pane, and the one that asked for the sign-in stayed after it. The card has an edge, a soft
	   shadow, a close button and Zotero's light or dark scheme. Where a window cannot take it, Zotero's corner
	   notice says the same, one line per sentence.
	   Returns a handle: say(text, options) says the next step in its place, close() takes it away while it is still
	   the step shown, note(text) adds a line under it (the card only). */
	_noticeStyle: [
		'#zotpop-notice{position:fixed;right:16px;bottom:16px;z-index:2147483600;box-sizing:border-box;width:356px;max-width:calc(100vw - 32px);display:flex;align-items:flex-start;gap:10px;margin:0;padding:12px 8px 12px 12px;border-radius:14px;background:#ffffff;color:#1c1c1e;border:1px solid rgba(15,23,42,.13);box-shadow:0 18px 44px -16px rgba(15,23,42,.32),0 4px 14px rgba(15,23,42,.08);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;font-size:13px;line-height:1.45;text-align:start;animation:zotpop-notice-in .18s ease-out}',
		'#zotpop-notice *{box-sizing:border-box}',
		'#zotpop-notice .zotpop-notice-sign{flex:none;display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:#f1f2f4;color:#4b5260}',
		'#zotpop-notice[data-state="working"] .zotpop-notice-sign svg{animation:zotpop-notice-spin .9s linear infinite}',
		'#zotpop-notice[data-state="done"] .zotpop-notice-sign{background:#e6f4ea;color:#176b2f}',
		'#zotpop-notice[data-state="login"] .zotpop-notice-sign{background:#fdf0d8;color:#8a5300}',
		'#zotpop-notice .zotpop-notice-body{flex:1 1 auto;min-width:0;padding-top:1px}',
		'#zotpop-notice .zotpop-notice-head{margin:0;font-size:11.5px;font-weight:600;line-height:1.35;letter-spacing:.01em;color:#5b616e}',
		'#zotpop-notice .zotpop-notice-line{margin:2px 0 0;font-size:13px;font-weight:500;color:#1c1c1e;word-break:keep-all;overflow-wrap:anywhere}',
		'#zotpop-notice .zotpop-notice-line + .zotpop-notice-line{margin-top:4px;font-size:12px;font-weight:400;color:#474d59}',
		'#zotpop-notice .zotpop-notice-actions{display:flex;gap:6px;margin-top:9px}',
		'#zotpop-notice .zotpop-notice-actions[hidden]{display:none}',
		'#zotpop-notice .zotpop-notice-action{appearance:none;margin:0;padding:4px 12px;border:0;border-radius:999px;background:#ffffff;color:#1c1c1e;font:inherit;font-size:12px;font-weight:600;line-height:18px;box-shadow:0 0 0 1px rgba(15,23,42,.14),0 1px 2px rgba(15,23,42,.1);cursor:pointer}',
		'#zotpop-notice .zotpop-notice-action:hover{background:#f5f6f8}',
		'#zotpop-notice .zotpop-notice-close{appearance:none;flex:none;display:flex;align-items:center;justify-content:center;width:24px;height:24px;margin:0;padding:0;border:0;border-radius:8px;background:transparent;color:#5b616e;cursor:pointer}',
		'#zotpop-notice .zotpop-notice-close:hover{background:rgba(15,23,42,.06);color:#1c1c1e}',
		'#zotpop-notice .zotpop-notice-action:focus-visible,#zotpop-notice .zotpop-notice-close:focus-visible{outline:2px solid #2563eb;outline-offset:2px}',
		'@keyframes zotpop-notice-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}',
		'@keyframes zotpop-notice-spin{to{transform:rotate(360deg)}}',
		'@media (prefers-reduced-motion:reduce){#zotpop-notice,#zotpop-notice *{animation:none !important}}',
		'@media (prefers-color-scheme:dark){'
			+ '#zotpop-notice{background:#2b2b2f;color:#f2f2f4;border-color:rgba(255,255,255,.13);box-shadow:0 18px 44px -16px rgba(0,0,0,.7),0 4px 14px rgba(0,0,0,.35)}'
			+ '#zotpop-notice .zotpop-notice-sign{background:rgba(255,255,255,.08);color:#c8ccd2}'
			+ '#zotpop-notice[data-state="done"] .zotpop-notice-sign{background:rgba(52,168,83,.18);color:#6fd08c}'
			+ '#zotpop-notice[data-state="login"] .zotpop-notice-sign{background:rgba(234,167,40,.18);color:#f0b84a}'
			+ '#zotpop-notice .zotpop-notice-head,#zotpop-notice .zotpop-notice-close{color:#a9adb5}'
			+ '#zotpop-notice .zotpop-notice-line{color:#f2f2f4}'
			+ '#zotpop-notice .zotpop-notice-line + .zotpop-notice-line{color:#c5c8ce}'
			+ '#zotpop-notice .zotpop-notice-action{background:#3a3a3f;color:#f2f2f4;box-shadow:0 0 0 1px rgba(255,255,255,.14)}'
			+ '#zotpop-notice .zotpop-notice-action:hover{background:#45454b}'
			+ '#zotpop-notice .zotpop-notice-close:hover{background:rgba(255,255,255,.08);color:#f2f2f4}'
			+ '}'
	].join("\n"),
	_noticeTimers: new WeakMap(),
	_notify(text, { keep = false, state = "info", window = null, action = null } = {}) {
		let lines = [].concat(text).filter(line => line != null && line !== "").map(String);
		// The window that asked, or the one in use when that one is closed.
		let open = win => { try { return Boolean(win && !win.closed && win.document); } catch (e) { return false; } };
		let host = open(window) ? window : this._mainWindow(null);
		let doc = host && host.document;
		if (doc && doc.documentElement && typeof doc.createElementNS === "function") {
			try { return this._card(host, doc, lines, { keep, state, action }); }
			catch (e) { Zotero.logError(e); }
		}
		try {
			let pw = new Zotero.ProgressWindow({ closeOnClick: true });
			pw.changeHeadline(this.t("pdfMenuHeadline"));
			for (let line of lines) pw.addDescription(line);
			pw.show();
			if (!keep) pw.startCloseTimer(8000);
			let handle = {
				close: () => { try { pw.close(); } catch (e) { /* already gone */ } },
				say: (next, options = {}) => { handle.close(); return this._notify(next, Object.assign({ window }, options)); }
			};
			return handle;
		}
		catch (e) { Zotero.debug("ZotPoP: " + lines.join(" ")); return null; }
	},
	_card(host, doc, lines, { keep, state, action }) {
		const HTML = "http://www.w3.org/1999/xhtml";
		let make = (tag, cls, parent) => {
			let node = doc.createElementNS(HTML, tag);
			if (cls) node.setAttribute("class", cls);
			if (parent) parent.appendChild(node);
			return node;
		};
		let root = doc.documentElement;
		if (!doc.getElementById("zotpop-notice-style")) {
			let sheet = make("style", "", root);
			sheet.id = "zotpop-notice-style";
			sheet.textContent = this._noticeStyle;
		}
		let card = doc.getElementById("zotpop-notice");
		if (!card) {
			card = make("div", "", root);
			card.id = "zotpop-notice";
			card.setAttribute("role", "status");
			card.setAttribute("aria-live", "polite");
			make("span", "zotpop-notice-sign", card).setAttribute("aria-hidden", "true");
			let body = make("div", "zotpop-notice-body", card);
			make("p", "zotpop-notice-head", body).textContent = this.t("pdfMenuHeadline");
			make("div", "zotpop-notice-lines", body);
			make("div", "zotpop-notice-actions", body);
			let close = make("button", "zotpop-notice-close", card);
			close.setAttribute("type", "button");
			close.setAttribute("title", this.t("noticeClose"));
			close.setAttribute("aria-label", this.t("noticeClose"));
			close.appendChild(this._noticeIcon(doc, "close"));
			close.addEventListener("click", () => this._dropCard(card));
		}
		// Which step the card shows: a handle of an earlier step, or its timer, no longer touches it.
		let step = String((Number(card.getAttribute("data-step")) || 0) + 1);
		card.setAttribute("data-step", step);
		card.setAttribute("data-state", state);
		let sign = card.querySelector(".zotpop-notice-sign");
		sign.replaceChildren(this._noticeIcon(doc, state));
		let box = card.querySelector(".zotpop-notice-lines");
		box.replaceChildren();
		for (let line of lines) make("p", "zotpop-notice-line", box).textContent = line;
		let actions = card.querySelector(".zotpop-notice-actions");
		actions.replaceChildren();
		actions.hidden = !action;
		if (action) {
			let press = make("button", "zotpop-notice-action", actions);
			press.setAttribute("type", "button");
			press.textContent = action.label;
			press.addEventListener("click", () => { try { action.run(); } catch (e) { Zotero.logError(e); } });
		}
		let shown = () => card.parentNode && card.getAttribute("data-step") === step;
		this._stopCardTimer(card);
		if (!keep && typeof host.setTimeout === "function") {
			let id = host.setTimeout(() => { if (shown()) this._dropCard(card); }, 8000);
			this._noticeTimers.set(card, () => { try { host.clearTimeout(id); } catch (e) { /* gone with its window */ } });
		}
		return {
			card,
			close: () => { if (shown()) this._dropCard(card); },
			say: (next, options = {}) => this._notify(next, Object.assign({ window: host }, options)),
			note: line => { if (shown()) make("p", "zotpop-notice-line", box).textContent = String(line); }
		};
	},
	_stopCardTimer(card) {
		let stop = this._noticeTimers.get(card);
		this._noticeTimers.delete(card);
		if (stop) stop();
	},
	_dropCard(card) {
		if (!card) return;
		this._stopCardTimer(card);
		card.remove();
	},
	// The card's signs, drawn here: a turning ring while it looks, a tick, a lock for the sign-in, an i, a cross.
	_noticeIcon(doc, kind) {
		const SVG = "http://www.w3.org/2000/svg";
		let shapes = {
			working: [["circle", { cx: 8, cy: 8, r: 5.5, opacity: ".25" }], ["path", { d: "M8 2.5a5.5 5.5 0 0 1 5.5 5.5" }]],
			done: [["path", { d: "M3.6 8.4l2.9 2.9 5.9-6.4" }]],
			login: [["rect", { x: 3.5, y: 7, width: 9, height: 6.5, rx: 1.6 }], ["path", { d: "M5.6 7V5.3a2.4 2.4 0 0 1 4.8 0V7" }]],
			info: [["circle", { cx: 8, cy: 8, r: 5.6 }], ["path", { d: "M8 7.4v3.6" }], ["path", { d: "M8 5.1v.2" }]],
			close: [["path", { d: "M4.5 4.5l7 7M11.5 4.5l-7 7" }]]
		}[kind] || [];
		let svg = doc.createElementNS(SVG, "svg");
		let frame = { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
		for (let [name, value] of Object.entries(frame)) svg.setAttribute(name, String(value));
		for (let [tag, attrs] of shapes) {
			let shape = doc.createElementNS(SVG, tag);
			for (let [name, value] of Object.entries(attrs)) shape.setAttribute(name, String(value));
			svg.appendChild(shape);
		}
		return svg;
	},
	// The notice of an earlier pass that waited for the sign-in: its card has just been taken over by `now`; a
	// corner notice of Zotero's own is closed.
	_dropLoginNotice(now) {
		let old = this._loginNotice;
		this._loginNotice = null;
		if (old && old !== now) { try { old.close(); } catch (e) { /* already gone */ } }
	},
	/* One pass over the papers. A paper that has a PDF is left alone; one the library proxy withheld for want
	   of a sign-in is counted apart, the sign-in window opens, and closing it fetches those papers once more. */
	async fetchPDFs(window, papers = null, { retry = false } = {}) {
		papers = papers || this.selectedPapers(window);
		if (!papers.length || this._stopped) return null;
		if (this._fetching) {
			// Said under what the card is doing; a notice of its own where there is no card.
			if (this._working?.note) this._working.note(this.t("pdfMenuBusy"));
			else this._notify(this.t("pdfMenuBusy"), { window });
			return null;
		}
		this._fetching = true;
		let tally = { got: 0, had: 0, none: 0, denied: 0, login: [] };
		let working = this._working = this._notify(this.t(retry ? "pdfMenuRetrying" : "pdfMenuWorking", papers.length), { keep: true, state: "working", window });
		this._dropLoginNotice(working);
		try {
			let M = this._fetchModules(window);
			let pref = key => Zotero.Prefs.get("extensions.zotpop." + key, true);
			let log = line => { Zotero.debug("ZotPoP: " + line); this.note(line); };
			let opts = { http: this._http(), email: pref("email") || "", proxyPrefix: pref("proxyPrefix") || "", log };
			for (let item of papers) {
				// Turned off meanwhile: it ends with the paper it was at.
				if (this._stopped) break;
				let told = {}, got;
				try { got = await M.ZotPoPImporter.fillPDF(item, this.recordOf(item), Object.assign({}, opts, { told })); }
				catch (e) { got = "no pdf"; log("PDF not fetched: " + e.message); }
				if (String(got).startsWith("pdf")) tally.got++;
				else if (got === "has pdf") tally.had++;
				else if (got === "no permission") tally.denied++;
				else if (told.proxyLogin) tally.login.push(item);
				else tally.none++;
			}
		}
		catch (e) {
			try { working?.close(); } catch (_) { /* already gone */ }
			throw e;
		}
		finally {
			this._fetching = false;
			this._working = null;
		}
		if (this._stopped) { try { working?.close(); } catch (e) { /* already gone */ } return null; }
		let login = tally.login.length && !retry;
		let said = [this.t("pdfMenuDone", tally.got, tally.had, tally.none, tally.denied, tally.login.length)];
		if (login) said.push(this.t("pdfMenuLogin", tally.login.length));
		let pass = login ? this._signInThenRetry(window, tally.login) : null;
		let state = login ? "login" : tally.got || (tally.had && !tally.none && !tally.denied && !tally.login.length) ? "done" : "info";
		let options = { keep: Boolean(login), state, window, action: pass ? { label: this.t("pdfMenuRetryNow"), run: pass.run } : null };
		let shown = working?.say ? working.say(said, options) : this._notify(said, options);
		if (login) this._loginNotice = shown;
		return tally;
	},
	/* The sign-in window, and the one retry of the papers it was opened for: when the window sees the reader signed in
	   (signInSeen), when the card's 지금 다시 받기 is pressed, or when the window is closed, whichever comes first.
	   The pass, or null when no window opened. */
	_signInThenRetry(window, papers) {
		let win = null;
		try { win = this.openProxyLogin(); } catch (e) { Zotero.logError(e); }
		if (!win) return null;
		let clock = this._clock(window);
		let gone = () => { try { return win.closed; } catch (e) { return true; } };
		let pass = { done: false };
		pass.run = () => {
			if (pass.done) return false;
			pass.done = true;
			if (this._signInPass === pass) this._signInPass = null;
			this.fetchPDFs(window, papers, { retry: true }).catch(e => Zotero.logError(e));
			return true;
		};
		this._signInPass = pass;
		// Looked at once a second: a listener put on a window that is still loading can be lost with its first page.
		let watch = () => clock.setTimeout(() => {
			if (pass.done) return;
			if (!gone()) { watch(); return; }
			pass.run();
		}, 1000);
		watch();
		return pass;
	},
	/* The sign-in window saw the library let the reader in (content/proxylogin.js): the papers the PDF button is
	   waiting on are fetched now, with the window still open. True when that started a fetch. */
	signInSeen() {
		let pass = this._signInPass;
		return Boolean(pass && pass.run());
	},

	// The item list's context menu: the paper in ZotPoP, and its PDF without opening ZotPoP.
	_addItemMenu(window) {
		let doc = window.document;
		if (doc.getElementById("zotpop-itemmenu-pdf")) return "already";
		let popup = doc.getElementById("zotero-itemmenu");
		if (!popup) return "no item menu";
		let make = (tag, id, label, glyph) => {
			let node = doc.createXULElement(tag);
			node.id = id;
			if (label) node.setAttribute("label", this.t(label));
			if (glyph) { node.classList.add("menuitem-iconic"); node.setAttribute("image", this._glyph(glyph)); }
			return node;
		};
		let sep = make("menuseparator", "zotpop-itemmenu-sep");
		let open = make("menuitem", "zotpop-itemmenu-open", "itemMenuOpen", "search");
		let pdf = make("menuitem", "zotpop-itemmenu-pdf", "itemMenuPdf", "pdf");
		open.addEventListener("command", () => this.openFromSelection(window));
		pdf.addEventListener("command", () => { this.fetchPDFs(window).catch(e => Zotero.logError(e)); });
		popup.append(sep, open, pdf);
		// Said for what is selected when the menu opens: a note alone, or nothing, is no paper.
		let showing = e => {
			if (e.target !== popup) return;
			let n = this.selectedPapers(window).length;
			for (let node of [sep, open, pdf]) node.hidden = !n;
			open.disabled = n !== 1;
			pdf.disabled = !n || Boolean(this._fetching);
		};
		popup.addEventListener("popupshowing", showing);
		(this._itemMenuHooks ||= new WeakMap()).set(window, showing);
		return "ok";
	},

	_addMenuItem(window) {
		let doc = window.document;
		if (doc.getElementById("zotpop-menuitem")) return "already";
		let popup = doc.getElementById("menu_ToolsPopup");
		if (!popup) return "no Tools menu";
		let item = doc.createXULElement("menuitem");
		item.id = "zotpop-menuitem";
		item.setAttribute("label", this.t("menuLabel"));
		// Every other plugin's entry in this menu carries a sign; an unmarked
		// line reads as a separator between them.
		item.classList.add("menuitem-iconic");
		item.setAttribute("image", "data:image/svg+xml;utf8," + encodeURIComponent(
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">'
			+ '<circle cx="7" cy="7" r="4.2"/><line x1="10.1" y1="10.1" x2="13.4" y2="13.4"/></svg>'));
		item.addEventListener("command", () => this.openSearch(window));
		popup.appendChild(item);
		return "ok";
	},

	_addToolbarButton(window, library = window.document) {
		if (this._buttonIn(library, "zotpop-toolbar-button")) return "already";
		let toolbar = this._itemsToolbar(library);
		if (!toolbar) return "no toolbar";
		let btn = this._makeButton(window, "zotpop-toolbar-button", { tip: this.t("toolbarButtonTip"),
			image: "chrome://zotpop/content/icons/zotpop-toolbar.svg", press: () => this.openFromSelection(window) });
		/* At the right-hand end of the tools, after the note button: beside
		   Zotero's lookup it would stand in the middle of the program's own
		   tools. Both plugins group at the end, in a fixed order. */
		let anchor = this._inLibrary(library, "zotero-tb-note-add")
			|| this._inLibrary(library, "zotero-tb-attachment-add")
			|| this._inLibrary(library, "zotero-tb-lookup");
		if (anchor && anchor.parentElement === toolbar) anchor.after(btn);
		else toolbar.appendChild(btn);
		return "ok";
	},

	/* PDF 받기 as a button beside the magnifier, besides the item menu: one press fetches and attaches the selected papers' PDFs, and the search tab stays closed.
	   It comes right after the magnifier; Style Custom's button follows it (workbench.js placeInToolbar). */
	_addPdfButton(window, library = window.document) {
		if (this._buttonIn(library, "zotpop-pdf-button")) return "already";
		let toolbar = this._itemsToolbar(library);
		if (!toolbar) return "no toolbar";
		let btn = this._makeButton(window, "zotpop-pdf-button", { tip: this.t("pdfButtonTip"),
			image: "chrome://zotpop/content/icons/zotpop-pdf.svg", press: () => { this.fetchSelectedPDFs(window).catch(e => Zotero.logError(e)); } });
		btn.setAttribute("aria-label", this.t("itemMenuPdf"));
		let magnifier = this._buttonIn(library, "zotpop-toolbar-button");
		let anchor = magnifier && magnifier.parentElement === toolbar ? magnifier
			: this._inLibrary(library, "zotero-tb-note-add") || this._inLibrary(library, "zotero-tb-attachment-add") || this._inLibrary(library, "zotero-tb-lookup");
		if (anchor && anchor.parentElement === toolbar) anchor.after(btn);
		else toolbar.appendChild(btn);
		return "ok";
	},
	// The button's press: the selected papers' PDFs. With no paper selected it says so, in Zotero's corner notice.
	async fetchSelectedPDFs(window) {
		if (!this.selectedPapers(window).length) { this._notify(this.t("pdfButtonNothing"), { window }); return null; }
		return this.fetchPDFs(window);
	},

	removeFromWindow(window) {
		let doc = window.document;
		doc.getElementById("zotpop-menuitem")?.remove();
		for (let id of ["zotpop-toolbar-button", "zotpop-pdf-button"]) for (let btn of [...doc.querySelectorAll("#" + id + ", ." + id)]) btn.remove();
		let showing = this._itemMenuHooks?.get(window);
		if (showing) { doc.getElementById("zotero-itemmenu")?.removeEventListener("popupshowing", showing); this._itemMenuHooks.delete(window); }
		for (let id of ["zotpop-itemmenu-sep", "zotpop-itemmenu-open", "zotpop-itemmenu-pdf"]) doc.getElementById(id)?.remove();
		this._dropCard(doc.getElementById("zotpop-notice"));
		doc.getElementById("zotpop-notice-style")?.remove();
	},

	/* The search tab, if it is open: its id and the window it is in. Zotero 11
	   has several main windows, and the tab stays in the one it was opened in. */
	searchTab() {
		let win = this._tabWindow;
		try { return this._tabID && win && !win.closed && win.document.getElementById(this._tabID) ? { id: this._tabID, win } : null; }
		catch (e) { return null; /* a window gone away */ }
	},

	/* prefill: {title, authors, year, doi} from a row in the item list, so the
	   tab opens on that paper's search rather than empty. The form reads it
	   once and clears it; a second open with nothing passed is a plain open. */
	openSearch(mainWindow, prefill) {
		if (prefill && typeof prefill === "object") this._prefill = prefill;
		let win = mainWindow || Zotero.getMainWindow();
		let Tabs = win && win.Zotero_Tabs;
		// Older builds have no tab API; a window is better than nothing.
		if (!Tabs || typeof Tabs.add !== "function") return this.openSearchWindow(win);
		let doc = win.document, open = this.searchTab();
		if (open) {
			open.win.Zotero_Tabs.select(open.id);
			// Open in another window: that one comes to the front with it.
			if (open.win !== win) try { open.win.focus(); } catch (e) { Zotero.logError(e); }
			// The tab is already open: tell it there is a new query to run.
			try {
				let browser = open.win.document.getElementById(open.id)?.querySelector("browser");
				browser?.contentWindow?.dispatchEvent(new browser.contentWindow.CustomEvent("zotpop-prefill"));
			}
			catch (e) { Zotero.logError(e); }
			return open.id;
		}
		let added, saveAgain = () => {};
		try {
			added = Tabs.add({
				type: "zotpop-search",
				title: this.t("toolbarTip"),
				// The tab bar reads data.icon directly (without a data object it
				// throws before the tab is shown) and renders it as an item-type
				// icon, so the value has to be one Zotero's skin actually styles.
				// "magnifier" is not, and drew an empty slot.
				data: { icon: "journalArticle" },
				select: true,
				onClose: () => { saveAgain(); if (this._tabID === added?.id) this._tabID = this._tabWindow = null; }
			});
		}
		catch (e) {
			Zotero.logError(e);
			return this.openSearchWindow(win);
		}
		this._tabID = added.id;
		this._tabWindow = win;
		saveAgain = this._leaveUnsaved(win);
		let browser = doc.createXULElement("browser");
		browser.setAttribute("type", "content");
		browser.setAttribute("flex", "1");
		browser.setAttribute("disableglobalhistory", "true");
		browser.setAttribute("src", "chrome://zotpop/content/search.xhtml");
		browser.style.width = "100%";
		browser.style.height = "100%";
		added.container.appendChild(browser);
		return this._tabID;
	},

	// Whether this window keeps the library in tabs, as Zotero 11 does.
	_tabbed(win) { return typeof win?.ZoteroPane?.newLibraryTab === "function"; },
	/* Zotero 9 and 10 bring a window's tabs back one by one, stop at one they
	   cannot make, and leave every paper after it closed. What they save of the
	   window's tabs (getState) leaves the search out. Zotero 11 passes over
	   such a tab. Returns what puts Zotero's own back. */
	_leaveUnsaved(win) {
		let Tabs = win.Zotero_Tabs, own = Tabs.getState;
		if (typeof own !== "function" || this._tabbed(win)) return () => {};
		let rest = function (...args) { return own.apply(this, args).filter(tab => tab.type !== "zotpop-search"); };
		Tabs.getState = rest;
		return () => { if (Tabs.getState === rest) Tabs.getState = own; };
	},
	/* Zotero 11 closes a window with its last tab, and quits with its last
	   window: with no other tab left, the window gets a library tab first. The
	   search is not one to reopen (skipHistory): Zotero cannot make it again.
	   `leaving`: Zotero is quitting, and its windows close by themselves.
	   Zotero 11 then closes the tab too, and closing it here would bring the
	   tab beside it to the front and begin to load a library for nobody. */
	closeSearchTab({ leaving = false } = {}) {
		let open = this.searchTab();
		if (open && !(leaving && this._tabbed(open.win))) {
			let { id, win } = open;
			try {
				if (this._tabbed(win) && win.Zotero_Tabs._tabs?.length === 1) win.ZoteroPane.newLibraryTab();
				win.Zotero_Tabs.close(id, { skipHistory: true });
			}
			catch (e) { Zotero.logError(e); }
		}
		this._tabID = this._tabWindow = null;
	},

	openSearchWindow(mainWindow) {
		if (this._window && !this._window.closed) {
			this._window.focus();
			// As with the tab: a window already open is told there is a new query to run.
			try { if (this._prefill) this._window.dispatchEvent(new this._window.CustomEvent("zotpop-prefill")); }
			catch (e) { Zotero.logError(e); }
			return this._window;
		}
		let opener = mainWindow || Zotero.getMainWindow();
		let features = ["chrome", "resizable=yes", "dialog=no"];
		let num = (k, min, max, fallback) => {
			let v = parseInt(Zotero.Prefs.get("extensions.zotpop." + k, true), 10);
			return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
		};
		let width = num("winWidth", 700, 6000, 1440);
		let height = num("winHeight", 500, 4000, 900);
		features.push("width=" + width, "height=" + height);
		let left = num("winLeft", -8000, 8000, null);
		let top = num("winTop", -8000, 8000, null);
		if (left !== null && top !== null) features.push("left=" + left, "top=" + top);
		else features.push("centerscreen");
		this._window = opener.openDialog(
			"chrome://zotpop/content/search.xhtml",
			"zotpop-search",
			features.join(","),
			{ Zotero, plugin: this, mainWindow: opener }
		);
		return this._window;
	},

	shutdown({ leaving = false } = {}) {
		// The papers being fetched end with the one it is at (fetchPDFs), and nobody waits for a sign-in any more.
		this._stopped = true;
		if (this._signInPass) this._signInPass.done = true;
		this._signInPass = null;
		try { this.updater?.stop(); } catch (e) {}
		this.updater = null;
		// The importer's Notifier observer lives on Zotero, not in a window: drop it before the windows are closed.
		try { Zotero.__zotpopTitleObserver?.disposeAll?.(); } catch (e) {}
		this.closeSearchTab({ leaving });
		if (this._window && !this._window.closed) this._window.close();
		this._window = null;
		if (this._loginWindow && !this._loginWindow.closed) this._loginWindow.close();
		if (this._scholarWindow && !this._scholarWindow.closed) this._scholarWindow.close();
		this._loginWindow = this._scholarWindow = null;
		for (let win of Zotero.getMainWindows()) this.removeFromWindow(win);
		if (this._prefPaneID) {
			try { Zotero.PreferencePanes.unregister(this._prefPaneID); } catch (e) {}
		}
	}
};
