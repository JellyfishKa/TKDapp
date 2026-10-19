#requires -Version 7
<#
.SYNOPSIS
  TKDapp Maestro e2e suite: local DB + backend, emulator, Metro, all flows, pass/fail summary.

.EXAMPLE
  pwsh e2e/run.ps1                                  # whole suite
  pwsh e2e/run.ps1 -Flow flows/02_attendance_burst.yaml
  pwsh e2e/run.ps1 -Keep                            # leave emulator / Metro running for the next run
  pwsh e2e/run.ps1 -Build                           # rebuild the debug APK and reinstall it, then run
  pwsh e2e/run.ps1 -Prepare                         # only boot + tame the emulator, wait until quiet, leave it running

  Only touches the disposable database tkd_maestro and a backend on port 3919 (see e2e/README.md).
#>
param(
  [string[]]$Flow,                         # flow files (relative to e2e/); default: every flow in flows/ (order from flows/config.yaml)
  [switch]$Keep,                           # keep the emulator and Metro running afterwards (they are stopped only if this script started them)
  [string]$Avd = $(if ($env:E2E_AVD) { $env:E2E_AVD } else { 'TKDapp_Pilot_API36' }),
  [switch]$Build,                          # ALWAYS rebuild the debug APK (gradlew assembleDebug) and `adb install -r` it
  [switch]$Prepare,                        # environment only: boot the emulator, apply test settings, wait until quiet, exit (emulator stays up)
  [int]$QuietMaxSeconds = 180              # upper bound for the "emulator is quiet" wait
)
$ErrorActionPreference = 'Stop'
if ($Flow) { $Flow = @($Flow | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }  # `pwsh -File` passes "a,b" as one string
$total = [Diagnostics.Stopwatch]::StartNew()
$E2E = $PSScriptRoot
$App = Split-Path $E2E -Parent
$Sdk = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$env:ANDROID_HOME = $Sdk; $env:ANDROID_SDK_ROOT = $Sdk          # gradlew needs it
$adb = Join-Path $Sdk 'platform-tools\adb.exe'
$emulatorExe = Join-Path $Sdk 'emulator\emulator.exe'
$maestro = if ($env:MAESTRO) { $env:MAESTRO } else { Join-Path $HOME 'maestro\bin\maestro.bat' }
$maestroHome = Split-Path (Split-Path $maestro -Parent) -Parent
$java = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin\java.exe' } else { 'java' }
$appId = 'ru.tkdapp.staff'
$apk = Join-Path $App 'android\app\build\outputs\apk\debug\app-debug.apk'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$art = Join-Path $E2E "artifacts\run-$stamp"
New-Item -ItemType Directory -Force $art | Out-Null

function Step($text) { Write-Host ("[{0,6:n1}s] {1}" -f $total.Elapsed.TotalSeconds, $text) -ForegroundColor Cyan }
function Fail($text) { Write-Host "E2E SETUP FAILED: $text" -ForegroundColor Red; throw $text }
function PortBusy([int]$port) { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }
function WaitHttp([string]$url, [int]$seconds) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) {
    try { if ((Invoke-WebRequest -Uri $url -TimeoutSec 5 -SkipHttpErrorCheck).StatusCode -eq 200) { return $true } } catch { }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

# Runs an external program with a hard timeout (the whole process tree is killed on expiry). Returns Out / Err / Code / TimedOut.
function Exec([string]$File, [string[]]$ArgList = @(), [int]$Timeout = 60, [string]$OutFile, [string]$ErrFile, [string]$WorkDir) {
  $o = if ($OutFile) { $OutFile } else { [IO.Path]::GetTempFileName() }
  $e = if ($ErrFile) { $ErrFile } else { [IO.Path]::GetTempFileName() }
  $sp = @{ FilePath = $File; PassThru = $true; NoNewWindow = $true; RedirectStandardOutput = $o; RedirectStandardError = $e }
  if ($ArgList.Count) { $sp.ArgumentList = $ArgList }
  if ($WorkDir) { $sp.WorkingDirectory = $WorkDir }
  $p = Start-Process @sp
  $null = $p.Handle                                   # keep the handle so ExitCode survives
  $timedOut = -not $p.WaitForExit($Timeout * 1000)
  if ($timedOut) { & taskkill.exe /T /F /PID $p.Id 2>&1 | Out-Null } else { $p.WaitForExit() }
  $res = [pscustomobject]@{ Out = ((Get-Content $o -Raw -ErrorAction SilentlyContinue) ?? '').TrimEnd(); Err = ((Get-Content $e -Raw -ErrorAction SilentlyContinue) ?? '').TrimEnd(); Code = $(if ($timedOut) { -1 } else { $p.ExitCode }); TimedOut = $timedOut }
  if (-not $OutFile) { Remove-Item $o -ErrorAction SilentlyContinue }
  if (-not $ErrFile) { Remove-Item $e -ErrorAction SilentlyContinue }
  return $res
}
# adb with a timeout; returns stdout text ('' on timeout). Exit code of the last call is in $script:AdbCode.
function Adb([string[]]$A, [int]$Timeout = 30) {
  $r = Exec $adb $A $Timeout
  $script:AdbCode = $r.Code
  return $r.Out
}
function KillTree([int]$procId) { if ($procId) { & taskkill.exe /T /F /PID $procId 2>&1 | Out-Null } }
function KillByCommandLine([string]$exeName, [string]$like) {
  Get-CimInstance Win32_Process -Filter "Name='$exeName'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like $like } | ForEach-Object { KillTree $_.ProcessId }
}

# --- device tuning -------------------------------------------------------------------------------------------
function Wait-PackageManager([int]$seconds = 90) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) { if ((Adb @('shell', 'pm', 'path', 'android') 15) -match 'package:') { return $true }; Start-Sleep 2 }
  return $false
}
# Test device only: no Play Store (its auto-update of WebView/apps killed the app under test), no verifier, no animations.
function Set-DeviceTestSettings {
  $installed = Adb @('shell', 'pm', 'list', 'packages') 30
  foreach ($pkg in 'com.android.vending', 'com.google.android.apps.photos') {
    if ($installed -match "package:$([regex]::Escape($pkg))\s*(\r?\n|$)") {
      $r = Adb @('shell', 'pm', 'disable-user', '--user', '0', $pkg) 30
      Write-Host "    $pkg -> $($r -replace '\s+', ' ')"
    }
  }
  $settings = @(
    @('global', 'package_verifier_enable', '0'), @('global', 'verifier_verify_adb_installs', '0'),
    @('global', 'window_animation_scale', '0'), @('global', 'transition_animation_scale', '0'), @('global', 'animator_duration_scale', '0'),
    @('global', 'stay_on_while_plugged_in', '7'), @('system', 'screen_off_timeout', '2147483647')
  )
  foreach ($s in $settings) { Adb (@('shell', 'settings', 'put') + $s) 15 | Out-Null }
  Adb @('shell', 'svc', 'power', 'stayon', 'true') 15 | Out-Null
  Adb @('shell', 'wm', 'dismiss-keyguard') 15 | Out-Null
  Adb @('shell', 'cmd', 'package', 'bg-dexopt-job', '--cancel') 15 | Out-Null          # cancel the scheduled background dexopt job
}
# One sample: CPU use (% of all cores, from `top`'s 2 s window), whether dex2oat is running, memory.
function Get-DeviceLoad {
  $top = Adb @('shell', 'top', '-b', '-n', '1', '-d', '2', '-m', '5') 30
  $cpu = $null
  if ($top -match '(\d+)%cpu\s.*?(\d+)%idle') { $cores = [double]$Matches[1]; $cpu = [math]::Round(100 * ($cores - [double]$Matches[2]) / $cores, 0) }
  $dex = (Adb @('shell', 'pidof', 'dex2oat64', 'dex2oat', 'dex2oat32') 15).Trim()
  $mem = Adb @('shell', 'grep', '-E', "'^(MemTotal|MemAvailable|SwapTotal|SwapFree):'", '/proc/meminfo') 15
  $kb = @{}; foreach ($m in [regex]::Matches($mem, '(\w+):\s+(\d+)')) { $kb[$m.Groups[1].Value] = [double]$m.Groups[2].Value }
  [pscustomobject]@{
    Cpu = $cpu; Dex2oat = [bool]$dex; Top = $top
    RamTotalMB = [math]::Round($kb.MemTotal / 1024); RamAvailMB = [math]::Round($kb.MemAvailable / 1024)
    SwapUsedMB = [math]::Round(($kb.SwapTotal - $kb.SwapFree) / 1024)
  }
}
# Waits until dex2oat is gone and CPU stays under $cpuMax % for $stable samples in a row (or $seconds elapse).
# (The emulator's radio HAL alone burns about one of four cores, i.e. ~25 %, so the threshold is 40 %.)
function Wait-DeviceQuiet([int]$seconds, [int]$cpuMax = 40, [int]$stable = 3) {
  $sw = [Diagnostics.Stopwatch]::StartNew(); $ok = 0; $last = $null
  while ($sw.Elapsed.TotalSeconds -lt $seconds) {
    $last = Get-DeviceLoad
    $quiet = (-not $last.Dex2oat) -and ($null -ne $last.Cpu) -and ($last.Cpu -lt $cpuMax)
    $ok = if ($quiet) { $ok + 1 } else { 0 }
    Write-Host ("    [{0,5:n0}s] cpu {1}% dex2oat {2} ram free {3} MB swap used {4} MB  (quiet {5}/{6})" -f $sw.Elapsed.TotalSeconds, $last.Cpu, $last.Dex2oat, $last.RamAvailMB, $last.SwapUsedMB, $ok, $stable)
    if ($ok -ge $stable) { return [pscustomobject]@{ Settled = $true; Seconds = [math]::Round($sw.Elapsed.TotalSeconds); Last = $last } }
    Start-Sleep 3
  }
  return [pscustomobject]@{ Settled = $false; Seconds = [math]::Round($sw.Elapsed.TotalSeconds); Last = $last }
}
function Install-Apk {
  if (-not (Test-Path $apk)) { Fail "debug APK missing: $apk" }
  Step 'installing debug APK (adb install -r)'
  $r = Exec $adb @('install', '-r', "`"$apk`"") 300
  if ($r.Code -ne 0 -or $r.Out -notmatch 'Success') {
    Write-Host "    install -r failed ($($r.Out) $($r.Err)); uninstalling the existing build and retrying" -ForegroundColor Yellow
    Exec $adb @('uninstall', $appId) 60 | Out-Null
    $r = Exec $adb @('install', "`"$apk`"") 300
    if ($r.Code -ne 0 -or $r.Out -notmatch 'Success') { Fail "adb install failed: $($r.Out) $($r.Err)" }
  }
}

