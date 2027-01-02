/* global Zotero, Services, IOUtils, PathUtils */
"use strict";
var customStyle = null;
// Where a reader puts journal figures their institution licenses to them. Nothing in
// this folder is ever packaged into the archive or published.
const JOURNAL_OVERLAY_DIR = "style-custom-journals";
var readerWindowObserver = null;
// chrome://style-custom/content/, the address of the window the research panel can be moved into.
var chromeHandle = null;
// The start under way. Zotero goes on between its pieces, so the plugin can be switched off in the middle of one.
var starting = null;
// The watch for Style Custom, which Zotelier is made from: only one of the two may run (src/predecessor.js).
var predecessor = null;
// A script of the plugin, read into its own scope. In this form because Zotero 11 will stop reading a plugin's files the shorter way.
const readScript = url => Services.scriptloader.loadSubScriptWithOptions(url, { target: globalThis, allowUnsafeURL: true });
function install() {}
// Taken off (and not put in again in another version), the plugin takes along what it keeps with Zotero's passwords: the login to
// Google Drive (src/google-drive.js), which nobody else has a use for.
async function uninstall(data, reason) {
  if (reason !== 6 && reason !== 'ADDON_UNINSTALL') return;
  try { await globalThis.CustomStyleGoogleDrive?.vault(Zotero).set(null); } catch (error) { Zotero.logError(error); }
}
async function startup(data) {
  const { id, version, rootURI } = data;
  const mine = starting = {}, over = () => starting !== mine;
  try {
    await Zotero.initializationPromise;
    if (over()) return;
    if (!predecessor) {
      readScript(rootURI + "src/predecessor.js");
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      predecessor = globalThis.StylePredecessor.create({ Zotero, Services, io: IOUtils, paths: PathUtils, addons: AddonManager, id,
        words: () => translator(rootURI), start: () => startup(data), stop: () => halt(), later: (work, ms) => setTimeout(work, ms),
        modules: url => ChromeUtils.importESModule(url) });
    }
    const waits = await predecessor.isOn();
    if (over()) return;
    if (waits) { await predecessor.standAside(); return; }
    /* How long each part of the start took, for the debug log and the self-check report: the
       three journal tables are ninety megabytes of JSON and are indexed on Zotero's own thread. */
    const startedAt = Date.now(), timings = {};
    const timed = async (label, work) => { const from = Date.now(); try { return await work(); } finally { timings[label] = (timings[label] || 0) + Date.now() - from; } };
    // A turn for Zotero's window between two long pieces of work, so the start is not one freeze.
    const breathe = () => (Zotero.Promise && typeof Zotero.Promise.delay === "function" ? Zotero.Promise.delay(0) : Promise.resolve());
    // The tables' own steps, a few milliseconds of them between two such turns.
    const inTurns = work => globalThis.CustomStyleRuntime.inTurns(work, breathe);
    /* A document has to live at a chrome address to be a window with the plugin's own
       privileges. Without the registration nothing else changes: the panel opens inside
       Zotero's window, as it always did. */
    try {
      if (typeof Components !== "undefined" && Components.classes) {
        const aomStartup = Components.classes["@mozilla.org/addons/addon-manager-startup;1"].getService(Components.interfaces.amIAddonManagerStartup);
        chromeHandle = aomStartup.registerChrome(Services.io.newURI(rootURI + "manifest.json"), [["content", "style-custom", rootURI + "content/"]]);
      }
    } catch (error) { chromeHandle = null; Zotero.debug("Zotelier: chrome address not registered: " + (error && error.message)); }
    let heldFrom = Date.now();
    for (const name of ["settings-schema", "data", "journals", "citations", "citation-formats", "supplementary", "discover", "paper-signals", "attention", "legacy-reading", "journal-metrics", "i18n", "strings", "author-portrait", "attachment-kinds", "library-facts", "item-kinds", "patents", "journal-identity", "jcr-categories", "jcr-browser", "affiliations", "paper-graph", "reading-path", "failures", "web", "store", "brand-icons", "selfcheck", "selfcheck-reader", "workspace", "paper-chat", "paper-study", "paper-translate", "read-aloud", "reader-figures", "paper-structure", "figure-hover", "layout-translate", "cite-card", "dictionary", "infographic", "panel-text", "assist", "library", "reader-study", "reader-assist", "select-menu", "reader-tools", "workbench", "marquee", "item-cells", "reading", "record-merge", "drive-folder", "google-drive", "record-sync", "pdf-folder", "google-pdfs", "updater", "bridge-setup", "runtime"]) {
      readScript(rootURI + "src/" + name + ".js");
      if (Date.now() - heldFrom < 8) continue;
      await breathe();
      if (over()) return;
      heldFrom = Date.now();
    }
    // The text extraction for the reader panel. Optional at load time: without it the panel
    // falls back to Zotero's plain-text index (no positions, so no highlight on the page).
    try { readScript(rootURI + "src/paper-text.js"); }
    catch (error) { Zotero.debug("Zotelier: paper-text not loaded: " + (error && error.message)); }
    timings.scripts = Date.now() - startedAt;
    await breathe();
    const path = PathUtils.join(Zotero.DataDirectory.dir, "style-custom.json");
    let legacy = {};
    try {
      const oldPath = PathUtils.join(Zotero.DataDirectory.dir, "zoterostyle.json");
      if (await IOUtils.exists(oldPath) && (await IOUtils.stat(oldPath)).size <= 50 * 1024 * 1024) legacy = JSON.parse(await IOUtils.readUTF8(oldPath));
    } catch (error) { Zotero.logError(error); }
    // Journal figures arrive in two layers. The plugin ships only what it may pass on:
    // OpenAlex, which is CC0, and the impact factors a hundred journals print on pages of
    // their publishers. Licensed figures -- a Journal Citation Reports export the
    // reader's institution entitles them to -- are never packaged and never published;
    // they are read from this folder in the Zotero data directory, and where one exists
    // it wins, so a subscriber keeps seeing their own numbers.
    const journalDir = PathUtils.join(Zotero.DataDirectory.dir, JOURNAL_OVERLAY_DIR);
    const journalLayers = {};
    const localJournalData = async name => {
      try {
        const file = PathUtils.join(journalDir, name);
        if (!await IOUtils.exists(file)) return null;
        if ((await IOUtils.stat(file)).size > 200 * 1024 * 1024) throw new Error(name + " is too large to read");
        return await inTurns(globalThis.CustomStyleJournals.parsing(await IOUtils.readUTF8(file)));
      } catch (error) { Zotero.logError(error); return null; }
    };
    const journalData = async (localName, shippedName = localName) => {
      const local = await localJournalData(localName);
      if (local) { journalLayers[localName] = "local"; return local; }
      // Zotero 10's HTTP.request throws on jar: URLs (nsIURI.username); a channel reads the packaged file.
      const shipped = await inTurns(globalThis.CustomStyleJournals.parsing(await Zotero.File.getResourceAsync(rootURI + "data/" + shippedName)));
      journalLayers[localName] = "shipped";
      return shipped;
    };
    const catalog = await timed("catalog", () => journalData("if-catalog.json"));
    await breathe();
    // The registry combines the metric with OpenAlex subject paths. Optional for older
    // builds; missing records stay unknown rather than guessed at.
    try {
      const registry = await timed("registry", () => journalData("journal-registry.json"));
      await breathe();
      if (registry && globalThis.CustomStyleJournalIdentity) {
        await timed("registryIndex", () => inTurns(globalThis.CustomStyleJournalIdentity.registrySteps(registry)));
      }
    } catch (error) { Zotero.debug("Zotelier: journal registry not loaded: " + (error && error.message)); }
    /* The table of categories is thirty megabytes of JSON and a hundred of memory, and the one that ships is used by a
       single page of the panel (저널): it is read when that page is first opened. A reader's own copy names quartiles that
       stand beside the IF in the list too, so that one is read with the start, as before. */
    const CATEGORIES = "jcr-categories.json";
    let categories = null, plugin = null;
    const loadJCRCatalog = () => categories || (categories = (async () => {
      try {
        const table = await timed("categories", () => journalData(CATEGORIES, "journal-catalog.json"));
        await breathe();
        plugin.jcrCatalog = await timed("categoriesIndex", () => inTurns(globalThis.CustomStyleJCRCategories.building(table)));
      } catch (error) {
        plugin.jcrCatalogError = String(error && error.message || error);
        journalLayers[CATEGORIES] = null;
        Zotero.debug("Zotelier: journal category catalog not loaded: " + plugin.jcrCatalogError);
      }
      return plugin.jcrCatalog;
    })());
    if (over()) return;
    customStyle = plugin = new globalThis.CustomStyleRuntime({ Zotero, catalog, io: IOUtils, paths: PathUtils,
      model: globalThis.CustomStyleData, marquee: globalThis.CustomStyleMarquee,
      reading: globalThis.CustomStyleReading, legacy,
      storage: globalThis.CustomStyleStore.create({ io: IOUtils, path, wait: ms => Zotero.Promise.delay(ms), log: error => Zotero.logError(error) })
    });
    customStyle.jcrCatalog = null;
    customStyle.jcrCatalogError = null;
    customStyle.loadJCRCatalog = loadJCRCatalog;
    customStyle.journalLayers = journalLayers;
    customStyle.journalDir = journalDir;
    let ownCategories = false;
    try { ownCategories = await IOUtils.exists(PathUtils.join(journalDir, CATEGORIES)); } catch (error) { Zotero.logError(error); }
    if (ownCategories) await loadJCRCatalog();
    else journalLayers[CATEGORIES] = "shipped";
    plugin.jcrBrowser = globalThis.CustomStyleJCRBrowser;
    plugin.chromeRegistered = !!chromeHandle;
    await breathe();
    if (over()) return;
    // Zotero saves a column's width and place under the plugin's id: Style Custom's are taken over before the columns are there.
    try { await predecessor?.carryColumns(); } catch (error) { Zotero.logError(error); }
    if (over()) return;
    await timed("start", () => plugin.start({ id, version, rootURI }));
    if (over()) return;
    Zotero.StyleCustom = customStyle;
    await timed("windows", () => { for (const window of Zotero.getMainWindows()) customStyle.addWindow(window); });
    timings.total = Date.now() - startedAt;
    customStyle.startupTimings = timings;
    Zotero.debug("Zotelier: started in " + timings.total + " ms (" + Object.entries(timings).filter(([label]) => label !== "total").map(([label, ms]) => label + " " + ms).join(", ") + ")");
    for (const reader of Zotero.Reader._readers || []) {
      if (reader._window?.location?.href === "chrome://zotero/content/reader.xhtml") customStyle.addWindow(reader._window);
    }
    readerWindowObserver = { observe(subject) {
      const win = subject;
      win.addEventListener("load", () => {
        if (win.location?.href === "chrome://zotero/content/reader.xhtml") customStyle?.addWindow(win);
      }, { once: true });
    } };
    Services.obs.addObserver(readerWindowObserver, "domwindowopened");
    // One-time migration of already verified counts: no code window or repeat
    // network sweep is needed to add source/date metadata to existing papers.
    const runtime=customStyle;
    if(runtime.pref("metadataCitations",true) && !runtime.cache.citationMetadataMigrated
        && Object.values(runtime.cache.items).some(entry=>entry.citationLookup?.status==="ok")) {
      runtime.syncLibraryCitations(Zotero.Libraries.userLibraryID,{lookup:false}).then(async report=>{
        if(!report.cancelled && !report.errors) {runtime.cache.citationMetadataMigrated=true;runtime.dirty=true;await runtime.flush();}
      }).catch(error=>Zotero.logError(error));
    }
    // A self-check the developer can ask for from outside: set the pref while
    // Zotero is closed, start it, and read the report out of the data folder.
    // The failures worth catching -- SVG innerHTML, a dialog whose rows overlap,
    // a column that throws while painting -- only exist in the real runtime.
    if (Zotero.Prefs.get("extensions.style-custom.selfCheck", true)) {
      // Read the flags before clearing them: clearing first and reading inside
      // the timer meant repair and fill were always false by the time they were
      // asked for, and the run silently did nothing but the read-only checks.
      const options = {
        network: Zotero.Prefs.get("extensions.style-custom.selfCheckNetwork", true) !== false,
        repair: Zotero.Prefs.get("extensions.style-custom.selfCheckRepair", true) === true,
        fill: Zotero.Prefs.get("extensions.style-custom.selfCheckFill", true) === true,
        shots: Zotero.Prefs.get("extensions.style-custom.selfCheckShots", true) === true,
        seed: String(Zotero.Prefs.get("extensions.style-custom.selfCheckDemoSeed", true) || ""),
        // Opens one PDF in a background reader tab, measures the reader panel on it and closes the tab
        // (style-custom-reader-check.json). Off unless asked for: the default check never opens a reader.
        reader: Zotero.Prefs.get("extensions.style-custom.selfCheckReader", true) === true,
        // With the reader check only: one summary, one question and one stopped question through the AI account
        // bridge, measured end to end (style-custom-reader-check.json, "ai").
        readerAI: Zotero.Prefs.get("extensions.style-custom.selfCheckReader", true) === true
          && Zotero.Prefs.get("extensions.style-custom.selfCheckReaderAI", true) === true
      };
      for (const flag of ["selfCheck", "selfCheckRepair", "selfCheckFill", "selfCheckShots", "selfCheckReader", "selfCheckReaderAI"]) Zotero.Prefs.set("extensions.style-custom." + flag, false, true);
      Zotero.Prefs.set("extensions.style-custom.selfCheckDemoSeed", "", true);
      const reportPath = PathUtils.join(Zotero.DataDirectory.dir, "style-custom-selfcheck.json");
      setTimeout(() => {
        globalThis.CustomStyleSelfCheck
          .run(Zotero, customStyle, options)
          .then(report => IOUtils.writeUTF8(reportPath, JSON.stringify(report, null, 1)))
          .catch(error => IOUtils.writeUTF8(reportPath,
            JSON.stringify({fatal: String(error && error.stack || error)}, null, 1)));
      }, 6000);
    }
  } catch (error) {
    await shutdown();
    Zotero.logError(error);
    throw error;
  }
}
// The plugin's own words before the plugin is there: the question about Style Custom is asked in the language chosen.
function translator(rootURI) {
  for (const name of ["i18n", "strings"]) readScript(rootURI + "src/" + name + ".js");
  const words = globalThis.CustomStyleI18N;
  words.load(globalThis.CustomStyleStrings.en);
  words.use(Zotero.Prefs.get("extensions.style-custom.language", true), Zotero);
  return text => words.t(text);
}
function onMainWindowLoad({ window }) { customStyle?.addWindow(window); }
function onMainWindowUnload({ window }) { customStyle?.removeWindow(window, { leaving: true }).catch(error=>Zotero.logError(error)); }
// Zotero 11 has any number of library views in a window, or none, and says so when one is there and when one is about to go.
function onLibraryViewLoad({ window, libraryView }) { customStyle?.onLibraryView(window, libraryView); }
function onLibraryViewUnload({ window, libraryView }) { customStyle?.onLibraryView(window, libraryView, true); }
// Zotero calls this with the reason. On APP_SHUTDOWN the item tree is about to
// write its column layout to disk, and a column unregistered here is dropped
// from that file -- which is how every width and order the user set was lost at
// each quit. The columns are left registered on quit; Zotero removes a plugin's
// columns itself on disable and uninstall.
async function shutdown(data, reason) {
  predecessor?.end();
  predecessor = null;
  await halt(reason === 'APP_SHUTDOWN' || reason === 2);
}
// All of the above but the watch for Style Custom, which goes on when it is Style Custom that Zotelier makes room for.
async function halt(keepColumns = false) {
  starting = null;
  if (readerWindowObserver) { Services.obs.removeObserver(readerWindowObserver, "domwindowopened"); readerWindowObserver = null; }
  const runtime = customStyle;
  customStyle = null;
  if (Zotero.StyleCustom === runtime) delete Zotero.StyleCustom;
  await runtime?.stop({ keepColumns });
  if (chromeHandle) { try { chromeHandle.destruct(); } catch (error) { Zotero.logError(error); } chromeHandle = null; }
}
