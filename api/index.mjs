import { shopDatabaseUrl } from '../server/database-url.mjs';
import pg from 'pg';
import app from '../server/generated/shop.mjs';
import { shopDatabase } from '../server/postgres.mjs';
import { previewRequest } from '../server/preview.mjs';

let db;
function database() {
  if (!db) {
    const pool=new pg.Pool({connectionString:shopDatabaseUrl(process.env.TSU_DATABASE_URL),max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:10000});
    pool.on('error',()=>console.error('Connexion PostgreSQL indisponible.'));
    db=shopDatabase(pool);
  }
  return db;
}
export default {
  async fetch(request) {
    try { return await previewRequest(request,process.env,app,database); }
    catch { return new Response('Préproduction temporairement indisponible.',{status:503,headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex'}}); }
  }
};
