#requires -Version 7
<#
.SYNOPSIS
  TKDapp Maestro e2e suite: local DB + backend, emulator, Metro, all flows, pass/fail summary.

.EXAMPLE
  pwsh e2e/run.ps1                                  # whole suite
  pwsh e2e/run.ps1 -Flow flows/02_attendance_burst.yaml
  pwsh e2e/run.ps1 -Keep                            # leave emulator / Metro running for the next run

  Only touches the disposable database tkd_maestro and a backend on port 3919 (see e2e/README.md).
#>
param(
  [string[]]$Flow,                         # flow files (relative to e2e/); default: every flow in flows/ (order from flows/config.yaml)
  [switch]$Keep,                           # keep the emulator and Metro running afterwards (they are stopped only if this script started them)
  [string]$Avd = $(if ($env:E2E_AVD) { $env:E2E_AVD } else { 'TKDapp_Pilot_API36' }),
  [switch]$Build                           # build the debug APK if it is missing
)
$ErrorActionPreference = 'Stop'
if ($Flow) { $Flow = @($Flow | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }  # `pwsh -File` passes "a,b" as one string
$total = [Diagnostics.Stopwatch]::StartNew()
$E2E = $PSScriptRoot
$App = Split-Path $E2E -Parent
$Sdk = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$env:ANDROID_HOME = $Sdk; $env:ANDROID_SDK_ROOT = $Sdk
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

$startedEmulator = $false; $metroProc = $null; $services = $null; $exitCode = 1
try {
  foreach ($tool in @($adb, $maestro)) { if (-not (Test-Path $tool)) { Fail "not found: $tool" } }

  # --- emulator ---------------------------------------------------------------------------------------------
  $device = (& $adb devices) | Select-String -Pattern '^(\S+)\s+device$' | Select-Object -First 1
  if (-not $device) {
    Step "starting emulator $Avd"
    Start-Process -FilePath $emulatorExe -ArgumentList @('-avd', $Avd, '-no-snapshot-save', '-no-boot-anim', '-no-audio') `
      -RedirectStandardOutput (Join-Path $art 'emulator.log') -RedirectStandardError (Join-Path $art 'emulator.err.log') | Out-Null
    $startedEmulator = $true
    & $adb wait-for-device
    $until = (Get-Date).AddMinutes(4)
    while ((& $adb shell getprop sys.boot_completed 2>$null) -ne '1') { if ((Get-Date) -gt $until) { Fail 'emulator did not boot in 4 min' }; Start-Sleep 2 }
  }
  Step "device: $((& $adb devices) | Select-String 'device$' | Select-Object -First 1)"

  # --- app (debug build, so it loads JS from Metro) -----------------------------------------------------------
  $installed = (& $adb shell pm list packages $appId) -match "package:$appId$"
  $debuggable = $false
  if ($installed) { & $adb shell run-as $appId true 2>&1 | Out-Null; $debuggable = ($LASTEXITCODE -eq 0) }
  if (-not $debuggable) {
    if (-not (Test-Path $apk)) {
      if (-not $Build) { Fail "debug APK missing ($apk); run with -Build or build it: cd android; ./gradlew assembleDebug -PreactNativeArchitectures=x86_64" }
      Step 'building debug APK'
      Push-Location (Join-Path $App 'android'); try { & ./gradlew.bat assembleDebug -PreactNativeArchitectures=x86_64 | Out-File (Join-Path $art 'gradle.log') } finally { Pop-Location }
    }
    if ($installed) { Step 'replacing non-debug build of the app'; & $adb uninstall $appId | Out-Null }
    Step 'installing debug APK'; & $adb install -r $apk | Out-Null
  }

  # --- Metro ------------------------------------------------------------------------------------------------
  if (-not (WaitHttp 'http://localhost:8081/status' 1)) {
    Step 'starting Metro (npx expo start --port 8081)'
    $stdin = Join-Path $art 'stdin.txt'; New-Item -ItemType File -Force $stdin | Out-Null
    $metroProc = Start-Process -FilePath 'cmd.exe' -ArgumentList @('/c', 'npx expo start --port 8081') -WorkingDirectory $App -PassThru -WindowStyle Hidden `
      -RedirectStandardOutput (Join-Path $art 'metro.log') -RedirectStandardError (Join-Path $art 'metro.err.log') -RedirectStandardInput $stdin
    if (-not (WaitHttp 'http://localhost:8081/status' 120)) { Fail 'Metro did not start (see metro.log)' }
  }
  & $adb reverse tcp:8081 tcp:8081 | Out-Null
  Step 'bundling JS (fails fast if the working tree does not compile)'
  $bundle = Invoke-WebRequest -Uri 'http://localhost:8081/node_modules/expo/AppEntry.bundle?platform=android&dev=true&minify=false' -TimeoutSec 600 -SkipHttpErrorCheck
  if ($bundle.StatusCode -ne 200) {
    $msg = try { ($bundle.Content | ConvertFrom-Json).message } catch { "$($bundle.Content)".Substring(0, [Math]::Min(800, "$($bundle.Content)".Length)) }
    Fail "Metro could not bundle the app: $msg"
  }

  # --- database + backend + assertion API --------------------------------------------------------------------
  & $adb shell cmd connectivity airplane-mode disable | Out-Null
  $env:E2E_TIMEZONE = "$(& $adb shell getprop persist.sys.timezone)".Trim()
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
  Step 'cleaning up'
  & $adb shell cmd connectivity airplane-mode disable 2>$null | Out-Null
  if ($services) { & taskkill.exe /T /F /PID $services.Id 2>$null | Out-Null }
  if (-not $Keep) {
    if ($metroProc) { & taskkill.exe /T /F /PID $metroProc.Id 2>$null | Out-Null; & $adb reverse --remove tcp:8081 2>$null | Out-Null }
    if ($startedEmulator) { & $adb emu kill 2>$null | Out-Null }
  }
}
exit $exitCode
