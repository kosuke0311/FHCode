param([string]$File = (Join-Path $PSScriptRoot '..\.build\release\FHCode-win-x64.zip'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $File).Path)
try {
    $names = @($zip.Entries | ForEach-Object { $_.FullName.Replace('\','/') -replace '^(?:\./)+','' })
    foreach ($required in @('FHCode.exe','resources/app/out/fhcode-main.mjs','resources/app/out/vs/sessions/electron-browser/composer.css','resources/fhcode/FirstRun.ps1','resources/fhcode/Runtime.ps1','resources/fhcode/windows_acp.py','resources/fhcode/chatgpt_login.py','resources/fhcode/update_runtime.py','resources/fhcode/test_chatgpt.py','resources/fhcode/ja.vsix','resources/fhcode/setup.html','resources/fhcode/setup.mjs')) {
        if ($names -notcontains $required) { throw "Missing release entry: $required" }
    }
    $image = $zip.Entries | Where-Object { ($_.FullName -replace '^\./','') -eq 'FHCode.exe' }
    $stream = $image.Open()
    try {
        $digest = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)).Replace('-','')
        if ($digest -ne '38ED869B89C23E7BB17844D43CAA359A50D770E330AEE945F6B9D3B6FF620A91') { throw 'Unexpected editor executable' }
    } finally { $stream.Dispose() }
    if ($names -match '(^|/)(\.git|\.runtime|UserData|freehand-chats|__pycache__)(/|$)') { throw 'Unexpected local data in release' }
} finally { $zip.Dispose() }
Write-Output 'Portable editor and bundled startup, language and agent files verified.'
