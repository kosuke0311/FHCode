import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFreehandProvider } from './freehand.mjs';

class Emitter {
    listeners = new Set();
    event = callback => this.listeners.add(callback);
    fire = value => this.listeners.forEach(callback => callback(value));
    dispose = () => this.listeners.clear();
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fhcode-smoke-'));
const runtime = fileURLToPath(new URL('../runtime', import.meta.url));
const account = process.argv[2] ?? 'copilot';
const options = { account, Emitter, observableValue: (_name, value) => ({value, set(next){this.value=next;}}), profile, runtime };
const provider = createFreehandProvider(options);
const chat = provider.id + ':/smoke';
const actions = [];
provider.onDidChatProgress(event => actions.push(event.action));
const deadline = setTimeout(() => { console.error('Timed out waiting for FreeHands'); process.exit(1); }, 180000);
try {
    const testCli = process.argv.includes('--cli');
    const workspace = {scheme:'file', fsPath:profile};
    const prompt = testCli ? 'Use your shell tool to read marker.txt in the working folder, then reply with FHCODE_OK only.' : 'Reply with FHCODE_OK only. Do not use tools.';
    if (testCli) fs.writeFileSync(path.join(profile, 'marker.txt'), 'FHCODE_CLI_DETAIL');
    await provider.chats.createChat(chat, {}, {workingDirectories:[workspace]});
    await provider.chats.sendMessage(chat, prompt, [workspace], [], 'smoke');
    const rendered = actions.map(action => action.part?.content ?? action.content ?? '').join('');
    assert.match(rendered, /FHCODE_OK/);
    assert.equal(actions.at(-1).type, 'chat/turnComplete');
    const reopened = createFreehandProvider(options);
    try {
        await reopened.materializeChat(chat);
        const turns = await reopened.chats.getMessages(chat);
        assert.equal(turns.length, 1);
        if (testCli) {
            const row = turns[0].responseParts.find(part => part.kind === 'toolCall');
            assert.equal(row.toolCall.status, 'completed');
            assert.match(JSON.stringify(row.toolCall.content), /FHCODE_CLI_DETAIL/);
            assert.doesNotMatch(rendered, /FHCODE_CLI_DETAIL/);
            for (const type of ['chat/toolCallStart', 'chat/toolCallReady', 'chat/toolCallComplete']) {
                assert.ok(actions.some(action => action.type === type), type);
            }
        }
        assert.match(turns[0].responseParts.map(part => part.content).join(''), /FHCODE_OK/);
    } finally {
        reopened.dispose();
    }
    console.log(provider.getDescriptor().displayName + ' replied with FHCODE_OK, completed the turn and restored its transcript.');
} finally {
    clearTimeout(deadline);
    await provider.shutdown();
    provider.dispose();
}
