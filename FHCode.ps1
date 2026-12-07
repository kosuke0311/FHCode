[CmdletBinding()]
param([ValidateSet('Start','Prepare','Login')][string]$Action='Start',[string]$Folder,
      [ValidateSet('Copilot','ChatGPT')][string]$Provider='Copilot')
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$build=Join-Path $root '.build'
$runtime=Join-Path $root 'runtime'
$appData=Join-Path $env:LOCALAPPDATA 'FHCode'
$legacyData=Join-Path $env:LOCALAPPDATA 'FSCode'
# Stored chat working directories can contain absolute paths inside the old profile.
if (!(Test-Path -LiteralPath $appData) -and (Test-Path -LiteralPath (Join-Path $legacyData 'UserData') -PathType Container)) {
    $appData=$legacyData
}
$profileDir=Join-Path $appData 'UserData'
$dist=Join-Path $build 'FHCode'
$exe=Join-Path $dist 'VSCodium.exe'
try {
    if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { throw 'FHCode currently supports Windows x64.' }
    if ($Folder) { $Folder=(Resolve-Path -LiteralPath $Folder).Path; if (-not [IO.Directory]::Exists($Folder)){throw 'Choose an existing folder.'} }
    $runtimeAction=if ($Action -eq 'Prepare'){'Prepare'}else{'Login'}
    & powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File (Join-Path $runtime 'Runtime.ps1') -Action $runtimeAction -Provider $Provider
    if ($LASTEXITCODE){throw 'Freehand runtime setup failed.'}
    if ($Action -eq 'Login'){return}
    [IO.Directory]::CreateDirectory($build) | Out-Null
    $lock=[IO.File]::Open((Join-Path $build 'install.lock'),'OpenOrCreate','ReadWrite','None')
    try {
        if (-not (Test-Path -LiteralPath $exe)) {
            $zip=Join-Path $build 'codium.zip'
            $sha='a1090868af8ac0ac04c22d79fdd02246fa115a78daf38a741d8db06df1753c1d'
            if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip).Hash -ne $sha) {
                $url='https://github.com/VSCodium/vscodium/releases/download/1.143.17232/VSCodium-win32-x64-1.143.17232.zip'
                curl.exe -fL --retry 2 -o "$zip.part" $url
                if ($LASTEXITCODE -or (Get-FileHash -LiteralPath "$zip.part").Hash -ne $sha){throw 'VSCodium archive verification failed.'}
                Move-Item -LiteralPath "$zip.part" -Destination $zip -Force
            }
            $staging=Join-Path $build ([guid]::NewGuid().ToString())
            Expand-Archive -LiteralPath $zip -DestinationPath $staging
            [IO.Directory]::Move($staging,$dist)
        }
        $node=Join-Path $runtime '.runtime\node-v24.23.0-win-x64\node.exe'
        & $node (Join-Path $root 'host\install.mjs')
        if ($LASTEXITCODE){throw 'Installing the local provider failed.'}
    } finally {$lock.Dispose()}
    if ($Action -eq 'Prepare'){return}
    $settingsDir=Join-Path $profileDir 'User'
    [IO.Directory]::CreateDirectory($settingsDir) | Out-Null
    $settings=Join-Path $settingsDir 'settings.json'
    if (-not (Test-Path -LiteralPath $settings)) {
        [IO.File]::WriteAllText($settings, '{"chat.agentHost.allowSignedOutWhenUsable":true}')
    }
    $env:FHCODE_RUNTIME=$runtime
    $arguments=@('--user-data-dir', $profileDir, '--extensions-dir', (Join-Path $appData 'Extensions'), '--agents')
    if ($Folder){$arguments+=$Folder}
    & $exe @arguments
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
