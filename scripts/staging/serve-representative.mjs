import http from 'node:http';
import fs from 'node:fs';
const payload=fs.readFileSync(process.argv[2],'utf8');
const rows=JSON.parse(payload);
if(!Array.isArray(rows)||rows.length!==35)throw Error('Expected representative projection only');
http.createServer((req,res)=>{
 const origin=req.headers.origin;
 if(origin&&!['http://127.0.0.1:3006','http://localhost:3006'].includes(origin)){res.writeHead(403);return res.end();}
 if(req.method!=='GET'||req.url!=='/players'){res.writeHead(404);return res.end();}
 res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store',...(origin?{'Access-Control-Allow-Origin':origin}:{})});res.end(payload);
}).listen(4179,'127.0.0.1',()=>console.log('Loopback-only representative projection'));
