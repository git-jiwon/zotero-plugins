# Zotelier AI bridge

A small local server that lets Zotelier's AI features (summaries, chat about a paper, translation, tags, reading papers together) answer with the **Claude and ChatGPT accounts you are already logged in to on this computer**, without an API key.

- **Claude first.** Each request runs `claude -p` (Claude Code) with your Claude account and streams the answer back as it is written.
- **ChatGPT when Claude cannot.** If Claude is not logged in, has hit its usage limit, or fails before writing anything, the same request goes to `codex exec` (Codex CLI) with your ChatGPT account. Codex does not stream, so its answer arrives in one piece, typically after 15–25 seconds.
- Your accounts' own **usage limits apply**. A summary or a chat turn counts against your Claude plan the same way a Claude Code message does.

## Install, update, remove

On macOS:

```sh
bridge/install.sh              # install or update; starts now and at every login
bridge/install.sh --uninstall  # stop it and remove the agent, its copy and its token
```

The script copies `ai-bridge.mjs` to `~/Library/Application Support/StyleCustomBridge/`, writes the LaunchAgent `~/Library/LaunchAgents/dev.sungjaeyoon.stylecustom-bridge.plist` (RunAtLoad, KeepAlive) and loads it with `launchctl bootstrap gui/$UID`. No sudo. Run it again after changing `ai-bridge.mjs`. On Windows the installer is `install.ps1`; see *Windows* below.

The script takes the first Node.js of version 18 or newer it finds: on the `PATH`, in Homebrew's and MacPorts' folders, then in those of nvm, fnm, asdf, mise, nodenv, n and Volta (an older Node in one folder does not hide a newer one in another). What none of those hold it looks for on the `PATH` of your own login shell, asked once and given ten seconds. What you added to the agent's `EnvironmentVariables` stays through an update: only `PATH` and `HOME` are written anew. When macOS refuses the agent, the script says so and names the place to allow it: *System Settings → General → Login Items & Extensions*.

In Zotero, leave **Settings → Translate·AI → AI server address** empty: the plugin finds the bridge by itself and the panel names the account that answered (*Claude account (this computer)* or *ChatGPT account (this computer)*). An address entered there always takes precedence over the bridge. Which model answers and how hard it thinks are chosen in **Settings → Translate·AI → Local AI model / Reasoning level** (see *Model, reasoning level and pictures* below). With both on *Auto*, the **model name** box decides as before: empty (Claude, Sonnet), or `opus`, `haiku`, `fable` or `chatgpt`.

### Windows

From Zotero: **Settings → Zotelier → Translate·AI → Install or update the AI bridge**. The plugin carries this folder in its XPI, copies it to a new folder under `%TEMP%` for each run and starts `install.ps1` there with Windows PowerShell, hidden and with `-ExecutionPolicy Bypass` for that one process. *AI tools to install alongside* adds `-InstallClaude` / `-InstallCodex`, *Also download the read-aloud voices* leaves out `-NoVoices`, and the sign-in buttons run `-Login claude` / `-Login codex` in a visible window. The first press of *Install* or *Remove* only says what will happen; the second, within a minute, runs it.

```powershell
powershell -ExecutionPolicy Bypass -File bridge\install.ps1              # install or update; starts now and at every sign-in
powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -Uninstall   # stop it and remove the copy, its token and the startup entry
powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -NoVoices    # skip the read-aloud voices
powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -InstallClaude -InstallCodex   # also install Claude Code / the Codex CLI with npm when missing
powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -Check       # install, start and stop nothing: what is installed, signed in and answering
powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -Login codex # sign in to Codex (or claude) in this window
```

