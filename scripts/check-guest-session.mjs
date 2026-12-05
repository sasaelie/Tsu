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
const accountResponse=await fetch('https://api.stripe.com/v1/account',{
  headers:{authorization:'Bearer '+env.STRIPE_TEST_KEY},redirect:'error',signal:AbortSignal.timeout(10000)
});
assert.equal(accountResponse.status,200,'Identification du compte de test indisponible');
const account=await accountResponse.json();
assert.match(account.id,/^acct_[A-Za-z0-9]+$/);
console.log('Compte du bac à sable Stripe utilisé par Vercel : '+account.id);
assert.equal(account.id,'acct_1Udhj7AhCx4Oonhf','Le compte de test configuré ne correspond pas à TSŪ');
const runId=run+'/'+account.id;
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
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[runId+country]);
      const prior=await client.query("SELECT id,session_id FROM tsu_preprod.shop_orders WHERE data::jsonb->>'qaRun'=$1 AND data::jsonb->>'country'=$2",[runId,country]);
      if (prior.rowCount) {
        const {id,session_id}=prior.rows[0];
        assert.match(session_id,/^cs_test_[a-zA-Z0-9]+$/);
        const remote=await fetch('https://api.stripe.com/v1/checkout/sessions/'+session_id,{
          headers:{authorization:'Bearer '+env.STRIPE_TEST_KEY},redirect:'error',signal:AbortSignal.timeout(8000)
        });
        assert.equal(remote.status,200);
        const session=await remote.json();
        assert.equal(session.livemode,false);
        assert.equal(session.client_reference_id,id);
        assert.equal(session.currency,'eur');
        assert.equal(session.amount_total,2499);
        console.log('Vérification Stripe '+country+' : '+session.amount_total+' centimes EUR, '+session.payment_status+', session '+session.status+'.');
      } else {
        const response=await request('/api/checkout',{method:'POST',headers:{origin:env.TSU_PUBLIC_ORIGIN,'content-type':'application/json'},
          body:JSON.stringify({lines:[{id:product.id,variantId:product.variants[0].id,quantity:1}],country,language:'fr'})});
        assert.equal(response.status,200,'Création de session refusée (HTTP '+response.status+')');
        const {sessionId,url}=await response.json();
        assert.match(sessionId,/^cs_test_/);
        assert.equal(new URL(url).origin,'https://checkout.stripe.com');
        const updated=await client.query("UPDATE tsu_preprod.shop_orders SET data=jsonb_set(data::jsonb,'{qaRun}',to_jsonb($1::text))::text WHERE session_id=$2 AND data::jsonb->>'mode'='test' RETURNING id",[runId,sessionId]);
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
