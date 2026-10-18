const base=(process.argv[2]??'https://multichat-topaz.vercel.app').replace(/\/$/,'');
const checks=[
 ['GET','/api/health',200],['GET','/api/data',401],
 ['POST','/api/data',401,base],['POST','/api/turn',401,base],
 ['POST','/api/data',403,'https://intruder.example'],
 ['POST','/api/auth',403,base,{action:'send',email:'not-the-owner@example.com'}],
 ['POST','/api/auth/handoff',200,base],
 ['POST','/api/auth/handoff',403,'https://intruder.example'],
 ['GET','/auth/approve',200],['GET','/auth/complete',200],
 ['GET','/manifest.webmanifest',200],['GET','/sw.js',200],
];
for(const [method,path,expected,origin,body] of checks){
 const response=await fetch(base+path,{method,headers:origin?{Origin:origin,'Content-Type':'application/json'}:undefined,body:method==='POST'?JSON.stringify(body??{}):undefined,signal:AbortSignal.timeout(20000)});
 if(response.status!==expected)throw new Error(`${method} ${path}: expected ${expected}, received ${response.status}`);
 if(path==='/api/health'&&!(await response.json()).configured)throw new Error('Deployment is not configured');
 if(path==='/api/auth/handoff'&&expected===200&&(await response.json()).status!=='idle')throw new Error('Unauthenticated handoff must be idle');
 if(path==='/auth/approve'&&response.headers.get('referrer-policy')!=='same-origin')throw new Error('Approval form must preserve its Origin header');
 if(path==='/auth/complete'&&response.headers.get('referrer-policy')!=='no-referrer')throw new Error('Auth completion must suppress referrers');
 if(path==='/manifest.webmanifest'&&(await response.json()).name!=='MultiChat')throw new Error('Incorrect app manifest');
 console.log(`${method} ${path}: ${response.status} verified`);
}
