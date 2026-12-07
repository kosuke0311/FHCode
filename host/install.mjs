import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const app=path.join(root,'.build','FHCode','resources','app');
const target=path.join(app,'out','vs','platform','agentHost','node','agentHostMain.js');
const originalHash='85ba8e9397c3dd3cece569daf2bacd5dcb5f3e3b066b25f02e975333bd2a8317';
const original=fs.readFileSync(target,'utf8');
const before='I=p.sdkDownloadProgress,C=L.completions.triggerCharacters';
const previous=before+',L.providerService.registerProvider(createFreehandProvider({Emitter:$,observableValue:so,profile:s.userDataPath,runtime:process.env.FHCODE_RUNTIME}))';
const after=before+",['copilot','chatgpt'].forEach(account=>L.providerService.registerProvider(createFreehandProvider({Emitter:$,observableValue:so,profile:s.userDataPath,runtime:process.env.FHCODE_RUNTIME,account})))";
const header="import {createFreehandProvider} from './freehand.mjs';\n";
const pristine=original.startsWith(header)?original.slice(header.length).replace(after,before).replace(previous,before):original;
if(crypto.createHash('sha256').update(pristine).digest('hex')!==originalHash || pristine.split(before).length!==2)
    throw Error('Unsupported local Agent Host. Expected VSCodium 1.143.17232 for Windows x64.');
function writeAtomic(dest,data){
    if(fs.existsSync(dest)&&fs.readFileSync(dest).equals(Buffer.from(data))) return;
    const temp=dest+'.'+crypto.randomUUID()+'.tmp';
    fs.writeFileSync(temp,data);fs.renameSync(temp,dest);
}
for(const name of ['freehand.mjs','acp.mjs']) writeAtomic(path.join(path.dirname(target),name),fs.readFileSync(new URL(name,import.meta.url)));
writeAtomic(target,header+pristine.replace(before,()=>after));
const productPath=path.join(app,'product.json');
const product=JSON.parse(fs.readFileSync(productPath,'utf8'));
product.nameShort='FHCode';product.nameLong='FHCode';
function existingUserFolder(current, previous) {
    const home = os.homedir();
    return !fs.existsSync(path.join(home, current)) && fs.existsSync(path.join(home, previous)) ? previous : current;
}
product.dataFolderName=existingUserFolder('.fhcode', '.fscode');
product.sharedDataFolderName=existingUserFolder('.fhcode-shared', '.fscode-shared');
delete product.updateUrl;
const checksumKey='vs/platform/agentHost/node/agentHostMain';
for(const ext of ['', '.js']) if(product.checksums?.[checksumKey+ext]) product.checksums[checksumKey+ext]=crypto.createHash('sha256').update(fs.readFileSync(target)).digest('base64').replace(/=+$/,'');
writeAtomic(productPath,JSON.stringify(product,null,2)+'\n');
