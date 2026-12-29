import {createServer} from 'node:http';
import worker from '../dist/server/index.js';
const arg=(name)=>{const index=process.argv.indexOf('--'+name);return index>=0?process.argv[index+1]:undefined};
const port=Number(arg('port')||process.env.PORT||8080);
const host=arg('host')||'127.0.0.1';
createServer(async(req,res)=>{
  try {
    const url='http://'+(req.headers.host||host+':'+port)+req.url;
    const request=new Request(url,{method:req.method,headers:req.headers,
      ...(req.method==='GET'||req.method==='HEAD'?{}:{body:req,duplex:'half'})});
    const result=await worker.fetch(request,process.env);
    res.writeHead(result.status,Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch {res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":{"code":"INTERNAL","message":"Ошибка сервера."}}')}
}).listen(port,host,()=>console.log('Meeting Brief: http://'+host+':'+port));
