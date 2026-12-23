# Install (or remove) the Zotelier AI bridge on Windows, for the current user.
#
#   powershell -ExecutionPolicy Bypass -File bridge\install.ps1              install or update, start now and at every sign-in
#   powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -Uninstall   stop it and remove the copy, the token and the startup entry
#   powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -NoVoices    skip the read-aloud voices (Supertonic 3, about 420 MB)
#   ... -InstallClaude -InstallCodex   also install Claude Code / the Codex CLI with npm when this computer has none
#   ... -Check                         install, start and stop nothing: say what is installed, signed in and answering
#   ... -Login claude   (or codex)     sign in to Claude Code or Codex in this window (a browser page opens)
#
# The Windows counterpart of install.sh (macOS). The bridge listens on 127.0.0.1 only and answers with
# the claude / codex command-line tools you are logged in to. Nothing needs administrator rights:
# the copy lives in %USERPROFILE%\.style-custom-bridge and it is started by a shortcut in your Startup folder.
#
# Zotero runs this same file from Settings > Zotelier > Translate AI ("Install or update the AI bridge"),
# hidden, with -StatusFile (a JSON summary at the end) and -ProgressFile (one line per step) so the pane can
# follow it. Neither file holds anything secret: no token, no account name, nothing a tool printed.
#
# This file is kept ASCII-only on purpose: Windows PowerShell 5.1 reads a script without a BOM as ANSI.
param(
  [switch]$Uninstall, [switch]$NoVoices,
  [switch]$InstallClaude, [switch]$InstallCodex,
  [switch]$Check,
  [string]$Login = '',
  [string]$StatusFile = '',
  [string]$ProgressFile = ''
)
$ErrorActionPreference = 'Stop'

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Support = Join-Path $env:USERPROFILE '.style-custom-bridge'
$Log = Join-Path $Support 'bridge.log'
$Runner = Join-Path $Support 'run-bridge.ps1'
$Startup = [Environment]::GetFolderPath('Startup')
if (-not $Startup) { $Startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup' }
$Shortcut = Join-Path $Startup 'Style Custom AI Bridge.lnk'
$Packages = @{ claude = '@anthropic-ai/claude-code'; codex = '@openai/codex' }
$Names = @{ claude = 'Claude Code'; codex = 'Codex (ChatGPT)' }

# ---- what Zotero reads back: a JSON summary at the end, and one line per step while this runs ----
$Utf8 = New-Object System.Text.UTF8Encoding($false)
$Status = [ordered]@{
  v = 1; mode = 'install'; ok = $false; error = ''; detail = ''
  node = ''; installed = $false; running = $false; port = 0; voices = 'skipped'
  claude = [ordered]@{ found = $false; installed = $false; failed = $false; loggedIn = $null }
  codex = [ordered]@{ found = $false; installed = $false; failed = $false; loggedIn = $null }
}
function Save-Status {
  if (-not $StatusFile) { return }
  try { [System.IO.File]::WriteAllText($StatusFile, (ConvertTo-Json -InputObject $Status -Compress -Depth 4), $Utf8) } catch {}
}
function Step([string]$Line) {
  if (-not $ProgressFile) { return }
  try { [System.IO.File]::AppendAllText($ProgressFile, $Line + "`n", $Utf8) } catch {}
}
function Stop-With([string]$Code, [string]$Message, [string]$Detail = '') {
  $Status.error = $Code; $Status.detail = $Detail
  Save-Status
  [Console]::Error.WriteLine($Message)
  exit 1
}
# What this script did not foresee leaves a summary too, with the line it stopped at, so the pane has more to say
# than an exit code.
trap {
  $Status.error = 'unexpected'; $Status.detail = [string]$_.InvocationInfo.ScriptLineNumber
  Save-Status
  [Console]::Error.WriteLine("$_ (install.ps1, line $($Status.detail))")
  exit 1
}

# ---- finding claude / codex: the same folders ai-bridge.mjs looks in, so "found here" means "found by the bridge" ----
function Get-ToolDirs {
  @($env:Path -split ';') + @(
    (Join-Path $env:USERPROFILE 'bin'), (Join-Path $env:USERPROFILE '.local\bin'), (Join-Path $env:APPDATA 'npm'),
    (Join-Path $env:USERPROFILE '.claude\local'), (Join-Path $env:LOCALAPPDATA 'Programs\claude'), (Join-Path $env:LOCALAPPDATA 'Programs\codex'),
    (Join-Path $env:USERPROFILE '.bun\bin'), (Join-Path $env:USERPROFILE 'scoop\shims'), (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'),
    (Join-Path $env:LOCALAPPDATA 'pnpm'), (Join-Path $env:USERPROFILE '.volta\bin')) | Where-Object { $_ }
}
function Find-Tool([string]$Tool) {
  $explicit = [Environment]::GetEnvironmentVariable($Tool.ToUpperInvariant() + '_BIN')
  if ($explicit -and (Test-Path -LiteralPath $explicit -PathType Leaf)) { return $explicit }
  foreach ($dir in (Get-ToolDirs)) {
    foreach ($ext in '.exe', '.cmd', '.bat') {
      try {
        $full = Join-Path $dir.Trim().Trim('"') ($Tool + $ext)
        if (Test-Path -LiteralPath $full -PathType Leaf) { return $full }
      } catch {}
    }
  }
  return $null
}

# A process and everything it started: npm runs cmd, which runs node, which runs more. Kill() alone ends only the
# first, and the rest would go on, hidden, beside the next attempt.
function Stop-Tree([int]$Id) {
  try {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $env:SystemRoot 'System32\taskkill.exe'
    $info.Arguments = "/T /F /PID $Id"
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $k = [System.Diagnostics.Process]::Start($info)
    $null = $k.StandardOutput.ReadToEndAsync(); $null = $k.StandardError.ReadToEndAsync()
    $null = $k.WaitForExit(15000)
  } catch {}
}
# A tool run with no window and nothing kept but its exit code (-1: it did not finish in time, and it was ended with
# everything it started). Its input is closed, so a question it asks ends it instead of waiting. What it printed is
# dropped, or added to $Keep when a record helps (npm's own messages). System.Diagnostics.Process keeps the process
# handle, so the exit code of a tool that ends at once is never lost (Start-Process -PassThru can lose it in Windows
# PowerShell 5.1).
function Invoke-Quiet([string]$File, [string[]]$Arguments, [int]$Seconds, [string]$Keep = '', [string]$Dir = '') {
  try {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $File
    $info.Arguments = $Arguments -join ' '
    if ($Dir) { $info.WorkingDirectory = $Dir }
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $p = [System.Diagnostics.Process]::Start($info)
    $p.StandardInput.Close()
    $out = $p.StandardOutput.ReadToEndAsync(); $err = $p.StandardError.ReadToEndAsync()
    if (-not $p.WaitForExit($Seconds * 1000)) { Stop-Tree $p.Id; try { $p.Kill() } catch {}; return -1 }
    $p.WaitForExit()
    if ($Keep) {
      # A process it started can hold its output open after it ends: what has not arrived in 15 seconds is not waited for.
      try { $null = [System.Threading.Tasks.Task]::WaitAll([System.Threading.Tasks.Task[]]@($out, $err), 15000) } catch {}
      $text = ''
      if ($out.IsCompleted -and -not $out.IsFaulted) { $text += $out.Result }
      if ($err.IsCompleted -and -not $err.IsFaulted) { $text += $err.Result }
      try { [System.IO.File]::AppendAllText($Keep, $text, $Utf8) } catch {}
    }
    return [int]$p.ExitCode
  } catch {
    return -2
  }
}
# Signed in or not, from the tool's own status command: claude auth status / codex login status exit 0 when
# signed in and 1 when not. Anything else (an older version without the command, no answer) stays unknown.
function Test-SignedIn([string]$Tool) {
  $path = Find-Tool $Tool
  if (-not $path) { return $null }
  if ($Tool -eq 'claude') { $arguments = @('auth', 'status') } else { $arguments = @('login', 'status') }
  $code = Invoke-Quiet $path $arguments 45
  if ($code -eq 0) { return $true }
  if ($code -eq 1) { return $false }
  return $null
}
function Read-Tools {
  foreach ($tool in 'claude', 'codex') {
    $Status[$tool].found = [bool](Find-Tool $tool)
    $Status[$tool].loggedIn = $null
    if ($Status[$tool].found) { $Status[$tool].loggedIn = Test-SignedIn $tool }
  }
}

function Stop-Bridge {
  # The keep-alive runner first (or it would start the bridge again), then the bridge itself.
  $mine = [regex]::Escape($Support)
  foreach ($name in 'powershell.exe', 'pwsh.exe', 'node.exe') {
    Get-CimInstance Win32_Process -Filter "Name='$name'" -ErrorAction SilentlyContinue |
      Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine -match $mine } |
      ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }
  }
  Start-Sleep -Milliseconds 400
}
function Test-Bridge {
  # The port from bridge.json (the token in it is not read), then /health.
  $config = Join-Path $Support 'bridge.json'
  if (-not (Test-Path -LiteralPath $config)) { return $false }
  try {
    $port = (Get-Content -LiteralPath $config -Raw | ConvertFrom-Json).port
    $Status.port = [int]$port
    $health = Invoke-WebRequest -Uri "http://127.0.0.1:$port/health" -UseBasicParsing -TimeoutSec 2
    return ($health.StatusCode -eq 200)
  } catch { return $false }
}

