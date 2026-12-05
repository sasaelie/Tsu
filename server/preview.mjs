const cookieName = '__Host-tsu_preview';
const privateHeaders = {'cache-control':'private, no-store', 'x-robots-tag':'noindex, nofollow'};
const respond = (message,status)=>new Response(message,{status,headers:privateHeaders});

function loginPage({ activation=false, message='', status=200, submitted=false }={}) {
  const title=activation ? 'Activer mon accès de test' : 'Connexion à TSŪ';
  const introduction=activation ? 'Utilise ton adresse administrateur TSŪ et choisis un mot de passe pour la version de test.' : 'Connecte-toi à la version de test avec ton adresse administrateur TSŪ.';
  const form=`<form action="/preview/login" method="post"><label>Adresse e-mail<input type="email" name="email" autocomplete="username" required></label>
    <label>Mot de passe<input type="password" name="password" autocomplete="${activation?'new-password':'current-password'}" ${activation?'minlength="12"':''} required></label>
    ${activation?'<small>12 caractères minimum.</small>':''}<button>${activation?'Recevoir le lien de confirmation':'Se connecter'}</button></form>`;
  const html=`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · TSŪ</title>
    <style>*{box-sizing:border-box}body{font:1rem/1.5 system-ui,sans-serif;color:#211e20;margin:0;padding:1.5rem}main{max-width:28rem;margin:8vh auto}h1{line-height:1.2}label,input,button{display:block;width:100%}label{margin-top:1rem}input,button{font:inherit;border:1px solid #676267;border-radius:.4rem;padding:.7rem}button{margin-top:1.5rem;background:#211e20;color:white}small{display:block;margin-top:.4rem}</style></head>
    <body><main><h1>${submitted?'Vérifie ta boîte mail':title}</h1>${submitted?'':'<p>'+introduction+'</p>'}
    ${message?'<p role="status">'+message+'</p>':''}${submitted?'':form}</main></body></html>`;
  return new Response(html,{status,headers:{...privateHeaders,'content-type':'text/html; charset=utf-8','referrer-policy':'no-referrer',
    'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"}});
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
      !env.ADMIN_EMAIL || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return closed();
  const authOrigin = new URL(env.SUPABASE_URL);
  if (authOrigin.protocol!=='https:' || authOrigin.origin!==env.SUPABASE_URL) return closed();
  const auth = (path,options={})=>authFetch(authOrigin.origin+'/auth/v1/'+path,{
    ...options,redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,...options.headers}
  });
  const isOwner = user=>Boolean(env.TSU_OWNER_UUID) && user?.id===env.TSU_OWNER_UUID &&
    user.email?.toLowerCase()===env.ADMIN_EMAIL.toLowerCase() && Boolean(user.email_confirmed_at);
  if (url.pathname==='/preview/login') {
    const activation=!env.TSU_OWNER_UUID;
    if (request.method==='GET') return loginPage({activation});
    if (request.method!=='POST' || request.headers.get('origin')!==url.origin) return respond('Requête refusée.',403);
    const input=await credentials(request);
    const denied=()=>loginPage({activation,message:'Adresse ou mot de passe refusé.',status:401});
    if (!input || input.email?.trim().toLowerCase()!==env.ADMIN_EMAIL.toLowerCase() || !input.password) return denied();
    if (activation) {
      if (input.password.length<12) return loginPage({activation,message:'Choisis un mot de passe d’au moins 12 caractères.',status:400});
      const signup=await auth('signup?redirect_to='+encodeURIComponent(url.origin+'/preview/login'),{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:env.ADMIN_EMAIL,password:input.password})
      });
      if (!signup.ok) {
        const limited=signup.status===429;
        return loginPage({activation,status:limited?429:502,message:limited?'Trop de tentatives. Réessaie dans quelques minutes.':'L’activation par e-mail est indisponible. Réessaie plus tard.'});
      }
      return loginPage({activation,submitted:true,message:'Si ton adresse est éligible, tu recevras un lien de confirmation. Ouvre-le, puis reviens ici une fois ton accès rattaché.'});
    }
    const result=await auth('token?grant_type=password',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    if (!result.ok) return denied();
    const session=await result.json();
    if (!isOwner(session.user) || !/^[A-Za-z0-9._-]+$/.test(session.access_token || '')) return denied();
    return new Response(null,{status:303,headers:{...privateHeaders,location:'/',
      'set-cookie':cookieName+'='+session.access_token+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age='+Math.min(Number(session.expires_in)||3600,3600)}});
  }
  if (!env.TSU_OWNER_UUID) {
    if (request.method==='GET' && url.pathname==='/' && request.headers.get('accept')?.includes('text/html'))
      return new Response(null,{status:303,headers:{...privateHeaders,location:'/preview/login'}});
    return closed();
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
    if (!result.ok) return loginPage({message:'Ta session a expiré. Reconnecte-toi.',status:401});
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