$startedEmulator = $false; $emuPid = 0; $startedMetro = $false; $metroProc = $null; $services = $null; $exitCode = 1
try {
  foreach ($tool in @($adb, $maestro)) { if (-not (Test-Path $tool)) { Fail "not found: $tool" } }
  # leftovers of a run that was killed hard (no finally): stale Maestro JVMs and backends from this suite
  KillByCommandLine 'java.exe' '*maestro.cli.AppKt*'
  KillByCommandLine 'node.exe' '*e2e*scripts*services.js*'

  # --- debug APK (-Build always rebuilds; built before the emulator boots so gradle does not compete with it) ----------
  if ($Build) {
    Step 'building debug APK: gradlew assembleDebug -PreactNativeArchitectures=x86_64 (ANDROID_HOME set)'
    $buildStart = Get-Date
    $g = Exec (Join-Path $App 'android\gradlew.bat') @('assembleDebug', '-PreactNativeArchitectures=x86_64') 1800 (Join-Path $art 'gradle.log') (Join-Path $art 'gradle.err.log') (Join-Path $App 'android')
    if ($g.TimedOut) { Fail 'gradle build timed out after 30 min (see gradle.log)' }
    if ($g.Code -ne 0) { Fail "gradle build failed, exit $($g.Code) (see gradle.log / gradle.err.log)" }
    if (-not (Test-Path $apk) -or (Get-Item $apk).LastWriteTime -lt $buildStart) { Fail "gradle succeeded but $apk was not refreshed" }
  }

  # --- emulator ---------------------------------------------------------------------------------------------
  $device = (Adb @('devices') 20) -split "`n" | Select-String -Pattern '^(\S+)\s+device\s*$' | Select-Object -First 1
  if (-not $device) {
    Step "cold-booting emulator $Avd"
    # -no-snapshot: always a clean cold boot, nothing saved (a stale quickboot snapshot would carry old app state / updates)
    # Started through WMI so it inherits none of our handles: with Start-Process the emulator keeps this script's stdout pipe open
    # and whoever captures our output (CI, an agent, `| Out-String`) never sees EOF while the emulator is up (-Prepare / -Keep).
    $emuCmd = "cmd.exe /c `"`"$emulatorExe`" -avd $Avd -no-snapshot -no-boot-anim -no-audio > `"$(Join-Path $art 'emulator.log')`" 2> `"$(Join-Path $art 'emulator.err.log')`"`""
    $created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $emuCmd; CurrentDirectory = $App }
    if ($created.ReturnValue -ne 0) { Fail "could not start the emulator (WMI return $($created.ReturnValue))" }
    $emuPid = [int]$created.ProcessId
    $startedEmulator = $true
    $until = (Get-Date).AddMinutes(5)
    while ($true) {
      if (-not (Get-Process -Id $emuPid -ErrorAction SilentlyContinue)) { Fail 'emulator exited during boot (see emulator.err.log)' }
      if ((Get-Date) -gt $until) { Fail 'emulator did not boot in 5 min' }
      if ((Adb @('shell', 'getprop', 'sys.boot_completed') 15).Trim() -eq '1') { break }
      Start-Sleep 3
    }
  }
  Step "device: $((Adb @('devices') 20) -split "`n" | Select-String 'device\s*$' | Select-Object -First 1)"
  if (-not (Wait-PackageManager 90)) { Fail 'package manager did not come up' }
  Step 'applying test-device settings (Play Store off, verifier off, animations off)'
  Set-DeviceTestSettings

  # --- app (debug build, so it loads JS from Metro) -----------------------------------------------------------
  if ($Build -or -not $Prepare) {
    $installed = (Adb @('shell', 'pm', 'list', 'packages', $appId) 30) -match "package:$appId\s*$"
    $debuggable = $false
    if ($installed -and -not $Build) { Adb @('shell', 'run-as', $appId, 'true') 15 | Out-Null; $debuggable = ($script:AdbCode -eq 0) }
    if ($Build -or -not $debuggable) {
      if (-not (Test-Path $apk)) { Fail "debug APK missing ($apk); run with -Build or build it: cd android; ./gradlew assembleDebug -PreactNativeArchitectures=x86_64" }
      if ($installed -and -not $Build) { Step 'replacing non-debug build of the app'; Adb @('uninstall', $appId) 60 | Out-Null }
      Install-Apk
    }
  }

  # --- let dex2oat / gms / package scanning finish before the first flow ---------------------------------------------
  Step "waiting for the device to settle (max $QuietMaxSeconds s)"
  $settle = Wait-DeviceQuiet $QuietMaxSeconds
  $l = $settle.Last
  $summary = "settle: {0} after {1}s; cpu {2}% dex2oat {3}; ram {4} MB total, {5} MB available; swap used {6} MB" -f $(if ($settle.Settled) { 'quiet' } else { 'NOT quiet (timeout)' }), $settle.Seconds, $l.Cpu, $l.Dex2oat, $l.RamTotalMB, $l.RamAvailMB, $l.SwapUsedMB
  Step $summary
  Set-Content (Join-Path $art 'device-state.txt') ($summary + "`n`n" + $l.Top)
  if ($Prepare) {
    Write-Host $l.Top
    Write-Host "Prepared. Emulator stays running (artifacts: $art)." -ForegroundColor Green
    $exitCode = 0
    return
  }

  # --- Metro ------------------------------------------------------------------------------------------------
  if (-not (WaitHttp 'http://localhost:8081/status' 1)) {
    Step 'starting Metro (npx expo start --port 8081)'
    $stdin = Join-Path $art 'stdin.txt'; New-Item -ItemType File -Force $stdin | Out-Null
    $metroProc = Start-Process -FilePath 'cmd.exe' -ArgumentList @('/c', 'npx expo start --port 8081') -WorkingDirectory $App -PassThru -WindowStyle Hidden `
      -RedirectStandardOutput (Join-Path $art 'metro.log') -RedirectStandardError (Join-Path $art 'metro.err.log') -RedirectStandardInput $stdin
    $startedMetro = $true
    if (-not (WaitHttp 'http://localhost:8081/status' 120)) { Fail 'Metro did not start (see metro.log)' }
  }
  Adb @('reverse', 'tcp:8081', 'tcp:8081') 15 | Out-Null
  Step 'bundling JS (fails fast if the working tree does not compile)'
  $bundle = Invoke-WebRequest -Uri 'http://localhost:8081/node_modules/expo/AppEntry.bundle?platform=android&dev=true&minify=false' -TimeoutSec 600 -SkipHttpErrorCheck
  if ($bundle.StatusCode -ne 200) {
    $msg = try { ($bundle.Content | ConvertFrom-Json).message } catch { "$($bundle.Content)".Substring(0, [Math]::Min(800, "$($bundle.Content)".Length)) }
    Fail "Metro could not bundle the app: $msg"
  }

  # --- database + backend + assertion API --------------------------------------------------------------------
  Adb @('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable') 15 | Out-Null
  $env:E2E_TIMEZONE = (Adb @('shell', 'getprop', 'persist.sys.timezone') 15).Trim()
  if (-not $env:E2E_TIMEZONE) { $env:E2E_TIMEZONE = 'UTC' }
  foreach ($port in 3919, 3929) { if (PortBusy $port) { Fail "port $port is busy (another e2e run? stop it first)" } }
  Step "recreating tkd_maestro and starting backend :3919 (timezone $env:E2E_TIMEZONE)"
  & node (Join-Path $E2E 'scripts\db-reset.js') 2>&1 | Out-File (Join-Path $art 'db-reset.log')
  if ($LASTEXITCODE) { Fail 'db-reset failed (see db-reset.log)' }
  $services = Start-Process -FilePath 'node' -ArgumentList @((Join-Path $E2E 'scripts\services.js'), '--seed') -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $art 'services.log') -RedirectStandardError (Join-Path $art 'services.err.log')
  if (-not (WaitHttp 'http://127.0.0.1:3929/health' 90)) { Fail 'backend/seed did not come up (see services.log, services.err.log)' }

  # --- Maestro -----------------------------------------------------------------------------------------------
  $envArgs = Get-Content (Join-Path $E2E '.env.e2e') | Where-Object { $_ -match '^E2E_\w+=' } | ForEach-Object { '-e'; $_ }
  [string[]]$targets = if ($Flow) { $Flow | ForEach-Object { Join-Path $E2E $_ } } else { @(Join-Path $E2E 'flows') }
  $env:JAVA_TOOL_OPTIONS = '-Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8'
  $report = Join-Path $art 'report.xml'
  Step "running Maestro: $($targets -join ', ')"
  $flowsWatch = [Diagnostics.Stopwatch]::StartNew()
  # Java is called directly: maestro.bat (cmd.exe) mangles '-e KEY=http://…' arguments.
  & $java --enable-native-access=ALL-UNNAMED -classpath (Join-Path $maestroHome 'lib\*') maestro.cli.AppKt test --no-ansi --format junit --output $report --test-output-dir (Join-Path $art 'maestro') @envArgs @targets 2>&1 |
    Where-Object { $_ -notmatch 'Picked up JAVA_TOOL_OPTIONS' } | Tee-Object -FilePath (Join-Path $art 'maestro.log')
  $exitCode = $LASTEXITCODE
  $flowsWatch.Stop()

  # --- summary -----------------------------------------------------------------------------------------------
  if (Test-Path $report) {
    [xml]$xml = Get-Content $report -Raw
    $rows = foreach ($case in $xml.SelectNodes('//testcase')) {
      $failure = $case.SelectSingleNode('failure')
      [pscustomobject]@{ Flow = $case.name; Result = $(if ($failure) { 'FAIL' } else { 'PASS' }); Seconds = [math]::Round([double]$case.time, 1)
        Detail = $(if ($failure) { ("$($failure.message) $($failure.InnerText)" -replace '\s+', ' ').Trim().Substring(0, [Math]::Min(160, ("$($failure.message) $($failure.InnerText)" -replace '\s+', ' ').Trim().Length)) } else { '' }) }
    }
    Write-Host ''
    $rows | Format-Table -AutoSize | Out-String -Width 250 | Write-Host
    $passed = @($rows | Where-Object Result -eq 'PASS').Count
    Write-Host ("{0}/{1} flows passed; flows {2:n0}s, total {3:n0}s. Artifacts: {4}" -f $passed, @($rows).Count, $flowsWatch.Elapsed.TotalSeconds, $total.Elapsed.TotalSeconds, $art) `
      -ForegroundColor $(if ($exitCode -eq 0) { 'Green' } else { 'Red' })
  }
}
finally {
  # Runs on success, failure, Ctrl+C and when Maestro was killed. Every step is best-effort and time-limited, so it cannot hang.
  $ErrorActionPreference = 'Continue'
  Step 'cleaning up'
  try { KillByCommandLine 'java.exe' '*maestro.cli.AppKt*' } catch { }                 # Maestro (also the one a Ctrl+C left behind)
  try { if ($services) { KillTree $services.Id }; KillByCommandLine 'node.exe' '*e2e*scripts*services.js*' } catch { }
  try {
    Adb @('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable') 10 | Out-Null
    Adb @('shell', 'am', 'force-stop', 'dev.mobile.maestro') 10 | Out-Null          # Maestro's on-device driver
    Adb @('forward', '--remove', 'tcp:7001') 10 | Out-Null
  } catch { }
  $keepEmulator = $Keep -or ($Prepare -and $exitCode -eq 0)
  try {
    if (-not $Keep) {
      Adb @('reverse', '--remove', 'tcp:8081') 10 | Out-Null
      if ($metroProc) { KillTree $metroProc.Id }
      if ($startedMetro) { Get-NetTCPConnection -LocalPort 8081 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { KillTree $_.OwningProcess } }
    }
  } catch { }
  try {
    if ($startedEmulator -and -not $keepEmulator) {
      Adb @('emu', 'kill') 15 | Out-Null
      $gone = (Get-Date).AddSeconds(20)
      while ((Get-Process -Id $emuPid -ErrorAction SilentlyContinue) -and (Get-Date) -lt $gone) { Start-Sleep 1 }
      if (Get-Process -Id $emuPid -ErrorAction SilentlyContinue) { KillTree $emuPid }
    }
  } catch { }
}
exit $exitCode
