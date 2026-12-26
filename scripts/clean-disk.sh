#!/bin/sh
# Frees space used by throwaway build and test leftovers. Never touches source, the app, or anyone's data.
#   scripts/clean-disk.sh            report what it would free
#   scripts/clean-disk.sh --go       delete it
GO=0; [ "$1" = "--go" ] && GO=1
total=0
for p in /var/folders/*/*/T/lios-* "$HOME/Desktop/lios-finance/dist/module" "$HOME/Desktop/lios-surf/target/debug/incremental" /tmp/lios-* /tmp/hold; do
  [ -e "$p" ] || continue
  kb=$(du -sk "$p" 2>/dev/null | cut -f1); total=$((total + kb))
  printf '%8d MB  %s\n' $((kb / 1024)) "$p"
  [ $GO = 1 ] && rm -rf "$p"
done
# Throwaway test homes (scripts/window/launch.sh): each one holds an unpacked module, about 1 GB. The one in use is kept.
KEEP=$(cat /tmp/.lios-window-home 2>/dev/null)
for p in /var/folders/*/*/T/tmp.*; do
  [ -d "$p/Library/Application Support/com.examplecompany.lios-surf" ] || continue
  [ "$p" = "$KEEP" ] && pgrep -f "LiOS-Surf.app/Contents/MacOS" >/dev/null && continue
  kb=$(du -sk "$p" 2>/dev/null | cut -f1); total=$((total + kb))
  printf '%8d MB  %s\n' $((kb / 1024)) "$p"
  [ $GO = 1 ] && rm -rf "$p"
done
printf 'total %d MB %s\n' $((total / 1024)) "$([ $GO = 1 ] && echo deleted || echo '(dry run; add --go)')"
df -k /System/Volumes/Data | tail -1 | awk '{printf "free now: %.1f GB\n", $4/1e6}'