`-InstallClaude` and `-InstallCodex` run `npm install -g @anthropic-ai/claude-code` / `@openai/codex` through the `npm.cmd` beside the node that runs the bridge, only for a tool that is not found, with no window and its input closed; what npm printed goes to `%TEMP%\style-custom-npm-<tool>.log`. A tool npm could not install does not stop the rest; when none could be installed, the summary keeps those records and the pane says npm failed. An npm run, and the voices' `npm install`, that outlasts its limit (15 and 30 minutes) is ended with everything it started (`taskkill /T`), and so is the whole installer when Zotero stops waiting for it. Sign-in state comes from the tools' own `claude auth status` and `codex login status` (exit code 0 or 1), never from their files. `-StatusFile <path>` writes a JSON summary at the end (`ok`, an error code such as `node_missing`, `no_tool`, `bridge_silent` or `unexpected` with the line the script stopped at, the node version, whether the bridge answers and on which port, and for each tool `found`, `installed`, `failed` and `loggedIn`), and `-ProgressFile <path>` gets one line per step (`check`, `install codex`, `voices 3/16`, `copy`, `start`, `login`, `done`). Neither holds a token, an account name or anything a tool printed.

The script also looks along the `PATH` Windows holds now, so Node.js, `claude` or `codex` installed since Zotero started is found without starting Zotero again. Every mode puts the folder of the node it finds first on `PATH`, so the `claude.cmd` / `codex.cmd` shims npm made find node in the sign-in window and in `-Check` too, even when Node.js was installed after Zotero started. The voices are fetched while the bridge that runs keeps answering; it is stopped only for the seconds of the copy. `run-bridge.ps1` is written as UTF-8 with a BOM, so a user folder with Hangul (or any other non-ASCII letter) in its name reaches Windows PowerShell 5.1 intact.

On Windows (and Linux) the bridge lives in `%USERPROFILE%\.style-custom-bridge` (`ai-bridge.mjs`, `bridge.json`, `bridge.log`), and the plugin looks for `bridge.json` there. It is started by a shortcut in the Startup folder that runs a small hidden PowerShell loop (`run-bridge.ps1`), which starts the bridge again ten seconds after it stops. No administrator rights.

`claude` and `codex` are looked for as `.exe`, `.cmd` or `.bat` on the `PATH` and in `~\.local\bin`, `%APPDATA%\npm` and the other usual install folders; `CLAUDE_BIN` / `CODEX_BIN` name them outright. On both systems the running bridge looks again for one that is missing, at most every fifteen seconds, and for one whose file has gone, so a tool installed or moved later needs no restart. An npm shim (`codex.cmd`) is not run through `cmd.exe`: the script it starts is read out of it and run with node directly, so the arguments below arrive untouched. A baked audiobook needs `ffmpeg` in place of `afconvert`: on the `PATH`, in one of the same folders, or where `FFMPEG_BIN` says.

## What it does, exactly

| | |
|---|---|
| Address | `127.0.0.1` only (never the network), port 47823 at first. The bridge takes the next free port when that one is in use (another program, or another person's bridge on the same computer) or kept by Windows (Hyper-V and WSL reserve blocks of ports), and `bridge.json` says which; the plugin reads it there. Change the port with `"port"` in `bridge.json` or `STYLE_CUSTOM_BRIDGE_PORT`; a port named by the variable is kept to, and the bridge does not start while something else has it. |
| API | OpenAI-compatible `POST /v1/chat/completions` (`messages`, `model`, `stream`, `reasoning_effort`; other fields ignored) and `GET /v1/models` (the names it answers to, with the ChatGPT models Codex lists, see below). `GET /health` answers `{ok, version, providers, id}` without a token; `id` is a hash that says which install answered and tells nothing of its token. |
| Voices | `GET /v1/audio/voices`, `POST /v1/audio/speech` (one sentence → WAV), and the baking endpoints below. Kokoro's package is installed only where someone has put its model. |
| Token | Random, made on first start, kept in `bridge.json` in the bridge's folder as `{port, token, version, providers}` (written once the bridge listens, so its port is the one that answers; while another program is reading the file, which Windows then lets nobody replace, the bridge answers and tries again): `~/Library/Application Support/StyleCustomBridge/` on macOS (mode 600), `%USERPROFILE%\.style-custom-bridge\` on Windows (the user folder's own permissions). Every request except `/health` needs `Authorization: Bearer <token>`. |
| Browsers | A request carrying a web `Origin` (http/https/file) is refused, CORS preflights are refused, and the `Host` must be `127.0.0.1` or `localhost` (DNS rebinding). |
| Load | At most two CLI processes at once; up to 16 more wait in line. A process is killed when the client disconnects or after 300 s without output. |
| Response header | `x-bridge-provider: claude` or `codex`, so the plugin can say which account answered, and `x-bridge-version`. |
| Log | `~/Library/Logs/StyleCustomBridge.log` on macOS, `%USERPROFILE%\.style-custom-bridge\bridge.log` on Windows: one line per request with time, provider, durations, status and character counts. **Prompts and answers are never written to the log.** The system prompt (Claude) and Codex's answer pass through a temporary file (mode 600) in the system temp folder that is deleted when the request ends. |

