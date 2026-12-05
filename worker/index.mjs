const json = (data, status = 200) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const idPattern = /^[a-z0-9-]{1,40}$/;
const readData = async (db, sql, ...args) => {
  const result = await db.prepare(sql).bind(...args).all();
  return result.results.map(row => ({ ...JSON.parse(row.data), ...(row.created_at ? { createdAt: row.created_at } : {}) }));
};

async function body(request, max = 30_000) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) fail('Format JSON requis.');
  const raw = new TextDecoder().decode(await limitedBody(request,max));
  let data;
  try { data = JSON.parse(raw); } catch { fail('Données invalides.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Données invalides.');
  return data;
}

function productData(input) {
  const id = input.id || crypto.randomUUID();
  const name = text(input.name, 100);
  const price = input.price;
  const image = text(input.image, 2048);
  if (!idPattern.test(id) || !name || !catalogTypes.includes(input.type) ||
      !Number.isInteger(price) || price < 50 || price > 999900) fail('Fiche produit invalide.');
  if (image && !cleanMockup(image)) fail('Utilise un lien HTTPS ou une photo ajoutée depuis la fiche.');
  const suppliedMockups = input.mockups;
  if (suppliedMockups !== undefined && (!Array.isArray(suppliedMockups) ||
      suppliedMockups.length > 10 || suppliedMockups.some(url=>!cleanMockup(url)))) {
    fail('Ajoute jusqu’à 10 mockups, avec des liens HTTPS valides ou des photos importées.');
  }
  const mockups = [...new Set((suppliedMockups ?? []).map(cleanMockup))];
  if (!Array.isArray(input.variants) || input.variants.length > 100) fail('Variantes invalides.');
  const variants = input.variants.map(variant => {
    const size = text(variant.size, 32);
    const color = text(variant.color, 40);
    const syncId = Number(variant.syncId || 0);
    if (!Number.isSafeInteger(syncId) || syncId < 0) fail('Identifiant de variante Printful invalide.');
    return { id: idPattern.test(variant.id ?? '') ? variant.id : crypto.randomUUID(), size, color, syncId, label:text(variant.label,100) };
  });
  if (new Set(variants.map(variant => variant.id)).size !== variants.length ||
      new Set(variants.map(variant => (variant.size+'|'+variant.color+'|'+(!variant.size && !variant.color ? variant.label : '')).toLowerCase())).size !== variants.length) {
    fail('Les variantes doivent être distinctes.');
  }
  if (input.published && (!variants.length || variants.some(variant => !variant.syncId))) {
    fail('Associe chaque variante à Printful avant de publier.');
  }
  const audience = ['newsletter','early'].includes(input.audience) ? input.audience : 'public';
  const release = Date.parse(input.releaseAt);
  if (audience==='early' && !Number.isFinite(release)) fail('Renseigne la date de sortie publique.');
  return { id, name, price, image, mockups, type:input.type, audience, releaseAt:audience==='early' ? new Date(release).toISOString() : '',
    fr:text(input.fr,1500), en:text(input.en,1500), material:text(input.material,250), care:text(input.care,500), sizing:text(input.sizing,500), safety:text(input.safety,1200),
    published: Boolean(input.published), featured:Boolean(input.featured), variants };
}

async function provider(url, options, label) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) });
  if (!response.ok) {
    const error = Object.assign(new Error(label+' a refusé la requête ('+response.status+').'), { status:502, providerStatus:response.status });
    throw error;
  }
  return response.json();
}

async function printful(env, path, payload, config, fullResponse = false) {
  const connection = config ?? await activePrintful(env);
  if (!connection) fail('Printful reste à connecter.',503);
  const response = await provider('https://api.printful.com'+path, {
    method: payload ? 'POST' : 'GET',
    redirect: 'manual',
    headers: { Authorization:'Bearer '+connection.token,
      ...(connection.storeId ? { 'X-PF-Store-Id':connection.storeId } : {}),
      ...(payload ? { 'Content-Type':'application/json' } : {}) },
    body: payload ? JSON.stringify(payload) : undefined
  },'Printful');
  return fullResponse ? response : response.result;
}

