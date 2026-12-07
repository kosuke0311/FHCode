[CmdletBinding()]
param([ValidateSet('Start','Prepare','Login')][string]$Action='Start',[string]$Folder,
      [ValidateSet('Copilot','ChatGPT')][string]$Provider='Copilot', [string]$Locale='ja')
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$build=Join-Path $root '.build'
$runtime=Join-Path $root 'runtime'
$appData=Join-Path $env:LOCALAPPDATA 'FHCode'
$profileDir=Join-Path $appData 'UserData'
$dist=Join-Path $build 'FHCode'
$exe=Join-Path $dist 'VSCodium.exe'
function Install-JapaneseLanguagePack {
    $id='ms-ceintl.vscode-language-pack-ja'
    $version='1.131.0'
    $extensionDir=Join-Path $appData 'Extensions'
    $index=Join-Path $extensionDir 'extensions.json'
    if (Test-Path -LiteralPath $index) {
        $installed=Get-Content -Raw -LiteralPath $index | ConvertFrom-Json
        foreach ($entry in $installed) {
            if ($entry.identifier.id -ieq $id -and $entry.relativeLocation -and
                (Test-Path -LiteralPath (Join-Path $extensionDir "$($entry.relativeLocation)\package.json"))) {return}
        }
    }
    $vsix=Join-Path $build "vscode-language-pack-ja-$version.vsix"
    $hash='fae5a90170d48121bd8fe246d7d8ecbdab5bf88f21a0d58c94a3cc3af8c0f601'
    if (!(Test-Path -LiteralPath $vsix) -or (Get-FileHash -LiteralPath $vsix).Hash -ne $hash) {
        $url="https://open-vsx.org/api/MS-CEINTL/vscode-language-pack-ja/$version/file/MS-CEINTL.vscode-language-pack-ja-$version.vsix"
        curl.exe -fL --retry 2 -o "$vsix.part" $url
        if ($LASTEXITCODE -or (Get-FileHash -LiteralPath "$vsix.part").Hash -ne $hash) {throw 'Japanese language pack verification failed.'}
        Move-Item -LiteralPath "$vsix.part" -Destination $vsix -Force
    }
    & (Join-Path $dist 'bin\codium.cmd') --user-data-dir $profileDir --extensions-dir $extensionDir --install-extension $vsix
    if ($LASTEXITCODE) {throw 'Japanese language pack installation failed.'}
}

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
        Install-JapaneseLanguagePack
        $editor=Join-Path $dist 'FHCode.exe'
        $link=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $root 'FHCode.lnk'))
        if ($link.TargetPath -ne $editor -or $link.WindowStyle -ne 1) {
            $link.TargetPath=$editor
            $link.WorkingDirectory=$root
            $link.WindowStyle=1
            $link.Save()
        }
    } finally {$lock.Dispose()}
    $settingsDir=Join-Path $profileDir 'User'
    [IO.Directory]::CreateDirectory($settingsDir) | Out-Null
    $settings=Join-Path $settingsDir 'settings.json'
    if (-not (Test-Path -LiteralPath $settings)) {
        [IO.File]::WriteAllText($settings, '{"chat.agentHost.allowSignedOutWhenUsable":true}')
    }
    if ($Action -eq 'Prepare'){return}
    $env:FHCODE_RUNTIME=$runtime
    $arguments=@('--user-data-dir', $profileDir, '--extensions-dir', (Join-Path $appData 'Extensions'), '--locale', $Locale, '--agents')
    if ($Folder){$arguments+=$Folder}
    & $exe @arguments
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
