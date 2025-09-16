import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import fetch from 'node-fetch';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function embed(text){
  const r=await fetch('https://api.openai.com/v1/embeddings',{method:'POST',headers:{'Authorization':`Bearer ${process.env.OPENAI_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({model:'text-embedding-3-large',input:text})});
  if(!r.ok) throw new Error(await r.text());
  const j=await r.json();
  return j.data[0].embedding;
}

function list(dir){ return fs.readdirSync(dir).filter(f=>f.endsWith('.md')||f.endsWith('.txt')); }

async function main(){
  const gdir = path.join(__dirname,'..','guidelines');
  if(!fs.existsSync(gdir)) { console.error('Create guidelines/ with .md or .txt files'); process.exit(1); }
  const files = list(gdir);
  const entries = [];
  for (const f of files){ const p=path.join(gdir,f); const content=fs.readFileSync(p,'utf8'); const embedding=await embed(content); entries.push({id:f,title:f,content,embedding}); console.log('Embedded',f); }
  fs.writeFileSync(path.join(__dirname,'..','rag_index.json'), JSON.stringify({entries},null,2));
  console.log('Wrote rag_index.json');
}

main().catch(e=>{ console.error(e); process.exit(1); });