async function storefront(env) {
  return (await readData(env.DB,'SELECT data FROM storefront WHERE id = 1'))[0] ??
    { countries:['BE','FR'], tagFr:'', tagEn:'', pitchFr:'', pitchEn:'' };
}
const products = env => readData(env.DB,'SELECT data FROM products ORDER BY rowid DESC');

async function handle(request, env, ctx) {
  const { pathname, origin, searchParams } = new URL(request.url);
  const method = request.method;
  const section = searchParams.get(pathname.startsWith('/compte')?'destination':'tab');
  const deepLink = ['products','settings','profile','printful','orders','customers','journal'].includes(section) ? section : '';
  const query = deepLink ? (pathname.startsWith('/compte')?'?destination=':'?tab=')+deepLink : '';
  const admin = pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/api/admin/');
  const owner = request.headers.get('oai-authenticated-user-id');
  const email = request.headers.get('oai-authenticated-user-email');
  const account = pathname === '/compte' || pathname.startsWith('/compte/') || pathname.startsWith('/api/account/');
  if (pathname==='/api/jobs/printful-catalog') return scheduledPrintfulCatalog(request,env);
  if (method==='POST' && pathname==='/mcp') return journalMcp(request,env);
  if (method === 'POST' && pathname === '/api/stripe/webhook') return stripeWebhook(request,env,'test');
  if (method === 'POST' && pathname === '/api/stripe/webhook/live') return stripeWebhook(request,env,'live');
  if (pathname === '/newsletter/desinscription') return unsubscribeNewsletter(request,env);
  // The private Sites gate verifies the owner before the separate TSŪ login.
  if ((admin || account) && (!owner || (env.ADMIN_EMAIL && email?.toLowerCase() !== env.ADMIN_EMAIL.toLowerCase()))) {
    return owner ? json({ error:'Accès réservé au propriétaire.' },403)
      : pathname === '/admin' || pathname === '/compte' ? Response.redirect(origin+'/signin-with-chatgpt?returnTo='+encodeURIComponent(pathname+query),302)
      : json({ error:'Connexion propriétaire requise.' },401);
  }
  if (method !== 'GET' && request.headers.get('origin') !== origin) return json({ error:'Origine refusée.' },403);
  if (pathname.startsWith('/api/customer/')) return customerRoute(request,env,pathname.slice('/api/customer/'.length),ctx);
  if (pathname.startsWith('/api/account/')) return accountRoute(request,env,pathname.slice('/api/account/'.length),owner,email);
  if (admin && pathname !== '/admin/style.css' && !await ownerSession(request,env,owner)) {
    return pathname === '/admin' || pathname === '/admin/' ? Response.redirect(origin+'/compte'+(deepLink ? '?destination='+deepLink : ''),302)
      : json({error:'Connecte-toi à ton compte TSŪ.'},401);
  }
  if (['/retractation','/en/withdraw','/admin/retractations'].includes(pathname)) return withdrawalRoute(request,env,pathname);
  const mockup = mockupPathPattern.exec(pathname);
  if (method === 'GET' && mockup) return serveMockup(request,env,mockup[1],owner);
  if (method === 'POST' && pathname === '/api/admin/mockups') return uploadMockup(request,env);
  if (method === 'GET' && pathname === '/compte/') return Response.redirect(origin+'/compte'+query,302);
  if (method === 'GET' && pathname === '/admin/') return Response.redirect(origin+'/admin'+(deepLink ? '?tab='+deepLink : ''),302);
  if (method === 'GET' && (pathname === '/robots.txt' || pathname === '/sitemap.xml' || pathname === journalFeedPath(false) || pathname === journalFeedPath(true) || storefrontRoute(pathname))) {
    return renderStorefront(request,env);
  }
  if (method === 'GET' && ['/espace-client','/en/account'].includes(pathname)) {
    const en=pathname==='/en/account';
    const ownerLink=owner && email && matchesOwner(await ownerRecord(env),owner,email)
      ? '<p class="owner-access"><a href="/admin">'+local(en,'Ouvrir mon espace administrateur','Open my owner dashboard')+'</a></p>' : '';
    const html=new TextDecoder().decode(Uint8Array.from(atob(assets[pathname][1]),char=>char.charCodeAt(0)));
    return new Response(html.replace('<!-- OWNER_ACCESS -->',ownerLink),{headers:{
      'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'
    }});
  }
  if (method === 'GET' && Object.hasOwn(assets,pathname)) {
    const [type, data] = assets[pathname];
    return new Response(Uint8Array.from(atob(data), char=>char.charCodeAt(0)),{
      headers: {'Content-Type':type,'X-Content-Type-Options':'nosniff', 'Cache-Control': admin || account ? 'no-store' : 'no-cache'}
    });
  }
  if (method === 'GET' && pathname === '/api/catalog') {
    const settings = await storefront(env);
    const member = newsletterAccess(await customerSession(request,env),env);
    const items = (await products(env)).filter(product=>canViewProduct(product,member))
      .sort((a,b)=>Number(b.featured)-Number(a.featured))
      .map(product=>({ ...product, variants:product.variants.map(({syncId,catalogId,...variant})=>variant) }));
    return json({ items, settings, stripe:await stripeEnabled(env) });
  }
  const allowCheckout = Boolean(owner) || salesEnabled(env) || (env.TSU_PREVIEW_GUEST_CHECKOUT === true && env.TSU_CHECKOUT_MODE === 'test');
  if (method === 'POST' && pathname === '/api/checkout/result' && allowCheckout) return checkoutResult(request,env);
  if (method === 'POST' && pathname === '/api/checkout' && allowCheckout) return checkout(request,env,origin);
  if (method === 'POST' && pathname === '/api/delivery/estimate' && allowCheckout) return deliveryQuote(request,env);
  if (method === 'GET' && pathname === '/api/admin/customers') {
    const {count} = await env.DB.prepare('SELECT COUNT(*) AS count FROM customers WHERE verified_at IS NOT NULL AND newsletter_at IS NOT NULL').bind().first();
    return json({tickets:await customerTickets(env),count,emailReady:customerEmailReady(env)});
  }
  if (method === 'GET' && pathname === '/api/admin/newsletter.csv') return newsletterExport(env);
  if (method === 'POST' && pathname === '/api/admin/newsletter/send') return sendDesignAnnouncement(request,env);
  if (method === 'POST' && pathname === '/api/admin/tickets/reply') return replyToTicket(env,await body(request));
  if (method === 'POST' && pathname === '/api/admin/tickets/status') return setTicketStatus(request,env);
  if (method === 'GET' && pathname === '/api/admin/journal/carousel') return json({scenes:await adminJournalScenes(env)});
  if (method === 'POST' && pathname === '/api/admin/journal/carousel') {
    return json(await saveJournalSceneVisibility(env,await body(request,1024)));
  }
  if (method === 'GET' && pathname === '/api/admin/journal/watch') return json(await journalWatch(env));
  if (method === 'POST' && pathname === '/api/admin/journal/watch/import') return json(await importJournalWatch(env,(await body(request,1024)).week));
  if (method === 'GET' && pathname === '/api/admin/journal/articles') return json({articles:await journalArticles(env)});
  if (method === 'POST' && pathname === '/api/admin/journal/articles') return json(await saveJournalArticle(env,await body(request,22000)));
  if (method === 'GET' && ['/api/admin/editorial-ai','/api/admin/deepseek'].includes(pathname)) return json(await editorialStatus(env));
  if (method === 'POST' && ['/api/admin/editorial-ai','/api/admin/deepseek'].includes(pathname)) return json(await saveEditorialAi(env,await body(request,2048)));
  if (method === 'POST' && pathname === '/api/admin/editorial-ai/chat') return editorialConversation(env,await body(request,42000));
  if (method === 'POST' && ['/api/admin/editorial-ai/generate','/api/admin/deepseek/generate'].includes(pathname)) return json(await generateEditorialAi(env,await body(request,39000)));
  if (method === 'GET' && pathname === '/api/admin/journal') return json({editions:await listEditions(env)});
  if (method === 'POST' && pathname === '/api/admin/journal/save') return json(await saveEdition(env,await body(request,26000)));
  if (method === 'POST' && pathname === '/api/admin/journal/publish') return json(await publishEdition(env,(await body(request,1024)).week));
  if (method === 'POST' && pathname === '/api/admin/printful/import') return importPrintfulPage(env,(await body(request)).offset);
  if (method === 'POST' && pathname === '/api/admin/printful') return printfulSetup(request,env);
  if (method === 'POST' && pathname === '/api/admin/stripe') return saveStripeConnection(request,env);
  if (method === 'POST' && pathname === '/api/admin/profile') return saveShopProfile(request,env);
  if (pathname==='/api/admin/fulfillment' && method==='GET') return json({enabled:await automaticFulfillment(env)});
  if (pathname==='/api/admin/fulfillment' && method==='POST') return saveFulfillmentSettings(request,env);
  if (method === 'GET' && pathname === '/api/admin/state') {
    const connection = await readPrintfulConnection(env);
    const [settings,profile] = await Promise.all([storefront(env),shopProfile(env)]);
    return json({ email, automaticFulfillment:await automaticFulfillment(env), catalogSchedule:await catalogJobStatus(env), products:await products(env), settings, profile, stripe:await stripeEnabled(env),
      checkoutMode:await checkoutMode(env,settings,profile), liveRequested:salesEnabled(env),
      printful:Boolean(connection || env.PRINTFUL_TOKEN), printfulStore:connection?.store_name, orders:await readData(env.DB,'SELECT created_at, data FROM shop_orders ORDER BY created_at DESC LIMIT 100') });
  }
  if (method === 'POST' && pathname === '/api/admin/products') {
    const input = await body(request,70_000);
    const product = productData(input);
    const previous = await env.DB.prepare('SELECT data FROM products WHERE id=?').bind(product.id).first();
    if (previous) {
      const saved = JSON.parse(previous.data);
      if (input.mockups === undefined) product.mockups = saved.mockups ?? [];
      if (saved.printfulMockups) product.printfulMockups = saved.printfulMockups;
    }
    if (product.published) await validatePrintfulVariants(env,product);
    await env.DB.prepare('INSERT INTO products (id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .bind(product.id,JSON.stringify(product)).run();
    return json(product);
  }
  if (method==='GET' && pathname==='/api/admin/analytics') return json(await analyticsSettings(env));
  if (method==='POST' && pathname==='/api/admin/analytics') return json(await saveAnalyticsSettings(env,await body(request,12000)));
  if (method === 'POST' && pathname === '/api/admin/settings') {
    const input = await body(request);
    const current = await storefront(env);
    const countries = input.countries===undefined ? current.countries
      : ['BE','FR'].filter(country=>Array.isArray(input.countries) && input.countries.includes(country));
    if (!countries.length) fail('Choisis au moins un pays de livraison.');
    const fields = ['tagFr','tagEn','pitchFr','pitchEn'];
    const patch = {countries};
    if (input.countries===undefined) delete patch.countries;
    for (const field of fields) {
      if (input[field]!==undefined) patch[field] = text(input[field],field.startsWith('tag')?120:300);
    }
    const data = {...current,...patch};
    await env.DB.prepare('INSERT INTO storefront (id,data) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET data=json_patch(storefront.data,?)').bind(JSON.stringify(data),JSON.stringify(patch)).run();
    return json(await storefront(env));
  }
  if (method === 'POST' && pathname === '/api/admin/orders/sync') return syncOrder(env,(await body(request)).id);
  return json({ error:'Page introuvable.' },404);
}

export default {
  async fetch(request, env, ctx) {
    try { return protectResponse(await handle(request, env, ctx)); }
    catch (error) {
      if (!error.status) console.error(error.name, error.message);
      return json({ error:error.status ? error.message : 'Une erreur serveur est survenue.' },error.status ?? 500);
    }
  }
};
