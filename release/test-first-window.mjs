// Run against an extracted ZIP to catch startup deadlocks before publishing.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const exe = path.resolve(process.argv[2] ?? '.build/FHCode/FHCode.exe');
assert.ok(fs.existsSync(path.join(path.dirname(exe),'resources/fhcode/setup.html')), 'Expected a release build');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'fhcode-first-window-'));
const listener = net.createServer();
listener.listen(0,'127.0.0.1');
await once(listener,'listening');
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const child = spawn(exe,['--remote-debugging-port='+port],{env:{...process.env,LOCALAPPDATA:temp},windowsHide:true,stdio:'ignore'});
const exited = once(child,'exit');
try {
    let page;
    const deadline = Date.now()+30000;
    while(!page && child.exitCode === null && Date.now()<deadline){
        try {
            const pages = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
            page = pages.find(p=>p.type==='page' && p.url.endsWith('/setup.html'));
        } catch { /* Chromium is still starting. */ }
        if(!page) await wait(150);
    }
    assert.ok(page,'The first-run account window did not open');
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ socket.onopen=resolve; socket.onerror=reject; });
    try {
        let values = [];
        while(!values.length && Date.now()<deadline){
            const result = new Promise(resolve=>socket.onmessage=e=>resolve(JSON.parse(e.data)));
            socket.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{
                expression:"Array.from(document.querySelectorAll('button'),button=>button.value)",returnByValue:true}}));
            values = (await result).result.result.value;
            if(!values.length) await wait(100);
        }
        assert.deepEqual(values,['Copilot','ChatGPT','Later']);
        socket.send(JSON.stringify({id:2,method:'Browser.close'}));
    } finally { socket.close(); }
    console.log('The packaged EXE opened the first-run account picker.');
} finally {
    if(child.exitCode===null) {
        await Promise.race([exited,wait(1500)]);
        if(child.exitCode===null) child.kill();
        await exited;
    }
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
