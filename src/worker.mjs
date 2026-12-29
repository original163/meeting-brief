import {analyzeMeeting, AppError, MAX_INPUT, MAX_BODY, providerConfig} from './analysis.mjs';
import {HTML} from './page.generated.mjs';

const commonHeaders = {
  'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'X-Frame-Options':'DENY',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};
const response = (data,status=200) => Response.json(data,{status,headers:commonHeaders});
const fail = (status,code,message) => response({error:{code,message}},status);

async function readJson(request) {
  const size=Number(request.headers.get('content-length')||0);
  if(size>MAX_BODY) throw new AppError(413,'TOO_LARGE','Слишком длинная расшифровка.');
  const reader=request.body?.getReader();
  if(!reader) throw new AppError(400,'INVALID_JSON','Введите текст встречи.');
  let count=0; const decoder=new TextDecoder(); let body='';
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      count+=value.byteLength;
      if(count>MAX_BODY) {await reader.cancel();throw new AppError(413,'TOO_LARGE','Слишком длинная расшифровка.');}
      body+=decoder.decode(value,{stream:true});
    }
    body+=decoder.decode();
    return JSON.parse(body);
  } catch(e) {
    if(e instanceof AppError) throw e;
    throw new AppError(400,'INVALID_JSON','Не удалось прочитать запрос.');
  }
}
function codeMatches(a,b) { // Constant-work comparison for short ASCII access codes.
  if(typeof a!=='string' || a.length!==b.length) return false;
  let diff=0; for(let i=0;i<b.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}

// Emit only application error code, HTTP status, and elapsed time.
// Do not log request content, upstream payloads, headers, keys or exception messages.
const safeErrorLog = event => console.warn(JSON.stringify(event));
export function createWorker(fetchImpl=fetch,logImpl=safeErrorLog) {
  return {async fetch(request,env={}) {
    const url=new URL(request.url);
    if(request.method==='GET' && url.pathname==='/') return new Response(HTML,{
      headers:{...commonHeaders,'Content-Type':'text/html; charset=utf-8',
        'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"}
    });
    if(request.method==='GET' && url.pathname==='/api/status') return response({
      configured:Boolean(providerConfig(env)?.key),accessCodeRequired:Boolean(env.DEMO_ACCESS_CODE)
    });
    if(url.pathname!=='/api/analyze') return fail(404,'NOT_FOUND','Страница не найдена.');
    const start=Date.now();
    const analysisFail=(status,code,message)=>{
      try {logImpl({code,status,latencyMs:Math.max(0,Date.now()-start)})} catch {/* logging must never break the response */}
      return fail(status,code,message);
    };
    if(request.method!=='POST') return analysisFail(405,'METHOD_NOT_ALLOWED','Используйте POST.');
    if(request.headers.get('sec-fetch-site')==='cross-site') return analysisFail(403,'ORIGIN','Недопустимый источник запроса.');
    const origin=request.headers.get('origin');
    if(origin && origin!==url.origin) return analysisFail(403,'ORIGIN','Недопустимый источник запроса.');
    if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return analysisFail(415,'CONTENT_TYPE','Ожидается JSON.');
    try{
      const data=await readJson(request);
      const transcript=typeof data?.transcript==='string'?data.transcript.trim():'';
      if(!transcript) return analysisFail(400,'EMPTY','Введите текст встречи.');
      if(transcript.length>MAX_INPUT) return analysisFail(413,'TOO_LARGE','Лимит: 15 000 символов. Сократите расшифровку.');
      if(env.DEMO_ACCESS_CODE && !codeMatches(data?.accessCode,env.DEMO_ACCESS_CODE))
        return analysisFail(401,'ACCESS_CODE','Введите верный код доступа к демо.');
      const result=await analyzeMeeting(transcript,env,fetchImpl);
      return response(result);
    } catch(e) {
      if(e instanceof AppError) return analysisFail(e.status,e.code,e.message);
      return analysisFail(500,'INTERNAL','Не удалось обработать встречу. Попробуйте ещё раз.');
    }
  }};
}
export default createWorker();
