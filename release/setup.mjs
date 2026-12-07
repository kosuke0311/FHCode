import { app, BrowserWindow, dialog } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function setup({runtime, profile, powershell, prepare}) {
    let window;
    let busy = false;
    async function install(provider) {
        const args = ['-NoProfile','-ExecutionPolicy','RemoteSigned','-File',path.join(runtime,'FirstRun.ps1'),'-Provider',provider];
        if (prepare) args.push('-PrepareOnly');
        const code = await new Promise(resolve => {
            const child = spawn(powershell, args, {windowsHide:true, stdio:'inherit'});
            child.once('error', () => resolve(1));
            child.once('exit', status => resolve(status ?? 1));
        });
        if (code !== 0) throw Error('セットアップを完了できませんでした。詳細は ' + path.join(profile, 'setup.log') + ' を確認してください。');
    }
    if (prepare) {
        try { await install('Later'); }
        catch (error) { console.error(error.message); process.exit(1); }
        return;
    }
    const uiProfile = path.join(profile,'SetupUI');
    fs.mkdirSync(uiProfile,{recursive:true});
    app.setPath('userData',uiProfile);
    await app.whenReady();
    window = new BrowserWindow({width:520,height:245,useContentSize:true,resizable:false,autoHideMenuBar:true,
        title:'FHCode',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
    window.removeMenu();
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    const page = pathToFileURL(path.join(runtime,'setup.html'));
    await new Promise((resolve,reject) => {
        window.on('close', event => { if (busy) event.preventDefault(); });
        window.on('closed', resolve);
        window.webContents.on('will-navigate', async (event, destination) => {
            event.preventDefault();
            const url = new URL(typeof destination === 'string' ? destination : event.url);
            const provider = url.searchParams.get('account');
            url.search = '';
            if (busy || url.href !== page.href || !['Copilot','ChatGPT','Later'].includes(provider)) return;
            busy = true;
            try {
                await window.webContents.executeJavaScript("document.querySelector('fieldset').disabled=true; document.querySelector('output').hidden=false;");
                await install(provider);
                app.relaunch({args:process.argv.slice(1).filter(value => value !== '--accounts')});
                busy = false;
                window.close();
            } catch (error) {
                dialog.showErrorBox('FHCode',error.message);
                busy = false;
                await window.webContents.executeJavaScript("document.querySelector('fieldset').disabled=false; document.querySelector('output').hidden=true;");
            }
        });
        window.loadURL(page.href).catch(reject);
    });
}
