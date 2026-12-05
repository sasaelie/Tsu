import assert from 'node:assert/strict';
import pg from 'pg';
import app from '../server/generated/shop.mjs';
import {shopDatabase} from '../server/postgres.mjs';
import {shopDatabaseUrl} from '../server/database-url.mjs';
import {previewRequest} from '../server/preview.mjs';

const env=process.env;
const run='recette/checkout-be-fr-20261205';
assert.equal(env.VERCEL_ENV,'preview');
assert.equal(env.VERCEL_GIT_COMMIT_REF,run);
assert.match(env.STRIPE_TEST_KEY || '',/^(?:rk|sk)_test_/);
const pool=new pg.Pool({connectionString:shopDatabaseUrl(env.TSU_DATABASE_URL),max:3,connectionTimeoutMillis:10000});
const database=shopDatabase(pool);
const request=(path,options)=>previewRequest(new Request(new URL(path,env.TSU_PUBLIC_ORIGIN),options),env,app,()=>database);
try {
  const {items}=await (await request('/api/catalog')).json();
  const product=items.find(item=>item.id==='pf-498581221');
  assert.equal(product.price,2000);
  for (const country of ['BE','FR']) {
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[run+country]);
      const prior=await client.query("SELECT id FROM tsu_preprod.shop_orders WHERE data::jsonb->>'qaRun'=$1 AND data::jsonb->>'country'=$2",[run,country]);
      if (!prior.rowCount) {
        const response=await request('/api/checkout',{method:'POST',headers:{origin:env.TSU_PUBLIC_ORIGIN,'content-type':'application/json'},
          body:JSON.stringify({lines:[{id:product.id,variantId:product.variants[0].id,quantity:1}],country,language:'fr'})});
        assert.equal(response.status,200,'Création de session refusée (HTTP '+response.status+')');
        const {sessionId,url}=await response.json();
        assert.match(sessionId,/^cs_test_/);
        assert.equal(new URL(url).origin,'https://checkout.stripe.com');
        const updated=await client.query("UPDATE tsu_preprod.shop_orders SET data=jsonb_set(data::jsonb,'{qaRun}',to_jsonb($1::text))::text WHERE session_id=$2 AND data::jsonb->>'mode'='test' RETURNING id",[run,sessionId]);
        assert.equal(updated.rowCount,1);
      }
      await client.query('COMMIT');
      console.log('TSŪ : session Stripe de test et commande enregistrées pour '+country+'.');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
} finally { await pool.end(); }
