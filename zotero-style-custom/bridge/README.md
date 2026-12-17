# Style Custom AI bridge

A small local server that lets Style Custom's AI features (summaries, chat about a paper, translation, tags, reading papers together) answer with the **Claude and ChatGPT accounts you are already logged in to on this Mac**, without an API key.

- **Claude first.** Each request runs `claude -p` (Claude Code) with your Claude account and streams the answer back as it is written.
- **ChatGPT when Claude cannot.** If Claude is not logged in, has hit its usage limit, or fails before writing anything, the same request goes to `codex exec` (Codex CLI) with your ChatGPT account. Codex does not stream, so its answer arrives in one piece, typically after 15–25 seconds.
- Your accounts' own **usage limits apply**. A summary or a chat turn counts against your Claude plan the same way a Claude Code message does.

## Install, update, remove

```sh
bridge/install.sh              # install or update; starts now and at every login
bridge/install.sh --uninstall  # stop it and remove the agent, its copy and its token
```

The script copies `ai-bridge.mjs` to `~/Library/Application Support/StyleCustomBridge/`, writes the LaunchAgent `~/Library/LaunchAgents/dev.sungjaeyoon.stylecustom-bridge.plist` (RunAtLoad, KeepAlive) and loads it with `launchctl bootstrap gui/$UID`. No sudo. Run it again after changing `ai-bridge.mjs`.

In Zotero, leave **Settings → Translate·AI → AI server address** empty: the plugin finds the bridge by itself and the panel names the account that answered (*Claude 계정 (이 Mac)* or *ChatGPT 계정 (이 Mac)*). An address entered there always takes precedence over the bridge. Which model answers and how hard it thinks are chosen in **Settings → Translate·AI → Local AI model / Reasoning level** (see *Model, reasoning level and pictures* below). With both on *Auto*, the **model name** box decides as before: empty (Claude, Sonnet), or `opus`, `haiku`, `fable` or `chatgpt`.

### Windows

```powershell
powershell -ExecutionPolicy Bypass -File bridge\install.ps1              # install or update; starts now and at every sign-in
powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -Uninstall   # stop it and remove the copy, its token and the startup entry
powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -NoVoices    # skip the read-aloud voices
```

On Windows (and Linux) the bridge lives in `%USERPROFILE%\.style-custom-bridge` (`ai-bridge.mjs`, `bridge.json`, `bridge.log`), and the plugin looks for `bridge.json` there. It is started by a shortcut in the Startup folder that runs a small hidden PowerShell loop (`run-bridge.ps1`), which starts the bridge again ten seconds after it stops. No administrator rights.

`claude` and `codex` are looked for as `.exe`, `.cmd` or `.bat` on the `PATH` and in `~\.local\bin`, `%APPDATA%\npm` and the other usual install folders; `CLAUDE_BIN` / `CODEX_BIN` name them outright. An npm shim (`codex.cmd`) is not run through `cmd.exe`: the script it starts is read out of it and run with node directly, so the arguments below arrive untouched. A baked audiobook needs `ffmpeg` on the `PATH` in place of `afconvert`.

## What it does, exactly

| | |
|---|---|
| Address | `127.0.0.1:47823` only (never the network). Change the port with `"port"` in `bridge.json` or `STYLE_CUSTOM_BRIDGE_PORT`. |
| API | OpenAI-compatible `POST /v1/chat/completions` (`messages`, `model`, `stream`, `reasoning_effort`; other fields ignored) and `GET /v1/models`. `GET /health` answers `{ok, version, providers}` without a token. |
| Voices | `GET /v1/audio/voices`, `POST /v1/audio/speech` (one sentence → WAV), and the baking endpoints below. |
| Token | Random, made on first start, kept in `~/Library/Application Support/StyleCustomBridge/bridge.json` (mode 600) as `{port, token, version, providers}`. Every request except `/health` needs `Authorization: Bearer <token>`. |
| Browsers | A request carrying a web `Origin` (http/https/file) is refused, CORS preflights are refused, and the `Host` must be `127.0.0.1` or `localhost` (DNS rebinding). |
| Load | At most two CLI processes at once; up to 16 more wait in line. A process is killed when the client disconnects or after 300 s without output. |
| Response header | `x-bridge-provider: claude` or `codex`, so the plugin can say which account answered, and `x-bridge-version`. |
| Log | `~/Library/Logs/StyleCustomBridge.log`: one line per request with time, provider, durations, status and character counts. **Prompts and answers are never written to the log.** The system prompt (Claude) and Codex's answer pass through a temporary file (mode 600) in the system temp folder that is deleted when the request ends. |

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
  -c web_search="disabled" -c model_reasoning_effort="low" -o <tmp file> -
