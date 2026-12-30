/** Documentation-only screenshots rendered from the actual application HTML.
 * Synthetic UI state, no network/AI calls, no production changes.
 * CHROME_BIN=/path/to/chrome node scripts/capture-screenshots.mjs
 */
import {readFile,mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const base=fileURLToPath(new URL('../',import.meta.url));
const temp=await mkdtemp(join(tmpdir(),'meeting-brief-screenshots-'));
const chrome=process.env.CHROME_BIN || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'chromium');
const dest=join(base,'docs/screenshots');await mkdir(dest,{recursive:true});
const html=await readFile(join(base,'public/index.html'),'utf8');
const input='Договорились выпустить первую версию в пятницу. Аня подготовит макет, Борис проверит форму.';
const result={summary:'Команда договорилась выпустить первую версию в пятницу.',tasks:[
 {title:'Подготовить макет',owner:'Аня',deadline:null,evidence:'Аня подготовит макет'},
 {title:'Проверить форму',owner:'Борис',deadline:null,evidence:'Борис проверит форму'}
],unverifiedTasks:[{title:'Согласовать документацию',reason:'NO_CONFIRMED_EVIDENCE'}],warnings:{excludedTasks:1,unsupportedOwners:0,unsupportedDeadlines:0}};
const scenario=[
 ['01-workspace',1440,960,''],
 ['02-loading',1440,960,`input.value=${JSON.stringify(input)};count();state('loading');updateBusy(true);`],
 ['03-results',1440,1150,`input.value=${JSON.stringify(input)};count();render(${JSON.stringify(result)},true);document.querySelector('.evidence').open=true;`],
 ['04-mobile',390,1550,`input.value=${JSON.stringify(input)};count();render(${JSON.stringify(result)},true);`]
];
try{
 for(const [name,w,h,body] of scenario){
  const file=join(temp,name+'.html');
  // The actual render() function draws the synthetic sample; the UI itself marks result as illustrative.
  await writeFile(file,html.replace('</script>',body+'\n</script>'));
  const r=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--no-sandbox','--user-data-dir='+join(temp,'profile-'+name),'--window-size='+w+','+h,'--screenshot='+join(dest,name+'.png'),pathToFileURL(file).href],{encoding:'utf8',timeout:30000});
  if(r.error||r.status!==0) throw new Error('Screenshot '+name+' failed: '+(r.error?.message||r.status));
  console.log('Captured '+name);
 }
}finally{await rm(temp,{recursive:true,force:true})}
