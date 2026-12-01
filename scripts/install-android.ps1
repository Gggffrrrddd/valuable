<#
  Install the freshly built Valuable debug APK on a USB-connected phone.

  Usage (from the project root):
    powershell -ExecutionPolicy Bypass -File scripts\install-android.ps1
    powershell -ExecutionPolicy Bypass -File scripts\install-android.ps1 -Build
    powershell -ExecutionPolicy Bypass -File scripts\install-android.ps1 -Serial R9ZTC089PPA
    powershell -ExecutionPolicy Bypass -File scripts\install-android.ps1 -Fresh

  -Build  rebuild the web bundle, sync it into android/, then assemble the APK
  -Fresh  uninstall the old app first (fixes INSTALL_FAILED_UPDATE_INCOMPATIBLE)
  -Wait   seconds to wait for the phone to authorize USB debugging (default 120)
#>
[CmdletBinding()]
param(
  [string]$Apk = "",
  [string]$Serial = "",
  [int]$Wait = 120,
  [switch]$Build,
  [switch]$Fresh
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$AndroidDir = Join-Path $ProjectRoot "android"
$PackageId = "com.brightcreators.valuable"
$LaunchActivity = "com.brightcreators.valuable/.MainActivity"

if (-not $Apk) {
  $Apk = Join-Path $AndroidDir "app\build\outputs\apk\debug\app-debug.apk"
}

function Find-Adb {
  $candidates = @()
  if ($env:ANDROID_HOME) { $candidates += (Join-Path $env:ANDROID_HOME "platform-tools\adb.exe") }
  if ($env:ANDROID_SDK_ROOT) { $candidates += (Join-Path $env:ANDROID_SDK_ROOT "platform-tools\adb.exe") }
  $candidates += (Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe")
  $candidates += "C:\Android\platform-tools\adb.exe"
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path $candidate)) { return $candidate }
  }
  $onPath = Get-Command adb -ErrorAction SilentlyContinue
  if ($onPath) { return $onPath.Source }
  throw "adb.exe was not found. Install Android platform-tools or set ANDROID_HOME."
}

function Invoke-Build {
  if (-not $env:JAVA_HOME) {
    $jdk = Get-ChildItem (Join-Path $env:USERPROFILE ".jdks") -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like "jbr-21*" -or $_.Name -like "jdk-21*" } |
      Select-Object -First 1
    if ($jdk) {
      $env:JAVA_HOME = $jdk.FullName
      Write-Host ("Using JAVA_HOME=" + $env:JAVA_HOME) -ForegroundColor DarkGray
    }
  }
  Push-Location $ProjectRoot
  try {
    Write-Host "Building the web bundle..." -ForegroundColor Cyan
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed." }
    Write-Host "Syncing into the Android project..." -ForegroundColor Cyan
    & npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "npx cap sync android failed." }
  } finally {
    Pop-Location
  }
  Push-Location $AndroidDir
  try {
    Write-Host "Assembling the debug APK..." -ForegroundColor Cyan
    & (Join-Path $AndroidDir "gradlew.bat") assembleDebug --console=plain
    if ($LASTEXITCODE -ne 0) { throw "gradlew assembleDebug failed." }
  } finally {
    Pop-Location
  }
}

if ($Build) { Invoke-Build }

if (-not (Test-Path $Apk)) {
  throw "APK not found: $Apk  (run this script with -Build, or build the app first)"
}

$apkInfo = Get-Item $Apk
Write-Host ("APK  : " + $apkInfo.FullName)
Write-Host ("Size : " + [math]::Round($apkInfo.Length / 1MB, 1) + " MB, built " + $apkInfo.LastWriteTime)

$adb = Find-Adb
& $adb start-server | Out-Null

# Wait for exactly one authorized device (handles the "Allow USB debugging?" prompt).
$deadline = (Get-Date).AddSeconds($Wait)
$chosen = $null
$lastHint = ""
while (-not $chosen) {
  $entries = @()
  foreach ($line in (& $adb devices)) {
    if ($line -match "^\s*(\S+)\s+(device|unauthorized|offline|bootloader|recovery)\s*$") {
      $entries += [pscustomobject]@{ Serial = $Matches[1]; State = $Matches[2] }
    }
  }
  if ($Serial) {
    $match = $entries | Where-Object { $_.Serial -eq $Serial }
    if ($match -and $match.State -eq "device") { $chosen = $Serial }
  } else {
    $ready = @($entries | Where-Object { $_.State -eq "device" })
    if ($ready.Count -eq 1) {
      $chosen = $ready[0].Serial
    } elseif ($ready.Count -gt 1) {
      throw ("More than one phone is attached. Pass -Serial " + (($ready | ForEach-Object { $_.Serial }) -join " or "))
    }
  }

  if ($chosen) { break }

  $hint = ""
  if (@($entries | Where-Object { $_.State -eq "unauthorized" }).Count -gt 0) {
    $hint = "Unlock the phone and tap Allow on the prompt: Allow USB debugging?"
  } elseif ($entries.Count -eq 0) {
    $hint = "Waiting for a phone over USB... (check the cable and that USB debugging is on)"
  } else {
    $hint = "Waiting for the phone: " + (($entries | ForEach-Object { $_.Serial + "=" + $_.State }) -join ", ")
  }
  if ($hint -ne $lastHint) {
    Write-Host $hint -ForegroundColor Yellow
    $lastHint = $hint
  }

  if ((Get-Date) -gt $deadline) {
    throw ("No authorized phone after " + $Wait + " s. Enable Developer options > USB debugging, accept the prompt, then run this script again.")
  }
  Start-Sleep -Seconds 3
}

Write-Host ("Device: " + $chosen) -ForegroundColor Green
$model = (& $adb -s $chosen shell getprop ro.product.model | Out-String).Trim()
$release = (& $adb -s $chosen shell getprop ro.build.version.release | Out-String).Trim()
Write-Host ("Phone: " + $model + " (Android " + $release + ")")

if ($Fresh) {
  Write-Host "Uninstalling the previous build..." -ForegroundColor Cyan
  & $adb -s $chosen uninstall $PackageId | Out-Null
}

Write-Host "Installing the new version (this can take a minute)..." -ForegroundColor Cyan
$install = & $adb -s $chosen install -r -d "$Apk" 2>&1
$installText = ($install | Out-String).Trim()
Write-Host $installText
if ($LASTEXITCODE -ne 0 -or $installText -notmatch "Success") {
  if ($installText -match "INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures do not match") {
    throw "The installed app was signed with a different key. Run this script again with -Fresh."
  }
  throw "adb install failed."
}

Write-Host "Launching Valuable..." -ForegroundColor Cyan
& $adb -s $chosen shell am force-stop $PackageId | Out-Null
& $adb -s $chosen shell am start -n $LaunchActivity | Out-Null

$versionLine = (& $adb -s $chosen shell dumpsys package $PackageId | Select-String -Pattern "versionName=" | Select-Object -First 1)
$versionName = "unknown"
if ($versionLine) { $versionName = ($versionLine.ToString() -replace ".*versionName=", "").Trim() }
Write-Host ("Installed version: " + $versionName) -ForegroundColor Green
Write-Host ("Done. Valuable " + $versionName + " is running on the phone.") -ForegroundColor Green

