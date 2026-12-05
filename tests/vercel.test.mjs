import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {shopDatabase} from '../server/postgres.mjs';
import {previewRequest} from '../server/preview.mjs';
import app from '../dist/server/index.js';

const origin='https://tsu.example.test';
const env={TSU_PUBLIC_ORIGIN:origin,TSU_DATABASE_URL:'fixture',SUPABASE_URL:'https://auth.example.test',
  SUPABASE_PUBLISHABLE_KEY:'fixture',TSU_OWNER_UUID:'fixture-owner',ADMIN_EMAIL:'owner@example.test',TSU_AUTH_PEPPER:'fixture'};
const owner={id:env.TSU_OWNER_UUID,email:env.ADMIN_EMAIL,email_confirmed_at:'2026-01-01'};

test('la boutique de test accepte les visiteurs et réserve la gestion au propriétaire',async()=>{
  const header='oai-authenticated-user-id';
  const store={fetch:async(request,config)=>Response.json({owner:request.headers.get(header),mode:config.TSU_CHECKOUT_MODE})};
  const get=(path,headers={},verify=()=>Response.json(owner),config=env)=>previewRequest(new Request(origin+path,{headers}),config,store,()=>({}),verify);
  assert.deepEqual(await (await get('/',{[header]:'someone'})).json(),{owner:null,mode:'test'});
  for (const path of ['/api/admin/state','/compte/index.js','/api/account/status','/mcp']) assert.equal((await get(path)).status,401);
  assert.equal((await get('/',{},undefined,{})).status,503);
  assert.equal((await get('/api/stripe/webhook/live')).status,404);
  assert.equal((await get('/admin',{cookie:'__Host-tsu_preview=fixture'},()=>Response.json({...owner,id:'someone'}))).status,403);
  const headers={cookie:'__Host-tsu_preview=fixture',[header]:'client-value'};
  assert.deepEqual(await (await get('/admin',headers)).json(),{owner:owner.id,mode:'test'});
  const hook=await previewRequest(new Request(origin+'/api/stripe/webhook',{method:'POST',headers}),env,store,()=>({}));
  assert.deepEqual(await hook.json(),{owner:null,mode:'test'});
});

test('PostgreSQL sert la boutique, les comptes et les mises à jour atomiques',async t=>{
  const pg=new PGlite();
  t.after(()=>pg.close());
  await pg.exec(readFileSync('supabase/shop/preproduction.sql','utf8'));
  const client={query:async(sql,args)=>{const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows};},release(){}};
  const DB=shopDatabase({connect:async()=>client});
  const settings={...env,DB};
  const hit=(path,data)=>app.fetch(new Request(origin+path,data?{
    method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)
  }:{}),settings);
  const structure=await pg.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='tsu_preprod'");
  assert.equal(structure.rows[0].n,25);
  assert.equal((await hit('/')).status,200);
  assert.equal((await hit('/en/blog')).status,200);
  const visit=(path,options={})=>previewRequest(new Request(origin+path,options),{
    TSU_PUBLIC_ORIGIN:origin,TSU_DATABASE_URL:'fixture'
  },app,()=>DB,()=>assert.fail('La visite sollicite Supabase Auth'));
  for (const path of ['/','/boutique','/en/shop','/cart.js','/api/catalog']) assert.equal((await visit(path)).status,200,path);
  const checkout=await visit('/api/checkout',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'});
  assert.equal(checkout.status,503);
  assert.match((await checkout.json()).error,/paiement/);
  assert.equal((await visit('/api/admin/state')).status,503);
  const register={email:'test@example.test',password:'example-test-password'};
  assert.equal((await hit('/api/customer/register',register)).status,200);
  assert.equal((await hit('/api/customer/login',register)).status,200);
  const put=DB.prepare('INSERT INTO products(id,data) VALUES (?,?)');
  await put.bind('p','{"a":{"b":1,"c":2}}').run();
  await DB.prepare('UPDATE products SET data=json_patch(data,?) WHERE id=?').bind('{"a":{"b":null},"z":[1]}','p').run();
  const product=await DB.prepare('SELECT data FROM products ORDER BY rowid DESC').first();
  assert.deepEqual(JSON.parse(product.data),{a:{c:2},z:[1]});
  await assert.rejects(DB.batch([put.bind('q','{}'),put.bind('p','{}')]));
  assert.equal(await DB.prepare('SELECT id FROM products WHERE id=?').bind('q').first(),null);
  const session=await DB.prepare('SELECT customer_id FROM customer_sessions LIMIT 1').first();
  await DB.prepare('UPDATE customers SET password_hash=? WHERE id=?').bind('changed',session.customer_id).run();
  assert.equal(await DB.prepare('SELECT customer_id FROM customer_sessions LIMIT 1').first(),null);
  assert.equal((await hit('/media/mockups/11111111-1111-1111-1111-111111111111.webp')).status,404);
});

test('activation réservée à l’adresse propriétaire avant le rattachement Supabase',async()=>{
  const pending={...env,TSU_OWNER_UUID:''};
  const page=origin+'/preview/login';
  const unavailable=()=>assert.fail('Appel inattendu pendant l’activation');
  const get=path=>previewRequest(new Request(origin+path,{headers:{accept:'text/html'}}),pending,{},unavailable);
  assert.match(await (await get('/preview/login')).text(),/Activer mon accès administrateur/);
  assert.equal((await get('/admin')).headers.get('location'),'/preview/login');
  assert.equal((await get('/compte')).headers.get('location'),'/preview/login');
  assert.equal((await get('/api/admin/state')).status,401);

  const submit=(email,password,originHeader,authFetch)=>previewRequest(new Request(page,{method:'POST',
    headers:{origin:originHeader},body:new URLSearchParams({email,password})}),pending,{},unavailable,authFetch);
  const password='mot-de-passe-de-test';
  assert.equal((await submit(env.ADMIN_EMAIL,password,'https://elsewhere.test',unavailable)).status,403);
  assert.equal((await submit('other@example.test',password,origin,unavailable)).status,401);
  assert.equal((await submit(env.ADMIN_EMAIL,'court',origin,unavailable)).status,400);
  const success=await submit(env.ADMIN_EMAIL,password,origin,(endpoint,options)=>{
    const target=new URL(endpoint);
    assert.equal(target.origin,env.SUPABASE_URL);
    assert.equal(target.pathname,'/auth/v1/signup');
    assert.equal(target.searchParams.get('redirect_to'),page);
    assert.deepEqual(JSON.parse(options.body),{email:env.ADMIN_EMAIL,password});
    return Response.json({id:'simulated'});
  });
  assert.equal(success.status,200);
  assert.equal(success.headers.get('set-cookie'),null);
  assert.match(await success.text(),/Vérifie ta boîte mail/);
  assert.equal((await submit(env.ADMIN_EMAIL,password,origin,()=>new Response(null,{status:429}))).status,429);
});
