import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];

function client(response,reduced=false){
  const nodes=new Map();
  function node(id){
    if(!nodes.has(id))nodes.set(id,{textContent:'',hidden:id==='access',value:'',listeners:{},addEventListener(type,fn){this.listeners[type]=fn},setAttribute(){},focus(){this.focused=true},replaceChildren(){this.children=[]},append(...children){this.children=(this.children||[]).concat(children)}});
    return nodes.get(id);
  }
  const requests=[];
  const fetch=async (url,options)=>{
    requests.push({url,options});
    if(url==='/api/status') return {ok:true,json:async()=>({configured:true,accessCodeRequired:false})};
    return response();
  };
  const timers=new Map();let nextId=0;
  runInNewContext(script,{document:{getElementById:node,createElement:()=>({children:[],append(...children){this.children.push(...children)}})},fetch,
    setInterval:(fn)=>{const id=++nextId;timers.set(id,fn);return id},clearInterval:id=>timers.delete(id),
    matchMedia:()=>({matches:reduced})
  });
  return {node,requests,timers,tick:()=>{for(const fn of timers.values())fn()},submit:()=>node('meeting-form').listeners.submit({preventDefault(){}})};
}

test('rate-limit error appears identically in input and result panel, text retained, no automatic retry',async()=>{
 const expected='AI-сервис временно занят или исчерпал лимит. Попробуйте позже.';
 const ui=client(()=>({ok:false,status:429,json:async()=>({error:{code:'UPSTREAM_LIMIT',message:expected}})}));
 const text='Синтетическая встреча';
 ui.node('transcript').value=text;
 await ui.submit();
 assert.equal(ui.node('error').textContent,expected);
 assert.equal(ui.node('failed-reason').textContent,expected);
 assert.equal(ui.node('failed-reason').hidden,false);
 assert.equal(ui.node('failed').hidden,false);
 assert.equal(ui.node('transcript').value,text);
 assert.equal(ui.node('submit').disabled,false);
 assert.equal(ui.requests.filter(x=>x.url==='/api/analyze').length,1);
});
test('proxy HTML/invalid response gets a safe Russian HTTP error in both panels',async()=>{
 const ui=client(()=>({ok:false,status:502,json:async()=>{throw Error('raw proxy response')}}));
 ui.node('transcript').value='Синтетическая встреча';
 await ui.submit();
 assert.match(ui.node('error').textContent,/HTTP 502/);
 assert.equal(ui.node('failed-reason').textContent,ui.node('error').textContent);
 assert.doesNotMatch(ui.node('error').textContent,/raw proxy response/);
});

test('partial grounding warning is visible and unsupported metadata remains unspecified',async()=>{
 const ui=client(()=>({ok:true,status:200,json:async()=>({summary:'Итоги',tasks:[{title:'Проверить форму',owner:null,deadline:null,evidence:'Проверить форму'}],warnings:{excludedTasks:1,unsupportedOwners:1,unsupportedDeadlines:1},model:'test'})}));
 ui.node('transcript').value='Проверить форму';await ui.submit();
 assert.equal(ui.node('result').hidden,false);assert.equal(ui.node('review-warning').hidden,false);
 assert.match(ui.node('review-warning').textContent,/Задачи, требующие уточнения: 1/);
 assert.match(ui.node('review-warning').textContent,/Не подтверждено ответственных: 1/);
 assert.match(ui.node('review-warning').textContent,/Не подтверждено сроков: 1/);
 assert.equal(ui.node('task-count').textContent,'1');
});
test('genuine empty tasks has no false warning and no-task message',async()=>{
 const ui=client(()=>({ok:true,status:200,json:async()=>({summary:'Обсудили',tasks:[],warnings:{excludedTasks:0,unsupportedOwners:0,unsupportedDeadlines:0},model:'test'})}));
 ui.node('transcript').value='Обсудили';await ui.submit();
 assert.equal(ui.node('review-warning').hidden,true);
 assert.match(ui.node('tasks').children[0].textContent,/Задачи не обсуждались/);
});