The two command lines (the prompt goes on stdin, never on the command line):

```sh
claude -p --model sonnet --output-format stream-json --include-partial-messages --verbose \
  --tools "" --setting-sources "" --settings '{"autoMemoryEnabled":false}' \
  --strict-mcp-config --mcp-config '{"mcpServers":{}}' --disable-slash-commands \
  --no-session-persistence --permission-mode dontAsk --permission-prompts none \
  --system-prompt-file <tmp file, mode 600, removed after>

codex exec --skip-git-repo-check --ignore-user-config --ignore-rules --ephemeral \
  -s read-only --color never --disable shell_tool --disable unified_exec ... \
  -c skills.include_instructions=false -c skills.bundled.enabled=false \
  -c web_search="disabled" -o <tmp file> -
```

`--model` and Codex's `-m` follow the request's `model`; `--effort <level>` is added for Claude and `-c model_reasoning_effort="<level>"` for Codex when the request names a level; with pictures Claude also gets `--input-format stream-json` and Codex one `-i <file>` each (see the next section).

Both run in an empty folder with no tools, no MCP servers, no hooks, no plugins or skills, no CLAUDE.md / AGENTS.md / memory, and no saved session, so a paper's text cannot make them read or change anything on this computer, and your own coding instructions do not leak into the answers. Nothing leaves the machine except through these two CLIs, to the services you are logged in to.

