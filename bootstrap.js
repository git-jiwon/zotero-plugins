/* global Zotero, Services, Components */
"use strict";

var chromeHandle = null;
// A script of the plugin, read into `target`. In this form because Zotero 11 will stop reading a plugin's files the shorter way.
const readScript = (url, target = globalThis) => Services.scriptloader.loadSubScriptWithOptions(url, { target, allowUnsafeURL: true });

function install() {}
function uninstall() {}

async function startup({ id, version, rootURI }) {
	// Register chrome://zotpop/content/ so the search window opens with chrome privileges
	var aomStartup = Components.classes["@mozilla.org/addons/addon-manager-startup;1"]
		.getService(Components.interfaces.amIAddonManagerStartup);
	var manifestURI = Services.io.newURI(rootURI + "manifest.json");
	chromeHandle = aomStartup.registerChrome(manifestURI, [
		["content", "zotpop", rootURI + "content/"]
	]);

	readScript(rootURI + "content/i18n.js", Zotero);
	readScript(rootURI + "content/updater.js");
	readScript(rootURI + "src/zotpop.js");
	await Zotero.ZotPoP.init({ id, version, rootURI });

	for (let win of Zotero.getMainWindows()) {
		Zotero.ZotPoP.addToWindow(win);
	}
}

function onMainWindowLoad({ window }) {
	Zotero.ZotPoP?.addToWindow(window);
}

function onMainWindowUnload({ window }) {
	Zotero.ZotPoP?.removeFromWindow(window);
}

// Zotero 11 opens the library in tabs, each with a toolbar of its own, and says so when one has loaded. What stands in it goes with it.
function onLibraryViewLoad({ window }) {
	Zotero.ZotPoP?.addToLibraries(window);
}

function shutdown(data, reason) {
	if (Zotero.ZotPoP) {
		Zotero.ZotPoP.shutdown({ leaving: reason === "APP_SHUTDOWN" || reason === 2 });
		delete Zotero.ZotPoP;
	}
	// i18n.js is loaded with Zotero as its global, so its export outlives the plugin object
	delete Zotero.ZotPoPI18N;
	if (chromeHandle) {
		chromeHandle.destruct();
		chromeHandle = null;
	}
}
