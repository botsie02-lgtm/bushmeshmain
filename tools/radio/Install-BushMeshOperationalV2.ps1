# Requires an approved artifact ZIP and independently verified SHA-256.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$ArtifactZip,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{40}$')][string]$ExpectedCommit,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedApkSha256,
  [string]$Serial
)
$ErrorActionPreference = 'Stop'
$adb = (Get-Command adb -ErrorAction Stop).Source
$package = 'com.bushmeshmain.radioredesign'
$work = Join-Path ([IO.Path]::GetTempPath()) ('BushMesh-' + [Guid]::NewGuid().ToString('N'))
function Invoke-Adb {
  param([string[]]$Arguments)
  $output = & $adb @Arguments 2>&1
  if ($LASTEXITCODE -ne 0) { throw ($output -join [Environment]::NewLine) }
  return $output
}
try {
  Expand-Archive -LiteralPath $ArtifactZip -DestinationPath $work
  $source = @(Get-ChildItem $work -Recurse -Filter SOURCE-COMMIT.txt -File)
  if ($source.Count -ne 1 -or (Get-Content $source[0].FullName -Raw).Trim() -ne $ExpectedCommit) {throw 'Packaged source commit mismatch.'}
  $apk = @(Get-ChildItem $work -Recurse -Filter bushmesh-radio-redesign.apk -File)
  if ($apk.Count -ne 1) {throw 'Expected exactly one BushMesh APK.'}
  $actual = (Get-FileHash -LiteralPath $apk[0].FullName -Algorithm SHA256).Hash
  if ($actual -ne $ExpectedApkSha256) {throw 'Independent APK SHA-256 mismatch.'}
  $manifest = Join-Path $source[0].DirectoryName 'SHA256SUMS'
  $matches = @(Get-Content -LiteralPath $manifest | Where-Object {$_ -match '^([a-fA-F0-9]{64})\s+\*?bushmesh-radio-redesign\.apk$'})
  if ($matches.Count -ne 1 -or ($matches[0] -split '\s+')[0] -ne $actual) {throw 'Packaged APK checksum mismatch.'}
  $devices = @(Invoke-Adb -Arguments @('devices') | ForEach-Object {if ($_ -match '^([^\s]+)\s+device\s*$') {$Matches[1]}})
  if (-not $Serial) {if ($devices.Count -ne 1) {throw 'Connect exactly one authorised Android device or supply -Serial.'}; $Serial = $devices[0]}
  if ($devices -notcontains $Serial) {throw 'Requested device is not authorised and online.'}
  Write-Host "Verified source $ExpectedCommit, APK SHA-256 $actual, device $Serial"
  # Upgrade only. Never uninstall, clear data or downgrade.
  $install = Invoke-Adb -Arguments @('-s',$Serial,'install','-r',$apk[0].FullName)
  if (($install -join ' ') -notmatch 'Success') {throw 'ADB did not confirm installation.'}
  Invoke-Adb -Arguments @('-s',$Serial,'shell','pm','path',$package) | Write-Host
  Invoke-Adb -Arguments @('-s',$Serial,'shell','am','start','-n',"$package/com.bushmeshmain.MainActivity") | Write-Host
} finally {
  if (Test-Path -LiteralPath $work) {Remove-Item -LiteralPath $work -Recurse -Force}
}
