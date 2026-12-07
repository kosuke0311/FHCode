[CmdletBinding()]
param([ValidateSet('Later','Copilot','ChatGPT')][string]$Provider = 'Later', [switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
$profileRoot = Join-Path $env:LOCALAPPDATA 'FHCode'
$data = $env:FHCODE_RUNTIME_DATA
$dist = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$editor = Join-Path $dist 'FHCode.exe'
$log = Join-Path $profileRoot 'setup.log'
$ps = Join-Path $PSHOME 'powershell.exe'
$runtime = Join-Path $PSScriptRoot 'Runtime.ps1'
[IO.Directory]::CreateDirectory($profileRoot) | Out-Null
$env:PSModulePath = "$PSHOME\Modules;$env:ProgramFiles\WindowsPowerShell\Modules"
try {
    $lock = [IO.File]::Open((Join-Path $profileRoot 'first-run.lock'),'OpenOrCreate','ReadWrite','None')
    $parameters = @('-NoLogo','-NoProfile','-ExecutionPolicy','RemoteSigned','-File',"`"$runtime`"")
    $prep = Start-Process -FilePath $ps -ArgumentList ($parameters + @('-Action','Prepare')) -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput (Join-Path $profileRoot 'runtime-setup.log') -RedirectStandardError (Join-Path $profileRoot 'runtime-errors.log')
    if ($prep.ExitCode) { throw "Runtime setup failed ($($prep.ExitCode)). See runtime-errors.log." }
    $extensions = Join-Path $profileRoot 'Extensions'
    $userData = Join-Path $profileRoot 'UserData'
    $settings = Join-Path $userData 'User\settings.json'
    [IO.Directory]::CreateDirectory((Split-Path -Parent $settings)) | Out-Null
    if (!(Test-Path -LiteralPath $settings)) {
        [IO.File]::WriteAllText($settings,'{"chat.agentHost.allowSignedOutWhenUsable":true}')
    }
    $env:ELECTRON_RUN_AS_NODE = '1'
    try {
        & $editor (Join-Path $dist 'resources\app\out\cli.js') --user-data-dir $userData --extensions-dir $extensions --install-extension (Join-Path $PSScriptRoot 'ja.vsix') *> $log
        if ($LASTEXITCODE) { throw 'Japanese language pack installation failed.' }
    } finally { Remove-Item Env:ELECTRON_RUN_AS_NODE }
    if ($Provider -ne 'Later') {
        $login = Start-Process -FilePath $ps -ArgumentList ($parameters + @('-Action','Login','-Provider',$Provider)) -Wait -PassThru
        if ($login.ExitCode) { throw 'Sign-in did not complete.' }
    }
    if (!$PrepareOnly -and $env:LOCALAPPDATA -eq [Environment]::GetFolderPath('LocalApplicationData')) {
        $menu = [Environment]::GetFolderPath('Programs')
        $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $menu 'FHCode アカウント.lnk'))
        $link.TargetPath = $editor
        $link.Arguments = '--accounts'
        $link.WorkingDirectory = $dist
        $link.Save()
    }
    [IO.File]::WriteAllText((Join-Path $data 'release-v1.ready'),$editor)
} catch {
    $_.Exception.Message | Out-File -LiteralPath $log -Append
    exit 1
} finally { if ($lock) { $lock.Dispose() } }