Settings by environment variable (on macOS put them in the plist's `EnvironmentVariables`; on Windows set them for your user with `setx NAME value`, then run `install.ps1` again from a new PowerShell window so the bridge starts with them; an update keeps them on both): `STYLE_CUSTOM_BRIDGE_PORT`, `CLAUDE_BIN`, `CODEX_BIN`, `STYLE_CUSTOM_BRIDGE_CLAUDE_EFFORT` (`low|medium|high|xhigh|max`; default: not passed, Claude Code's own) and `STYLE_CUSTOM_BRIDGE_CODEX_EFFORT` (`minimal|low|medium|high|xhigh`; default: not passed, Codex's own level for the model). Both are what a request that names no level gets. `CODEX_HOME` is where Codex keeps its model list (default `~/.codex`), as for Codex itself.

## Model, reasoning level and pictures

| Request field | What the bridge does with it |
|---|---|
| `model` | `sonnet`, `opus`, `haiku`, `fable` or a full `claude-…` id → `claude --model <it>`. `chatgpt` or `codex` → Codex with the account's default model; a name starting with `gpt` or `o<digit>` → `codex exec -m <name>`. Any other name that Codex's own model list carries (below) goes to `codex exec -m <name>` too. Empty, `claude` or anything else → Claude Sonnet. A request that names a Codex model is not retried with Claude, and Claude is still followed by Codex when it cannot answer. |
| `reasoning_effort` (or `effort`) | `low`, `medium`, `high`, `xhigh` or `max` (and `minimal`). Claude Code is given `--effort <level>` (`minimal` → `low`), Codex `-c model_reasoning_effort="<level>"`: the level when Codex's list says the model takes it, else the nearest one it takes below; for the account's default model (which the list does not name), or without the list, `max` goes as `xhigh`. When Codex refuses the level (one of its `ERROR:` lines names `reasoning.effort` or the level in quotes), the request is asked once more one level lower, at most twice (`max` → `xhigh` → `high`). Codex prints its settings and the whole question to stderr before anything goes wrong, so only the `ERROR:` lines after the question are read, for this and for telling a usage limit or a sign-in failure from other failures: a word in the paper (`'max'`, "rate limit") never counts, however long the paper. Left out or unknown: nothing is passed to either, so Claude Code and Codex each run the model at the level they set for it (Codex's `default_reasoning_level`, below). The two environment variables above set a level for such requests. A Claude Code from before `--effort` existed is run once more without it. |
| image parts | The last user message may carry up to 4 pictures as OpenAI content parts, `{"type": "image_url", "image_url": {"url": "data:image/png;base64,…"}}`: PNG, JPEG, WebP or GIF, each at most 8 MB of base64, the whole request at most 12 MB. Only `data:` URLs are taken; the bridge never fetches an address for anyone. Claude receives them on stdin as one stream-json user message, Codex as temporary files (mode 600, removed when the request ends). A request with a picture that cannot be passed on is refused with 400, not answered by a model that never saw it. |

**Codex's model list.** Besides Claude's aliases and `chatgpt`, `GET /v1/models` names each model that Codex's own cache lists for the signed-in ChatGPT account, in Codex's order: `{"id": "<model>", "object": "model", "owned_by": "chatgpt-account", "name": "<name Codex shows>", "reasoning_efforts": ["low", …]}`, and `"default_reasoning_effort": "<level>"` when the cache gives the model one (its `default_reasoning_level`): the level the model thinks at when a request names none, which the plugin shows as *Automatic (this model's default: …)*. The cache is `models_cache.json` in `CODEX_HOME` (else `~/.codex`), the one the `codex` command keeps; a desktop app's own cache there (`models_cache.<name>.json`) is not read, since it may be another account's. Models Codex hides from its own picker are left out, at most 40 are named, and a file over 16 MB is ignored. The bridge reads only that file, never Codex's sign-in files, and reads it again when it changes. Without `codex` or without the file, the list holds `chatgpt` alone and everything else works the same.

The plugin sends `reasoning_effort` and pictures only to a bridge whose `bridge.json` says `version` 1.3.0 or later; with an older one it says so in the panel and asks for the install script to be run again. In Zotero these are **Settings → Translate·AI → Local AI model** and **Reasoning level**, and the reader's *Explain region* (a box drawn on a page, sent as a picture). The plugin also asks `GET /v1/models` for Codex's models and offers each as *ChatGPT · <model>* under **Local AI model** (with **AI server** on *This computer's AI bridge*).

## An audiobook for the car

iOS stops a web page's voice when the screen locks, but it does not stop an audio file. So this computer can read a
whole paper ahead of time and leave one **m4b audiobook** in a sync folder: the phone plays it with the screen
off, the car's buttons work, and Books remembers where you stopped.

In Zotero this is the **운전용 오디오 만들기 / Make audio for the car** button in the panel's 듣기 (Listen) tab. It sends
the paper as chapters — one per section, whatever the 본문 / +캡션 / +참고문헌 choice includes — and shows how far it
has got. Baking was measured at about **twice real time** on real papers while the Mac was in use — an
hour of speech takes about half an hour. (A first measurement of four times came from a toy of two
short chapters and did not hold up.)

| | |
|---|---|
| Start | `POST /v1/audio/book` `{title, chapters:[{title,text}], lang, voice, model, speed, tags:{artist,album,year,genre}}` → `202 {id, state, total, out}`. The bake runs on after the answer. |
| Follow | `GET /v1/audio/book/<id>` → `{state, done, total, seconds, file, bytes, gain, ahead, error}`; `state` is `waiting → speaking → encoding → done` (or `failed` / `cancelled`), and `ahead` is how many papers are in front of a waiting one. `GET /v1/audio/book` lists them; `?title=<paper>` also answers `have`: the file this folder already holds for that paper, with its size and when it was made. |
| Stop | `DELETE /v1/audio/book/<id>`: one still waiting is dropped, one being spoken stops at the next sentence. |
| Where it lands | On macOS `~/Dropbox/논문 음성/`, else `~/Library/Mobile Documents/com~apple~CloudDocs/논문 음성/`, else `~/Music/논문 음성/`. On Windows `%USERPROFILE%\Dropbox\논문 음성\`, else the same folder in OneDrive (`%OneDrive%`, then `%USERPROFILE%\OneDrive`), else in `%USERPROFILE%\iCloudDrive`, else `%USERPROFILE%\Music\논문 음성\`. Zotelier's *baked audio folder* setting, left empty, follows the same order. Set `"audioOut"` in `bridge.json` (or `STYLE_CUSTOM_BRIDGE_AUDIO_OUT`) to choose; it is kept across restarts. |
| Sound | Every piece has the silence the model leaves at its ends trimmed back (40 ms kept), so the pause after a sentence is the one the timeline asked for. Then the whole paper is multiplied by one number taken from **how loud it actually sounds** (its RMS, aimed at −18 dBFS), not from its single loudest sample: a real paper measured −23 dBFS could only be lifted 1.22× by a peak rule, which is not enough to hear over an engine, and the same paper lifts 1.80× this way. The few samples that would go over the top are rounded off by a knee at 0.80 rather than cut square, so nothing clicks and nothing clips. The peak rule stays as a floor, the quiet sentences stay quieter than the loud ones (it is one multiplication for the whole file), nothing is lifted more than 12×, and the job reports the `gain` and the `rms` it measured. `{"trim": false}` or `{"level": false}` turn either off. |
| What lands | `<title>.m4b` (mono AAC, 96 kbps — a paper hour is about 44 MB) with its title, authors, journal and year written in as iTunes tags and `stik=2`, so Books treats it as an audiobook. It carries a chapter list (`moov/udta/chpl`), one per section, so a car's skip button and Books' chapter list move by section. Beside it, `<title>.json` holds the chapter times and every sentence's start, for following along later. A second bake of the same paper becomes `<title> (2).m4b` rather than overwriting the first. |
| Cost | One paper at a time (one ONNX session), up to eight waiting. The scratch WAV goes to `<support>/bake` and is deleted when the bake ends — an hour of speech is about 300 MB while it is being made. |
| Needs | `afconvert`, which is part of macOS; on Windows `ffmpeg` (`winget install Gyan.FFmpeg`; found without a restart). No network, and the paper's text is never written to the log (only its length). |

## Checking it

On macOS:

```sh
curl -s http://127.0.0.1:47823/health
launchctl print gui/$UID/dev.sungjaeyoon.stylecustom-bridge | grep -E 'state|pid'
tail ~/Library/Logs/StyleCustomBridge.log
```

On Windows (PowerShell):

```powershell
curl.exe -s http://127.0.0.1:47823/health
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -Match 'style-custom-bridge' | Select-Object ProcessId
Get-Content "$env:USERPROFILE\.style-custom-bridge\bridge.log" -Tail 10
```

When nothing answers on 47823, ask `bridge.json` for the port in use and put it in the address above:

```sh
grep '"port"' ~/Library/Application\ Support/StyleCustomBridge/bridge.json
```

```powershell
(Get-Content "$env:USERPROFILE\.style-custom-bridge\bridge.json" -Raw | ConvertFrom-Json).port
```

If the log shows `attempts=claude:auth`, run `claude` once in a terminal (PowerShell on Windows) and log in; `codex:auth` means `codex login`. `status=429` means both accounts are at their limits.
