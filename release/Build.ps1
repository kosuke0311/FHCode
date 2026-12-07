[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$build = Join-Path $root '.build'
$out = Join-Path $build 'release'
[IO.Directory]::CreateDirectory($out) | Out-Null
function Get-Verified([string]$name, [string]$uri, [string]$sha) {
    $file = Join-Path $build $name
    if (!(Test-Path -LiteralPath $file)) {
        curl.exe -fL --retry 2 -o "$file.part" $uri
        if ($LASTEXITCODE -or (Get-FileHash -LiteralPath "$file.part").Hash -ne $sha) { throw "Download verification failed: $name" }
        Move-Item -LiteralPath "$file.part" -Destination $file
    }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $sha) { throw "Checksum mismatch: $name" }
    return $file
}
$archive = Get-Verified 'codium.zip' 'https://github.com/VSCodium/vscodium/releases/download/1.143.17232/VSCodium-win32-x64-1.143.17232.zip' 'a1090868af8ac0ac04c22d79fdd02246fa115a78daf38a741d8db06df1753c1d'
$vsix = Get-Verified 'vscode-language-pack-ja-1.131.0.vsix' 'https://open-vsx.org/api/MS-CEINTL/vscode-language-pack-ja/1.131.0/file/MS-CEINTL.vscode-language-pack-ja-1.131.0.vsix' 'fae5a90170d48121bd8fe246d7d8ecbdab5bf88f21a0d58c94a3cc3af8c0f601'
# Build from the pristine archive. The local editor tree may contain user data.
$stage = Join-Path $out ([guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($stage) | Out-Null
try {
    tar.exe -xf $archive -C $stage
    if ($LASTEXITCODE) { throw 'Editor extraction failed' }
    $node = Join-Path $root 'runtime\.runtime\node-v24.23.0-win-x64\node.exe'
    if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe -ErrorAction Stop).Source }
    & $node (Join-Path $root 'host\install.mjs') $stage
    if ($LASTEXITCODE) { throw 'Editor integration failed' }
    Remove-Item -LiteralPath (Join-Path $stage 'VSCodium.exe')
    foreach ($name in @('bin\codium','bin\codium.cmd')) {
        $bin = Join-Path $stage $name
        [IO.File]::WriteAllText($bin,[IO.File]::ReadAllText($bin).Replace('VSCodium.exe','FHCode.exe'))
    }
    $bundle = Join-Path $stage 'resources\fhcode'
    [IO.Directory]::CreateDirectory($bundle) | Out-Null
    foreach ($name in @('Runtime.ps1','windows_acp.py','chatgpt_login.py','update_runtime.py','test_chatgpt.py')) {
        Copy-Item -LiteralPath (Join-Path $root "runtime\$name") -Destination $bundle
    }
    # Windows PowerShell 5 reads non-ASCII scripts as UTF-8 when a BOM is present.
    [IO.File]::WriteAllText((Join-Path $bundle 'FirstRun.ps1'), [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'FirstRun.ps1')), [Text.UTF8Encoding]::new($true))
    foreach ($name in @('setup.mjs','setup.html')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $bundle
    }
    Copy-Item -LiteralPath $vsix -Destination (Join-Path $bundle 'ja.vsix')
    & $node (Join-Path $PSScriptRoot 'test-first-window.mjs') (Join-Path $stage 'FHCode.exe')
    if ($LASTEXITCODE) { throw 'Packaged first-run window failed' }
    $zip = Join-Path $out 'FHCode-win-x64.zip'
    tar.exe -a -cf "$stage.zip" -C $stage .
    if ($LASTEXITCODE) { throw 'Packaging failed' }
    & (Join-Path $PSScriptRoot 'Test-Release.ps1') -File "$stage.zip"
    Move-Item -LiteralPath "$stage.zip" -Destination $zip -Force
    $digest = (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText("$zip.sha256","$digest  FHCode-win-x64.zip" + [Environment]::NewLine,[Text.Encoding]::ASCII)
    Write-Output $zip
} finally {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ([IO.Path]::GetDirectoryName($resolved) -eq (Resolve-Path -LiteralPath $out).Path -and [IO.Path]::GetFileName($resolved) -match '^[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
