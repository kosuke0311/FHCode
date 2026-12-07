[CmdletBinding()]
param(
    [ValidateSet('Prepare', 'Login')]
    [string]$Action = 'Prepare',
    [ValidateSet('Copilot','ChatGPT')][string]$Provider = 'Copilot'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = $PSScriptRoot
$runtime = if ($env:FHCODE_RUNTIME_DATA) { $env:FHCODE_RUNTIME_DATA } else { Join-Path $root '.runtime' }
$python = Join-Path $runtime 'cpython\python.exe'
$uv = Join-Path $runtime 'uv.exe'
$env:UV_CACHE_DIR = Join-Path $runtime 'uv-cache'
$env:npm_config_cache = Join-Path $runtime 'npm-cache'
$env:PYTHONUTF8 = '1'
$arm = ($env:PROCESSOR_ARCHITEW6432 -eq 'ARM64' -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64')
$arch = if ($arm) { 'arm64' } else { 'x64' }
$nodeName = "node-v24.23.0-win-$arch"
$nodeDir = Join-Path $runtime $nodeName
$node = Join-Path $nodeDir 'node.exe'

function Check-Exit([string]$what) {
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)." }
}

function Get-Archive([string]$url, [string]$sha, [string]$archive) {
    if ((Test-Path -LiteralPath $archive) -and (Get-FileHash -LiteralPath $archive).Hash -eq $sha) { return }
    $partial = "$archive.part"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $partial
    if ((Get-FileHash -LiteralPath $partial).Hash -ne $sha) { throw "Checksum mismatch for $url" }
    Move-Item -LiteralPath $partial -Destination $archive -Force
}

function Enable-CopilotUserLogin {
    # In SDK 2.0.6 the empty host does not read the signed-in Windows user's
    # credentials. Freehand already supplies its own prompt and tool allowlist.
    $bridge = Join-Path $runtime 'cpython\Lib\site-packages\freehand\copilot_bridge.py'
    $source = [IO.File]::ReadAllText($bridge)
    $from = 'client = CopilotClient(mode="empty", runtime=RuntimeConnection.for_inprocess('
    $to = 'client = CopilotClient(mode="coding-agent", runtime=RuntimeConnection.for_inprocess('
    if ($source.Contains($to)) { return }
    if (-not $source.Contains($from)) { throw 'Unexpected version of the Freehand Copilot bridge.' }
    $pending = "$bridge.tmp"
    [IO.File]::WriteAllText($pending, $source.Replace($from, $to), [Text.UTF8Encoding]::new($false))
    [IO.File]::Replace($pending, $bridge, "$bridge.upstream")
}

function Confirm-CopilotLogin {
    & $python -c "from freehand.runtime import copilot; s = copilot.invoke('status'); copilot.remember(s); raise SystemExit(0 if s.get('authenticated') else 1)"
    return ($LASTEXITCODE -eq 0)
}

function Install-Runtime {
    if (-not (Test-Path -LiteralPath $uv)) {
        Write-Host 'Downloading uv for Windows...'
        $wheelTag = if ($arm) { 'win_arm64.whl' } else { 'win_amd64.whl' }
        $release = Invoke-RestMethod 'https://pypi.org/pypi/uv/0.13.13/json'
        $wheel = $release.urls | Where-Object { $_.filename.EndsWith($wheelTag) } | Select-Object -First 1
        if (-not $wheel) { throw "No uv package for $arch" }
        $archive = Join-Path $runtime 'uv.zip'
        Get-Archive $wheel.url $wheel.digests.sha256 $archive
        Expand-Archive -LiteralPath $archive -DestinationPath (Join-Path $runtime 'uv-dist') -Force
        $binary = Get-ChildItem (Join-Path $runtime 'uv-dist') -Recurse -Filter uv.exe | Select-Object -First 1
        Copy-Item -LiteralPath $binary.FullName -Destination $uv
    }
    $pythonDir = Split-Path -Parent $python
    $pythonReady = Join-Path $pythonDir '3.13.14.ready'
    if (-not (Test-Path -LiteralPath $pythonReady)) {
        Write-Host 'Preparing the signed Windows distribution of Python 3.13...'
        $pyArch = if ($arm) { 'arm64' } else { 'amd64' }
        $file = "python-3.13.14-embed-$pyArch.zip"
        $sha = if ($arm) { '8b5bfc935a24b55c17410aa0b21016ebeee225c96addf008d1d3cd83ff52eb43' } else { '90b4e5b9898b72d744650524bff92377c367f44bd5fbd09e3148656c080ad907' }
        $archive = Join-Path $runtime $file
        Get-Archive "https://www.python.org/ftp/python/3.13.14/$file" $sha $archive
        Expand-Archive -LiteralPath $archive -DestinationPath $pythonDir -Force
        [IO.File]::WriteAllLines((Join-Path $pythonDir 'python313._pth'), @('python313.zip', '.', 'Lib\site-packages', 'import site'))
        [IO.File]::WriteAllText($pythonReady, 'ready')
    }
    $revision = '662dccfb2f41dda283d1cc2bd788992698f23c9a'
    $marker = Join-Path $runtime "freehand-$revision.ready"
    if (-not (Test-Path -LiteralPath $marker)) {
        Write-Host 'Installing the Windows Freehand preview and Copilot SDK...'
        $source = Join-Path $runtime 'freehand.zip'
        Get-Archive "https://codeload.github.com/forlayo/FreeHand/zip/$revision" '79efb26aa267d0c27492c3885b6ff843a78179bfaf1f78fdc4778ea359aa6a27' $source
        $sourceUri = ([uri]$source).AbsoluteUri
        & $uv pip install --python $python --target (Join-Path $pythonDir 'Lib\site-packages') "freehand-ai[copilot] @ $sourceUri"
        Check-Exit 'Freehand installation'
        & $python -I -c 'from freehand import control, session; import copilot'
        Check-Exit 'Freehand import'
        [IO.File]::WriteAllText($marker, $revision)
    }
    Enable-CopilotUserLogin
    if (-not (Test-Path -LiteralPath (Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js')) -or
        -not (Test-Path -LiteralPath $node)) {
        Write-Host 'Downloading portable Node.js...'
        $sha = if ($arm) { 'aae1d7736df4a9ba8d29aa4e15690b067f3444d19c1988ffddc9edfa7e9fc348' } else { '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772' }
        $archive = Join-Path $runtime "$nodeName.zip"
        Get-Archive "https://nodejs.org/dist/v24.23.0/$nodeName.zip" $sha $archive
        Expand-Archive -LiteralPath $archive -DestinationPath $runtime -Force
    }
    $env:Path = "$nodeDir;$env:Path"

}

try {
    [IO.Directory]::CreateDirectory($runtime) | Out-Null
    $setupLock = [IO.File]::Open((Join-Path $runtime 'setup.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    try {
        Install-Runtime
        & $python (Join-Path $root 'update_runtime.py')
        Check-Exit 'Runtime update check'
        $pointer=Join-Path $runtime 'active-runtime.txt'
        if (Test-Path -LiteralPath $pointer) {
            $slot=[IO.File]::ReadAllText($pointer).Trim()
            if ($slot -notmatch '^versions/[0-9.]+-[0-9a-f]{32}$') {throw 'Invalid Freehand runtime selection.'}
            $python=Join-Path $runtime "$slot/python.exe"
        }
        & $python (Join-Path $root 'update_runtime.py') --preserve-copilot-usage
        Check-Exit 'Copilot usage metadata setup'
    } finally { $setupLock.Dispose() }
    if ($Action -eq 'Login' -and $Provider -eq 'ChatGPT') {
        & $python (Join-Path $root 'chatgpt_login.py')
        Check-Exit 'ChatGPT sign-in'
    } elseif ($Action -eq 'Login') {
        if (-not (Confirm-CopilotLogin)) {
            $cli = Join-Path $runtime "node_modules\@github\copilot-win32-$arch\copilot.exe"
            if (-not (Test-Path -LiteralPath $cli)) {
                & $node (Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js') install --prefix $runtime --no-audit --no-fund --ignore-scripts --save-exact '@github/copilot@1.0.122'
                Check-Exit 'Copilot CLI installation'
            }
            $env:COPILOT_HOME = (& $python -c "from freehand.runtime.auth import home; print(home() / 'copilot-sdk')").Trim()
            & $cli login --web-flow
            Check-Exit 'GitHub sign-in'
            if (-not (Confirm-CopilotLogin)) { throw 'Freehand could not use the signed-in Copilot account.' }
        }
        Write-Host 'Freehand is signed in to GitHub Copilot.'
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
