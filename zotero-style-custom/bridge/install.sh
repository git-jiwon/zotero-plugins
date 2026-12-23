#!/bin/bash
# Install (or remove) the Zotelier AI bridge on macOS as a per-user LaunchAgent.
# On Windows the installer is bridge/install.ps1.
#
#   bridge/install.sh              install or update, start now and at every login
#   bridge/install.sh --uninstall  stop it and remove the agent, the copy and the token
#   bridge/install.sh --no-voices  skip the read-aloud voices (Supertonic 3, about 420 MB)
#   ... --install-claude --install-codex   also install Claude Code / the Codex CLI with npm when this Mac has none
#   ... --check                    install, start and stop nothing: say what is installed, signed in and answering
#   ... --login claude  (or codex) sign in to Claude Code or Codex in a Terminal window of its own (a browser page opens)
#
# The bridge listens on 127.0.0.1 only and answers with the claude / codex
# command-line tools you are already logged in to. Nothing needs sudo.
#
# Zotero runs this same file from Settings > Zotelier > Translate AI ("Install or update the AI bridge") with
# /bin/bash, in the background, adding --status-file (a JSON summary at the end) and --progress-file (one line per
# step) so the pane can follow it. Neither file holds anything secret: no token, no account name, nothing a tool
# printed. Written for the bash every Mac has (3.2): no associative arrays, and no array that can be empty.
set -euo pipefail

# The agent is a LaunchAgent (launchctl) and its settings are written with plutil: macOS only.
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'bridge/install.sh is for macOS, and there is no installer for Linux yet. On Windows, run: powershell -ExecutionPolicy Bypass -File bridge\install.ps1 (add -Uninstall to remove it).' >&2
  exit 1
fi

LABEL="dev.sungjaeyoon.stylecustom-bridge"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
SUPPORT="$HOME/Library/Application Support/StyleCustomBridge"
LOG="$HOME/Library/Logs/StyleCustomBridge.log"
DOMAIN="gui/$(id -u)"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SELF="$HERE/$(basename "${BASH_SOURCE[0]}")"

# ---- what to do ----
UNINSTALL=0 VOICES=1 CHECK=0 WANT_CLAUDE=0 WANT_CODEX=0
LOGIN="" SIGN_IN="" DONE_FILE="" STATUS_FILE="" PROGRESS_FILE=""
value() { if [[ $# -lt 2 || -z "${2:-}" ]]; then echo "$1 needs a value." >&2; exit 2; fi; }
while [[ $# -gt 0 ]]; do
  case "$1" in
    --uninstall) UNINSTALL=1 ;;
    --no-voices) VOICES=0 ;;
    --install-claude) WANT_CLAUDE=1 ;;
    --install-codex) WANT_CODEX=1 ;;
    --check) CHECK=1 ;;
    --login) value "$@"; LOGIN=$2; shift ;;
    --sign-in) value "$@"; SIGN_IN=$2; shift ;;
    --done-file) value "$@"; DONE_FILE=$2; shift ;;
    --status-file) value "$@"; STATUS_FILE=$2; shift ;;
    --progress-file) value "$@"; PROGRESS_FILE=$2; shift ;;
    *) echo "Unknown option: $1 (the options are listed at the top of this file)." >&2; exit 2 ;;
  esac
  shift
done

# ---- what Zotero reads back: a JSON summary at the end, and one line per step while this runs ----
S_MODE=install S_OK=false S_ERROR="" S_DETAIL="" S_NODE="" S_INSTALLED=false S_RUNNING=false S_PORT=0 S_VOICES=skipped
# One variable per tool and field, as bash 3.2 has no associative arrays: T_claude_found, T_codex_loggedIn, ...
tool_set() { printf -v "T_$1_$2" '%s' "$3"; }
tool_get() { local name="T_$1_$2"; printf '%s' "${!name}"; }
for tool in claude codex; do
  tool_set $tool found false; tool_set $tool installed false; tool_set $tool failed false; tool_set $tool loggedIn null
