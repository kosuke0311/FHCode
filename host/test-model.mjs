import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createFreehandProvider} from './freehand.mjs';

// No credentials or network requests. The adapter resolves and saves a model before the sign-in check.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fhcode-model-'));
const originalHome = process.env.FREEHAND_HOME;
process.env.FREEHAND_HOME = path.join(root, 'home');
class Emitter { event() {} fire() {} dispose() {} }
const account = 'chatgpt';
const runtime = fileURLToPath(new URL('../runtime/', import.meta.url));
const provider = createFreehandProvider({account, runtime, profile:root, Emitter, observableValue:()=>({set(){}})});
const chat = provider.id + ':/model-test';
try {
    await provider.chats.createChat(chat, {}, {model:{id:'initial-model'}});
    const dir = path.join(root, 'freehand-chatgpt-chats');
    async function verify(turn, model) {
        await assert.rejects(provider.chats.sendMessage(chat, 'offline test', undefined, [], turn), /FHCode-ChatGPT.cmd/);
        const name = fs.readdirSync(dir).find(entry => entry.endsWith('.json'));
        const {sid} = JSON.parse(fs.readFileSync(path.join(dir,name)));
        const config = JSON.parse(fs.readFileSync(path.join(root,'home','sessions',sid,'config.json')));
        assert.equal(config.model, model);
        assert.equal(config.auth, 'chatgpt');
    }
    await verify('first','initial-model');
    await provider.chats.changeModel(chat, {id:'another-model'});
    await verify('second','another-model');
    console.log('Both picker selections reached the same ChatGPT session.');
} finally {
    provider.dispose();
    if (originalHome === undefined) delete process.env.FREEHAND_HOME;
    else process.env.FREEHAND_HOME = originalHome;
}
