const mockupPathPattern = /^\/media\/mockups\/([a-f0-9-]{36})\.webp$/;

function cleanMockup(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  return mockupPathPattern.test(value) ? value : safePhoto(value);
}

function galleryImages(product) {
  return [...new Set([product.image, ...(product.mockups ?? []), ...(product.printfulMockups ?? [])]
    .map(cleanMockup).filter(Boolean))].slice(0,25);
}

async function uploadMockup(request, env) {
  if (request.headers.get('content-type') !== 'image/webp') fail('Le fichier doit être une image WebP.',415);
  const bytes = await limitedBody(request,480_000);
  const letters = new TextDecoder().decode(bytes.slice(0,16));
  if (bytes.length < 24 || !/^RIFF[\s\S]{4}WEBPVP8[ LX]$/.test(letters) ||
      new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true)+8 !== bytes.length) {
    fail('Image illisible.',400);
  }
  let binary = '';
  for (let offset=0;offset<bytes.length;offset+=8192) binary += String.fromCharCode(...bytes.subarray(offset,offset+8192));
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO product_mockups (id,encoded_image) VALUES (?,?)')
    .bind(id,btoa(binary)).run();
  return json({url:'/media/mockups/'+id+'.webp'},201);
}

async function serveMockup(request, env, id, owner) {
  const path = '/media/mockups/'+id+'.webp';
  const matches = await readData(env.DB,`SELECT data FROM products WHERE json_extract(data,'$.image')=?
    OR EXISTS (SELECT 1 FROM json_each(products.data,'$.mockups') WHERE value=?)`,path,path);
  if (!matches.some(product=>canViewProduct(product,false))) {
    const member = matches.length > 0 && newsletterAccess(await customerSession(request,env),env);
    if (!(member && matches.some(product=>canViewProduct(product,true))) && !(owner && await ownerSession(request,env,owner))) {
      return new Response(null,{status:404});
    }
  }
  const image = await env.DB.prepare('SELECT encoded_image FROM product_mockups WHERE id=?').bind(id).first();
  if (!image) return new Response(null,{status:404});
  return new Response(base64Binary(image.encoded_image),{headers:{
    'Content-Type':'image/webp','X-Content-Type-Options':'nosniff','Cache-Control':'private, no-cache'
  }});
}
