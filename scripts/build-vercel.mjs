import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { shopDatabaseUrl } from '../server/database-url.mjs';
import { shopDatabase } from '../server/postgres.mjs';

execFileSync(process.execPath, ['worker/build.mjs', '--vercel'], { stdio: 'inherit' });

if (process.env.TSU_DATABASE_URL) {
  const pool = new pg.Pool({
    connectionString: shopDatabaseUrl(process.env.TSU_DATABASE_URL),
    max: 1,
    connectionTimeoutMillis: 8000
  });
  try {
    const { default: app } = await import('../server/generated/shop.mjs');
    const origin = 'https://preview.example.test';
    const env = { DB: shopDatabase(pool), TSU_INDEXABLE: 'false', TSU_CHECKOUT_MODE: 'test' };
    const get = path => app.fetch(new Request(new URL(path, origin)), env);
    const catalog = await get('/api/catalog');
    if (!catalog.ok) throw new Error('Catalogue inaccessible');
    const { items } = await catalog.json();
    let pages = 0;
    for (const product of items.slice(0, 5)) {
      for (const prefix of ['/produits/', '/en/products/']) {
        let response = await get(prefix + product.id);
        if (response.status === 301) {
          const canonical = new URL(response.headers.get('location'));
          if (canonical.origin !== origin) throw new Error('Origine de fiche inattendue');
          response = await get(canonical.pathname);
        }
        if (!response.ok || !(await response.text()).includes('id="product-actions"')) {
          throw new Error('Fiche produit inaccessible');
        }
        pages++;
      }
    }
    console.log(`TSŪ : ${items.length} produit(s) visibles dans PostgreSQL ; ${pages} fiche(s) FR/EN vérifiée(s).`);
  } catch (error) {
    console.error('TSŪ : échec du contrôle du catalogue.', error.code || error.name);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

// A read-only check for the staging key. A temporary Stripe outage must not
// prevent deployment of the storefront or the account activation page.
if (process.env.VERCEL_ENV === 'preview' && process.env.STRIPE_TEST_KEY) {
  try {
    const key = process.env.STRIPE_TEST_KEY;
    if (!/^(sk|rk)_test_[a-zA-Z0-9]+$/.test(key)) throw new Error('format');
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions?limit=1', {
      headers: { authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      console.warn('TSŪ : lecture de Stripe Checkout refusée (HTTP %d).', response.status);
    } else {
      const result = await response.json();
      if (result.object !== 'list' || !Array.isArray(result.data) ||
          result.data.some(session => session.livemode !== false)) throw new Error('mode');
      console.log('TSŪ : clé de test acceptée par Stripe ; lecture de Checkout Sessions vérifiée.');
    }
  } catch {
    console.warn('TSŪ : vérification de Stripe en mode test indisponible.');
  }
}
