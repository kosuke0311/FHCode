import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root,'.build','FHCode');
const app = path.join(dist,'resources','app');
const target=path.join(app,'out','vs','platform','agentHost','node','agentHostMain.js');
const originalHash='85ba8e9397c3dd3cece569daf2bacd5dcb5f3e3b066b25f02e975333bd2a8317';
const original=fs.readFileSync(target,'utf8');
const before='I=p.sdkDownloadProgress,C=L.completions.triggerCharacters';
const previous=before+',L.providerService.registerProvider(createFreehandProvider({Emitter:$,observableValue:so,profile:s.userDataPath,runtime:process.env.FHCODE_RUNTIME}))';
const priorTwoProviders=before+",['copilot','chatgpt'].forEach(account=>L.providerService.registerProvider(createFreehandProvider({Emitter:$,observableValue:so,profile:s.userDataPath,runtime:process.env.FHCODE_RUNTIME,account})))";
const after=priorTwoProviders.replace('FHCODE_RUNTIME,account}', 'FHCODE_RUNTIME,account,readOptions:chat=>({...L.stateManager.getSessionState(chat)?.config?.values,...L.stateManager.getChatConfig(chat)?.values})}');
const header="import {createFreehandProvider} from './freehand.mjs';\n";
const pristine=original.startsWith(header)?original.slice(header.length).replace(after,before).replace(priorTwoProviders,before).replace(previous,before):original;
if(crypto.createHash('sha256').update(pristine).digest('hex')!==originalHash || pristine.split(before).length!==2)
    throw Error('Unsupported local Agent Host. Expected VSCodium 1.143.17232 for Windows x64.');
function writeAtomic(dest,data){
    if(fs.existsSync(dest)&&fs.readFileSync(dest).equals(Buffer.from(data))) return;
    const temp=dest+'.'+crypto.randomUUID()+'.tmp';
    fs.writeFileSync(temp,data);fs.renameSync(temp,dest);
}
for(const name of ['freehand.mjs','acp.mjs','toolProgress.mjs']) writeAtomic(path.join(path.dirname(target),name),fs.readFileSync(new URL(name,import.meta.url)));
writeAtomic(target,header+pristine.replace(before,()=>after));
// Keep the original VSCodium executable for its CLI and use the same editor image for Explorer launches.
const desktopExe = path.join(dist, 'FHCode.exe');
if (!fs.existsSync(desktopExe)) {
    const pending = desktopExe + '.tmp';
    fs.copyFileSync(path.join(dist, 'VSCodium.exe'), pending);
    fs.renameSync(pending, desktopExe);
}
writeAtomic(path.join(app, 'out', 'fhcode-main.mjs'), fs.readFileSync(new URL('./desktop.mjs', import.meta.url)));
const manifestPath = path.join(app, 'package.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (!['./out/main.js','./out/fhcode-main.mjs'].includes(manifest.main)) throw Error('Unsupported desktop entry point.');
manifest.main = './out/fhcode-main.mjs';
writeAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
const renderer = path.join(app,'out','vs','sessions','electron-browser');
for (const name of ['composer.js','composer.css']) {
    writeAtomic(path.join(renderer,name),fs.readFileSync(new URL(name,import.meta.url)));
}
const htmlPath = path.join(renderer,'sessions.html');
const markup = fs.readFileSync(htmlPath,'utf8');
const nativeScript = '<script src="./sessions.js" type="module"></script>';
const enhanced = nativeScript + '\n\t<link rel="stylesheet" href="./composer.css">\n\t<script src="./composer.js" defer></script>';
const pristineHtml = markup.replace(enhanced, nativeScript);
if (crypto.createHash('sha256').update(pristineHtml).digest('hex') !== '131d91be657cbc6d624e7e5d8e8e02071a7a079bafaea0de8b8f30bf1070509e') {
    throw Error('Unsupported Agents window entry point.');
}
writeAtomic(htmlPath,pristineHtml.replace(nativeScript,enhanced));
const productPath=path.join(app,'product.json');
const product=JSON.parse(fs.readFileSync(productPath,'utf8'));
product.nameShort='FHCode';product.nameLong='FHCode';
product.dataFolderName='.fhcode';
product.sharedDataFolderName='.fhcode-shared';
delete product.updateUrl;
const htmlKey = 'vs/sessions/electron-browser/sessions.html';
product.checksums[htmlKey] = crypto.createHash('sha256').update(fs.readFileSync(htmlPath)).digest('base64').replace(/=+$/, '');
const checksumKey='vs/platform/agentHost/node/agentHostMain';
for(const ext of ['', '.js']) if(product.checksums?.[checksumKey+ext]) product.checksums[checksumKey+ext]=crypto.createHash('sha256').update(fs.readFileSync(target)).digest('base64').replace(/=+$/,'');
writeAtomic(productPath,JSON.stringify(product,null,2)+'\n');
