import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {AcpClient} from './acp.mjs';
import {createFreehandProvider} from './freehand.mjs';

class Emitter { event() {} fire() {} dispose() {} }
const runtime = fileURLToPath(new URL('../runtime/', import.meta.url));

async function fixture(t, account, rows) {
    const requests = [];
    t.mock.method(AcpClient.prototype, 'request', async (method, params) => {
        requests.push({method, params});
        if (method === 'fhcode/models') return typeof rows === 'function' ? rows() : rows;
        if (method === 'session/new') return {sessionId:'fixture'};
        return {};
    });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fhcode-picker-'));
    const provider = createFreehandProvider({profile,runtime,account,Emitter,
        observableValue:(_name,value)=>({value, set(next){this.value=next;}})});
    t.after(()=>provider.dispose());
    await new Promise(resolve=>setImmediate(resolve));
    return {provider, requests};
}

test('Copilot refreshes an Auto-only account catalog when a later chat resolves its settings', async t=>{
    let rows = [{slug:'auto',name:'Auto'}];
    const {provider,requests} = await fixture(t,'copilot',()=>rows);
    assert.deepEqual(provider.models.value.map(m=>m.id), ['auto'], 'do not offer rejected model IDs');
    rows = [{slug:'newly-enabled',name:'Newly enabled'}];
    const now = Date.now();
    t.mock.method(Date,'now',()=>now + 10 * 60_000);
    await provider.resolveChatConfig({});
    await new Promise(resolve=>setImmediate(resolve));
    const named = provider.models.value.find(model=>model.id === 'newly-enabled');
    assert.ok(named, 'refresh the usable named models without restarting');
    await provider.chats.createChat('test:/copilot', {}, {model:{id:named.id}});
    await provider.chats.sendMessage('test:/copilot','hi',undefined,[],'turn');
    assert.equal(requests.find(r=>r.method==='session/new').params._meta['fhcode/model'],named.id);
});

test('Copilot lists only models advertised for this account', async t=>{
    const {provider} = await fixture(t,'copilot',[{slug:'tenant-model',name:'Tenant model'}]);
    assert.deepEqual(provider.models.value.map(m=>m.id),['auto','tenant-model']);
});

test('ChatGPT Auto and named models publish the native thinkingLevel picker schema', async t=>{
    const {provider} = await fixture(t,'chatgpt',[{slug:'model-a',name:'Model A',efforts:['low','high']}]);
    const [auto,named] = provider.models.value;
    assert.ok(auto.configSchema?.properties.thinkingLevel.enum.includes('medium'), 'Auto needs an effort selector');
    assert.deepEqual(named.configSchema?.properties.thinkingLevel.enum,['low','high']);
});

test('native ChatGPT effort follows create, same-model edits, send and readback', async t=>{
    const {provider,requests} = await fixture(t,'chatgpt',[]);
    const chat='test:/chatgpt';
    const model={id:'auto',config:{thinkingLevel:'low'}};
    await provider.chats.createChat(chat,{}, {model});
    await provider.chats.sendMessage(chat,'hi',undefined,[],'first');
    assert.equal(requests.find(r=>r.method==='session/new').params._meta['fhcode/options'].reasoning_effort,'low');
    const changed={id:'auto',config:{thinkingLevel:'medium'}};
    await provider.chats.changeModel(chat,changed);
    await provider.chats.sendMessage(chat,'hi',undefined,[],'second');
    assert.deepEqual(provider.chats.getModel(chat),changed);
    assert.equal(requests.find(r=>r.method==='session/load').params._meta['fhcode/options'].reasoning_effort,'medium');
    await provider.chats.changeModel(chat,{id:'different'});
    await provider.chats.sendMessage(chat,'hi',undefined,[],'third');
    assert.equal(requests.filter(r=>r.method==='session/load').at(-1).params._meta['fhcode/options'].reasoning_effort,'high');
});