# ---- node, for every mode: npm's claude.cmd and codex.cmd run "node" from PATH, and the PATH Zotero hands on is
#      the one it started with, which lacks a Node installed since. So the folder of the node found here goes first. ----
# What Windows holds as PATH now comes after the one Zotero handed on: a Node, claude or codex installed since Zotero
# started is found without starting Zotero again.
$Known = @($env:Path -split ';')
foreach ($scope in 'User', 'Machine') {
  $Known += @(([string][Environment]::GetEnvironmentVariable('Path', $scope)) -split ';' | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_.Trim()) })
}
$env:Path = @($Known | Where-Object { $_ } | Select-Object -Unique) -join ';'
$Node = $env:NODE
if (-not $Node) { $cmd = Get-Command node -ErrorAction SilentlyContinue; if ($cmd) { $Node = $cmd.Source } }
if (-not $Node) {
  foreach ($candidate in (Join-Path $env:ProgramFiles 'nodejs\node.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')) {
    if (Test-Path $candidate) { $Node = $candidate; break }
  }
}
$NodeDir = $null
if ($Node) {
  $NodeDir = Split-Path -Parent $Node
  $env:Path = "$NodeDir;$env:Path"   # npm, and the claude / codex shims npm made, find this node first
}

# ---- signing in: in this window, which Zotero opens from the sign-in buttons ----
if ($Login) {
  $tool = $Login.Trim().ToLowerInvariant()
  if (-not $Packages.ContainsKey($tool)) { Write-Host "Unknown tool '$Login': use claude or codex."; exit 2 }
  $name = $Names[$tool]
  try { $Host.UI.RawUI.WindowTitle = "Sign in to $name" } catch {}
  $path = Find-Tool $tool
  if (-not $path) {
    Write-Host "$name was not found on this computer. Install it first: in Zotero, Settings > Zotelier > Translate AI > Install or update the AI bridge."
    Read-Host 'Press Enter to close this window' | Out-Null
    exit 1
  }
  if (-not $Node -and $path -match '\.(cmd|bat)$') {
    Write-Host "$name was installed with npm and needs Node.js, which was not found. Install Node.js 18 or newer (https://nodejs.org), then press the button in Zotero again."
    Read-Host 'Press Enter to close this window' | Out-Null
    exit 1
  }
  Write-Host "Signing in to $name. A browser page opens: sign in there, then come back to this window."
  Write-Host ''
  if ($tool -eq 'claude') { & $path auth login } else { & $path login }
  $code = $LASTEXITCODE
  Write-Host ''
  if ($code -eq 0) { Write-Host "Signed in to $name. Close this window: Zotero checks again by itself." }
  else { Write-Host "Sign-in did not finish (exit code $code). Close this window and press the button in Zotero again." }
  Read-Host 'Press Enter to close this window' | Out-Null
  exit $code
}

