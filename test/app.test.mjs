import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorker} from '../dist/server/index.js';
import {validateResult,INSTRUCTIONS,MAX_INPUT} from '../src/analysis.mjs';

const transcript='Договорились выпустить первую версию в пятницу. Аня подготовит макет, Борис проверит форму.';
const example={summary:'Команда выпустит первую версию в пятницу.',tasks:[
 {title:'Подготовить макет',owner:'Аня',deadline:'в пятницу',evidence:'Аня подготовит макет'},
 {title:'Проверить форму',owner:'Борис',deadline:null,evidence:'Борис проверит форму'}
]};
const env={OPENAI_API_KEY:'synthetic-key',OPENAI_MODEL:'test-model'};
function mockResponse(result){return new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(result)}]}]}),{status:200})}
function request(body,headers={}){return new Request('https://demo.test/api/analyze',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)})}

test('GET page exposes transcript, separate results, loading, retry, and sample label but no credentials',async()=>{
 const r=await createWorker().fetch(new Request('https://demo.test/'),env),html=await r.text();
 assert.equal(r.status,200);assert.match(html,/id="transcript"/);assert.match(html,/id="loading"/);assert.match(html,/id="retry"/);assert.match(html,/id="tasks"/);assert.match(html,/не ответ AI/);assert.doesNotMatch(html,/synthetic-key/);assert.match(r.headers.get('content-security-policy'),/connect-src 'self'/)
});
test('whitespace invalid; provider untouched',async()=>{
 const worker=createWorker(()=>assert.fail('provider called'));
 const r=await worker.fetch(request({transcript:'   \n'}),env);
 assert.equal(r.status,400);assert.equal((await r.json()).error.code,'EMPTY');
});
test('oversize and unsupported type rejected before provider',async()=>{
 const worker=createWorker(()=>assert.fail('provider called'));
 assert.equal((await worker.fetch(request({transcript:'a'.repeat(MAX_INPUT+1)}),env)).status,413);
 assert.equal((await worker.fetch(request({transcript:transcript},{'content-type':'text/plain'}),env)).status,415);
});
test('request calls real OpenAI endpoint contract; no global deadline copied',async()=>{
 let called=0;
 const worker=createWorker(async(url,options)=>{
   called++; assert.equal(url,'https://api.openai.com/v1/responses');
   assert.equal(options.headers.Authorization,'Bearer synthetic-key');
   const data=JSON.parse(options.body);assert.equal(data.model,'test-model');assert.equal(data.store,false);assert.equal(data.input[0].content,transcript);
   assert.equal(data.text.format.strict,true);assert.match(data.instructions,/Не переносить срок общего релиза/);
   return mockResponse(example);
 });
 const r=await worker.fetch(request({transcript}),env);
 const result=await r.json();assert.equal(called,1);assert.equal(r.status,200);assert.equal(result.tasks[0].deadline,null);assert.equal(result.tasks[1].owner,'Борис');assert.equal(result.model,'test-model');
});
test('no tasks explicitly represented',async()=>{
 const worker=createWorker(()=>mockResponse({summary:'Поговорили о впечатлениях.',tasks:[]}));
 const r=await worker.fetch(request({transcript:'Поговорили о впечатлениях.'}),env);
 assert.deepEqual((await r.json()).tasks,[]);
});
test('owner and due date retained only if present in exact evidence',()=>{
 const t='Анна обновит документ к среде.';
 assert.deepEqual(validateResult({summary:'Документ нужно обновить.',tasks:[{title:'Обновить документ',owner:'Анна',deadline:'к среде',evidence:t}]},t).tasks[0],{title:'Обновить документ',owner:'Анна',deadline:'к среде',evidence:t});
});
test('unknown owner is removed; fabricated evidence rejected',()=>{
 const t='Нужно проверить форму.';
 assert.equal(validateResult({summary:t,tasks:[{title:'Проверить форму',owner:'Маша',deadline:'завтра',evidence:t}]},t).tasks[0].owner,null);
 const review=validateResult({summary:t,tasks:[{title:'Удалить форму',owner:null,deadline:null,evidence:'Выдумка'}]},t);assert.equal(review.tasks.length,0);assert.equal(review.unverifiedTasks[0].reason,'NO_CONFIRMED_EVIDENCE');
});
test('rate limit returns retryable safe error',async()=>{
 const worker=createWorker(()=>new Response('provider private secret',{status:429}));
 const r=await worker.fetch(request({transcript}),env);assert.equal(r.status,429);assert.doesNotMatch(await r.text(),/secret/);
});
test('network error and incomplete/invalid structured output give understandable errors',async()=>{
 const broken=createWorker(()=>{throw Error('sensitive raw data')});
 let r=await broken.fetch(request({transcript}),env);assert.equal(r.status,502);assert.doesNotMatch(await r.text(),/sensitive/);
 const malformed=createWorker(()=>mockResponse({summary:'',tasks:[]}));
 r=await malformed.fetch(request({transcript}),env);assert.equal(r.status,502);
});
test('unconfigured key returns honest unavailable result, not synthetic LLM output',async()=>{
 const worker=createWorker(()=>assert.fail('provider called'));
 const r=await worker.fetch(request({transcript}),{});assert.equal(r.status,503);assert.equal((await r.json()).error.code,'NOT_CONFIGURED');
});
test('reject foreign origin and require access code before provider',async()=>{
 const worker=createWorker(()=>assert.fail('provider called'));
 assert.equal((await worker.fetch(request({transcript},{origin:'https://foreign.test'}),env)).status,403);
 assert.equal((await worker.fetch(request({transcript}),{...env,DEMO_ACCESS_CODE:'review123'})).status,401);
});
test('access code correct allows valid request',async()=>{
 const worker=createWorker(()=>mockResponse(example));
 assert.equal((await worker.fetch(request({transcript,accessCode:'review123'}),{...env,DEMO_ACCESS_CODE:'review123'})).status,200);
});
test('status never exposes key/code or transcript',async()=>{
 const r=await createWorker().fetch(new Request('https://demo.test/api/status'),{...env,DEMO_ACCESS_CODE:'supersecret'});
 assert.deepEqual(await r.json(),{configured:true,accessCodeRequired:true});
});
test('malformed JSON yields 400',async()=>{
 const r=await createWorker(()=>assert.fail()).fetch(new Request('https://demo.test/api/analyze',{method:'POST',headers:{'content-type':'application/json'},body:'{'}),env);
 assert.equal(r.status,400)
});
test('direct DeepSeek uses JSON mode, fixed endpoint and server-side validation',async()=>{
 const worker=createWorker(async(url,opts)=>{
  assert.equal(url,'https://api.deepseek.com/chat/completions');const b=JSON.parse(opts.body);
  assert.equal(b.model,'deepseek-flash');assert.equal(b.response_format.type,'json_object');assert.deepEqual(b.thinking,{type:'disabled'});
  return Response.json({model:'deepseek-flash',choices:[{finish_reason:'stop',message:{content:JSON.stringify(example)}}]});
 });
 const r=await worker.fetch(request({transcript}),{AI_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'synthetic'});
 assert.equal(r.status,200);assert.equal((await r.json()).tasks[0].deadline,null);
});
test('OpenRouter free request pins DeepSeek, enforces zero token/request fee and no fallback',async()=>{
 const model='deepseek/deepseek-r1-0528:free';
 const worker=createWorker(async(url,opts)=>{
  assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');const b=JSON.parse(opts.body);
  assert.equal(b.model,model);assert.equal(b.provider.allow_fallbacks,false);assert.deepEqual(b.provider.max_price,{prompt:0,completion:0,request:0});assert.equal(b.provider.require_parameters,true);assert.equal(b.response_format.type,'json_schema');assert.equal(b.models,undefined);
  return Response.json({model,choices:[{finish_reason:'stop',message:{content:JSON.stringify(example)}}]});
 });
 const r=await worker.fetch(request({transcript}),{AI_PROVIDER:'openrouter',OPENROUTER_API_KEY:'synthetic',OPENROUTER_MODEL:model});assert.equal(r.status,200)
});
test('OpenRouter paid model is unavailable absent explicit deployment flag',async()=>{
 const worker=createWorker(()=>assert.fail('provider called'));
 const r=await worker.fetch(request({transcript}),{AI_PROVIDER:'openrouter',OPENROUTER_API_KEY:'synthetic',OPENROUTER_MODEL:'deepseek/deepseek-v4.1-flash-1214'});
 assert.equal(r.status,503)
});
test('OpenRouter rejects unknown model routing and malformed alias',async()=>{
 const model='deepseek/deepseek-r1-0528:free';
 const worker=createWorker(()=>Response.json({model:'openai/gpt-6.2-sol',choices:[{finish_reason:'stop',message:{content:JSON.stringify(example)}}]}));
 const r=await worker.fetch(request({transcript}),{AI_PROVIDER:'openrouter',OPENROUTER_API_KEY:'synthetic',OPENROUTER_MODEL:model});
 assert.equal(r.status,502)
});
test('Groq Free uses strict schema and exact model only after plan confirmation',async()=>{
 const worker=createWorker(async(url,opts)=>{
  assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');const b=JSON.parse(opts.body);
  assert.equal(b.model,'openai/gpt-oss-120b');assert.equal(b.reasoning_effort,'low');assert.equal(b.response_format.type,'json_schema');assert.equal(b.response_format.json_schema.strict,true);
  return Response.json({model:b.model,choices:[{finish_reason:'stop',message:{content:JSON.stringify(example)}}]});
 });
 const r=await worker.fetch(request({transcript}),{AI_PROVIDER:'groq',GROQ_API_KEY:'synthetic',GROQ_FREE_PLAN_CONFIRMED:'true'});
 assert.equal(r.status,200);assert.equal((await r.json()).tasks[0].deadline,null);
});
test('Groq does not call API without explicit Free plan flag',async()=>{
 const worker=createWorker(()=>assert.fail('provider called'));
 const r=await worker.fetch(request({transcript}),{AI_PROVIDER:'groq',GROQ_API_KEY:'synthetic'});assert.equal(r.status,503)
});
test('OpenRouter exact GPT-OSS free variant permits no paid fallback',async()=>{
 const model='openai/gpt-oss-120b:free';
 const worker=createWorker(async(url,opts)=>{
  const b=JSON.parse(opts.body);assert.equal(b.model,model);assert.equal(b.provider.allow_fallbacks,false);
  assert.deepEqual(b.provider.max_price,{prompt:0,completion:0,request:0});assert.equal(b.models,undefined);
  return Response.json({model,choices:[{finish_reason:'stop',message:{content:JSON.stringify(example)}}]});
 });
 assert.equal((await worker.fetch(request({transcript}),{AI_PROVIDER:'openrouter',OPENROUTER_API_KEY:'synthetic'})).status,200)
});
test('OpenRouter exact GPT-OSS free variant returns explicit unavailable, does not fallback',async()=>{
 let count=0; const worker=createWorker(()=>{count++;return new Response('unavailable',{status:404})});
 const r=await worker.fetch(request({transcript}),{AI_PROVIDER:'openrouter',OPENROUTER_API_KEY:'synthetic'});
 assert.equal(r.status,503);assert.equal((await r.json()).error.code,'PROVIDER_UNAVAILABLE');assert.equal(count,1)
});
test('error logging exposes only classification, HTTP status and latency; never input, key, or provider text',async()=>{
 const events=[];
 const worker=createWorker(()=>new Response('provider-raw-secret',{status:429}),event=>events.push(event));
 const r=await worker.fetch(request({transcript:'private-transcript',accessCode:'private-access'}),{...env,OPENAI_API_KEY:'private-key'});
 assert.equal(r.status,429);assert.equal(events.length,1);const event=events[0];
 assert.deepEqual(Object.keys(event).sort(),['code','latencyMs','status']);
 assert.equal(event.code,'UPSTREAM_LIMIT');assert.equal(event.status,429);
 assert.ok(Number.isInteger(event.latencyMs)&&event.latencyMs>=0);
 assert.doesNotMatch(JSON.stringify(event),/private|provider-raw-secret/);
});
test('internal logging failure does not alter safe user response',async()=>{
 const worker=createWorker(()=>new Response('raw-info',{status:502}),()=>{throw Error('log sink unavailable')});
 const r=await worker.fetch(request({transcript}),env);
 assert.equal(r.status,502);assert.equal((await r.json()).error.code,'UPSTREAM_ERROR');
});
test('partial grounding: keep verified tasks, exclude unsupported task with count, never show fabrication',()=>{
 const t='Анна обновит документ к среде. Борис проверит форму.';
 const result=validateResult({summary:'Два поручения.',tasks:[
  {title:'Обновить документ',owner:'Анна',deadline:'к среде',evidence:'Анна обновит документ к среде.'},
  {title:'Подписать контракт',owner:'Петя',deadline:null,evidence:'Петя подпишет контракт.'},
  {title:'Проверить форму',owner:'Борис',deadline:'к среде',evidence:'Борис проверит форму.'}
 ]},t);
 assert.equal(result.tasks.length,2);assert.deepEqual(result.warnings,{excludedTasks:1,unsupportedOwners:0,unsupportedDeadlines:1});
 assert.equal(result.tasks[1].deadline,null);assert.doesNotMatch(JSON.stringify(result.tasks),/Петя|контракт/);assert.deepEqual(result.unverifiedTasks,[{title:'Подписать контракт',reason:'NO_CONFIRMED_EVIDENCE'}]);
});
test('all ungrounded tasks are separate review items, never an actual no-task result',()=>{
 const result=validateResult({summary:'Решили',tasks:[{title:'Сделать что-то',owner:'Маша',deadline:'завтра',evidence:'Не существующая цитата'}]},'Обсудили');
 assert.deepEqual(result.tasks,[]);assert.equal(result.warnings.excludedTasks,1);assert.deepEqual(result.unverifiedTasks,[{title:'Сделать что-то',reason:'NO_CONFIRMED_EVIDENCE'}]);
});
test('actual no-task result has zero warnings',()=>{
 assert.deepEqual(validateResult({summary:'Обсудили',tasks:[]},'Обсудили').warnings,{excludedTasks:0,unsupportedOwners:0,unsupportedDeadlines:0});
});
test('quote typography and whitespace normalize; returned evidence is actual verbatim source',()=>{
 const t='Анна подготовит «макет»\n   к среде.';
 const r=validateResult({summary:'Задача',tasks:[{title:'Подготовить макет',owner:'Анна',deadline:'к среде',evidence:'Анна подготовит "макет" к среде.'}]},t);
 assert.equal(r.tasks[0].evidence,t);assert.equal(r.tasks[0].deadline,'к среде');
 assert.equal(r.warnings.excludedTasks,0);
});
test('do not normalize altered words, punctuation or case; never fuzzy-match evidence',()=>{
 const t='Анна подготовит макет, Борис проверит форму.';
 for(const evidence of ['Анна подготовит дизайн','Анна подготовит макет. Борис проверит форму.','анна подготовит макет']){
   assert.equal(validateResult({summary:'Задачи',tasks:[{title:'Подготовить макет',owner:'Анна',deadline:null,evidence}]},t).tasks.length,0)
 }
});
test('unsupported owner/date are explicitly counted and nulled',()=>{
 const t='Проверить форму.';
 const r=validateResult({summary:'Задача',tasks:[{title:'Проверить форму',owner:'Маша',deadline:'завтра',evidence:t}]},t);
 assert.equal(r.tasks[0].owner,null);assert.equal(r.tasks[0].deadline,null);assert.deepEqual(r.tasks[0].issues,['owner','deadline']);
 assert.deepEqual(r.warnings,{excludedTasks:0,unsupportedOwners:1,unsupportedDeadlines:1});
});

