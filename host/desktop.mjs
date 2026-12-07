// Desktop entry point for the portable FHCode distribution.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (path.basename(process.execPath).toLowerCase() === 'fhcode.exe') {
    const runtime = fileURLToPath(new URL('../../../../../runtime/', import.meta.url));
    const profile = path.join(process.env.LOCALAPPDATA, 'FHCode');
    process.env.FHCODE_RUNTIME = runtime;
    function addDefault(flag, value) {
        if (!process.argv.some(arg => arg === flag || arg.startsWith(flag + '='))) {
            process.argv.push(flag);
            if (value !== undefined) process.argv.push(value);
        }
    }
    addDefault('--user-data-dir', path.join(profile, 'UserData'));
    addDefault('--extensions-dir', path.join(profile, 'Extensions'));
    addDefault('--locale', 'ja');
    addDefault('--agents');
    // Runtime.ps1 serializes installation and atomically publishes a validated update for later hosts.
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const updater = spawn(powershell, ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File',
        path.join(runtime, 'Runtime.ps1'), '-Action', 'Prepare'], {windowsHide:true, stdio:'ignore'});
    updater.on('error', error => console.warn('Freehand update check:', error.message));
    updater.unref();
}

await import('./main.js');
