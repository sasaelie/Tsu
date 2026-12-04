import { shopDatabaseUrl } from '../server/database-url.mjs';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { shopDatabase } from '../server/postgres.mjs';

execFileSync(process.execPath,['worker/build.mjs','--vercel'],{stdio:'inherit'});
if (process.env.TSU_DATABASE_URL) {
  const pool = new pg.Pool({connectionString:shopDatabaseUrl(process.env.TSU_DATABASE_URL), max:1,connectionTimeoutMillis:8000});
  try {
    await shopDatabase(pool).prepare('SELECT id FROM products ORDER BY rowid DESC LIMIT 1').all();
    console.log('TSŪ : lecture du catalogue PostgreSQL vérifiée.');
  } catch (error) {
    console.error('TSŪ : connexion au catalogue PostgreSQL impossible.',error.code || 'CONNECTION_ERROR');
    process.exitCode = 1;
  } finally { await pool.end(); }
}
