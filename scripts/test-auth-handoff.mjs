// Exercises the actual Next.js auth routes with two independent HTTP cookie
// contexts and a local Supabase fixture. Never sends real emails or model calls.
import http from 'node:http';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import {once} from 'node:events';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {chromium,devices} from '@playwright/test';
import {handoffCredential,HANDOFF_COOKIE} from '../lib/auth/handoff-crypto.ts';

const secret=randomBytes(32).toString('base64url');const credential=handoffCredential(secret);
const attempts=new Map();const codes=new Map();const tokens=new Map();let email;let emailsSent=0;
const user={id:randomUUID(),email:'owner@example.com',aud:'authenticated',role:'authenticated',email_confirmed_at:new Date().toISOString(),app_metadata:{provider:'email',providers:['email']},user_metadata:{},created_at:new Date().toISOString()};
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
const fixture=http.createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://127.0.0.1');let raw='';for await(const chunk of req)raw+=chunk;const body=raw?JSON.parse(raw):{};
 if(url.pathname==='/auth/v1/otp'){
  assert.equal(body.email,user.email);emailsSent++;email={redirect:url.searchParams.get('redirect_to'),challenge:body.code_challenge};return json(res,200,{});
 }
 if(url.pathname==='/auth/v1/authorize'){
  assert.equal(url.searchParams.get('provider'),'google');assert.equal(url.searchParams.get('skip_http_redirect'),null);
  const code=randomUUID();codes.set(code,{challenge:url.searchParams.get('code_challenge')});
  const callback=new URL(url.searchParams.get('redirect_to'));callback.searchParams.set('code',code);
  res.writeHead(303,{Location:callback.toString()});return res.end();
 }
 if(url.pathname==='/auth/v1/token'){
  const code=codes.get(body.auth_code);if(!code)return json(res,400,{msg:'Invalid code'});
  assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'),code.challenge);codes.delete(body.auth_code);
  const signedInUser=code.user??user;
  const jwt=[{alg:'HS256',typ:'JWT'},{sub:signedInUser.id,email:signedInUser.email,role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600},'fixture-signature'].map((x,i)=>i<2?Buffer.from(JSON.stringify(x)).toString('base64url'):Buffer.from(x).toString('base64url')).join('.');tokens.set(jwt,signedInUser);
  return json(res,200,{access_token:jwt,refresh_token:'fixture-refresh',expires_in:3600,token_type:'bearer',user:signedInUser});
 }
 if(url.pathname==='/auth/v1/user')return tokens.has(req.headers.authorization?.slice(7))?json(res,200,tokens.get(req.headers.authorization?.slice(7))):json(res,401,{msg:'Not signed in'});
 if(url.pathname==='/auth/v1/logout'){res.writeHead(204);return res.end();}
 if(url.pathname==='/rest/v1/rpc/pc_command'){
  if(!tokens.has(req.headers.authorization?.slice(7)))return json(res,403,{code:'42501',message:'Owner required'});
  return json(res,200,{prompts:[],revisions:[],conversations:[],messages:[],generations:[],usage:[]});
 }
 if(url.pathname==='/rest/v1/rpc/pc_auth_handoff'){
  assert.equal(body.credential,credential);const p=body.payload;const a=attempts.get(p.id);
  if(a&&a.expires<Date.now())attempts.delete(p.id);const row=attempts.get(p.id);
  if(body.action==='create'){assert.ok(!row);attempts.set(p.id,{...p,status:'pending',expires:Date.now()+600000});return json(res,200,{ok:true});}
  if(body.action==='verifier')return json(res,200,row?{status:row.status,verifier:row.verifier}:{status:'expired'});
  if(body.action==='complete'){if(row){row.status='ready';row.session=p.session;row.verifier=null;}return json(res,200,{ok:!!row});}
  if(body.action==='cancel'){if(row?.proof_hash===p.proof_hash)attempts.delete(p.id);return json(res,200,{ok:true});}
  if(body.action==='claim'){
   if(!row||row.proof_hash!==p.proof_hash)return json(res,200,{status:'expired'});
   if(row.status==='pending')return json(res,200,{status:'pending'});
   attempts.delete(p.id);return json(res,200,{status:'ready',session:row.session});
  }
 }
 json(res,404,{message:'Fixture route missing'});
}catch(e){json(res,500,{message:e.message});}});
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const fixtureUrl='http://127.0.0.1:'+fixture.address().port;
const app='http://127.0.0.1:3001';
const child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3001'],{env:{...process.env,NEXT_PUBLIC_SUPABASE_URL:fixtureUrl,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',OWNER_EMAIL:user.email,AUTH_HANDOFF_SECRET:secret,OPENROUTER_API_KEY:'',MULTICHAT_TEST_BUILD_DIR:'.next-handoff-test',NEXT_TELEMETRY_DISABLED:'1',VERCEL:''},stdio:['ignore','pipe','pipe']});
let logs='';child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
const jar=new Map();
function cookieHeader(){return [...jar].map(([k,v])=>k+'='+v).join('; ');}
function updateCookies(res){for(const cookie of res.headers.getSetCookie()){const pair=cookie.split(';')[0];const index=pair.indexOf('=');const name=pair.slice(0,index),value=pair.slice(index+1);if(/Max-Age=0/i.test(cookie)||!value)jar.delete(name);else jar.set(name,value);}}
async function pwa(path,body){const res=await fetch(app+path,{method:body===undefined?'GET':'POST',headers:{Origin:app,Cookie:cookieHeader(),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'});updateCookies(res);return res;}
let browser;
try{
 let ready=false;for(let i=0;i<90;i++){try{const r=await fetch(app+'/api/health');if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}assert.ok(ready,'Next server must start');
 assert.equal((await pwa('/api/data')).status,401);
 const sent=await pwa('/api/auth',{action:'send',email:user.email});assert.equal(sent.status,200);assert.equal((await sent.json()).handoff,true);assert.ok(jar.has(HANDOFF_COOKIE));
 const callback=new URL(email.redirect);const id=callback.searchParams.get('attempt');assert.ok(id);assert.ok(attempts.get(id).verifier.startsWith('v1.'));assert.ok(!attempts.get(id).verifier.includes('code-verifier'));
 assert.equal((await(await pwa('/api/auth/handoff',{})).json()).status,'pending');
 const code=randomUUID();codes.set(code,{challenge:email.challenge});callback.searchParams.set('code',code);
 // Gmail's email browser shares NONE of the PWA's cookies.
 const gmail=await fetch(callback,{redirect:'manual'});assert.equal(gmail.status,303);assert.equal(new URL(gmail.headers.get('location')).pathname,'/auth/approve');
 const gmailCookies=gmail.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');assert.ok(gmailCookies.includes('multichat-signin-approval='));assert.ok(!gmailCookies.includes('auth-token='));
 assert.equal(attempts.get(id).status,'pending','A link preview/GET must not approve the PWA');
 const confirmation=await fetch(app+'/auth/approve',{headers:{Cookie:gmailCookies}});const html=await confirmation.text();assert.ok(html.includes('Approve sign-in'));assert.ok(!html.includes(code),'OAuth code must not appear in the form');
 const approval=await fetch(app+'/auth/callback',{method:'POST',headers:{Origin:app,Cookie:gmailCookies},redirect:'manual'});assert.equal(new URL(approval.headers.get('location')).pathname,'/auth/complete');assert.ok(!approval.headers.getSetCookie().some(c=>c.includes('auth-token=')));
 assert.equal((await fetch(app+'/api/data')).status,401,'The email browser must not receive a chat session');
 const stranger=await fetch(app+'/api/auth/handoff',{method:'POST',headers:{Origin:app,Cookie:HANDOFF_COOKIE+'='+id+'.'+randomBytes(32).toString('base64url')}});assert.equal((await stranger.json()).status,'expired');
 const claimed=await pwa('/api/auth/handoff',{});assert.deepEqual(await claimed.json(),{status:'ready'});assert.equal((await pwa('/api/data')).status,200,'The original PWA must receive the session');assert.ok(!jar.has(HANDOFF_COOKIE));assert.equal(attempts.has(id),false);
 const replay=await fetch(app+'/auth/callback',{method:'POST',headers:{Origin:app,Cookie:gmailCookies},redirect:'manual'});assert.equal(new URL(replay.headers.get('location')).searchParams.get('failed'),'1');
 await pwa('/api/auth',{action:'logout'});assert.equal((await pwa('/api/data')).status,401);
 await pwa('/api/auth',{action:'send',email:user.email});const expiredId=new URL(email.redirect).searchParams.get('attempt');attempts.get(expiredId).expires=Date.now()-1;assert.equal((await(await pwa('/api/auth/handoff',{})).json()).status,'expired');assert.equal((await pwa('/api/data')).status,401);
 // Use the real HTML form and browser-generated headers. A fetch() with a
 // manually supplied Origin hides Referrer-Policy/form-submission failures.
 browser=await chromium.launch({channel:'chrome'});
 for(const device of [undefined,devices['iPhone 13']]){
  await pwa('/api/auth',{action:'send',email:user.email});
  const link=new URL(email.redirect);const attemptId=link.searchParams.get('attempt');const browserCode=randomUUID();
  codes.set(browserCode,{challenge:email.challenge});link.searchParams.set('code',browserCode);
  const context=await browser.newContext(device?{...device}:{});const page=await context.newPage();
  await page.goto(link.toString());
  assert.equal(new URL(page.url()).pathname,'/auth/approve');
  assert.equal(attempts.get(attemptId).status,'pending');
  // Fix the page policy, never weaken the origin guard to accept null/foreign origins.
  const approvalCookie=(await context.cookies()).map(c=>c.name+'='+c.value).join('; ');
  for(const origin of ['null','https://intruder.example']){
   const rejected=await fetch(app+'/auth/callback',{method:'POST',headers:{Origin:origin,Cookie:approvalCookie},redirect:'manual'});
   assert.equal(new URL(rejected.headers.get('location')).searchParams.get('failed'),'origin');
   assert.equal(attempts.get(attemptId).status,'pending');assert.ok(codes.has(browserCode));
  }
  const [posted]=await Promise.all([page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/auth/callback'),page.getByRole('button',{name:'Approve sign-in',exact:true}).click()]);
  await page.waitForURL('**/auth/complete*');
  assert.equal((await posted.allHeaders()).origin,app,'Approval form must preserve its Origin header');
  assert.equal(new URL(page.url()).searchParams.has('failed'),false,'Actual browser approval must succeed');
  assert.equal(attempts.get(attemptId).status,'ready');
  assert.equal((await context.request.get(app+'/api/data')).status(),401);
  assert.deepEqual(await(await pwa('/api/auth/handoff',{})).json(),{status:'ready'});
  assert.equal((await pwa('/api/data')).status,200);
  await pwa('/api/auth',{action:'logout'});await context.close();
 }
 // Exercise the real Google button, popup, PKCE redirect, approval form and
 // requesting app polling without sending email or contacting Google.
 for(const device of [undefined,devices['iPhone 13']]){
  const before=emailsSent;const context=await browser.newContext(device?{...device}:{});const page=await context.newPage();
  await page.goto(app);await page.getByRole('button',{name:'Continue with Google',exact:true}).waitFor();
  const [popup]=await Promise.all([context.waitForEvent('page'),page.getByRole('button',{name:'Continue with Google',exact:true}).click()]);
  await popup.waitForURL('**/auth/approve');
  assert.equal(await popup.evaluate(()=>window.opener),null,'The provider window must not retain an opener');
  const pending=await context.request.post(app+'/api/auth/handoff',{headers:{Origin:app},data:{}});
  assert.deepEqual(await pending.json(),{status:'pending',method:'google'});
  await popup.getByRole('button',{name:'Approve sign-in',exact:true}).click();await popup.waitForURL('**/auth/complete');
  await page.bringToFront();await page.getByRole('heading',{name:'Choose a prompt',exact:true}).waitFor();
  assert.equal((await context.request.get(app+'/api/data')).status(),200);assert.equal(emailsSent,before,'Google sign-in must not send email');
  await context.request.post(app+'/api/auth',{headers:{Origin:app},data:{action:'logout'}});await context.close();
 }
 // Browsers that block popups continue in the original window instead.
 const sameWindow=await browser.newContext({...devices['iPhone 13']});const samePage=await sameWindow.newPage();const beforeFallback=emailsSent;
 await samePage.addInitScript(()=>{window.open=()=>null;});await samePage.goto(app);
 await samePage.getByRole('button',{name:'Continue with Google',exact:true}).click();await samePage.waitForURL('**/auth/approve');
 await samePage.getByRole('button',{name:'Approve sign-in',exact:true}).click();await samePage.waitForURL('**/auth/complete');
 await samePage.getByRole('link',{name:'Open MultiChat',exact:true}).click();await samePage.getByRole('heading',{name:'Choose a prompt',exact:true}).waitFor();
 assert.equal((await sameWindow.request.get(app+'/api/data')).status(),200);assert.equal(emailsSent,beforeFallback);
 await sameWindow.request.post(app+'/api/auth',{headers:{Origin:app},data:{action:'logout'}});await sameWindow.close();
 // A different Google account must never be handed a session for this app.
 const nonOwner=await(await pwa('/api/auth',{action:'google'})).json();const authorize=new URL(nonOwner.url);const wrongCallback=new URL(authorize.searchParams.get('redirect_to'));const wrongCode=randomUUID();
 codes.set(wrongCode,{challenge:authorize.searchParams.get('code_challenge'),user:{...user,id:randomUUID(),email:'intruder@example.com'}});wrongCallback.searchParams.set('code',wrongCode);
 const staged=await fetch(wrongCallback,{redirect:'manual'});const wrongCookies=staged.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
 const denied=await fetch(app+'/auth/callback',{method:'POST',headers:{Origin:app,Cookie:wrongCookies},redirect:'manual'});
 assert.equal(new URL(denied.headers.get('location')).searchParams.get('failed'),'1');assert.equal((await pwa('/api/data')).status,401);
 await pwa('/api/auth',{action:'cancel_signin'});assert.equal((await(await pwa('/api/auth/handoff',{})).json()).status,'idle');
 console.log('Email and Google auth routes/browser forms verified: independent contexts, PKCE, original-device proof, approval, Origin guards, non-owner denial, no-email Google login, replay, logout and expiry.');
}catch(e){console.error(e);console.error(logs.slice(-5000));process.exitCode=1;}finally{await browser?.close();child.kill('SIGTERM');await once(child,'exit');await new Promise(r=>fixture.close(r));
 const config=JSON.parse(await fs.readFile('tsconfig.json','utf8'));config.include=config.include.filter(p=>!p.startsWith('.next-handoff-test/'));await fs.writeFile('tsconfig.json',JSON.stringify(config,null,2)+'\n');
 const nextEnv=await fs.readFile('next-env.d.ts','utf8');await fs.writeFile('next-env.d.ts',nextEnv.replaceAll('.next-handoff-test/','.next/'));}
