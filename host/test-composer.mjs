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
    <style>.interactive-input-part{transform:translate(30px,60px);margin:90px 0 0 300px}</style>
    <div class="interactive-input-part"><div class="chat-input-container"><div class="chat-input-toolbars">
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
            toggle.click();
            if(toggle.getAttribute('aria-expanded')!=='true'||!chip.getClientRects().length) throw Error('native option hidden');
            if(!chip.closest('[data-fhcode-label="進捗メッセージ"]')) throw Error('no visible setting label');
            const anchor=toggle.getBoundingClientRect(), menu=chip.closest('.fhcode-options').getBoundingClientRect();
            if(Math.abs(menu.right-anchor.right)>2 || Math.abs(menu.bottom-anchor.top+8)>2) throw Error('popup detached from button');
            if(chip.getBoundingClientRect().width < menu.width - 26) throw Error('only the value is clickable');
            let count=0;chip.onclick=()=>count++;chip.click();if(count!==1) throw Error('native action disconnected');
            document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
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
