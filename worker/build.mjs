import { mkdirSync, readFileSync, writeFileSync, cpSync, existsSync, rmSync } from 'node:fs';

mkdirSync('dist/server', { recursive: true });
// The public repository can build and test the Worker without a Sites project.
if (existsSync('.openai/hosting.json')) {
  mkdirSync('dist/.openai', { recursive: true });
  cpSync('.openai/hosting.json', 'dist/.openai/hosting.json');
} else {
  rmSync('dist/.openai/hosting.json', { force: true });
}
cpSync('drizzle', 'dist/drizzle', { recursive: true });

const assets = Object.fromEntries([
  ['/', 'dist/index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'dist/style.css', 'text/css; charset=utf-8'],
  ['/shop.js', 'dist/shop.js', 'text/javascript; charset=utf-8'],
  ['/analytics.js', 'dist/analytics.js', 'text/javascript; charset=utf-8'],
  ['/cart.js', 'dist/cart.js', 'text/javascript; charset=utf-8'],
  ['/favicon.ico', 'dist/favicon.ico', 'image/x-icon'],
  ['/room-480.webp', 'dist/room-480.webp', 'image/webp'],
  ['/room-960.webp', 'dist/room-960.webp', 'image/webp'],
  ['/room.webp', 'dist/room.webp', 'image/webp'],
  ['/journal-manga-anime.webp', 'dist/journal-manga-anime.webp', 'image/webp'],
  ['/journal-vestiaire-otaku.webp', 'dist/journal-vestiaire-otaku.webp', 'image/webp'],
  ['/journal-looks-tsu.webp', 'dist/journal-looks-tsu.webp', 'image/webp'],
  ['/journal-looks-pluie.webp', 'dist/journal-looks-pluie.webp', 'image/webp'],
  ['/journal-looks-skatepark.webp', 'dist/journal-looks-skatepark.webp', 'image/webp'],
  ['/journal-looks-nuit.webp', 'dist/journal-looks-nuit.webp', 'image/webp'],
  ['/journal-carousel.js', 'dist/journal-carousel.js', 'text/javascript; charset=utf-8'],
  ['/compte', 'account/index.html', 'text/html; charset=utf-8'],
  ['/compte/index.js', 'account/index.js', 'text/javascript; charset=utf-8'],
  ['/espace-client', 'customer/index.html', 'text/html; charset=utf-8'],
  ['/en/account', 'customer/index.html', 'text/html; charset=utf-8'],
  ['/customer/index.js', 'customer/index.js', 'text/javascript; charset=utf-8'],
  ['/customer/style.css', 'customer/style.css', 'text/css; charset=utf-8'],
  ['/admin', 'admin/index.html', 'text/html; charset=utf-8'],
  ['/admin/style.css', 'admin/style.css', 'text/css; charset=utf-8'],
  ['/admin/orders.js', 'admin/orders.js', 'text/javascript; charset=utf-8'],
  ['/admin/navigation.js', 'admin/navigation.js', 'text/javascript; charset=utf-8'],
  ['/admin/index.js', 'admin/index.js', 'text/javascript; charset=utf-8']
].filter(([url,file])=>!url.startsWith('/journal-looks-') || existsSync(file))
  .map(([url, file, type]) => [url, [type, readFileSync(file).toString('base64')]]));

const workerModules = ['security','mockups','withdrawal','account','customer','support','newsletter','credentials','printful','stripe','shop-profile','delivery','checkout','stripe-webhook','editorial','journal-editions','editorial-ai','journal-studio','journal-syndication','analytics','storefront','index'];
const code = workerModules.map(name=>readFileSync('worker/'+name+'.mjs','utf8')).join('\n');
writeFileSync('dist/server/index.js','const assets = '+JSON.stringify(assets)+';\n'+code);

if (process.env.VERCEL === '1' || process.argv.includes('--vercel')) {
  mkdirSync('server/generated', { recursive: true });
  cpSync('dist/server/index.js', 'server/generated/shop.mjs');
  // Vercel requires a nonempty static directory. The store itself stays behind the function.
  mkdirSync('.vercel-static', { recursive: true });
  writeFileSync('.vercel-static/robots.txt', 'User-agent: *\nDisallow: /\n');
}
