#!/bin/sh
# Download Pyodide and Monaco into python/vendor/ so the Python mode works
# without the jsDelivr CDN (offline use, self-hosting). The page uses them
# automatically when present. Needs npm.
#
#   sh python/tools/vendor.sh
set -e
cd "$(dirname "$0")/.."
PYODIDE=314.0.8   # keep in sync with python/worker/pyodide-loader.js
MONACO=0.52.2     # keep in sync with python/js/editor.js
TMP=$(mktemp -d)
(cd "$TMP" && npm pack --silent "pyodide@$PYODIDE" "monaco-editor@$MONACO" >/dev/null)
rm -rf vendor
mkdir -p vendor/pyodide vendor/monaco
tar xzf "$TMP/pyodide-$PYODIDE.tgz" -C "$TMP"
for f in pyodide.mjs pyodide.asm.mjs pyodide.asm.wasm python_stdlib.zip \
         pyodide-lock.json package.json; do
    cp "$TMP/package/$f" vendor/pyodide/
done
rm -rf "$TMP/package"
tar xzf "$TMP/monaco-editor-$MONACO.tgz" -C "$TMP"
cp -R "$TMP/package/min" vendor/monaco/
cp "$TMP/package/LICENSE" vendor/monaco/
rm -rf "$TMP"
echo "vendored Pyodide $PYODIDE and Monaco $MONACO into python/vendor/"
