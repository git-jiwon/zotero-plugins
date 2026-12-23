#!/usr/bin/env python3
"""Package ZotPoP as build/zotpop-<version>.xpi (stdlib only; macOS, Linux and Windows).

Python's zipfile is used on purpose: macOS `zip` can emit archives that Firefox's zip reader
rejects with ERROR_CORRUPT_FILE (-3). This is the whole build; scripts/build.sh only calls it.
"""
import json
import os
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    os.chdir(ROOT)
    raw = (ROOT / "manifest.json").read_bytes()
    if any(byte > 126 or (byte < 32 and byte not in (9, 10, 13)) for byte in raw):
        raise SystemExit("manifest.json contains non-ASCII characters; Zotero would reject the .xpi.")
    manifest = json.loads(raw)
    if not manifest.get("applications", {}).get("zotero", {}).get("update_url"):
        raise SystemExit("manifest.json has no applications.zotero.update_url; Zotero would skip the .xpi silently.")

    # The journal registry is generated once, in Style Custom, and copied here at build
    # time so both plugins colour a journal from one table rather than two that drift.
    # Only the openly licensed build is copied: a registry carrying Journal Citation
    # Reports figures is licensed to its reader and is read at runtime from their own
    # folder in the Zotero data directory instead. Missing means an older checkout.
    registry = ROOT / "content" / "journal-registry.json"
    registry.unlink(missing_ok=True)
    source = ROOT / "zotero-style-custom" / "data" / "journal-registry.open.json"
    if source.is_file():
        shutil.copyfile(source, registry)
    # The updater is written once, in Style Custom, and copied here the same way.
    updater = ROOT / "zotero-style-custom" / "src" / "updater.js"
    if updater.is_file():
        shutil.copyfile(updater, ROOT / "content" / "updater.js")

    out = ROOT / "build" / ("zotpop-%s.xpi" % manifest["version"])
    out.parent.mkdir(exist_ok=True)
    out.unlink(missing_ok=True)
    roots = ["manifest.json", "bootstrap.js", "prefs.js", "LICENSE", "LICENSES.md", "src", "content"]
    # Licensed journal figures are never packaged. They live in the reader's own Zotero
    # data directory and are loaded from there at runtime.
    skip = {".DS_Store", "Thumbs.db", "desktop.ini", "jcr-2025-data.js"}
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        # One date for every entry: the same source gives the same file, byte for byte, on any computer.
        def add(full, name):
            entry = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, Path(full).read_bytes())

        for root in roots:
            if os.path.isfile(root):
                add(root, root)
                continue
            for dirpath, dirnames, filenames in os.walk(root):
                dirnames.sort()
                for name in sorted(filenames):
                    if name in skip:
                        continue
                    full = os.path.join(dirpath, name)
                    # Always forward slashes inside the archive: Zotero cannot open
                    # chrome://zotpop/content/... from an entry named content\ui.js.
                    add(full, os.path.relpath(full, ".").replace(os.sep, "/"))
    # Read back from disk, closed and reopened: an archive still open for writing cannot be
    # tested reliably (Python 3.14 reports its first directory entry as corrupt).
    with zipfile.ZipFile(out) as archive:
        bad = archive.testzip()
        if bad:
            raise SystemExit("corrupt entry: " + bad)
        assert not any("\\" in name for name in archive.namelist()), "backslash in an archive path"
        assert json.loads(archive.read("manifest.json")) == manifest
    print("Built %s" % out.relative_to(ROOT).as_posix())


if __name__ == "__main__":
    sys.exit(main())