done
json_str() { printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"; }
save_status() {
  [[ -n "$STATUS_FILE" ]] || return 0
  local tools="" tool
  for tool in claude codex; do
    tools="$tools,\"$tool\":{\"found\":$(tool_get $tool found),\"installed\":$(tool_get $tool installed),\"failed\":$(tool_get $tool failed),\"loggedIn\":$(tool_get $tool loggedIn)}"
  done
  printf '{"v":1,"mode":%s,"ok":%s,"error":%s,"detail":%s,"node":%s,"installed":%s,"running":%s,"port":%s,"voices":%s%s}\n' \
    "$(json_str "$S_MODE")" "$S_OK" "$(json_str "$S_ERROR")" "$(json_str "$S_DETAIL")" "$(json_str "$S_NODE")" \
    "$S_INSTALLED" "$S_RUNNING" "$S_PORT" "$(json_str "$S_VOICES")" "$tools" 2>/dev/null > "$STATUS_FILE" || true
}
step() { [[ -z "$PROGRESS_FILE" ]] || printf '%s\n' "$1" 2>/dev/null >> "$PROGRESS_FILE" || true; }
stop_with() { S_ERROR=$1; S_DETAIL=${3:-}; save_status; echo "$2" >&2; exit 1; }
# What this script did not foresee leaves a summary too, with the line it stopped at, so the pane has more to say than
# an exit code. 143: Zotero ended it, and has said so.
LINE=0
trap 'LINE=$LINENO' ERR
trap 'END=$?; case "$END:$S_ERROR" in 0:*|143:*) ;; *:) S_ERROR=unexpected; S_DETAIL=$LINE; save_status ;; esac' EXIT

# ---- a tool run with nothing kept but its exit code, and a time limit ----
CHILD=""
# A process and everything it started: npm runs node, which runs more, and they would go on without it.
kill_tree() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null || true); do kill_tree "$child"; done
  kill -TERM "$1" 2>/dev/null || true
}
# Zotero ends a run that hangs with SIGTERM: whatever this script is running ends with it.
trap '[[ -z "$CHILD" ]] || kill_tree "$CHILD"; exit 143' TERM
# Its input is closed, so a question ends it instead of waiting. What it printed is dropped, or added to the file
# named second when a record helps (npm's own messages). 124: it did not finish in time and was ended.
run_quiet() {
  local limit=$1 keep=$2 pid n=0 code=0
  shift 2
  if [[ -n "$keep" ]]; then "$@" </dev/null >>"$keep" 2>&1 & else "$@" </dev/null >/dev/null 2>&1 & fi
  pid=$!; CHILD=$pid
  while kill -0 "$pid" 2>/dev/null; do
    if (( n >= limit * 5 )); then kill_tree "$pid"; wait "$pid" 2>/dev/null || true; CHILD=""; return 124; fi
    sleep 0.2; n=$((n + 1))
  done
  wait "$pid" || code=$?
  CHILD=""
  return "$code"
}

