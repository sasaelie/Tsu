import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { createCart } from '../dist/cart.js';
import app from '../dist/server/index.js';

test('le panier respecte les limites du paiement et conserve les anciens paniers modifiables', () => {
  const variants = Array.from({length:21}, (_,i)=>({id:String(i)}));
  const products = [{id:'tee', variants}];
  let saved = null;
  const previous = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:()=>saved, setItem:(_,value)=>{ saved=value; }
  }});
  try {
    let count;
    const cart = createCart(products, n=>{count=n;});
    for (const {id} of variants.slice(0,20)) assert.ok(cart.add('tee',id,1));
    assert.equal(cart.add('tee','20',1),false);
    assert.ok(cart.add('tee','0',19));
    assert.equal(cart.add('tee','0',1),false);
    assert.equal(count,39);
    saved=JSON.stringify(variants.map(({id})=>({id:'tee',variantId:id,quantity:1})));
    const legacy = createCart(products,()=>{});
    assert.equal(legacy.items.length,21);
    legacy.change(0,-1);
    assert.equal(legacy.items.length,20);
  } finally {
    if (previous) Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  }
});

test('la file de traitement inclut les brouillons Printful payés en mode réel',()=>{
  const needsAttention = runInNewContext(readFileSync('admin/orders.js','utf8')+'\norderNeedsAttention');
  const draft = {mode:'live',payment:'paid',printful:'draft',printfulId:12};
  assert.equal(needsAttention(draft),true);
  assert.equal(needsAttention({...draft,mode:'test'}),false);
  assert.equal(needsAttention({...draft,printful:'pending'}),false);
});

test('les pages publiques FR/EN et leurs liens internes répondent sur le serveur assemblé', async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for (const file of readdirSync('drizzle').sort()) db.exec(readFileSync('drizzle/'+file,'utf8'));
  const prepare=(sql,params=[])=>({
    bind:(...args)=>prepare(sql,args),
    first:async()=>db.prepare(sql).get(...params),
    all:async()=>({results:db.prepare(sql).all(...params)})
  });
  const env={DB:{prepare}};
  const product={id:'tee',name:'Modèle test',type:'tee',price:2500,published:true,variants:[{id:'m',size:'M',syncId:10}]};
  db.prepare('INSERT INTO products(id,data) VALUES (?,?)').run(product.id,JSON.stringify(product));
  const origin='https://example.test';
  const queue=new Set(['/','/en','/robots.txt','/sitemap.xml']);
  for (const path of queue) {
    const response=await app.fetch(new Request(origin+path),env);
    assert.equal(response.status,200,path);
    if (!response.headers.get('content-type')?.includes('text/html')) continue;
    const body=await response.text();
    assert.doesNotMatch(body,/\{\{[A-Z]+\}\}/);
    for (const match of body.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const url=new URL(match[1],origin+path);
      if (url.origin===origin) queue.add(url.pathname+url.search);
    }
  }
  assert.ok([...queue].some(path=>path.startsWith('/produits/')));
  t.diagnostic(queue.size+' destinations internes vérifiées');
});
