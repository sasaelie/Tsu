const cookieName = '__Host-tsu_preview';
const privateHeaders = {'cache-control':'private, no-store', 'x-robots-tag':'noindex, nofollow'};
const respond = (message,status)=>new Response(message,{status,headers:privateHeaders});

function loginPage(error=false) {
  return new Response(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Accès privé · TSŪ</title><main><h1>Préproduction TSŪ</h1><p>Connecte-toi avec ton compte propriétaire Supabase.</p>${error?'<p role="alert">Connexion refusée.</p>':''}<form action="/preview/login" method="post"><label>Adresse e-mail <input type="email" name="email" autocomplete="username" required></label><p><label>Mot de passe <input type="password" name="password" autocomplete="current-password" required></label></p><button>Se connecter</button></form></main></html>`, {
    status:error?401:200, headers:{...privateHeaders,'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}
  });
}

async function credentials(request) {
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return null;
  const reader=request.body?.getReader();
  if (!reader) return null;
  const decoder=new TextDecoder();
  let length=0, content='';
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      length+=value.byteLength;
      if (length>4096) { await reader.cancel(); return null; }
      content+=decoder.decode(value,{stream:true});
    }
  } finally { reader.releaseLock(); }
  const fields=new URLSearchParams(content+decoder.decode());
  return {email:fields.get('email'),password:fields.get('password')};
}

export async function previewRequest(request,env,app,database,authFetch=fetch) {
  const url = new URL(request.url);
  const closed = ()=>respond('Préproduction en cours de configuration.',503);
  if (!env.TSU_PUBLIC_ORIGIN || url.origin!==env.TSU_PUBLIC_ORIGIN || !env.TSU_DATABASE_URL ||
      !env.TSU_OWNER_UUID || !env.ADMIN_EMAIL || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return closed();
  const authOrigin = new URL(env.SUPABASE_URL);
  if (authOrigin.protocol!=='https:' || authOrigin.origin!==env.SUPABASE_URL) return closed();
  const auth = (path,options={})=>authFetch(authOrigin.origin+'/auth/v1/'+path,{
    ...options,redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,...options.headers}
  });
  const isOwner = user=>user?.id===env.TSU_OWNER_UUID &&
    user.email?.toLowerCase()===env.ADMIN_EMAIL.toLowerCase() && Boolean(user.email_confirmed_at);
  if (url.pathname==='/preview/login') {
    if (request.method==='GET') return loginPage();
    if (request.method!=='POST' || request.headers.get('origin')!==url.origin) return respond('Requête refusée.',403);
    const input=await credentials(request);
    if (!input || input.email?.toLowerCase()!==env.ADMIN_EMAIL.toLowerCase() || !input.password) return loginPage(true);
    const result=await auth('token?grant_type=password',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    if (!result.ok) return loginPage(true);
    const session=await result.json();
    if (!isOwner(session.user) || !/^[A-Za-z0-9._-]+$/.test(session.access_token || '')) return loginPage(true);
    return new Response(null,{status:303,headers:{...privateHeaders,location:'/',
      'set-cookie':cookieName+'='+session.access_token+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age='+Math.min(Number(session.expires_in)||3600,3600)}});
  }
  if (url.pathname==='/api/stripe/webhook/live') return respond('Mode test uniquement.',404);
  const machine = request.method==='POST' && ['/api/stripe/webhook','/api/jobs/printful-catalog'].includes(url.pathname);
  const headers=new Headers(request.headers);
  for (const name of ['oai-authenticated-user-id','oai-authenticated-user-email','cf-connecting-ip']) headers.delete(name);
  if (!machine) {
    const token=(headers.get('cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookieName+'='))?.slice(cookieName.length+1);
    if (!token) return request.method==='GET' && request.headers.get('accept')?.includes('text/html')
      ? new Response(null,{status:303,headers:{...privateHeaders,location:'/preview/login'}}) : respond('Connexion requise.',401);
    const result=await auth('user',{headers:{authorization:'Bearer '+token}});
    if (!result.ok) return loginPage(true);
    const user=await result.json();
    if (!isOwner(user)) return respond('Accès privé.',403);
    headers.set('oai-authenticated-user-id',user.id);
    headers.set('oai-authenticated-user-email',user.email);
  }
  const shopEnv={...env,DB:database(),TSU_CHECKOUT_MODE:'test',TSU_INDEXABLE:'false',STRIPE_LIVE_KEY:'',STRIPE_LIVE_WEBHOOK_SECRET:''};
  const response=await app.fetch(new Request(request,{headers}),shopEnv);
  const outgoing=new Headers(response.headers);
  for (const [name,value] of Object.entries(privateHeaders)) outgoing.set(name,value);
  return new Response(response.body,{status:response.status,headers:outgoing});
}
