import {mkdir,readFile,writeFile,copyFile,rm} from 'node:fs/promises';
const dir=new URL('../dist/server/',import.meta.url);
await mkdir(dir,{recursive:true});
const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
const analysis=await readFile(new URL('../src/analysis.mjs',import.meta.url),'utf8');
const worker=await readFile(new URL('../src/worker.mjs',import.meta.url),'utf8');
const entry=worker.replace(/^import .*;\s*$/gm,'');
await writeFile(new URL('index.js',dir), 'const HTML = '+JSON.stringify(html)+';\n'+analysis+'\n'+entry);
await rm(new URL('page.generated.mjs',dir),{force:true});
await rm(new URL('analysis.mjs',dir),{force:true});
try {
 await mkdir(new URL('../dist/.openai/',import.meta.url),{recursive:true});
 await copyFile(new URL('../.openai/hosting.json',import.meta.url),new URL('../dist/.openai/hosting.json',import.meta.url));
} catch(e) {if(e.code!=='ENOENT')throw e}
