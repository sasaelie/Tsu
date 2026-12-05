import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import app from '../dist/server/index.js';

test('an uploaded mockup remains private until attached to a visible product',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for (const file of readdirSync('drizzle').sort()) db.exec(readFileSync('drizzle/'+file,'utf8'));
  const wrap=(sql,args=[])=>({
    bind:(...values)=>wrap(sql,values),
    first:async()=>db.prepare(sql).get(...args),
    all:async()=>({results:db.prepare(sql).all(...args)}),
    run:async()=>({meta:db.prepare(sql).run(...args)})
  });
  const token='a'.repeat(64);
  db.prepare("INSERT INTO tsu_owner(id,subject,email,salt,password_hash) VALUES (1,'owner','owner@example.test','salt','hash')").run();
  db.prepare('INSERT INTO tsu_sessions VALUES (?,?)').run(createHash('sha256').update(token).digest('hex'),Math.floor(Date.now()/1000)+3600);
  const origin='https://example.test';
  const env={DB:{prepare:wrap}};
  const owner={origin,'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test',cookie:'__Host-tsu_session='+token};
  const image=Buffer.from('UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoEAAQAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=','base64');
  const hit=(path,method='GET',headers={},body)=>app.fetch(new Request(origin+path,{method,headers,body}),env);
  assert.equal((await hit('/api/admin/mockups','POST',{origin,'Content-Type':'image/webp'},image)).status,401);
  const uploaded=await hit('/api/admin/mockups','POST',{...owner,'Content-Type':'image/webp'},image);
  assert.equal(uploaded.status,201);
  const {url}=await uploaded.json();
  assert.equal((await hit(url)).status,404);
  const original=await hit(url,'GET',owner);
  assert.equal(original.headers.get('content-type'),'image/webp');
  assert.deepEqual(Buffer.from(await original.arrayBuffer()),image);
  const product={id:'test-mockup',name:'Test mockup',type:'tee',price:2000,image:url,
    mockups:['https://mockup.example.test/side.jpg'],published:true,variants:[{syncId:1,size:'M'}]};
  const saved=await hit('/api/admin/products','POST',{...owner,'Content-Type':'application/json'},JSON.stringify(product));
  assert.equal(saved.status,200);
  assert.equal((await hit(url)).status,200);
  const page=await (await hit('/produits/test-mockup/test-mockup')).text();
  assert.match(page,/Photos du produit/);
  assert.match(page,/side\.jpg/);
});
