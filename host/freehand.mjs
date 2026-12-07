import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { toolProgress } from './toolProgress.mjs';
import { AcpClient } from './acp.mjs';

const usualEfforts = ['low', 'medium', 'high'];

function thinkingSchema(efforts) {
    if (!efforts.length) return undefined;
    return {type:'object', properties:{thinkingLevel:{
        type:'string', title:'推論レベル', description:'モデルが応答を生成する際の推論の強さ',
        enum:efforts, default:efforts.includes('high') ? 'high' : efforts[0]
    }}};
}

export function createFreehandProvider({ Emitter, observableValue, profile, runtime, account = 'copilot', readOptions = () => ({}) }) {
    if (!['copilot', 'chatgpt'].includes(account)) throw Error('Unknown FreeHands account type.');
    const id = account === 'copilot' ? 'freehand' : 'freehand-chatgpt';
    const service = account === 'copilot' ? 'GitHub Copilot' : 'ChatGPT';
    const displayName = 'FreeHands (' + service + ')';
    const runtimeData = process.env.FHCODE_RUNTIME_DATA || path.join(runtime, '.runtime');
    const pointer = path.join(runtimeData, 'active-runtime.txt');
    const slot = fs.existsSync(pointer) ? fs.readFileSync(pointer, 'utf8').trim() : 'cpython';
    if (slot !== 'cpython' && !/^versions\/\d+(?:\.\d+){1,3}-[0-9a-f]{32}$/.test(slot)) throw Error('Invalid Freehand runtime selection.');
    const python = path.join(runtimeData, slot, 'python.exe');
    const adapter = path.join(runtime, 'windows_acp.py');
    function pickerModels(rows) {
        const choices = new Map([['auto', {slug:'auto',name:'Auto'}]]);
        for (const row of rows) if (row.slug) choices.set(row.slug, row);
        return [...choices.values()].map(row => ({
            provider:id, id:row.slug, name:row.name || row.slug, supportsVision:false,
            configSchema:thinkingSchema(row.efforts ?? usualEfforts)
        }));
    }
    const models = observableValue('FreeHands models', pickerModels([]));
    let catalog;
    let lastCatalogRead = -Infinity;
    let disposed = false;
    function refreshModels() {
        if (disposed || catalog || Date.now() - lastCatalogRead < 60_000) return;
        lastCatalogRead = Date.now();
        const client = new AcpClient(python, adapter, () => {});
        catalog = client;
        client.request('fhcode/models', {account}).then(rows => {
            if (!disposed) models.set(pickerModels(rows), undefined);
        }).catch(error => console.warn('FreeHands model list (' + account + '): ' + error.message))
          .finally(() => { client.close(); catalog = undefined; });
    }
    refreshModels();
    const validModelId = value => typeof value === 'string' && /^[\w][\w./:+-]{0,159}$/.test(value);
    const properties = {
        manual_model:{title:'Auto 時のモデル ID', type:'string', enumDynamic:true, default:'auto'},
        progress_updates:{title:'進捗メッセージ', type:'boolean', default:true},
        compaction_enabled:{title:'コンテキストの自動圧縮', type:'boolean', default:false}
    };
    for (const property of Object.values(properties)) Object.assign(property, {sessionMutable:true, chatMutable:true});
    function options(config = {}) {
        const result = {};
        for (const [key, property] of Object.entries(properties)) {
            const value = config[key];
            const valid = property.enumDynamic ? validModelId(value) : property.enum ? property.enum.includes(value) : typeof value === 'boolean';
            result[key] = valid ? value : property.default;
        }
        return result;
    }
    const signals = new Emitter();
    const unused = new Emitter();
    const active = new Map();
    const clients = new Map();
    const store = path.join(profile, id + '-chats');
    fs.mkdirSync(store, { recursive: true });
    const file = chat => path.join(store, createHash('sha256').update(chat.toString()).digest('hex') + '.json');
    function read(chat) {
        try {
            const record = JSON.parse(fs.readFileSync(file(chat), 'utf8'));
            if (!record.modelConfig) {
                const legacy = readOptions(chat.toString())?.reasoning_effort ?? record.options?.reasoning_effort;
                if (legacy) record.modelConfig = {thinkingLevel:legacy};
            }
            return record;
        }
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
        function saveTurn() {
            const latest = read(chat);
            if (turn.disposed || !latest) return;
            record.model = latest.model;
            record.modelConfig = latest.modelConfig;
            save(chat,record);
        }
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
        const updateTool = toolProgress(parts, emit);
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
                updateTool(u);
            }
        }
        function showResult(result) {
            if (!result || turn.disposed) return;
            const detailsDir = file(chat) + '.results';
            const raw = JSON.stringify(result, null, 2);
            const fields = [];
            const responses = result.modelResponses ?? [];
            for (const [key, label] of [['input_tokens','入力'], ['output_tokens','出力']]) {
                if (responses.length && responses.every(r => Number.isFinite(r.usage?.[key]))) {
                    fields.push(label + ' ' + responses.reduce((sum,r)=>sum+r.usage[key],0).toLocaleString('ja-JP'));
                }
            }
            const metrics = fields.length ? ['今回のトークン数　' + fields.join(' / ')] : [];
            if (responses.length && responses.every(r => r.usage?.copilot_usage_events?.length)) {
                const events = responses.flatMap(r=>r.usage.copilot_usage_events);
                if (events.every(e=>Number.isFinite(e.copilotUsage?.totalNanoAiu))) {
                    const nano = events.reduce((sum,e)=>sum+e.copilotUsage.totalNanoAiu,0);
                    const credits = (nano / 1_000_000_000).toLocaleString('ja-JP', {maximumFractionDigits:9});
                    const pending = events.some(e=>e.aiCreditsStatus && e.aiCreditsStatus !== 'complete');
                    metrics.push(credits + ' AI クレジット' + (pending ? '（暫定）' : ''));
                }
            }
            const summary = metrics.length ? metrics.join('　·　') + '　·　' : '';
            let detail;
            try {
                fs.mkdirSync(detailsDir, {recursive:true});
                const target = path.join(detailsDir, randomUUID() + '.json');
                fs.writeFileSync(target, raw, {flag:'wx'});
                const url = pathToFileURL(target).href.replaceAll('(', '%28').replaceAll(')', '%29');
                detail = '[Freehand の実行結果を開く](' + url + ')';
            } catch {
                const fence = '~'.repeat((raw.match(/~+/g) ?? []).reduce((size,s)=>Math.max(size,s.length+1),3));
                detail = 'Freehand の実行結果\n\n' + fence + 'json\n' + raw + '\n' + fence;
            }
            const part = {kind:'markdown',id:randomUUID(),content:'\n\n' + summary + detail};
            parts.push(part);
            emit({type:'chat/responsePart',part});
        }
        const acp = new AcpClient(python, adapter, update);
        const turn = {acp, cancelled:false, sid:undefined, disposed:false};
        active.set(chat.toString(), turn);
        let state = 'error';
        try {
            await acp.request('initialize',{protocolVersion:1,clientCapabilities:{}});
            const settings = options({...record.options, ...readOptions(chat.toString())});
            settings.reasoning_effort = record.modelConfig?.thinkingLevel ?? 'high';
            record.options = options(settings);
            const sessionParams = {cwd, mcpServers:[], _meta:{
                'fhcode/account':account, 'fhcode/model':(!record.model || record.model === 'auto') ? settings.manual_model : record.model,
                'fhcode/options':settings
            }};
            if (record.sid) await acp.request('session/load',{...sessionParams, sessionId:record.sid});
            else {
                record.sid = (await acp.request('session/new',sessionParams)).sessionId;
                record.cwd = cwd;
                saveTurn();
            }
            turn.sid = record.sid;
            const result = turn.cancelled ? {stopReason:'cancelled'} : await acp.request('session/prompt',{sessionId:turn.sid,prompt:blocks});
            showResult(result._meta?.['fhcode/result']);
            state = result.stopReason === 'cancelled' ? 'cancelled' : 'complete';
        } catch (error) {
            showResult(error.data?.['fhcode/result']);
            throw error;
        } finally {
            acp.close(); active.delete(chat.toString());
            const duration = Date.now()-started;
            record.turns.push({id:turnId,startedAt:new Date(started).toISOString(),duration,message:{text:prompt,origin:{kind:'user'}},responseParts:parts,state});
            saveTurn();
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
        models,
        onDidChatProgress:signals.event, onDidMaterializeChat:unused.event, onDidChangeChatData:unused.event,
        onDidSpawnChat:unused.event, onDidDiscoverChats:unused.event,
        chats:{
            async createChat(chat,ctx,opts) {
                if (opts?.fork || opts?.importConversation) throw Error('FreeHands does not support chat import or fork.');
                if (!read(chat)) {
                    let cwd=folder(opts?.workingDirectories ?? ctx.launchWorkingDirectories);
                    if (!cwd) { cwd=file(chat)+'.workspace'; fs.mkdirSync(cwd,{recursive:true}); }
                    save(chat,{cwd,created:Date.now(),model:opts?.model?.id ?? 'auto',modelConfig:opts?.model?.config ?? (opts?.config?.reasoning_effort ? {thinkingLevel:opts.config.reasoning_effort} : undefined),options:options(opts?.config),turns:[]});
                }
                return {providerData:chat.toString()};
            },
            sendMessage:send, async abort(chat){abort(chat);},
            async disposeChat(chat) {
                const turn = active.get(chat.toString());
                if (turn) { turn.disposed = true; abort(chat); }
                fs.rmSync(file(chat), {force:true});
                fs.rmSync(file(chat) + '.results', {recursive:true, force:true});
            },
            async canReleaseChat(chat) { return !active.has(chat.toString()); },
            async releaseChat(chat){abort(chat);},
            getModel(chat){
                const record = read(chat);
                if (!record) return undefined;
                return record.modelConfig ? {id:record.model,config:record.modelConfig} : {id:record.model ?? 'auto'};
            },
            async changeModel(chat, selection) {
                const record = read(chat);
                if (!record || !selection?.id) throw Error('Cannot change the model for this chat.');
                record.model = selection.id;
                record.modelConfig = selection.config ?? {};
                if (record.options) delete record.options.reasoning_effort;
                save(chat,record);
            },
            async changeAgent(_chat,a){if(a)throw Error('Unsupported agent selection.');},
            async getMessages(chat){return read(chat)?.turns ?? [];}
        },
        async materializeChat(chat){if(!read(chat))throw Error('FreeHands chat is missing.');},
        async getChatMetadata(chat){const r=read(chat);return r && {chat,startTime:r.created,modifiedTime:fs.statSync(file(chat)).mtimeMs};},
        async setWorkingDirectory(chat,_ctx,dir){const r=read(chat);if(!r || r.sid)throw Error('Start a new FreeHands chat to change folders.');r.cwd=folder(dir);save(chat,r);},
        getOrCreateActiveClient(chat,_ctx,c){const k=JSON.stringify([chat.toString(),c.clientId]);if(!clients.has(k))clients.set(k,{...c,tools:[],customizations:[]});return clients.get(k);},
        removeActiveClient(chat,_ctx,id){clients.delete(JSON.stringify([chat.toString(),id]));},
        onClientToolCallComplete(){},respondToPermissionRequest(){},respondToUserInputRequest(){},
        async resolveChatConfig(params){refreshModels();return {schema:{type:'object',properties},values:options(params?.config)};},
        getInheritedChatConfig(config){return options(config);},
        async chatConfigCompletions({property, query, config}) {
            if (property !== 'manual_model') return {items:[]};
            const values = new Set(['auto', config?.manual_model, query?.trim()]);
            return {items:[...values].filter(validModelId).map(value=>({value,label:value === 'auto' ? 'サービスの既定' : value}))};
        },
        async getChatCustomizations(){return [];},async listChatsToMigrate(){return [];},
        getProtectedResources(){return [];},async authenticate(){return false;},
        async shutdown(){for(const [key,t] of active){abort(key);t.acp.close();}},
        dispose(){disposed = true;catalog?.close();for(const t of active.values())t.acp.close();signals.dispose();unused.dispose();clients.clear();}
    };
}
