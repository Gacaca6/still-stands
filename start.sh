#!/usr/bin/env bash
# Starts Still Stands: gets Meko if it isn't here, starts it, then opens the web server on port 8080.
# Works on Linux, on a Mac with Apple Silicon, and on Windows inside WSL. Needs Node 24 or newer.
set -euo pipefail
cd "$(dirname "$0")"
VERSION=1.20261215.0
HOME_DIR=${MEKO_APP:-$HOME/meko-app}
node -e 'process.exit(+process.versions.node.split(".")[0] >= 24 ? 0 : 1)' 2>/dev/null || { echo "Still Stands needs Node 24 or newer: https://nodejs.org"; exit 1; }
find_meko() { find "$HOME_DIR" -type f -name meko -perm -u+x 2>/dev/null | head -1; }
MEKO=$(find_meko)
if [ -z "$MEKO" ]; then
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) P=linux-x64 ;; Linux-aarch64 | Linux-arm64) P=linux-arm64 ;; Darwin-arm64) P=darwin-arm64 ;;
    *) echo "Meko has no release for this computer. Use Linux, WSL or a Mac with Apple Silicon."; exit 1 ;;
  esac
  F=meko-$VERSION-$P.tar.gz
  URL=https://github.com/yugabyte/meko/releases/download/meko-v$VERSION
  T=$(mktemp -d)
  echo "Getting Meko $VERSION (about 150 MB, once)..."
  curl -fsSL --retry 3 -o "$T/$F" "$URL/$F"
  curl -fsSL --retry 3 -o "$T/SHA256SUMS" "$URL/SHA256SUMS"
  (cd "$T" && grep " .*$F\$" SHA256SUMS | (sha256sum -c - 2>/dev/null || shasum -a 256 -c -))
  mkdir -p "$HOME_DIR" && tar xzf "$T/$F" -C "$HOME_DIR" && rm -rf "$T"
  MEKO=$(find_meko)
fi
mkdir -p ~/.meko
grep -qs call_home ~/.meko/config.toml || printf '[call_home]\nenabled = false\n' >> ~/.meko/config.toml
"$MEKO" start >/dev/null
echo "Waiting for Meko..."
for _ in $(seq 1 90); do "$MEKO" status --verbose 2>&1 | grep -q 'Context engine: ready' && break; sleep 1; done
"$MEKO" status --verbose 2>&1 | grep -q 'Context engine: ready' || { echo "Meko did not become ready. See: $MEKO logs"; exit 1; }
MEKO_TOKEN=$("$MEKO" token); export MEKO_TOKEN
case "${1:-}" in
  test) exec node --test "app/test/*.test.ts" ;;
  "") exec node app/src/server.ts ;;
  *) exec node app/src/cli.ts "$@" ;;
esac