test('all ungrounded result renders review separate, not false no-task state',async()=>{
 const ui=client(()=>({ok:true,status:200,json:async()=>({summary:'Итоги',tasks:[],unverifiedTasks:[{title:'Подготовить макет',reason:'NO_CONFIRMED_EVIDENCE'}],warnings:{excludedTasks:1,unsupportedOwners:0,unsupportedDeadlines:0},model:'test'})}));
 ui.node('transcript').value='Расшифровка';await ui.submit();
 assert.equal(ui.node('result').hidden,false);assert.equal(ui.node('unverified-section').hidden,false);
 assert.equal(ui.node('task-count').textContent,'0');assert.equal(ui.node('unverified-count').textContent,'1');
 assert.match(ui.node('tasks').children[0].textContent,/Подтверждённых задач не найдено/);
 assert.equal(ui.node('unverified-tasks').children[0].children[0].textContent,'Подготовить макет');
 assert.match(ui.node('unverified-tasks').children[0].children[1].textContent,/подтверждающая цитата не найдена/);
});
test('new transcript resets input/results/warning/error/controls without network request',async()=>{
 const ui=client(()=>({ok:true,status:200,json:async()=>({summary:'Итоги',tasks:[],unverifiedTasks:[{title:'Предложение'}],warnings:{excludedTasks:1},model:'test'})}));
 ui.node('transcript').value='Расшифровка';await ui.submit();
 const before=ui.requests.length;
 ui.node('clear').listeners.click();
 assert.equal(ui.requests.length,before);assert.equal(ui.node('transcript').value,'');
 assert.equal(ui.node('summary').textContent,'');assert.equal(ui.node('review-warning').textContent,'');
 assert.equal(ui.node('review-warning').hidden,true);assert.equal(ui.node('unverified-section').hidden,true);
 assert.equal(ui.node('error').hidden,true);assert.equal(ui.node('empty').hidden,false);assert.equal(ui.node('result').hidden,true);assert.equal(ui.node('transcript').focused,true);
 assert.equal(ui.node('copy').hidden,true);
});
test('waiting messages rotate during a real pending promise, reset disabled, timer stops after response',async()=>{
 let resolveResponse;const pending=new Promise(resolve=>resolveResponse=resolve);
 const ui=client(()=>pending);
 ui.node('transcript').value='Расшифровка';
 const done=ui.submit();
 assert.equal(ui.node('loading').hidden,false);assert.equal(ui.node('clear').disabled,true);
 assert.match(ui.node('loading-message').textContent,/Разбираем/);ui.tick();assert.match(ui.node('loading-message').textContent,/Определяем задачи/);
 ui.node('clear').listeners.click();assert.equal(ui.node('transcript').value,'Расшифровка');
 resolveResponse({ok:true,status:200,json:async()=>({summary:'Итоги',tasks:[],warnings:{excludedTasks:0},model:'test'})});await done;
 assert.equal(ui.timers.size,0);assert.equal(ui.node('clear').disabled,false);assert.equal(ui.node('result').hidden,false);
});
test('reduced motion preference retains static waiting text and no interval',async()=>{
 let resolveResponse;const pending=new Promise(resolve=>resolveResponse=resolve);
 const ui=client(()=>pending,true);ui.node('transcript').value='Расшифровка';const done=ui.submit();
 assert.equal(ui.timers.size,0);assert.equal(ui.node('loading-message').textContent,'Анализируем встречу…');
 resolveResponse({ok:true,status:200,json:async()=>({summary:'Итоги',tasks:[],model:'test'})});await done;
});

test('load-example UI and handler are gone, manual input and labelled result preview remain',async()=>{
 assert.doesNotMatch(html,/id="example"|Загрузить пример/);
 assert.doesNotMatch(script,/example\.addEventListener|example\.disabled|const SAMPLE/);
 assert.match(html,/id="preview"/);
 const ui=client(()=>({ok:true,status:200,json:async()=>({summary:'Итоги',tasks:[],model:'test'})}));
 ui.node('preview').listeners.click();
 assert.equal(ui.node('sample-mark').hidden,false);
 assert.equal(ui.requests.filter(x=>x.url==='/api/analyze').length,0);
 ui.node('transcript').value='Расшифровка';
 await ui.submit();
 assert.equal(ui.node('sample-mark').hidden,true);
 assert.equal(ui.requests.filter(x=>x.url==='/api/analyze').length,1);
});

test('contextual owner supporting quote appears alongside task evidence',async()=>{
 const ui=client(()=>({ok:true,status:200,json:async()=>({summary:'План',tasks:[{title:'Форма',owner:'Дмитрий',deadline:'до 11:00',evidence:'Закончи до 11:00.',ownerEvidence:'Дмитрий: Я исправлю форму.\nАлексей: Закончи до 11:00.'}],model:'test'})}));
 ui.node('transcript').value='Дмитрий: Я исправлю форму.\nАлексей: Закончи до 11:00.';await ui.submit();
 const details=ui.node('tasks').children[0].children[2];
 assert.equal(details.children[2].textContent,'Контекст ответственного');
 assert.match(details.children[3].textContent,/Дмитрий: Я исправлю форму/);
});
