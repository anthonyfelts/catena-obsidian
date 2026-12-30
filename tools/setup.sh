#!/usr/bin/env bash
# Set up Catena on a new computer: the importer's Python environment, then the Obsidian plugin.
# Safe to run again. Imports no books and touches no notes.
#
#   tools/setup.sh <path to your vault>     (needed the first time; saved in .catena-vault)
#
# The vault folder is created if its parent exists. Set PYTHON to choose the Python used for a new environment.
set -euo pipefail

fail() { echo "setup: $*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

case "${1:-}" in
  -h|--help) sed -n '2,7s/^# \{0,1\}//p' "$0"; exit 0 ;;
esac
[ $# -le 1 ] || fail "expected at most one argument, the path to your vault"

tools="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
plugin="$(dirname "$tools")"
saved="$plugin/.catena-vault"
vault="${1:-${CATENA_VAULT:-}}"
[ -n "$vault" ] || [ ! -f "$saved" ] || vault="$(cat "$saved")"

# Check everything first, so a missing requirement stops the script before it changes anything.
[ -n "$vault" ] || fail "which vault? Pass its path, for example: tools/setup.sh ~/catena/vault"
parent="$(cd "$(dirname "$vault")" 2>/dev/null && pwd -P)" || fail "no such folder: $(dirname "$vault")"
vault="$parent/$(basename "$vault")"

python_ok() { "$1" -c 'import sys; sys.exit(sys.version_info < (3, 12))' >/dev/null 2>&1; }
python=""
if [ -e "$tools/.venv" ]; then
  python_ok "$tools/.venv/bin/python" ||
    fail "$tools/.venv exists but has no working Python 3.12+. Remove that folder and run this again."
elif [ -n "${PYTHON:-}" ]; then
  python_ok "$PYTHON" || fail "PYTHON=$PYTHON is not a working Python 3.12+"
  python="$PYTHON"
else
  for p in python3.12 python3.13 python3.14 python3; do
    if python_ok "$p"; then python="$p"; break; fi
  done
  [ -n "$python" ] || fail "Python 3.12 or newer is needed (on a Mac: brew install python@3.12)"
fi

command -v node >/dev/null && command -v npm >/dev/null ||
  fail "Node.js with npm is needed: version 24.15 or newer (https://nodejs.org)"
# The versions the plugin's test tools (vitest, jsdom) support.
node -e '
  const [a, b, c] = process.versions.node.split(".").map(Number);
  process.exit(a >= 26 || (a === 24 && b >= 15) || (a === 22 && (b > 22 || (b === 22 && c >= 2))) ? 0 : 1);
' || fail "Node $(node -v) is not supported: use 22.22.2+, 24.15+ or 26+"

step "Importer: Python environment in $tools/.venv"
[ -z "$python" ] || "$python" -m venv "$tools/.venv"
"$tools/.venv/bin/python" -m pip install --quiet --disable-pip-version-check -r "$tools/requirements.txt"
(cd "$tools" && .venv/bin/python -m catena_tools --help >/dev/null)
echo "importer ready"

step "Plugin: install and build in $plugin"
cd "$plugin"
npm ci --no-audit --no-fund
npm run build

step "Plugin: link into $vault"
mkdir -p "$vault"
printf '%s\n' "$vault" > "$saved"
CATENA_VAULT="$vault" npm run link

cat <<EOF

Setup finished. Next:
  1. Put your books in $parent/library/ and import them, a Bible first (see $tools/README.md).
  2. In Obsidian, open $vault as a vault and enable "Catena" in Settings > Community plugins.
EOF
