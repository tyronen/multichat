import {readFile} from 'node:fs/promises';
import {parseEnv} from 'node:util';
import {spawn} from 'node:child_process';
const env=parseEnv(await readFile('.env.local','utf8'));
const names=['NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY','OWNER_EMAIL','OPENROUTER_API_KEY','SUPABASE_DASHBOARD_URL','DAILY_BUDGET_USD','MONTHLY_BUDGET_USD','MAX_TURN_USD'];
if(env.AUTH_HANDOFF_SECRET)names.push('AUTH_HANDOFF_SECRET');
for(const name of names){
 if(!env[name])throw new Error(`Missing ${name}`);
 await new Promise((resolve,reject)=>{
  const args=['env','add',name,'production','--force','--yes'];if(name==='OPENROUTER_API_KEY'||name==='AUTH_HANDOFF_SECRET')args.push('--sensitive');
  const child=spawn('vercel',args,{stdio:['pipe','pipe','pipe']});let output='';
  child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>output+=d);
  child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(`${name} configuration failed (exit ${code}). Inspect Vercel settings; secret values have been suppressed.`)));
  child.stdin.end(env[name]);
 });
 console.log(`${name}: configured for production`);
}
