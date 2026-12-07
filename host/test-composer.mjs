import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {test} from 'node:test';

test('composer keeps named settings in one keyboard-accessible menu and preserves native controls', async t=>{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'fhcode-composer-'));
    const browser = process.env.FHCODE_TEST_BROWSER ?? path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe');
    const source = name=>pathToFileURL(fileURLToPath(new URL(name,import.meta.url))).href;
    const html = path.join(dir,'test.html');
    fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${source('./composer.css')}">
    <style>.interactive-input-part{position:fixed;bottom:72px;left:300px;width:380px;transform:translate(30px,10px)}</style>
    <style>.action-widget{font:13px "Segoe UI";border-radius:7px;padding:4px;background:var(--vscode-menu-background)}
    .agent-sessions-workbench .action-widget{--vscode-menu-background:var(--vscode-agentsPanel-background)}
    .agent-host-chat-input-picker-host-progress_updates a{font:11px monospace}</style>
    <style>.monaco-workbench.modern-ui-frosted-glass:not(.hc-black):not(.hc-light) .action-widget:not(.action-list-submenu-panel){position:relative}</style>
    <main class="agent-sessions-workbench monaco-workbench modern-ui-frosted-glass" style="--vscode-agentsPanel-background:rgb(35,38,43)">
    <div class="action-widget" id="native-menu">Agent</div><div class="interactive-input-part"><div class="chat-input-container"><div class="chat-input-toolbars">
    <div class="chat-input-toolbar">Model</div><div class="chat-execute-toolbar">Send</div></div></div>
    <div class="chat-secondary-toolbar"><div class="chat-secondary-generic-chips">
    <div class="agent-host-chat-input-picker-host-progress_updates"><div><a role="button" tabindex="0" aria-label="進捗メッセージ: オン">オン</a></div></div>
    </div></div></div><output id="test"></output><script src="${source('./composer.js')}"></script>
    <script>setTimeout(()=>{
        try {
            const input=document.querySelector('.interactive-input-part');
            const toggle=input.querySelector('.chat-input-toolbars button[aria-label="FreeHands の設定"]');
            if(!toggle) throw Error('settings button missing from composer toolbar');
            const chip=input.querySelector('[aria-label^="進捗メッセージ"]');
            if(chip.getClientRects().length) throw Error('unlabeled value visible outside composer');
            const composer=input.querySelector('.chat-input-container');
            const closedBottom=composer.getBoundingClientRect().bottom;
            toggle.click();
            if(Math.abs(composer.getBoundingClientRect().bottom-closedBottom)>1) throw Error('opening settings lifts the composer');
            if(toggle.getAttribute('aria-expanded')!=='true'||!chip.getClientRects().length) throw Error('native option hidden');
            if(!chip.closest('[data-fhcode-label="進捗メッセージ"]')) throw Error('no visible setting label');
            const panel=chip.closest('.fhcode-options');
            for(const color of ['rgb(35, 38, 43)','rgb(241, 242, 244)']){
                document.querySelector('main').style.setProperty('--vscode-agentsPanel-background',color);
                const native=getComputedStyle(document.querySelector('#native-menu'));
                if(getComputedStyle(panel).backgroundColor!==native.backgroundColor || getComputedStyle(panel).borderRadius!==native.borderRadius ||
                   getComputedStyle(chip).fontFamily!==native.fontFamily || getComputedStyle(chip).fontSize!==native.fontSize) throw Error('menu differs from native picker theme');
            }
            const anchor=toggle.getBoundingClientRect(), menu=chip.closest('.fhcode-options').getBoundingClientRect();
            if(Math.abs(menu.right-anchor.right)>2 || Math.abs(menu.bottom-anchor.top+8)>2) throw Error('popup detached from button');
            if(chip.getBoundingClientRect().width < menu.width - 26) throw Error('only the value is clickable');
            let count=0;chip.onclick=()=>count++;chip.click();if(count!==1) throw Error('native action disconnected');
            document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
            if(Math.abs(composer.getBoundingClientRect().bottom-closedBottom)>1) throw Error('closing settings shifts the composer');
            if(toggle.getAttribute('aria-expanded')!=='false'||document.activeElement!==toggle) throw Error('Escape/focus');
            toggle.click();document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
            if(toggle.getAttribute('aria-expanded')!=='false') throw Error('outside click');
            document.querySelector('#test').textContent='PASS';
        } catch(e){document.querySelector('#test').textContent=e.message;}
    },200)</script>`);
    const profile=path.join(dir,'profile');
    const child=spawn(browser,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
        '--allow-file-access-from-files','--user-data-dir='+profile,'--remote-debugging-port=0',pathToFileURL(html).href],
        {windowsHide:true,stdio:'ignore'});
    t.after(()=>child.kill());
    const wait=()=>new Promise(resolve=>setTimeout(resolve,100));
    const deadline=Date.now()+20000;
    const portFile=path.join(profile,'DevToolsActivePort');
    while(!fs.existsSync(portFile) && Date.now()<deadline) await wait();
    const port=fs.readFileSync(portFile,'utf8').split(/\r?\n/)[0];
    const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    const page=pages.find(p=>p.url===pathToFileURL(html).href);
    assert.ok(page,'fixture page opened');
    const ws=new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    t.after(()=>ws.close());
    let value;
    while(!value && Date.now()<deadline){
        const reply=new Promise(resolve=>{ws.onmessage=e=>resolve(JSON.parse(e.data));});
        ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:'document.querySelector("output")?.textContent'}}));
        value=(await reply).result?.result?.value;
        if(!value) await wait();
    }
    assert.equal(value,'PASS');
});
