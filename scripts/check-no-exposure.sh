#!/bin/sh
# Release gate (Phase X): nothing we ship may let a person read our source or learn about our build.
# Usage: scripts/check-no-exposure.sh <path to LiOS-Surf.app | module .zip | unpacked module folder> [...]
# Exit 0 only if every path passes. It fails closed: inside a module, everything under server/ and bin/ is ours unless it is
# in the allow-list of open-source trees below. See docs/NO-EXPOSURE.md.
fail=0
bad() { echo "  FAIL: $1"; fail=1; }

# Open-source trees inside a module, by exact path prefix (reviewed; add nothing here without a licence-ledger entry).
ALLOW='^(runtime/|server/third_party/|notices/)'
# Words that must not appear in strings of our own binaries.
NEEDLES='/Users/|/private/var/folders|/private/tmp/|/home/[a-z]+/|C:\\Users\\|quinn|TOOLCALL|LIOS_TEST_BRIDGE|lios-fixture|stand-in-not-a-secret|__lios_answers'

scan_strings() { # file
  # Where Homebrew stands on Linux is a name in our own list of system places, no build path. Only that name is taken out, so a leak on the same line still counts.
  hits=$(strings -n 6 "$1" 2>/dev/null | sed 's|/home/linuxbrew||g' | grep -aE "$NEEDLES" | head -3)
  [ -n "$hits" ] && bad "$1 contains: $(echo "$hits" | tr '\n' ' ' | cut -c1-160)"
}

check_module_dir() { # dir (a module root with module.json)
  d="$1"; [ -f "$d/module.json" ] || { bad "$d has no module.json"; return; }
  ( cd "$d" && find . -type f | sed 's|^\./||' ) > /tmp/.lios-exposure-list
  while read -r f; do
    echo "$f" | grep -Eq "$ALLOW" && continue
    case "$f" in
      *.py|*.pyc|*.pyo|*.pyx|*.pxd|*.ts|*.tsx|*.js|*.mjs|*.rs|*.map|*.c|*.h|*.go|*.java) bad "our source or build input is shipped: $f" ;;
      requirements*.txt|build-requirements.txt|*.toml|*.lock|Makefile|setup.py|tsconfig*.json|package.json) bad "build or dependency file is shipped: $f" ;;
      .git/*|*/.git/*|docs/*|*/tests/*|tests/*|*test_*|*_test.*|*.md.bak) bad "not for customers: $f" ;;
    esac
  done < /tmp/.lios-exposure-list
  # Our own native code: no build paths, no debug symbols.
  while read -r f; do
    echo "$f" | grep -Eq "$ALLOW" && continue
    case "$f" in *.so|*.dylib|bin/*|*.node)
      scan_strings "$d/$f"
      file "$d/$f" 2>/dev/null | grep -q "not stripped" && bad "$f is not stripped"
      ;;
    esac
  done < /tmp/.lios-exposure-list
  rm -f /tmp/.lios-exposure-list
}

check_app() { # LiOS-Surf.app
  a="$1"; main=$(ls "$a"/Contents/MacOS/* 2>/dev/null | head -1)
  [ -x "$main" ] || { bad "$a has no main program"; return; }
  find "$a" -name '*.map' | grep -q . && bad "source maps are shipped in $a"
  # The skills in the packs are other people's published open-source text, some with an example in code; they ship as they are.
  found=$(find "$a" \( -name '*.rs' -o -name '*.ts' -o -name '*.tsx' -o -name '*.pdb' -o -name '*.dSYM' \) ! -path '*/Contents/Resources/library/packs/*/skills/*' | head -3)
  [ -n "$found" ] && bad "source or symbols shipped: $(echo "$found" | tr '\n' ' ')"
  find "$a" -name '.git*' | grep -q . && bad ".git files shipped in $a"
  scan_strings "$main"
  # The programs that ship beside it (the gateway every Suite runs behind) are ours too.
  for p in "$a"/Contents/Resources/gateway/*; do [ -f "$p" ] && scan_strings "$p"; done
  # The git program (the History tab's) is a build of open-source code, but its binary still must carry no build path.
  [ -f "$a/Contents/Resources/git/bin/git" ] && scan_strings "$a/Contents/Resources/git/bin/git"
  [ -f "$a/Contents/Resources/gateway/lios-gateway" ] || bad "lios-gateway is not inside $a"
  # The team part: its program is packed small, its link is ours like the gateway.
  for p in "$a"/Contents/Resources/team/*; do [ -f "$p" ] && scan_strings "$p"; done
  [ -f "$a/Contents/Resources/team/helper.js" ] || bad "the team part is not inside $a"
  # Test-only code must be absent from what we hand out (see scripts/check-release-clean.sh for the bridge itself).
  "$(dirname "$0")/check-release-clean.sh" "$main" >/dev/null 2>&1 || bad "$main contains test-only code (check-release-clean.sh fails)"
  # The engine under the app keeps its licence notices; its file name must not say what it is.
  ls "$a"/Contents/Resources/engine/omp >/dev/null 2>&1 && bad "the engine is still named 'omp' on disk"
  [ -d "$a/Contents/Resources/notices" ] || echo "  NOTE: no notices folder found in Resources (licence notices must ship)"
}

for target in "$@"; do
  echo "== $target"
  case "$target" in
    *.app) check_app "$target" ;;
    *.zip) tmp=$(mktemp -d); unzip -q "$target" -d "$tmp" || { bad "cannot unzip"; continue; }
           root=$(find "$tmp" -name module.json -maxdepth 3 | head -1 | xargs dirname); check_module_dir "$root"; rm -rf "$tmp" ;;
    *) check_module_dir "$target" ;;
  esac
done
[ $fail = 0 ] && echo "NO-EXPOSURE: PASS" || echo "NO-EXPOSURE: FAIL"
exit $fail
