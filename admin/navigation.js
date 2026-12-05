const adminTabs = ['overview','products','orders','customers','journal','settings'];
const legacySettings = {profile:'profile',printful:'printful'};

function adminUrl(tab, options={}) {
  const params = new URLSearchParams(tab==='overview' ? options : {tab,...options});
  return '/admin'+(params.size ? '?'+params : '');
}

async function openAdminView(params) {
  const requested = params.get('tab');
  const legacy = Object.hasOwn(legacySettings,requested) && legacySettings[requested];
  const tab = legacy ? 'settings' : adminTabs.includes(requested) ? requested : 'overview';
  for (const section of document.querySelectorAll('main > section')) section.hidden = section.id!==tab;
  for (const control of document.querySelectorAll('[data-tab]')) {
    if (control.dataset.tab===tab) control.setAttribute('aria-current','page');
    else control.removeAttribute('aria-current');
  }
  if (!state) await refresh();
  if (tab==='overview') await refreshOverview();
  if (tab==='products') {
    const id = params.get('product');
    const product = state.products.find(item=>item.id===id);
    get('product-filter').value = product?.published ? 'published' : 'draft';
    renderProducts();
    if (product) editProduct(product);
  }
  if (tab==='orders') {
    const order = params.get('order');
    get('order-filter').value = order ? 'all' : 'live';
    if (!order && !state.orders.some(item=>item.mode==='live')) get('order-filter').value = 'all';
    renderOrders(order);
    if (order) revealRecord('order-',order);
  }
  if (tab==='customers') {
    const ticket = params.get('ticket');
    await showSupport(ticket);
    if (ticket) revealRecord('ticket-',ticket);
  }
  if (tab==='journal') await openJournalView(params);
  if (tab==='settings') {
    const panel = legacy || params.get('panel');
    if (['profile','printful','stripe','ai-settings','google-settings'].includes(panel)) get(panel).open = true;
  }
}

function revealRecord(prefix,id) {
  const record = get(prefix+id);
  record?.focus();
  record?.scrollIntoView({block:'nearest'});
}

function navigate(tab, options) {
  const url = adminUrl(tab,options);
  if (location.pathname+location.search!==url) history.pushState(null,'',url);
  run(null,()=>openAdminView(new URLSearchParams(location.search)));
}

for (const control of document.querySelectorAll('[data-tab]')) {
  control.onclick = ()=>navigate(control.dataset.tab);
}
window.addEventListener('popstate',()=>run(null,()=>openAdminView(new URLSearchParams(location.search))));
get('product-filter').onchange=renderProducts;
get('order-filter').onchange=()=>renderOrders();

async function refreshOverview() {
  const status = get('overview-status');
  feedback(status,'Chargement des tâches…');
  const list = get('overview-list');
  const results = await Promise.allSettled([api('customers'),api('journal/articles'),api('journal')]);
  const [customers,articles,editions] = results.map(result=>result.value);
  const groups = [
    ['Produits à valider',state.products.filter(item=>!item.published)
      .map(item=>[item.name,adminUrl('products',{product:item.id})])],
    ['Commandes à vérifier',state.orders.filter(item=>item.mode==='live' && orderNeedsAttention(item))
      .map(item=>['Commande '+item.id,adminUrl('orders',{order:item.id})])],
    ['Tickets ouverts',(customers?.tickets ?? []).filter(item=>item.status==='open')
      .map(item=>[item.subject,adminUrl('customers',{ticket:item.id})])],
    ['Brouillons du Journal',[
      ...(articles?.articles ?? []).filter(item=>!item.publishedAt)
        .map(item=>[item.titleFr,adminUrl('journal',{article:item.slug})]),
      ...(editions?.editions ?? []).filter(item=>!item.publishedAt)
        .map(item=>['Édition du '+item.week,adminUrl('journal',{view:'watch',edition:item.week})])
    ]]
  ];
  list.replaceChildren();
  for (const [title,items] of groups) {
    if (!items.length) continue;
    const group = element('div',null,'overview-group');
    const rows = element('ul');
    for (const [label,url] of items) {
      const row = element('li');
      const link = element('a',label);
      link.href = url;
      row.append(link);
      rows.append(row);
    }
    group.append(element('h3',title+' ('+items.length+')'),rows);
    list.append(group);
  }
  if (results.some(result=>result.status==='rejected')) {
    feedback(status,'Certaines tâches n’ont pas pu être chargées.','error');
  } else feedback(status,list.children.length ? '' : 'Tout est à jour.');
}

run(null,()=>openAdminView(new URLSearchParams(location.search)));
