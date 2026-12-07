import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AcpClient } from './acp.mjs';

export function createFreehandProvider({ Emitter, observableValue, profile, runtime, account = 'copilot' }) {
    if (!['copilot', 'chatgpt'].includes(account)) throw Error('Unknown FreeHands account type.');
    const id = account === 'copilot' ? 'freehand' : 'freehand-chatgpt';
    const service = account === 'copilot' ? 'GitHub Copilot' : 'ChatGPT';
    const displayName = 'FreeHands (' + service + ')';
    const signals = new Emitter();
    const unused = new Emitter();
    const active = new Map();
    const clients = new Map();
    const store = path.join(profile, id + '-chats');
    fs.mkdirSync(store, { recursive: true });
    const file = chat => path.join(store, createHash('sha256').update(chat.toString()).digest('hex') + '.json');
    function read(chat) {
        try { return JSON.parse(fs.readFileSync(file(chat), 'utf8')); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    function save(chat, record) {
        const temp = file(chat) + '.' + randomUUID();
        fs.writeFileSync(temp, JSON.stringify(record));
        fs.renameSync(temp, file(chat));
    }
    function folder(dirs) {
        const uri = Array.isArray(dirs) ? dirs[0] : dirs;
        if (uri && uri.scheme !== 'file') throw Error('FreeHands requires a local Windows folder.');
        if (Array.isArray(dirs) && dirs.length > 1) throw Error('Select one project folder for FreeHands.');
        return uri?.fsPath;
    }

    async function send(chat, prompt, dirs, attachments, turnId) {
        if (!turnId || active.has(chat.toString())) throw Error('FreeHands requires one active turn per chat.');
        const record = read(chat);
        if (!record) throw Error('FreeHands chat metadata is missing.');
        const cwd = folder(dirs) ?? record.cwd;
        if (record.sid && cwd !== record.cwd) throw Error('Start a new chat to change folders.');
        const blocks = [{type:'text', text:prompt}];
        for (const item of attachments ?? []) {
            if (item.type === 'resource' && item.uri) blocks.push({type:'resource_link', uri:item.uri.toString()});
            else throw Error('This FreeHands build accepts text and file references.');
        }
        const started = Date.now();
        const parts = [];
        const emit = action => signals.fire({kind:'action', resource:chat, action:{...action, turnId}});
        let markdown;
        function update(u) {
            if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
                if (!markdown) {
                    markdown = {kind:'markdown', id:randomUUID(), content:u.content.text};
                    parts.push(markdown);
                    emit({type:'chat/responsePart', part:{...markdown}});
                } else {
                    markdown.content += u.content.text;
                    emit({type:'chat/delta', partId:markdown.id, content:u.content.text});
                }
            } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
                markdown = undefined;
                const text = u.title || u.content?.map(c=>c.content?.text).filter(Boolean).join('\n') || u.status;
                const part = {kind:'markdown', id:randomUUID(), content:'\n\n' + (text ?? '').split('\n').map(s=>'    '+s).join('\n')+'\n\n'};
                parts.push(part); emit({type:'chat/responsePart', part});
            }
        }
        const acp = new AcpClient(path.join(runtime,'.runtime','cpython','python.exe'),path.join(runtime,'windows_acp.py'),update);
        const turn = {acp, cancelled:false, sid:undefined, disposed:false};
        active.set(chat.toString(), turn);
        let state = 'error';
        try {
            await acp.request('initialize',{protocolVersion:1,clientCapabilities:{}});
            const sessionParams = {cwd, mcpServers:[], _meta:{'fhcode/account':account}};
            if (record.sid) await acp.request('session/load',{...sessionParams, sessionId:record.sid});
            else {
                record.sid = (await acp.request('session/new',sessionParams)).sessionId;
                record.cwd = cwd;
                if (!turn.disposed) save(chat,record);
            }
            turn.sid = record.sid;
            const result = turn.cancelled ? {stopReason:'cancelled'} : await acp.request('session/prompt',{sessionId:turn.sid,prompt:blocks});
            state = result.stopReason === 'cancelled' ? 'cancelled' : 'complete';
        } finally {
            acp.close(); active.delete(chat.toString());
            const duration = Date.now()-started;
            record.turns.push({id:turnId,startedAt:new Date(started).toISOString(),duration,message:{text:prompt,origin:{kind:'user'}},responseParts:parts,state});
            if (!turn.disposed) save(chat,record);
            if (!turn.disposed && state !== 'error') emit({type:state === 'cancelled'?'chat/turnCancelled':'chat/turnComplete',duration});
        }
    }
    function abort(chat) {
        const turn = active.get(chat.toString());
        if (turn) { turn.cancelled=true; if (turn.sid) turn.acp.cancel(turn.sid); }
    }
    return {
        id, agentHostCapabilities:{workspaceConversion:false},
        getDescriptor:()=>({provider:id,displayName,description:'Freehand on Windows with ' + service}),
        models:observableValue('FreeHands models',[{provider:id,id:'auto',name:'Auto',supportsVision:false}]),
        onDidChatProgress:signals.event, onDidMaterializeChat:unused.event, onDidChangeChatData:unused.event,
        onDidSpawnChat:unused.event, onDidDiscoverChats:unused.event,
        chats:{
            async createChat(chat,ctx,opts) {
                if (opts?.fork || opts?.importConversation) throw Error('FreeHands does not support chat import or fork.');
                if (!read(chat)) {
                    let cwd=folder(opts?.workingDirectories ?? ctx.launchWorkingDirectories);
                    if (!cwd) { cwd=file(chat)+'.workspace'; fs.mkdirSync(cwd,{recursive:true}); }
                    save(chat,{cwd,created:Date.now(),turns:[]});
                }
                return {providerData:chat.toString()};
            },
            sendMessage:send, async abort(chat){abort(chat);},
            async disposeChat(chat) {
                const turn = active.get(chat.toString());
                if (turn) { turn.disposed = true; abort(chat); }
                fs.rmSync(file(chat), {force:true});
            },
            async canReleaseChat(chat) { return !active.has(chat.toString()); },
            async releaseChat(chat){abort(chat);},
            async changeModel(_chat,m){if(m.id!=='auto')throw Error('Select Auto.');},
            async changeAgent(_chat,a){if(a)throw Error('Unsupported agent selection.');},
            async getMessages(chat){return read(chat)?.turns ?? [];}
        },
        async materializeChat(chat){if(!read(chat))throw Error('FreeHands chat is missing.');},
        async getChatMetadata(chat){const r=read(chat);return r && {chat,startTime:r.created,modifiedTime:fs.statSync(file(chat)).mtimeMs};},
        async setWorkingDirectory(chat,_ctx,dir){const r=read(chat);if(!r || r.sid)throw Error('Start a new FreeHands chat to change folders.');r.cwd=folder(dir);save(chat,r);},
        getOrCreateActiveClient(chat,_ctx,c){const k=JSON.stringify([chat.toString(),c.clientId]);if(!clients.has(k))clients.set(k,{...c,tools:[],customizations:[]});return clients.get(k);},
        removeActiveClient(chat,_ctx,id){clients.delete(JSON.stringify([chat.toString(),id]));},
        onClientToolCallComplete(){},respondToPermissionRequest(){},respondToUserInputRequest(){},
        async resolveChatConfig(){return {schema:{type:'object',properties:{}},values:{}};},
        getInheritedChatConfig(){},async chatConfigCompletions(){return {items:[]};},
        async getChatCustomizations(){return [];},async listChatsToMigrate(){return [];},
        getProtectedResources(){return [];},async authenticate(){return false;},
        async shutdown(){for(const [key,t] of active){abort(key);t.acp.close();}},
        dispose(){for(const t of active.values())t.acp.close();signals.dispose();unused.dispose();clients.clear();}
    };
}
