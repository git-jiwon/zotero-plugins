#!/bin/sh
# Package the plugin as build/zotpop-<version>.xpi
# The build itself is scripts/build.py, so it is the same on macOS, Linux and Windows.
set -e
cd "$(dirname "$0")/.."
exec node scripts/py.mjs scripts/build.py
