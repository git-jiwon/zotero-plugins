# Install (or remove) the Style Custom AI bridge on Windows, for the current user.
#
#   powershell -ExecutionPolicy Bypass -File bridge\install.ps1              install or update, start now and at every sign-in
#   powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -Uninstall   stop it and remove the copy, the token and the startup entry
#   powershell -ExecutionPolicy Bypass -File bridge\install.ps1 -NoVoices    skip the read-aloud voices (Supertonic 3, about 420 MB)
#
# The Windows counterpart of install.sh (macOS). The bridge listens on 127.0.0.1 only and answers with
# the claude / codex command-line tools you are already logged in to. Nothing needs administrator rights:
# the copy lives in %USERPROFILE%\.style-custom-bridge and it is started by a shortcut in your Startup folder.
#
# This file is kept ASCII-only on purpose: Windows PowerShell 5.1 reads a script without a BOM as ANSI.
param([switch]$Uninstall, [switch]$NoVoices)
$ErrorActionPreference = 'Stop'

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Support = Join-Path $env:USERPROFILE '.style-custom-bridge'
$Log = Join-Path $Support 'bridge.log'
$Runner = Join-Path $Support 'run-bridge.ps1'
$Startup = [Environment]::GetFolderPath('Startup')
if (-not $Startup) { $Startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup' }
$Shortcut = Join-Path $Startup 'Style Custom AI Bridge.lnk'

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

if ($Uninstall) {
  Stop-Bridge
  if (Test-Path $Shortcut) { Remove-Item $Shortcut -Force }
  if (Test-Path $Support) { Remove-Item $Support -Recurse -Force }
  Write-Host "Removed the Style Custom AI bridge ($Support)."
  exit 0
}

# ---- node, and at least one of claude / codex ----
$Node = $env:NODE
if (-not $Node) { $cmd = Get-Command node -ErrorAction SilentlyContinue; if ($cmd) { $Node = $cmd.Source } }
if (-not $Node) {
  foreach ($candidate in (Join-Path $env:ProgramFiles 'nodejs\node.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')) {
    if (Test-Path $candidate) { $Node = $candidate; break }
  }
}
if (-not $Node) { Write-Error 'node was not found. Install Node 18 or newer first (https://nodejs.org).'; exit 1 }
$NodeDir = Split-Path -Parent $Node

# The same folders ai-bridge.mjs looks in, so "found here" means "found by the bridge".
$Dirs = @($env:Path -split ';') + @(
  (Join-Path $env:USERPROFILE 'bin'), (Join-Path $env:USERPROFILE '.local\bin'), (Join-Path $env:APPDATA 'npm'),
  (Join-Path $env:USERPROFILE '.claude\local'), (Join-Path $env:LOCALAPPDATA 'Programs\claude'), (Join-Path $env:LOCALAPPDATA 'Programs\codex'),
  (Join-Path $env:USERPROFILE '.bun\bin'), (Join-Path $env:USERPROFILE 'scoop\shims'), (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'),
  (Join-Path $env:LOCALAPPDATA 'pnpm'), (Join-Path $env:USERPROFILE '.volta\bin')) | Where-Object { $_ }
$Found = @()
foreach ($tool in 'claude', 'codex') {
  $hit = $null
  foreach ($dir in $Dirs) {
    foreach ($ext in '.exe', '.cmd', '.bat') {
      $full = Join-Path $dir.Trim('"') ($tool + $ext)
      if (Test-Path $full -PathType Leaf) { $hit = $full; break }
    }
    if ($hit) { break }
  }
  if ($hit) { $Found += "$tool ($hit)" }
}
if ($Found.Count -eq 0) {
  Write-Error "Neither claude nor codex was found. Install Claude Code (https://claude.com/claude-code) or the Codex CLI (npm i -g @openai/codex), log in once, and run this again."
  exit 1
}

# ---- a copy, so moving or deleting this checkout does not break the bridge ----
Stop-Bridge
New-Item -ItemType Directory -Force -Path $Support | Out-Null
Copy-Item (Join-Path $Here 'ai-bridge.mjs') (Join-Path $Support 'ai-bridge.mjs') -Force
New-Item -ItemType Directory -Force -Path $Startup | Out-Null

# ---- read-aloud voices: Supertonic 3 with onnxruntime-node, in <support>\tts ----
if (-not $NoVoices) {
  $Tts = Join-Path $Support 'tts'
  $Rev = 'aafc6e32416a594460b32413efc49d7fe4ce6d46'
  $Base = "https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/$Rev"
  New-Item -ItemType Directory -Force -Path (Join-Path $Tts 'assets\onnx'), (Join-Path $Tts 'assets\voice_styles') | Out-Null
  foreach ($file in 'speech.mjs', 'book.mjs', 'supertonic.mjs', 'kokoro.mjs', 'supertonic-helper.mjs', 'LICENSE-supertonic') {
    Copy-Item (Join-Path $Here "tts\$file") (Join-Path $Tts $file) -Force
  }
  Set-Content -Path (Join-Path $Tts 'package.json') -Encoding ASCII -Value '{"name":"style-custom-voices","private":true,"type":"module","dependencies":{"onnxruntime-node":"1.30.0","kokoro-js":"1.2.1"}}'
  if (-not (Test-Path (Join-Path $Tts 'node_modules\onnxruntime-node')) -or -not (Test-Path (Join-Path $Tts 'node_modules\kokoro-js'))) {
    $Npm = Join-Path $NodeDir 'npm.cmd'
    if (-not (Test-Path $Npm)) { $cmd = Get-Command npm.cmd -ErrorAction SilentlyContinue; if ($cmd) { $Npm = $cmd.Source } else { $Npm = $null } }
    if ($Npm) {
      Push-Location $Tts
      try {
        $env:Path = "$NodeDir;$env:Path"
        & $Npm install --omit=dev --no-audit --no-fund --silent
        if ($LASTEXITCODE -ne 0) { Write-Warning 'npm install failed; read-aloud keeps the system voices.' }
      } finally { Pop-Location }
    } else { Write-Warning 'npm was not found; read-aloud keeps the system voices.' }
  }
  $Assets = 'onnx/duration_predictor.onnx', 'onnx/text_encoder.onnx', 'onnx/vector_estimator.onnx', 'onnx/vocoder.onnx', 'onnx/tts.json', 'onnx/unicode_indexer.json',
            'voice_styles/F1.json', 'voice_styles/F2.json', 'voice_styles/F3.json', 'voice_styles/F4.json', 'voice_styles/F5.json',
            'voice_styles/M1.json', 'voice_styles/M2.json', 'voice_styles/M3.json', 'voice_styles/M4.json', 'voice_styles/M5.json'
  $ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is many times slower with its progress bar
  foreach ($asset in $Assets) {
    $target = Join-Path $Tts ('assets\' + $asset.Replace('/', '\'))
    if ((Test-Path $target) -and (Get-Item $target).Length -gt 0) { continue }
    Write-Host "Downloading voices: $asset"
    try {
      Invoke-WebRequest -Uri "$Base/$asset" -OutFile "$target.part" -UseBasicParsing
      Move-Item "$target.part" $target -Force
    } catch {
      if (Test-Path "$target.part") { Remove-Item "$target.part" -Force }
      Write-Warning "Could not download $asset; read-aloud keeps the system voices."
      break
    }
  }
}

# ---- the keep-alive runner (what launchd's KeepAlive does on macOS) and its Startup shortcut ----
$q = "'"
$runnerText = @"
# Written by bridge\install.ps1. Starts the Style Custom AI bridge hidden and starts it again if it stops.
`$node = $q$($Node.Replace("'", "''"))$q
`$dir = $q$($Support.Replace("'", "''"))$q
Set-Location `$dir
while (`$true) {
  try { Start-Process -FilePath `$node -ArgumentList ('"' + (Join-Path `$dir 'ai-bridge.mjs') + '"') -WorkingDirectory `$dir -WindowStyle Hidden -Wait } catch {}
  Start-Sleep -Seconds 10
}
"@
Set-Content -Path $Runner -Encoding ASCII -Value $runnerText

$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$RunnerArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Runner`""
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($Shortcut)
$link.TargetPath = $PowerShellExe
$link.Arguments = $RunnerArgs
$link.WorkingDirectory = $Support
$link.WindowStyle = 7            # minimised, so not even a flash of a console at sign-in
$link.Description = 'Style Custom AI bridge (127.0.0.1 only)'
$link.Save()

Start-Process -FilePath $PowerShellExe -ArgumentList $RunnerArgs -WorkingDirectory $Support -WindowStyle Hidden

# ---- wait for the first start to write the token and answer /health ----
$Config = Join-Path $Support 'bridge.json'
for ($i = 0; $i -lt 60; $i++) {
  if (Test-Path $Config) {
    try {
      $port = (Get-Content $Config -Raw | ConvertFrom-Json).port
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:$port/health" -UseBasicParsing -TimeoutSec 2
      if ($health.StatusCode -eq 200) {
        Write-Host "Style Custom AI bridge is running on 127.0.0.1:$port with: $($Found -join ', ')"
        if (-not $NoVoices -and (Test-Path (Join-Path $Support 'tts\assets\onnx\vocoder.onnx'))) { Write-Host 'Read-aloud voices: Supertonic 3 (local).' }
        Write-Host "Zotero finds it by itself while the AI server address is left empty. Restart Zotero once."
        Write-Host "Remove it with: powershell -ExecutionPolicy Bypass -File `"$Here\install.ps1`" -Uninstall"
        exit 0
      }
    } catch {}
  }
  Start-Sleep -Milliseconds 250
}
Write-Warning "The bridge was started but did not answer yet; see $Log"
exit 1
