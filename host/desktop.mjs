// Desktop entry point for the portable FHCode distribution.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let startWorkbench = true;
if (path.basename(process.execPath).toLowerCase() === 'fhcode.exe') {
    const bundled = path.join(process.resourcesPath, 'fhcode');
    const release = fs.existsSync(path.join(bundled, 'FirstRun.ps1'));
    const runtime = release ? bundled : fileURLToPath(new URL('../../../../../runtime/', import.meta.url));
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
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (release) {
        const data = path.join(profile, 'Runtime');
        process.env.FHCODE_RUNTIME_DATA = data;
        const prepare = process.argv.includes('--fhcode-prepare');
        const marker = path.join(data, 'release-v1.ready');
        const initialized = fs.existsSync(marker) && fs.readFileSync(marker,'utf8').toLowerCase() === process.execPath.toLowerCase() &&
            fs.existsSync(path.join(data, 'cpython', 'python.exe'));
        if (prepare || process.argv.includes('--accounts') || !initialized) {
            startWorkbench = false;
            const { setup } = await import('../../fhcode/setup.mjs');
            const { app, dialog } = await import('electron');
            // Electron emits ready after the ESM entry point finishes evaluating.
            setup({runtime, profile, powershell, prepare}).then(() => app.exit(0), error => {
                if (!prepare) dialog.showErrorBox('FHCode', error.message);
                console.error(error.message);
                app.exit(1);
            });
        }
    }
    if (startWorkbench) {
        const updater = spawn(powershell, ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File',
            path.join(runtime, 'Runtime.ps1'), '-Action', 'Prepare'], {windowsHide:true, stdio:'ignore'});
        updater.on('error', error => console.warn('Freehand update check:', error.message));
        updater.unref();
    }
}
if (startWorkbench) await import('./main.js');