if ($Uninstall) {
  $Status.mode = 'uninstall'
  Step 'remove'
  Stop-Bridge
  if (Test-Path $Shortcut) { Remove-Item $Shortcut -Force }
  if (Test-Path $Support) { Remove-Item $Support -Recurse -Force }
  $Status.ok = $true
  Save-Status
  Step 'done'
  Write-Host "Removed the Zotelier AI bridge ($Support)."
  exit 0
}

# ---- node's version, and at least one of claude / codex ----
if ($Node) {
  try { $Status.node = [string](& $Node --version | Select-Object -First 1) } catch { $Status.node = '' }
  $Status.node = $Status.node.Trim()
}

# ---- checking: nothing is installed, started or stopped ----
if ($Check) {
  $Status.mode = 'check'
  Step 'check'
  Read-Tools
  $Status.installed = Test-Path -LiteralPath (Join-Path $Support 'ai-bridge.mjs')
  $Status.running = Test-Bridge
  if (Test-Path -LiteralPath (Join-Path $Support 'tts\assets\onnx\vocoder.onnx')) { $Status.voices = 'installed' }
  $Status.ok = $true
  Save-Status
  Step 'done'
  exit 0
}

Step 'check'
if (-not $Node) { Stop-With 'node_missing' 'node was not found. Install Node 18 or newer first (https://nodejs.org).' }
if ($Status.node -match '^v(\d+)\.' -and [int]$Matches[1] -lt 18) {
  Stop-With 'node_old' "Node $($Status.node) is too old. Install Node 18 or newer first (https://nodejs.org)." $Status.node
}
function Find-Npm {
  $npm = Join-Path $NodeDir 'npm.cmd'
  if (Test-Path -LiteralPath $npm) { return $npm }
  $cmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

# ---- Claude Code / the Codex CLI, with npm, only when asked and only when missing ----
$Wanted = @()
if ($InstallClaude) { $Wanted += 'claude' }
if ($InstallCodex) { $Wanted += 'codex' }
foreach ($tool in $Wanted) {
  if (Find-Tool $tool) { continue }
  $npm = Find-Npm
  if (-not $npm) { Stop-With 'npm_missing' "npm was not found, so $($Names[$tool]) could not be installed. Install Node.js again (https://nodejs.org)." $tool }
  Step "install $tool"
  $record = Join-Path ([System.IO.Path]::GetTempPath()) "style-custom-npm-$tool.log"
  Remove-Item -LiteralPath $record -Force -ErrorAction SilentlyContinue
  $code = Invoke-Quiet $npm @('install', '-g', $Packages[$tool], '--no-audit', '--no-fund') 900 $record
  if (Find-Tool $tool) { $Status[$tool].installed = $true }
  else {
    $Status[$tool].failed = $true
    if ($Status.detail) { $Status.detail += ' ' }
    $Status.detail += $record
    Write-Warning "npm could not install $($Packages[$tool]) (exit code $code); see $record"
  }
}

$Found = @()
foreach ($tool in 'claude', 'codex') {
  $hit = Find-Tool $tool
  if ($hit) { $Found += "$tool ($hit)"; $Status[$tool].found = $true }
}
if ($Found.Count -eq 0) {
  # $Status.detail: npm's records, when it was asked and failed; the pane says so instead of "choose a tool".
  Stop-With 'no_tool' "Neither claude nor codex was found. Install Claude Code (https://claude.com/claude-code) or the Codex CLI (npm i -g @openai/codex), log in once, and run this again." $Status.detail
}

New-Item -ItemType Directory -Force -Path $Support | Out-Null

# ---- read-aloud voices: Supertonic 3 with onnxruntime-node, in <support>\tts. They come first, while the bridge
#      that runs now keeps answering: a long download, or a run given up on, never leaves the bridge stopped. Only
#      what is missing is fetched, so files a running bridge has open are never written over. ----
if (-not $NoVoices) {
  $Status.voices = 'installed'
  $Tts = Join-Path $Support 'tts'
  $Rev = 'aafc6e32416a594460b32413efc49d7fe4ce6d46'
  $Base = "https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/$Rev"
  New-Item -ItemType Directory -Force -Path (Join-Path $Tts 'assets\onnx'), (Join-Path $Tts 'assets\voice_styles') | Out-Null
  # Kokoro's package only where someone has put its model: without the model it is a download for nothing.
  $Kokoro = ''
  if (Test-Path (Join-Path $Tts 'models\onnx-community\Kokoro-82M-v1.0-ONNX\onnx')) { $Kokoro = ',"kokoro-js":"1.2.1"' }
  Set-Content -Path (Join-Path $Tts 'package.json') -Encoding ASCII -Value ('{"name":"style-custom-voices","private":true,"type":"module","dependencies":{"onnxruntime-node":"1.30.0"' + $Kokoro + '}}')
  if (-not (Test-Path (Join-Path $Tts 'node_modules\onnxruntime-node')) -or ($Kokoro -and -not (Test-Path (Join-Path $Tts 'node_modules\kokoro-js')))) {
    Step 'voices 0'
    $Npm = Find-Npm
    if ($Npm) {
      $record = Join-Path ([System.IO.Path]::GetTempPath()) 'style-custom-npm-voices.log'
      Remove-Item -LiteralPath $record -Force -ErrorAction SilentlyContinue
      $code = Invoke-Quiet $Npm @('install', '--omit=dev', '--no-audit', '--no-fund') 1800 $record $Tts
      if ($code -ne 0) { $Status.voices = 'failed'; Write-Warning "npm install failed (exit code $code; see $record); read-aloud keeps the system voices." }
    } else { $Status.voices = 'failed'; Write-Warning 'npm was not found; read-aloud keeps the system voices.' }
  }
  $Assets = 'onnx/duration_predictor.onnx', 'onnx/text_encoder.onnx', 'onnx/vector_estimator.onnx', 'onnx/vocoder.onnx', 'onnx/tts.json', 'onnx/unicode_indexer.json',
            'voice_styles/F1.json', 'voice_styles/F2.json', 'voice_styles/F3.json', 'voice_styles/F4.json', 'voice_styles/F5.json',
            'voice_styles/M1.json', 'voice_styles/M2.json', 'voice_styles/M3.json', 'voice_styles/M4.json', 'voice_styles/M5.json'
  $ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is many times slower with its progress bar
  $n = 0
  foreach ($asset in $Assets) {
    $n++
    $target = Join-Path $Tts ('assets\' + $asset.Replace('/', '\'))
    if ((Test-Path $target) -and (Get-Item $target).Length -gt 0) { continue }
    Step "voices $n/$($Assets.Count)"
    Write-Host "Downloading voices: $asset"
    try {
      Invoke-WebRequest -Uri "$Base/$asset" -OutFile "$target.part" -UseBasicParsing
      Move-Item "$target.part" $target -Force
    } catch {
      if (Test-Path "$target.part") { Remove-Item "$target.part" -Force }
      $Status.voices = 'failed'
      Write-Warning "Could not download $asset; read-aloud keeps the system voices."
      break
    }
  }
}

# ---- a copy, so moving or deleting this checkout does not break the bridge; stopped for these seconds only ----
Step 'copy'
Stop-Bridge
Copy-Item (Join-Path $Here 'ai-bridge.mjs') (Join-Path $Support 'ai-bridge.mjs') -Force
if (-not $NoVoices) {
  foreach ($file in 'speech.mjs', 'book.mjs', 'supertonic.mjs', 'kokoro.mjs', 'supertonic-helper.mjs', 'LICENSE-supertonic') {
    Copy-Item (Join-Path $Here "tts\$file") (Join-Path $Tts $file) -Force
  }
}
New-Item -ItemType Directory -Force -Path $Startup | Out-Null
$Status.installed = $true

# ---- the keep-alive runner (what launchd's KeepAlive does on macOS) and its Startup shortcut ----
Step 'start'
$q = "'"
$runnerText = @"
# Written by bridge\install.ps1. Starts the Zotelier AI bridge hidden and starts it again if it stops.
`$node = $q$($Node.Replace("'", "''"))$q
`$dir = $q$($Support.Replace("'", "''"))$q
Set-Location `$dir
while (`$true) {
  try { Start-Process -FilePath `$node -ArgumentList ('"' + (Join-Path `$dir 'ai-bridge.mjs') + '"') -WorkingDirectory `$dir -WindowStyle Hidden -Wait } catch {}
  Start-Sleep -Seconds 10
}
"@
# UTF-8 with a BOM, whatever PowerShell runs this: Windows PowerShell 5.1 reads a file without one as ANSI, and the
# paths in it can hold any letter (a Korean user name is common).
[System.IO.File]::WriteAllText($Runner, $runnerText, (New-Object System.Text.UTF8Encoding($true)))

$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$RunnerArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Runner`""
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($Shortcut)
$link.TargetPath = $PowerShellExe
$link.Arguments = $RunnerArgs
$link.WorkingDirectory = $Support
$link.WindowStyle = 7            # minimised, so not even a flash of a console at sign-in
$link.Description = 'Zotelier AI bridge (127.0.0.1 only)'
$link.Save()

Start-Process -FilePath $PowerShellExe -ArgumentList $RunnerArgs -WorkingDirectory $Support -WindowStyle Hidden

# ---- wait for the first start to write the token and answer /health ----
for ($i = 0; $i -lt 60; $i++) {
  if (Test-Bridge) {
    $Status.running = $true
    Step 'login'
    Read-Tools
    $Status.ok = $true
    Save-Status
    Step 'done'
    Write-Host "Zotelier AI bridge is running on 127.0.0.1:$($Status.port) with: $($Found -join ', ')"
    if (-not $NoVoices -and (Test-Path (Join-Path $Support 'tts\assets\onnx\vocoder.onnx'))) { Write-Host 'Read-aloud voices: Supertonic 3 (local).' }
    Write-Host "Zotero finds it by itself while the AI server address is left empty."
    Write-Host "Remove it with: powershell -ExecutionPolicy Bypass -File `"$Here\install.ps1`" -Uninstall"
    exit 0
  }
  Start-Sleep -Milliseconds 250
}
Stop-With 'bridge_silent' "The bridge was started but did not answer yet; see $Log" $Log
