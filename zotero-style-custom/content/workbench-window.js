/* The script of workbench-window.xhtml, in a file because a chrome page is to run none of its own from Zotero 11 on. */
/* global Services, Components */
"use strict";
// Cut, copy and paste on a right-click in a text field, as in Zotero's own windows.
for (const url of ["chrome://global/content/globalOverlay.js", "chrome://zotero/content/editMenuOverlay.js"]) {
	try { Services.scriptloader.loadSubScriptWithOptions(url, { target: window }); }
	catch (error) { try { Components.utils.reportError(error); } catch (ignored) {} }
}
document.getElementById("style-custom-key-close")?.addEventListener("command", () => window.close());
