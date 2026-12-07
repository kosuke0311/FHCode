import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {AcpClient} from './acp.mjs';
import {createFreehandProvider} from './freehand.mjs';

class Emitter { event() {} fire() {} dispose() {} }
const runtime = fileURLToPath(new URL('../runtime/', import.meta.url));

async function fixture(t, account, rows, reply = {}) {
    const requests = [];
    t.mock.method(AcpClient.prototype, 'request', async (method, params) => {
        requests.push({method, params});
        if (method === 'fhcode/models') return typeof rows === 'function' ? rows() : rows;
        if (method === 'session/new') return {sessionId:'fixture'};
        if (method === 'session/prompt') {
            if (reply instanceof Error) throw reply;
            return reply;
        }
        return {};
    });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fhcode-picker-'));
    const provider = createFreehandProvider({profile,runtime,account,Emitter,
        observableValue:(_name,value)=>({value, set(next){this.value=next;}})});
    t.after(()=>provider.dispose());
    await new Promise(resolve=>setImmediate(resolve));
    return {provider, requests, profile};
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

for (const account of ['copilot','chatgpt']) {
    test(account + ' shows the native effort picker and saves the full result for the turn', async t=>{
        const payload = {turnEnd:{status:'replied'},idle:{state:{model:'example'}},
            modelResponses:[{usage:{input_tokens:0,output_tokens:15,unknown:[false,null],
                ...(account==='copilot' ? {copilot_usage_events:[{aiCreditsStatus:'complete',copilotUsage:{totalNanoAiu:8920000}}]} : {})}}],sessionTotals:{model_calls:8}};
        const {provider,requests} = await fixture(t,account,[{slug:'auto',efforts:['low','high']}],
            {stopReason:'end_turn',_meta:{'fhcode/result':payload}});
        assert.deepEqual(provider.models.value[0].configSchema.properties.thinkingLevel.enum,['low','high']);
        assert.equal((await provider.resolveChatConfig({})).schema.properties.reasoning_effort,undefined);
        const chat='test:/turn';
        await provider.chats.createChat(chat,{}, {model:{id:'auto',config:{thinkingLevel:'low'}}});
        await provider.chats.sendMessage(chat,'hello',undefined,[],'first');
        assert.equal(requests.find(r=>r.method==='session/new').params._meta['fhcode/options'].reasoning_effort,'low');
        const [turn] = await provider.chats.getMessages(chat);
        const receipt = turn.responseParts.at(-1).content;
        assert.match(receipt,/入力 0/);
        assert.match(receipt,/出力 15/);
        assert.equal(receipt.includes('0.00892 AI クレジット'), account==='copilot');
        const url = receipt.match(/\((file:[^\s)]+)\)/)[1];
        assert.deepEqual(JSON.parse(fs.readFileSync(fileURLToPath(url),'utf8')),payload);
    });
}

test('saved Copilot effort migrates to the model picker and remains editable', async t=>{
    const {provider,profile,requests} = await fixture(t,'copilot',[]);
    const chat = 'test:/legacy';
    await provider.chats.createChat(chat,{},{});
    const file = path.join(profile,'freehand-chats',createHash('sha256').update(chat).digest('hex')+'.json');
    const record = JSON.parse(fs.readFileSync(file));
    record.options.reasoning_effort = 'low';
    fs.writeFileSync(file,JSON.stringify(record));
    assert.equal(provider.chats.getModel(chat).config.thinkingLevel,'low');
    await provider.chats.changeModel(chat,{id:'auto',config:{thinkingLevel:'medium'}});
    await provider.chats.sendMessage(chat,'hello',undefined,[],'test');
    assert.equal(requests.find(r=>r.method==='session/new').params._meta['fhcode/options'].reasoning_effort,'medium');
});

test('an error result remains inspectable without invented usage', async t=>{
    const payload={turnEnd:{status:'error'},modelResponses:[]};
    const reply=Object.assign(new Error('provider failed'),{data:{'fhcode/result':payload}});
    const {provider}=await fixture(t,'chatgpt',[],reply);
    const chat='test:/failed';
    await provider.chats.createChat(chat,{},{});
    await assert.rejects(provider.chats.sendMessage(chat,'hello',undefined,[],'1'), /provider failed/);
    const [turn]=await provider.chats.getMessages(chat);
    assert.equal(turn.state,'error');
    assert.match(turn.responseParts.at(-1).content,/Freehand の実行結果を開く/);
    assert.doesNotMatch(turn.responseParts.at(-1).content,/トークン数|クレジット/);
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
