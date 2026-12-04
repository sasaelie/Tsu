import { fileURLToPath } from 'node:url';

export function shopDatabaseUrl(value) {
  const url = new URL(value);
  if (url.hostname.endsWith('.pooler.supabase.com')) {
    url.searchParams.set('sslmode', 'verify-full');
    url.searchParams.set('sslrootcert', fileURLToPath(new URL('./supabase-root.crt', import.meta.url)));
  }
  return url.href;
}