# ---- node: Zotero started from the Dock hands on the PATH it was given (/usr/bin:/bin:...), which has no Node,
#      so the places Node is commonly installed are looked in as well ----
# One per line: the one on PATH, the usual folders, and each version manager's own, newest first.
node_places() {
  local candidate version
  command -v node 2>/dev/null || true
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node /opt/local/bin/node "$HOME/.volta/bin/node" "$HOME/n/bin/node" \
                   /opt/homebrew/opt/node@*/bin/node /usr/local/opt/node@*/bin/node; do printf '%s\n' "$candidate"; done
  for candidate in "$HOME"/.nvm/versions/node/v*/bin/node "$HOME"/.local/share/fnm/node-versions/v*/installation/bin/node \
                   "$HOME/Library/Application Support/fnm/node-versions"/v*/installation/bin/node "$HOME"/.asdf/installs/nodejs/*/bin/node \
                   "$HOME"/.local/share/mise/installs/node/*/bin/node "$HOME"/.nodenv/versions/*/bin/node; do
    [[ -x "$candidate" ]] || continue
    version=${candidate%/bin/node}; version=${version%/installation}; version=${version##*/}; version=${version#v}
    printf '%s %s\n' "${version%%.*}" "$candidate"
  done | sort -rn | cut -d ' ' -f 2-
}
# "MAJOR PATH" of the first that is 18 or newer: an old Node left in one folder does not hide the new one in
# another. With none, of the newest there is, so that what is said names its version; "0 " when there is no Node.
find_node() {
  local places candidate version major best="" best_major=0
  if [[ -n "${NODE:-}" ]]; then printf '99 %s' "$NODE"; return 0; fi
  places="$(node_places)" || places=""
  while IFS= read -r candidate; do
    [[ -n "$candidate" && -x "$candidate" ]] || continue
    version="$("$candidate" --version 2>/dev/null </dev/null | tr -d '[:space:]')" || version=""
    major=${version#v}; major=${major%%.*}; [[ "$major" =~ ^[0-9]+$ ]] || major=0
    if (( major >= 18 )); then printf '%s %s' "$major" "$candidate"; return 0; fi
    if [[ -z "$best" ]] || (( major > best_major )); then best=$candidate; best_major=$major; fi
  done <<EOF
$places
EOF
  printf '%s %s' "$best_major" "$best"
}
# The PATH the person's own Terminal has, for what none of the usual folders hold: asked of their login shell, once
# at most, for it runs their startup files. What else those print is dropped. In a Terminal it is the PATH this has.
FIRST_PATH="${PATH:-/usr/bin:/bin:/usr/sbin:/sbin}"
SHELL_PATH="" SHELL_ASKED=0
ask_shell() {
  local file
  [[ "$SHELL_ASKED" == 0 ]] || return 0
  SHELL_ASKED=1
  if [[ -t 0 || -t 1 || -t 2 ]]; then SHELL_PATH=$FIRST_PATH; return 0; fi
  file="$(mktemp "${TMPDIR:-/tmp}/style-custom-path.XXXXXX" 2>/dev/null)" || return 0
  run_quiet 10 "$file" "${SHELL:-/bin/zsh}" -lic 'printf "\n__STYLE_CUSTOM_PATH__%s\n" "$PATH"' || true
  SHELL_PATH="$(LC_ALL=C sed -n 's/^__STYLE_CUSTOM_PATH__//p' "$file" 2>/dev/null | tail -n 1)" || SHELL_PATH=""
  rm -f "$file"
}
NODE_FOUND="$(find_node)"
if (( ${NODE_FOUND%% *} < 18 )) && [[ "$UNINSTALL" == 0 ]]; then
  ask_shell
  if [[ -n "$SHELL_PATH" ]]; then NODE_FOUND="$(PATH="$SHELL_PATH:$FIRST_PATH"; find_node)"; fi
fi
NODE="${NODE_FOUND#* }"
NODE_DIR=""
[[ -z "$NODE" ]] || NODE_DIR="$(dirname "$NODE")"
# The agent's PATH: where the tools' own installers put them, then the system's. NPM_BIN, npm's global bin folder, and
# TOOL_DIRS, a folder only the person's shell knew, are added when they are known.
NPM_BIN="" TOOL_DIRS=""
set_path() {
  PATH_VALUE="$HOME/bin:$HOME/.local/bin:${NODE_DIR:+$NODE_DIR:}${NPM_BIN:+$NPM_BIN:}$TOOL_DIRS$HOME/.claude/local:$HOME/.bun/bin:$HOME/.volta/bin:$HOME/Library/pnpm:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  # npm, and the claude / codex scripts npm made (#!/usr/bin/env node), find this node first.
  export PATH="$PATH_VALUE:$FIRST_PATH"
}
set_path
NPM=""
if [[ -n "$NODE" && "$UNINSTALL" == 0 ]]; then
  NPM="$NODE_DIR/npm"; [[ -x "$NPM" ]] || NPM="$(command -v npm 2>/dev/null || true)"
  if [[ -n "$NPM" ]]; then
    NPM_PREFIX="$("$NPM" prefix -g 2>/dev/null </dev/null | tail -n 1)" || NPM_PREFIX=""
    if [[ "$NPM_PREFIX" == /* && "$NPM_PREFIX" != *:* && "$NPM_PREFIX/bin" != "$NODE_DIR" ]]; then NPM_BIN="$NPM_PREFIX/bin"; set_path; fi
  fi
fi

# ---- finding claude / codex on the agent's PATH, where ai-bridge.mjs looks: "found here" means "found by the bridge" ----
tool_name() { case "$1" in claude) printf 'Claude Code' ;; codex) printf 'Codex (ChatGPT)' ;; esac; }
package_of() { case "$1" in claude) printf '@anthropic-ai/claude-code' ;; codex) printf '@openai/codex' ;; esac; }
find_tool() { PATH="$PATH_VALUE" command -v "$1" 2>/dev/null; }
# One that is in none of those folders may be in one the person's shell adds: its folder joins the agent's PATH.
if [[ "$UNINSTALL" == 0 ]]; then
  for tool in claude codex; do
    if find_tool $tool >/dev/null; then continue; fi
    ask_shell
    [[ -n "$SHELL_PATH" ]] || break
    if TOOL="$(PATH="$SHELL_PATH" command -v $tool 2>/dev/null)" && [[ "$TOOL" == /* ]]; then
      TOOL_DIR="$(dirname "$TOOL")"
      if [[ "$TOOL_DIR" != *:* ]]; then TOOL_DIRS="$TOOL_DIRS$TOOL_DIR:"; set_path; fi
    fi
  done
fi
# Signed in or not, from the tool's own status command: claude auth status / codex login status exit 0 when signed
# in and 1 when not. Anything else (an older version without the command, no answer) stays unknown.
read_tools() {
  local tool path code
  for tool in claude codex; do
    tool_set $tool found false; tool_set $tool loggedIn null
    path="$(find_tool $tool)" || continue
    tool_set $tool found true
    code=0
    if [[ $tool == claude ]]; then run_quiet 45 "" "$path" auth status || code=$?
    else run_quiet 45 "" "$path" login status || code=$?; fi
    case $code in 0) tool_set $tool loggedIn true ;; 1) tool_set $tool loggedIn false ;; esac
  done
}
# The port from bridge.json (the token beside it is not read into anything), then /health.
test_bridge() {
  local port=""
  [[ -f "$SUPPORT/bridge.json" ]] || return 1
  port="$(sed -n 's/.*"port"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$SUPPORT/bridge.json" 2>/dev/null | head -n 1)" || true
  [[ -n "$port" ]] || return 1
  S_PORT=$port
  # -q and --noproxy: a proxy in the person's curl settings is not asked for an address on this Mac.
  curl -q -fsS --noproxy '*' --max-time 2 -o /dev/null "http://127.0.0.1:$port/health" 2>/dev/null
}
unload() {
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || launchctl bootout "$DOMAIN" "$PLIST" 2>/dev/null || true
  # bootout returns before the service is gone; bootstrapping too early fails with error 5.
  for _ in $(seq 1 50); do
    launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || return 0
    sleep 0.2
  done
}

# ---- signing in, in the Terminal window --login opens: the tool's own command, the person and a browser ----
if [[ -n "$SIGN_IN" ]]; then
  case "$SIGN_IN" in claude|codex) ;; *) echo "Unknown tool '$SIGN_IN': use claude or codex." >&2; exit 2 ;; esac
  NAME="$(tool_name "$SIGN_IN")"
  CODE=1
  # The window has started: --login stops waiting for one that never does.
  [[ -z "$DONE_FILE" ]] || : 2>/dev/null > "$DONE_FILE.started" || true
  # However this ends (done, Control-C, the window closed), its exit code goes to the file --login waits for.
  answer() { [[ -z "$DONE_FILE" ]] || printf '%s\n' "$CODE" 2>/dev/null > "$DONE_FILE" || true; }
  trap answer EXIT
  trap 'CODE=129; exit 129' HUP
  trap 'CODE=130; exit 130' INT TERM
  printf '\033]0;Sign in to %s\007' "$NAME"
  if ! TOOL="$(find_tool "$SIGN_IN")"; then
    echo "$NAME was not found on this Mac. Install it first: in Zotero, Settings > Zotelier > Translate AI > Install or update the AI bridge."
    exit 1
  fi
  if [[ -z "$NODE" ]] && LC_ALL=C head -n 1 "$TOOL" 2>/dev/null | LC_ALL=C grep -q '^#!.*node'; then
    echo "$NAME was installed with npm and needs Node.js, which was not found. Install Node.js 18 or newer (https://nodejs.org), then press the button in Zotero again."
    exit 1
  fi
  echo "Signing in to $NAME. A browser page opens: sign in there, then come back to this window."
  echo
  if [[ "$SIGN_IN" == claude ]]; then "$TOOL" auth login && CODE=0 || CODE=$?
  else "$TOOL" login && CODE=0 || CODE=$?; fi
  echo
  if [[ "$CODE" == 0 ]]; then echo "Signed in to $NAME. Zotero checks again by itself; this window can be closed."
  else echo "Sign-in did not finish (exit code $CODE). Close this window and press the button in Zotero again."; fi
  exit "$CODE"
fi

# ---- signing in from Zotero: a Terminal window of its own runs --sign-in, and this run waits for its answer, whose
#      exit code it ends with. Its own: 120, Terminal could not be opened; 121, the window never started. ----
if [[ -n "$LOGIN" ]]; then
  case "$LOGIN" in claude|codex) ;; *) echo "Unknown tool '$LOGIN': use claude or codex." >&2; exit 2 ;; esac
  ANSWER="$HERE/sign-in-$LOGIN.done"
  WINDOW="$HERE/sign-in-$LOGIN.command"
  rm -f "$ANSWER" "$ANSWER.started"
  printf '#!/bin/bash\nexec /bin/bash %q --sign-in %q --done-file %q\n' "$SELF" "$LOGIN" "$ANSWER" > "$WINDOW"
  chmod 700 "$WINDOW"
  if ! open -a Terminal "$WINDOW"; then echo "Terminal could not be opened." >&2; exit 120; fi
  # Twenty minutes, as long as Zotero waits; after that the window is the person's, and nobody waits for it. A window
  # that has not started within a minute (Terminal did not run it) is not waited for at all.
  for (( i = 0; i < 1200; i++ )); do
    if [[ -s "$ANSWER" ]]; then CODE="$(head -n 1 "$ANSWER" | tr -cd '0-9')"; exit "${CODE:-1}"; fi
    if (( i >= 60 )) && [[ ! -e "$ANSWER.started" ]]; then echo "The Terminal window did not start." >&2; exit 121; fi
    sleep 1
  done
  exit 1
fi

if [[ "$UNINSTALL" == 1 ]]; then
  S_MODE=uninstall
  step remove
  unload
  rm -f "$PLIST"
  rm -rf "$SUPPORT"
  S_OK=true; save_status; step done
  echo "Removed the Zotelier AI bridge ($LABEL)."
  echo "The log is kept at $LOG; delete it if you like."
  exit 0
fi

# ---- node's version, and at least one of claude / codex ----
if [[ -n "$NODE" ]]; then S_NODE="$("$NODE" --version 2>/dev/null | head -n 1 | tr -d '[:space:]')" || S_NODE=""; fi

# ---- checking: nothing is installed, started or stopped ----
if [[ "$CHECK" == 1 ]]; then
  S_MODE=check
  step check
  read_tools
  if [[ -f "$SUPPORT/ai-bridge.mjs" ]]; then S_INSTALLED=true; fi
  if test_bridge; then S_RUNNING=true; fi
  if [[ -s "$SUPPORT/tts/assets/onnx/vocoder.onnx" ]]; then S_VOICES=installed; fi
  S_OK=true; save_status; step done
  echo "AI bridge installed: $S_INSTALLED, answering: $S_RUNNING. claude found: $T_claude_found, signed in: $T_claude_loggedIn. codex found: $T_codex_found, signed in: $T_codex_loggedIn."
  exit 0
fi

step check
[[ -n "$NODE" ]] || stop_with node_missing "node was not found. Install Node 18 or newer first (https://nodejs.org)."
MAJOR="${S_NODE#v}"; MAJOR="${MAJOR%%.*}"
if [[ "$MAJOR" =~ ^[0-9]+$ ]] && (( MAJOR < 18 )); then
  stop_with node_old "Node $S_NODE is too old. Install Node 18 or newer first (https://nodejs.org)." "$S_NODE"
fi

# ---- Claude Code / the Codex CLI, with npm, only when asked and only when missing ----
wanted() { case "$1" in claude) [[ "$WANT_CLAUDE" == 1 ]] ;; codex) [[ "$WANT_CODEX" == 1 ]] ;; *) return 1 ;; esac; }
# npm's global folder when it is this user's (Homebrew, nvm, Volta); else ~/.local, whose bin folder the agent's PATH
# and the bridge both look in. The Node installer from nodejs.org leaves /usr/local to root, and nothing here uses sudo.
global_is_mine() {
  local prefix
  prefix="$("$NPM" prefix -g 2>/dev/null </dev/null)" || return 1
  [[ -n "$prefix" ]] || return 1
  if [[ -d "$prefix/lib/node_modules" ]]; then [[ -w "$prefix/lib/node_modules" ]]; else [[ -w "$prefix" ]]; fi
}
for tool in claude codex; do
  wanted $tool || continue
  if find_tool $tool >/dev/null; then continue; fi
  [[ -n "$NPM" ]] || stop_with npm_missing "npm was not found, so $(tool_name $tool) could not be installed. Install Node.js again (https://nodejs.org)." "$tool"
  step "install $tool"
  RECORD="${TMPDIR:-/tmp}"; RECORD="${RECORD%/}/style-custom-npm-$tool.log"
  rm -f "$RECORD"
  CODE=0
  if global_is_mine; then run_quiet 900 "$RECORD" "$NPM" install -g "$(package_of $tool)" --no-audit --no-fund || CODE=$?
  else mkdir -p "$HOME/.local"; run_quiet 900 "$RECORD" "$NPM" install -g --prefix "$HOME/.local" "$(package_of $tool)" --no-audit --no-fund || CODE=$?; fi
  if find_tool $tool >/dev/null; then tool_set $tool installed true
  else
    tool_set $tool failed true
    S_DETAIL="${S_DETAIL:+$S_DETAIL }$RECORD"
    echo "npm could not install $(package_of $tool) (exit code $CODE); see $RECORD" >&2
  fi
done

FOUND=""
for tool in claude codex; do
  if TOOL="$(find_tool $tool)"; then FOUND="$FOUND $tool ($TOOL)"; tool_set $tool found true; fi
done
if [[ -z "$FOUND" ]]; then
  # S_DETAIL: npm's records, when it was asked and failed; the pane says so instead of "choose a tool".
  stop_with no_tool "Neither claude nor codex was found on $PATH_VALUE. Install Claude Code (https://claude.com/claude-code) or the Codex CLI (npm i -g @openai/codex), log in once, and run this again." "$S_DETAIL"
fi

mkdir -p "$SUPPORT" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
chmod 700 "$SUPPORT"

# ---- read-aloud voices: Supertonic 3 (Supertone) with onnxruntime-node, in $SUPPORT/tts. They come first, while the
#      bridge that runs now keeps answering. The model is pinned to one revision, and only what is missing is fetched. ----
TTS="$SUPPORT/tts"
if [[ "$VOICES" == 1 ]]; then
  S_VOICES=installed
  REV=aafc6e32416a594460b32413efc49d7fe4ce6d46
  BASE="https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/$REV"
  mkdir -p "$TTS/assets/onnx" "$TTS/assets/voice_styles"
  # Kokoro's package only where someone has put its model: without the model it is a download for nothing.
  KOKORO=""
  [[ ! -d "$TTS/models/onnx-community/Kokoro-82M-v1.0-ONNX/onnx" ]] || KOKORO=',"kokoro-js":"1.2.1"'
  printf '%s\n' '{"name":"style-custom-voices","private":true,"type":"module","dependencies":{"onnxruntime-node":"1.30.0"'"$KOKORO"'}}' > "$TTS/package.json"
  if [[ ! -d "$TTS/node_modules/onnxruntime-node" || ( -n "$KOKORO" && ! -d "$TTS/node_modules/kokoro-js" ) ]]; then
    step "voices 0"
    if [[ -n "$NPM" ]]; then
      RECORD="${TMPDIR:-/tmp}"; RECORD="${RECORD%/}/style-custom-npm-voices.log"
      rm -f "$RECORD"
      CODE=0
      run_quiet 1800 "$RECORD" "$NPM" install --prefix "$TTS" --omit=dev --no-audit --no-fund || CODE=$?
      if [[ "$CODE" != 0 ]]; then S_VOICES=failed; echo "npm install failed (exit code $CODE; see $RECORD); read-aloud keeps the system voices." >&2; fi
    else
      S_VOICES=failed; echo "npm was not found; read-aloud keeps the system voices." >&2
    fi
  fi
  N=0
  for f in onnx/duration_predictor.onnx onnx/text_encoder.onnx onnx/vector_estimator.onnx onnx/vocoder.onnx onnx/tts.json onnx/unicode_indexer.json \
           voice_styles/F1.json voice_styles/F2.json voice_styles/F3.json voice_styles/F4.json voice_styles/F5.json \
           voice_styles/M1.json voice_styles/M2.json voice_styles/M3.json voice_styles/M4.json voice_styles/M5.json; do
    N=$((N + 1))
    [[ ! -s "$TTS/assets/$f" ]] || continue
    step "voices $N/16"
    echo "Downloading voices: $f"
    CODE=0
    run_quiet 900 "" curl -fsSL --retry 3 -o "$TTS/assets/$f.part" "$BASE/$f" || CODE=$?
    if [[ "$CODE" == 0 ]]; then mv -f "$TTS/assets/$f.part" "$TTS/assets/$f"
    else rm -f "$TTS/assets/$f.part"; S_VOICES=failed; echo "Could not download $f; read-aloud keeps the system voices." >&2; break; fi
  done
fi

# ---- a copy, so moving or deleting this checkout does not break the agent ----
step copy
install -m 600 "$HERE/ai-bridge.mjs" "$SUPPORT/ai-bridge.mjs"
if [[ "$VOICES" == 1 ]]; then
  install -m 644 "$HERE/tts/speech.mjs" "$HERE/tts/book.mjs" "$HERE/tts/supertonic.mjs" "$HERE/tts/kokoro.mjs" \
                 "$HERE/tts/supertonic-helper.mjs" "$HERE/tts/LICENSE-supertonic" "$TTS/"
fi
touch "$LOG"; chmod 600 "$LOG"
S_INSTALLED=true

# ---- the agent: started now and at every login, and again whenever it stops ----
step start
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
# What someone has added to the agent's environment (README.md says where: a port, a proxy, CODEX_HOME) is kept: every
# key but the two written here. PlistBuddy is part of every macOS.
BUDDY="${PLIST_BUDDY:-/usr/libexec/PlistBuddy}"
EXTRA="" KEYS=" PATH HOME "
add_env() {
  case "$KEYS" in *" $1 "*) return 0 ;; esac
  KEYS="$KEYS$1 "
  EXTRA="$EXTRA
    <key>$(xml "$1")</key><string>$(xml "$2")</string>"
}
if [[ -f "$PLIST" ]]; then
  ADDED="$("$BUDDY" -c 'Print :EnvironmentVariables' "$PLIST" 2>/dev/null | LC_ALL=C sed -n 's/^    \([A-Za-z_][A-Za-z0-9_]*\) = .*$/\1/p')" || ADDED=""
  for KEY in $ADDED; do
    if KEPT="$("$BUDDY" -c "Print :EnvironmentVariables:$KEY" "$PLIST" 2>/dev/null)"; then add_env "$KEY" "$KEPT"; fi
  done
fi
# Run by hand in a Terminal that keeps either tool's folder somewhere else: the agent has to look there too.
for KEY in CODEX_HOME CLAUDE_CONFIG_DIR NODE_EXTRA_CA_CERTS; do
  if [[ -n "${!KEY:-}" ]]; then add_env "$KEY" "${!KEY}"; fi
done
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$NODE")</string>
    <string>$(xml "$SUPPORT/ai-bridge.mjs")</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(xml "$PATH_VALUE")</string>
    <key>HOME</key><string>$(xml "$HOME")</string>$EXTRA
  </dict>
  <key>WorkingDirectory</key><string>$(xml "$SUPPORT")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict>
</plist>
EOF
chmod 644 "$PLIST"
plutil -lint "$PLIST" >/dev/null

unload
# One turned off by hand (launchctl disable) would refuse to start, and the person has just asked for it.
launchctl enable "$DOMAIN/$LABEL" 2>/dev/null || true
# A service just booted out can still be on its way out: one more try a second later, then what to look at.
CODE=0
launchctl bootstrap "$DOMAIN" "$PLIST" || { CODE=0; sleep 1; launchctl bootstrap "$DOMAIN" "$PLIST" || CODE=$?; }
if [[ "$CODE" != 0 ]]; then
  stop_with agent_blocked "macOS did not start the bridge (launchctl: $CODE). Look at System Settings > General > Login Items & Extensions, where the bridge has to be allowed in the background, and run this again." "$CODE"
fi

# Wait for the first start to write the token and answer /health.
for (( i = 0; i < 75; i++ )); do
  if test_bridge; then
    S_RUNNING=true
    step login
    read_tools
    S_OK=true; save_status; step done
    echo "Zotelier AI bridge is running on 127.0.0.1:$S_PORT with:$FOUND"
    [[ "$VOICES" != 1 || ! -s "$TTS/assets/onnx/vocoder.onnx" ]] || echo "Read-aloud voices: Supertonic 3 (local)."
    echo "Zotero finds it by itself while 'AI 서버 주소' is left empty."
    echo "Remove it with: $SELF --uninstall"
    exit 0
  fi
  sleep 0.2
done
stop_with bridge_silent "The agent was loaded but did not answer yet; see $LOG" "$LOG"