```

`--model` and Codex's `-m` follow the request's `model`; `--effort <level>` is added for Claude and `model_reasoning_effort` set for Codex when the request names a level; with pictures Claude also gets `--input-format stream-json` and Codex one `-i <file>` each (see the next section).

Both run in an empty folder with no tools, no MCP servers, no hooks, no plugins or skills, no CLAUDE.md / AGENTS.md / memory, and no saved session, so a paper's text cannot make them read or change anything on this Mac, and your own coding instructions do not leak into the answers. Nothing leaves the machine except through these two CLIs, to the services you are logged in to.

Settings by environment variable (put them in the plist's `EnvironmentVariables`): `STYLE_CUSTOM_BRIDGE_PORT`, `CLAUDE_BIN`, `CODEX_BIN`, `STYLE_CUSTOM_BRIDGE_CLAUDE_EFFORT` (`low|medium|high|xhigh|max`; default: not passed, Claude Code's own) and `STYLE_CUSTOM_BRIDGE_CODEX_EFFORT` (`minimal|low|medium|high|xhigh`, default `low`). Both are what a request that names no level gets.

## Model, reasoning level and pictures (1.3.0)

| Request field | What the bridge does with it |
|---|---|
| `model` | `sonnet`, `opus`, `haiku`, `fable` or a full `claude-…` id → `claude --model <it>`. `chatgpt` or `codex` → Codex with the account's default model; a name starting with `gpt` or `o<digit>` → `codex exec -m <name>`. Empty, `claude` or anything else → Claude Sonnet. A request that names a Codex model is not retried with Claude, and Claude is still followed by Codex when it cannot answer. |
| `reasoning_effort` (or `effort`) | `low`, `medium`, `high`, `xhigh` or `max` (and `minimal`). Claude Code is given `--effort <level>` (`minimal` → `low`), Codex `-c model_reasoning_effort="<level>"` (`max` → `xhigh`). Left out or unknown: nothing is passed to Claude and Codex runs at `low`, as before. A Claude Code from before `--effort` existed is run once more without it. |
| image parts | The last user message may carry up to 4 pictures as OpenAI content parts, `{"type": "image_url", "image_url": {"url": "data:image/png;base64,…"}}`: PNG, JPEG, WebP or GIF, each at most 8 MB of base64, the whole request at most 12 MB. Only `data:` URLs are taken; the bridge never fetches an address for anyone. Claude receives them on stdin as one stream-json user message, Codex as temporary files (mode 600, removed when the request ends). A request with a picture that cannot be passed on is refused with 400, not answered by a model that never saw it. |

The plugin sends `reasoning_effort` and pictures only to a bridge whose `bridge.json` says `version` 1.3.0 or later; with an older one it says so in the panel and asks for the install script to be run again. In Zotero these are **Settings → Translate·AI → Local AI model** and **Reasoning level**, and the reader's *Explain a region* (a box drawn on a page, sent as a picture).

Checked on Windows with Claude Code 2.1.348 (text, `--effort`, and a picture, through a bridge on its own port and folder). The Codex side (`-m`, `-i`, `model_reasoning_effort`) is covered by unit tests of the command line only: no Codex CLI was at hand.

## An audiobook for the car

iOS stops a web page's voice when the screen locks, but it does not stop an audio file. So the Mac can read a
whole paper ahead of time and leave one **m4b audiobook** in a sync folder: the phone plays it with the screen
off, the car's buttons work, and Books remembers where you stopped.

In Zotero this is the **운전용 오디오 만들기 / Make audio for the car** button in the panel's 듣기 (Listen) tab. It sends
the paper as chapters — one per section, whatever the 본문 / +캡션 / +촸고문헌 choice includes — and shows how far it
has got. Baking was measured at about **twice real time** on real papers while the Mac was in use — an
hour of speech takes about half an hour. (A first measurement of four times came from a toy of two
short chapters and did not hold up.)

| | |
|---|---|
| Start | `POST /v1/audio/book` `{title, chapters:[{title,text}], lang, voice, model, speed, tags:{artist,album,year,genre}}` → `202 {id, state, total, out}`. The bake runs on after the answer. |
| Follow | `GET /v1/audio/book/<id>` → `{state, done, total, seconds, file, bytes, gain, ahead, error}`; `state` is `waiting → speaking → encoding → done` (or `failed` / `cancelled`), and `ahead` is how many papers are in front of a waiting one. `GET /v1/audio/book` lists them; `?title=<paper>` also answers `have`: the file this folder already holds for that paper, with its size and when it was made. |
| Stop | `DELETE /v1/audio/book/<id>`: one still waiting is dropped, one being spoken stops at the next sentence. |
| Where it lands | `~/Dropbox/논문 음성/`, else `~/Library/Mobile Documents/com~apple~CloudDocs/논문 음성/`, else `~/Music/논문 음성/`. Set `"audioOut"` in `bridge.json` (or `STYLE_CUSTOM_BRIDGE_AUDIO_OUT`) to choose; it is kept across restarts. |
| Sound | Every piece has the silence the model leaves at its ends trimmed back (40 ms kept), so the pause after a sentence is the one the timeline asked for. Then the whole paper is multiplied by one number taken from **how loud it actually sounds** (its RMS, aimed at −18 dBFS), not from its single loudest sample: a real paper measured −23 dBFS could only be lifted 1.22× by a peak rule, which is not enough to hear over an engine, and the same paper lifts 1.80× this way. The few samples that would go over the top are rounded off by a knee at 0.80 rather than cut square, so nothing clicks and nothing clips. The peak rule stays as a floor, the quiet sentences stay quieter than the loud ones (it is one multiplication for the whole file), nothing is lifted more than 12×, and the job reports the `gain` and the `rms` it measured. `{"trim": false}` or `{"level": false}` turn either off. |
| What lands | `<title>.m4b` (mono AAC, 96 kbps — a paper hour is about 44 MB) with its title, authors, journal and year written in as iTunes tags and `stik=2`, so Books treats it as an audiobook. It carries a chapter list (`moov/udta/chpl`), one per section, so a car's skip button and Books' chapter list move by section. Beside it, `<title>.json` holds the chapter times and every sentence's start, for following along later. A second bake of the same paper becomes `<title> (2).m4b` rather than overwriting the first. |
| Cost | One paper at a time (one ONNX session), up to eight waiting. The scratch WAV goes to `<support>/bake` and is deleted when the bake ends — an hour of speech is about 300 MB while it is being made. |
| Needs | `afconvert`, which is part of macOS. No network, and the paper's text is never written to the log (only its length). |

## Checking it

```sh
curl -s http://127.0.0.1:47823/health
launchctl print gui/$UID/dev.sungjaeyoon.stylecustom-bridge | grep -E 'state|pid'
tail ~/Library/Logs/StyleCustomBridge.log
```

If the log shows `attempts=claude:auth`, run `claude` once in Terminal and log in; `codex:auth` means `codex login`. `status=429` means both accounts are at their limits.
