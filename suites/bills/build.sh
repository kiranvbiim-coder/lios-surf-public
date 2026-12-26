#!/bin/bash
# Builds the Bills and GST Suite folder: the app at a fixed version, used unchanged, plus the layer's door and our own files.
#   suites/bills/build.sh <output folder>        (the folder becomes <output>/bills, ready to install)
# The 40 MB of text-reading data (OCR) is left out; the app says so where it would use it.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?say where to build}/bills
version=v1.10.89
commit_of_tag() { git -C "$1" rev-parse HEAD; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git clone --quiet --depth 1 --branch "$version" https://github.com/IamRamgarhia/Free-GST-Billing-Software.git "$work/src"
echo "app $version $(commit_of_tag "$work/src")"
(cd "$work/src" && npm ci --ignore-scripts --no-audit --no-fund && npx vite build >/dev/null)
(cd "$work/src" && rm -rf node_modules && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
# Libraries only the built page uses; the server does not load them.
(cd "$work/src/node_modules" && rm -rf lucide-react jspdf core-js pdf-lib @pdf-lib html2canvas react react-dom scheduler tesseract.js tesseract.js-core @fontsource canvg qrcode dompurify)
rm -rf "$out"
mkdir -p "$out/app" "$out/notices"
cp -R "$work/src/server.js" "$work/src/src" "$work/src/dist" "$work/src/package.json" "$work/src/LICENSE" "$work/src/node_modules" "$out/app/"
rm -rf "$out/app/dist/tesseract"
cp "$work/src/LICENSE" "$out/notices/Free-GST-Billing-Software-MIT.txt"
cp "$here/module.json" "$here/actions.json" "$here/NOTICES.md" "$out/"
mv "$out/NOTICES.md" "$out/notices/NOTICES.md"
cp "$here/../../crates/lios-engine/src/suite_app/door.js" "$out/door.js"
du -sh "$out"