test('owner grounded in immediate dialogue: Dmitry plans auth, manager instructs with two deadlines',()=>{
 const t='Дмитрий (разработчик): Хорошо. Я сегодня ещё планировал исправить ошибку авторизации.\n\nАлексей: Исправление авторизации в приоритете. Закончи до 11:00, а после получения макетов займись экраном оплаты. Его нужно подготовить к тестированию до 16:00.';
 const r=validateResult({summary:'План работы',tasks:[
 {title:'Исправить авторизацию',owner:'Дмитрий',deadline:'до 11:00',evidence:'Исправление авторизации в приоритете. Закончи до 11:00'},
 {title:'Подготовить экран оплаты',owner:'Дмитрий',deadline:'до 16:00',evidence:'после получения макетов займись экраном оплаты. Его нужно подготовить к тестированию до 16:00.'}
 ]},t);
 assert.equal(r.warnings.unsupportedOwners,0);
 assert.deepEqual(r.tasks.map(x=>[x.owner,x.deadline]),[['Дмитрий','до 11:00'],['Дмитрий','до 16:00']]);
 for(const x of r.tasks) {assert.match(x.ownerEvidence,/Дмитрий \(разработчик\):/);assert.ok(t.includes(x.ownerEvidence))}
});
test('explicit same-turn address carries to immediate additional Maria and Ivan tasks',()=>{
 const t='Алексей: Мария, проверь регистрацию и авторизацию до 14:00, а итоговый отчёт по тестированию пришли до 17:30.\n\nИван (маркетолог): Нужно согласовать текст.\n\nАлексей: Иван, согласуй письмо и подготовь финальный вариант. Рассылку пока не запускай.';
 const r=validateResult({summary:'План',tasks:[
 {title:'Итоговый отчёт',owner:'Мария',deadline:'до 17:30',evidence:'итоговый отчёт по тестированию пришли до 17:30.'},
 {title:'Финальный вариант',owner:'Иван',deadline:null,evidence:'подготовь финальный вариант.'}
 ]},t);
 assert.deepEqual(r.tasks.map(x=>x.owner),['Мария','Иван']);assert.equal(r.warnings.unsupportedOwners,0);
});
test('speaker first-person commitment is evidence; manager label alone is not',()=>{
 const t='Анна: Я подготовлю макет к среде.\nАлексей: Нужно проверить форму.';
 const r=validateResult({summary:'План',tasks:[
 {title:'Макет',owner:'Анна',deadline:'к среде',evidence:'Я подготовлю макет к среде.'},
 {title:'Проверить форму',owner:'Алексей',deadline:null,evidence:'Алексей: Нужно проверить форму.'}
 ]},t);
 assert.equal(r.tasks[0].owner,'Анна');assert.equal(r.tasks[1].owner,null);assert.equal(r.warnings.unsupportedOwners,1);
});
test('do not link distant, competing, plural or repeated contextual references',()=>{
 for(const t of [
 'Дмитрий: Я исправлю форму.\nИван: Обсуждение.\nАлексей: Закончи до 11:00.',
 'Дмитрий: Я исправлю форму.\nАлексей: Иван, закончи до 11:00.\nИван: Принято.',
 'Дмитрий: Я исправлю форму.\nАлексей: Коллеги, закончи до 11:00.',
 'Дмитрий: Я исправлю форму.\nАлексей: Закончи до 11:00.\nИван: Закончи до 11:00.'
 ]){
 const r=validateResult({summary:'План',tasks:[{title:'Проверить',owner:'Дмитрий',deadline:'до 11:00',evidence:'акончи до 11:00.'}]},t);
 // First character omitted to account for capitalization after a direct address.
 assert.equal(r.tasks[0].owner,null,t);
 }
});
test('revised deadline used when explicitly supported by the correction quote; old global date rejected',()=>{
 const t='Аня: Я подготовлю макет до 12:00.\nАлексей: Срок макета переносим до 15:00, Аня.';
 const r=validateResult({summary:'Срок перенесён',tasks:[{title:'Макет',owner:'Аня',deadline:'до 15:00',evidence:'Срок макета переносим до 15:00, Аня.'}]},t);
 assert.equal(r.tasks[0].deadline,'до 15:00');
 assert.equal(validateResult({summary:'Срок перенесён',tasks:[{title:'Макет',owner:'Аня',deadline:'до 12:00',evidence:'Срок макета переносим до 15:00, Аня.'}]},t).tasks[0].deadline,null);
});

test('explicit correction in a single evidence quote invalidates earlier deadline',()=>{
 const t='Аня, подготовь макет до 12:00, нет, до 15:00.';
 const make=deadline=>validateResult({summary:'Срок уточнён',tasks:[{title:'Макет',owner:'Аня',deadline,evidence:t}]},t).tasks[0];
 assert.equal(make('до 12:00').deadline,null);
 assert.equal(make('до 15:00').deadline,'до 15:00');
});
