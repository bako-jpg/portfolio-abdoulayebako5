const storageKey = 'abdoulaye-portfolio-management-v1';
const today = new Date();
const dateOffset = (days) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

const demoData = {
  isDemo: true,
  products: [
    { id: 'demo-product-1', name: 'Chemise classique', category: 'Vêtements', price: 12000, stock: 14 },
    { id: 'demo-product-2', name: 'Sac de ville', category: 'Accessoires', price: 18500, stock: 4 },
    { id: 'demo-product-3', name: 'Carnet premium', category: 'Papeterie', price: 4500, stock: 22 }
  ],
  customers: [
    { id: 'demo-customer-1', name: 'Aminata Diallo', email: 'aminata@example.com', phone: '77 000 00 01' },
    { id: 'demo-customer-2', name: 'Moussa Ndiaye', email: 'moussa@example.com', phone: '77 000 00 02' }
  ],
  sales: [
    { id: 'demo-sale-1', productId: 'demo-product-1', productName: 'Chemise classique', customerId: 'demo-customer-1', customerName: 'Aminata Diallo', quantity: 2, unitPrice: 12000, total: 24000, date: dateOffset(-2), status: 'payee' },
    { id: 'demo-sale-2', productId: 'demo-product-2', productName: 'Sac de ville', customerId: 'demo-customer-2', customerName: 'Moussa Ndiaye', quantity: 1, unitPrice: 18500, total: 18500, date: dateOffset(-8), status: 'attente' },
    { id: 'demo-sale-3', productId: 'demo-product-3', productName: 'Carnet premium', customerId: 'demo-customer-1', customerName: 'Aminata Diallo', quantity: 3, unitPrice: 4500, total: 13500, date: dateOffset(-18), status: 'payee' }
  ],
  expenses: [
    { id: 'demo-expense-1', title: 'Emballages', category: 'Fournitures', amount: 8500, date: dateOffset(-4) },
    { id: 'demo-expense-2', title: 'Transport', category: 'Livraison', amount: 5000, date: dateOffset(-11) }
  ]
};

const readData = () => {
  try {
    const stored = localStorage.getItem(storageKey);
    if (!stored) return structuredClone(demoData);
    const data = JSON.parse(stored);
    return {
      isDemo: Boolean(data.isDemo),
      products: Array.isArray(data.products) ? data.products : [],
      customers: Array.isArray(data.customers) ? data.customers : [],
      sales: Array.isArray(data.sales) ? data.sales : [],
      expenses: Array.isArray(data.expenses) ? data.expenses : []
    };
  } catch {
    return structuredClone(demoData);
  }
};

let data = readData();
let activeKind = '';
let editingId = '';
let messageTimer;

const views = {
  dashboard: 'view-dashboard',
  sales: 'view-sales',
  products: 'view-products',
  customers: 'view-customers',
  expenses: 'view-expenses'
};

const currency = (amount) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(amount) || 0)} F CFA`;
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
const dateLabel = (value) => value ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(`${value}T12:00:00`)) : '—';
const createId = () => crypto.randomUUID ? crypto.randomUUID() : `entry-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const saveData = () => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(data));
    return true;
  } catch {
    showMessage('Le navigateur ne peut pas enregistrer les données. Vérifiez son espace disponible.');
    return false;
  }
};

const showMessage = (text) => {
  const message = document.querySelector('#management-message');
  message.textContent = text;
  window.clearTimeout(messageTimer);
  messageTimer = window.setTimeout(() => { message.textContent = ''; }, 3500);
};

const setView = (viewName, updateHash = true) => {
  const targetId = views[viewName] ? viewName : 'dashboard';
  document.querySelectorAll('.management-tab').forEach((tab) => {
    const active = tab.dataset.view === targetId;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-current', active ? 'page' : 'false');
  });
  document.querySelectorAll('.management-view').forEach((view) => {
    view.classList.toggle('is-visible', view.id === views[targetId]);
  });
  if (updateHash) history.replaceState(null, '', `#${views[targetId]}`);
};

const renderTable = (headers, rows) => {
  if (!rows.length) return '<div class="management-panel empty-state">Aucun enregistrement pour le moment. Utilisez le bouton ci-dessus pour commencer.</div>';
  return `<div class="management-table-wrap"><table class="management-table"><thead><tr>${headers.map((header) => `<th>${header}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
};

const actionButtons = (kind, id) => `<div class="row-actions"><button class="row-action" type="button" data-edit="${escapeHtml(id)}" data-kind="${kind}">Modifier</button><button class="row-action delete-action" type="button" data-delete="${escapeHtml(id)}" data-kind="${kind}">Supprimer</button></div>`;

const render = () => {
  const paidSales = data.sales.filter((sale) => sale.status === 'payee');
  const revenue = paidSales.reduce((sum, sale) => sum + Number(sale.total), 0);
  const expensesTotal = data.expenses.reduce((sum, expense) => sum + Number(expense.amount), 0);
  const stockUnits = data.products.reduce((sum, product) => sum + Number(product.stock), 0);
  const stockValue = data.products.reduce((sum, product) => sum + Number(product.stock) * Number(product.price), 0);

  document.querySelector('#demo-note').hidden = !data.isDemo;
  document.querySelector('#metric-revenue').textContent = currency(revenue);
  document.querySelector('#metric-sales').textContent = String(data.sales.length);
  document.querySelector('#metric-pending').textContent = `${data.sales.filter((sale) => sale.status === 'attente').length} en attente de paiement`;
  document.querySelector('#metric-stock').textContent = currency(stockValue);
  document.querySelector('#metric-units').textContent = `${stockUnits} article${stockUnits > 1 ? 's' : ''} en stock`;
  document.querySelector('#metric-expenses').textContent = currency(expensesTotal);
  document.querySelector('#metric-balance').textContent = `Solde estimé : ${currency(revenue - expensesTotal)}`;

  const sortedSales = [...data.sales].sort((first, second) => second.date.localeCompare(first.date));
  document.querySelector('#sales-table').innerHTML = renderTable(
    ['Date', 'Produit', 'Client', 'Quantité', 'Total', 'Paiement', 'Actions'],
    sortedSales.map((sale) => `<tr>
      <td>${dateLabel(sale.date)}</td><td>${escapeHtml(sale.productName)}</td><td>${escapeHtml(sale.customerName)}</td>
      <td>${Number(sale.quantity)}</td><td>${currency(sale.total)}</td>
      <td><select class="status-select" data-status="${escapeHtml(sale.id)}" aria-label="Statut de paiement de ${escapeHtml(sale.productName)}"><option value="payee" ${sale.status === 'payee' ? 'selected' : ''}>Payée</option><option value="attente" ${sale.status === 'attente' ? 'selected' : ''}>En attente</option></select></td>
      <td>${actionButtons('sale', sale.id)}</td></tr>`)
  );

  document.querySelector('#products-table').innerHTML = renderTable(
    ['Produit', 'Catégorie', 'Prix de vente', 'Stock', 'Actions'],
    data.products.map((product) => `<tr><td>${escapeHtml(product.name)}</td><td>${escapeHtml(product.category || '—')}</td><td>${currency(product.price)}</td><td>${Number(product.stock)}</td><td>${actionButtons('product', product.id)}</td></tr>`)
  );

  document.querySelector('#customers-table').innerHTML = renderTable(
    ['Nom', 'E-mail', 'Téléphone', 'Actions'],
    data.customers.map((customer) => `<tr><td>${escapeHtml(customer.name)}</td><td>${escapeHtml(customer.email || '—')}</td><td>${escapeHtml(customer.phone || '—')}</td><td>${actionButtons('customer', customer.id)}</td></tr>`)
  );

  document.querySelector('#expenses-table').innerHTML = renderTable(
    ['Date', 'Dépense', 'Catégorie', 'Montant', 'Actions'],
    [...data.expenses].sort((first, second) => second.date.localeCompare(first.date)).map((expense) => `<tr><td>${dateLabel(expense.date)}</td><td>${escapeHtml(expense.title)}</td><td>${escapeHtml(expense.category || '—')}</td><td>${currency(expense.amount)}</td><td>${actionButtons('expense', expense.id)}</td></tr>`)
  );

  renderChart();
  renderLowStock();
  document.querySelector('#recent-sales').innerHTML = renderTable(
    ['Date', 'Produit', 'Client', 'Total', 'Paiement'],
    sortedSales.slice(0, 4).map((sale) => `<tr><td>${dateLabel(sale.date)}</td><td>${escapeHtml(sale.productName)}</td><td>${escapeHtml(sale.customerName)}</td><td>${currency(sale.total)}</td><td>${sale.status === 'payee' ? 'Payée' : 'En attente'}</td></tr>`)
  );
};

const renderChart = () => {
  const chart = document.querySelector('#sales-chart');
  const months = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date(today.getFullYear(), today.getMonth() - offset, 1);
    months.push({ year: date.getFullYear(), month: date.getMonth(), label: new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(date) });
  }
  const totals = months.map((month) => data.sales.filter((sale) => {
    const date = new Date(`${sale.date}T12:00:00`);
    return date.getFullYear() === month.year && date.getMonth() === month.month;
  }).reduce((sum, sale) => sum + Number(sale.total), 0));
  const highest = Math.max(...totals, 1);
  chart.innerHTML = months.map((month, index) => {
    const height = totals[index] ? Math.max(5, (totals[index] / highest) * 100) : 2;
    return `<div class="chart-column" title="${escapeHtml(month.label)} : ${currency(totals[index])}"><div class="chart-bar-wrap"><div class="chart-bar" style="height:${height}%"></div></div><span>${escapeHtml(month.label)}</span></div>`;
  }).join('');
};

const renderLowStock = () => {
  const lowStock = data.products.filter((product) => Number(product.stock) <= 5).sort((first, second) => first.stock - second.stock);
  document.querySelector('#low-stock-list').innerHTML = lowStock.length
    ? lowStock.slice(0, 5).map((product) => `<div class="compact-row"><span>${escapeHtml(product.name)}</span><span>${Number(product.stock)} restant${Number(product.stock) === 1 ? '' : 's'}</span></div>`).join('')
    : '<div class="empty-state">Aucun produit en stock faible.</div>';
};

const field = (label, name, value = '', type = 'text', extra = '', required = true) => `<label>${label}<input class="management-input" name="${name}" type="${type}" value="${escapeHtml(value)}" ${extra} ${required ? 'required' : ''} /></label>`;

const openEntry = (kind, id = '') => {
  if (data.isDemo) {
    if (!window.confirm('Les lignes affichées sont des exemples. Effacer les exemples pour commencer avec vos propres données ?')) return;
    data = { isDemo: false, products: [], customers: [], sales: [], expenses: [] };
    if (!saveData()) return;
    render();
    if (id) {
      showMessage('Les exemples ont été effacés. Ajoutez maintenant vos propres données.');
      return;
    }
  }
  if (kind === 'sale' && data.products.length === 0) {
    setView('products');
    showMessage('Ajoutez un produit et son stock avant d’enregistrer une vente.');
    return;
  }
  activeKind = kind;
  editingId = id;
  const entry = id ? data[`${kind}s`]?.find((item) => item.id === id) : null;
  const fields = document.querySelector('#form-fields');
  const title = document.querySelector('#dialog-title');
  const forms = {
    product: () => `${field('Nom du produit', 'name', entry?.name || '')}${field('Catégorie', 'category', entry?.category || '')}${field('Prix de vente (F CFA)', 'price', entry?.price || '', 'number', 'min="1" step="1"')}${field('Quantité en stock', 'stock', entry?.stock ?? 0, 'number', 'min="0" step="1"')}`,
    customer: () => `${field('Nom complet', 'name', entry?.name || '')}${field('Adresse e-mail', 'email', entry?.email || '', 'email', '', false)}${field('Téléphone', 'phone', entry?.phone || '', 'tel', '', false)}`,
    sale: () => {
      const options = data.products.map((product) => `<option value="${escapeHtml(product.id)}" ${entry?.productId === product.id ? 'selected' : ''}>${escapeHtml(product.name)} — ${Number(product.stock)} disponible(s), ${currency(product.price)}</option>`).join('');
      return `<label>Produit<select class="management-input" name="productId" required>${options}</select></label>${field('Nom du client', 'customerName', entry?.customerName || '')}${field('Quantité', 'quantity', entry?.quantity || 1, 'number', 'min="1" step="1"')}${field('Date de vente', 'date', entry?.date || dateOffset(0), 'date')}${`<label>Statut du paiement<select class="management-input" name="status"><option value="payee" ${entry?.status !== 'attente' ? 'selected' : ''}>Payée</option><option value="attente" ${entry?.status === 'attente' ? 'selected' : ''}>En attente</option></select></label>`}`;
    },
    expense: () => `${field('Libellé', 'title', entry?.title || '')}${field('Catégorie', 'category', entry?.category || '')}${field('Montant (F CFA)', 'amount', entry?.amount || '', 'number', 'min="1" step="1"')}${field('Date', 'date', entry?.date || dateOffset(0), 'date')}`
  };
  title.textContent = `${id ? 'Modifier' : 'Ajouter'} ${kind === 'product' ? 'un produit' : kind === 'customer' ? 'un client' : kind === 'sale' ? 'une vente' : 'une dépense'}`;
  fields.innerHTML = forms[kind]();
  document.querySelector('#entry-dialog').showModal();
};

const handleSave = (form) => {
  const values = Object.fromEntries(new FormData(form).entries());
  if (activeKind === 'product') {
    const product = { id: editingId || createId(), name: values.name.trim(), category: values.category.trim(), price: Number(values.price), stock: Number(values.stock) };
    data.products = editingId ? data.products.map((item) => item.id === editingId ? product : item) : [...data.products, product];
  }
  if (activeKind === 'customer') {
    const customer = { id: editingId || createId(), name: values.name.trim(), email: values.email.trim(), phone: values.phone.trim() };
    data.customers = editingId ? data.customers.map((item) => item.id === editingId ? customer : item) : [...data.customers, customer];
  }
  if (activeKind === 'expense') {
    const expense = { id: editingId || createId(), title: values.title.trim(), category: values.category.trim(), amount: Number(values.amount), date: values.date };
    data.expenses = editingId ? data.expenses.map((item) => item.id === editingId ? expense : item) : [...data.expenses, expense];
  }
  if (activeKind === 'sale') {
    const product = data.products.find((item) => item.id === values.productId);
    if (!product) return showMessage('Ajoutez d’abord un produit pour enregistrer une vente.');
    const quantity = Number(values.quantity);
    const oldSale = editingId ? data.sales.find((item) => item.id === editingId) : null;
    const available = product.stock + (oldSale?.productId === product.id ? Number(oldSale.quantity) : 0);
    if (quantity > available) return showMessage(`Stock insuffisant. Quantité disponible : ${available}.`);
    if (oldSale) {
      const previousProduct = data.products.find((item) => item.id === oldSale.productId);
      if (previousProduct && previousProduct.id !== product.id) previousProduct.stock += Number(oldSale.quantity);
    }
    product.stock = available - quantity;
    const customerName = values.customerName.trim();
    let customer = data.customers.find((item) => item.name.toLocaleLowerCase('fr') === customerName.toLocaleLowerCase('fr'));
    if (!customer) {
      customer = { id: createId(), name: customerName, email: '', phone: '' };
      data.customers.push(customer);
    }
    const sale = { id: editingId || createId(), productId: product.id, productName: product.name, customerId: customer.id, customerName: customer.name, quantity, unitPrice: Number(product.price), total: Number(product.price) * quantity, date: values.date, status: values.status };
    data.sales = editingId ? data.sales.map((item) => item.id === editingId ? sale : item) : [...data.sales, sale];
  }
  data.isDemo = false;
  if (!saveData()) return;
  render();
  document.querySelector('#entry-dialog').close();
  showMessage(editingId ? 'Modification enregistrée.' : 'Nouvel enregistrement ajouté.');
};

const removeEntry = (kind, id) => {
  if (data.isDemo) {
    if (window.confirm('Ces enregistrements sont des exemples. Effacer tous les exemples avant de commencer ?')) {
      data = { isDemo: false, products: [], customers: [], sales: [], expenses: [] };
      if (saveData()) {
        render();
        showMessage('Les exemples ont été effacés.');
      }
    }
    return;
  }
  const collection = `${kind}s`;
  const entry = data[collection].find((item) => item.id === id);
  if (!entry || !window.confirm('Supprimer cet enregistrement ? Cette action est définitive.')) return;
  if (kind === 'sale') {
    const product = data.products.find((item) => item.id === entry.productId);
    if (product) product.stock += Number(entry.quantity);
  }
  data[collection] = data[collection].filter((item) => item.id !== id);
  data.isDemo = false;
  if (saveData()) {
    render();
    showMessage('Enregistrement supprimé.');
  }
};

const exportCsv = () => {
  const rows = [['Type', 'Date', 'Libellé', 'Client / Catégorie', 'Quantité', 'Montant F CFA', 'Statut']];
  data.sales.forEach((sale) => rows.push(['Vente', sale.date, sale.productName, sale.customerName, sale.quantity, sale.total, sale.status === 'payee' ? 'Payée' : 'En attente']));
  data.products.forEach((product) => rows.push(['Produit', '', product.name, product.category, product.stock, product.price, 'En stock']));
  data.customers.forEach((customer) => rows.push(['Client', '', customer.name, customer.email, '', '', '']));
  data.expenses.forEach((expense) => rows.push(['Dépense', expense.date, expense.title, expense.category, '', expense.amount, '']));
  const csv = `\uFEFF${rows.map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')}`;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = 'gestion-commerciale.csv';
  link.click();
  URL.revokeObjectURL(link.href);
};

document.querySelectorAll('.management-tab').forEach((tab) => tab.addEventListener('click', () => setView(tab.dataset.view)));
document.querySelectorAll('[data-view-link]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.viewLink)));
document.querySelectorAll('[data-add]').forEach((button) => button.addEventListener('click', () => openEntry(button.dataset.add)));
document.querySelector('#entry-form').addEventListener('submit', (event) => {
  if (event.submitter?.value === 'cancel') return;
  event.preventDefault();
  if (event.currentTarget.reportValidity()) handleSave(event.currentTarget);
});
document.querySelector('#export-data').addEventListener('click', exportCsv);
document.querySelector('#clear-demo').addEventListener('click', () => {
  if (!data.isDemo || !window.confirm('Effacer les exemples de démonstration ?')) return;
  data = { isDemo: false, products: [], customers: [], sales: [], expenses: [] };
  if (saveData()) {
    render();
    showMessage('Les exemples ont été effacés. Vous pouvez saisir vos données.');
  }
});

document.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit]');
  const deleteButton = event.target.closest('[data-delete]');
  if (editButton) openEntry(editButton.dataset.kind, editButton.dataset.edit);
  if (deleteButton) removeEntry(deleteButton.dataset.kind, deleteButton.dataset.delete);
});

document.addEventListener('change', (event) => {
  if (!event.target.matches('[data-status]')) return;
  const sale = data.sales.find((item) => item.id === event.target.dataset.status);
  if (!sale) return;
  if (data.isDemo) {
    if (window.confirm('Ces ventes sont des exemples. Effacer tous les exemples avant de saisir vos données ?')) {
      data = { isDemo: false, products: [], customers: [], sales: [], expenses: [] };
      if (saveData()) {
        render();
        showMessage('Les exemples ont été effacés.');
      }
    }
    return;
  }
  sale.status = event.target.value;
  data.isDemo = false;
  if (saveData()) {
    render();
    showMessage('Statut du paiement mis à jour.');
  }
});

document.querySelector('#today-label').textContent = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full' }).format(today);
const requestedView = Object.keys(views).find((key) => views[key] === window.location.hash.slice(1)) || 'dashboard';
setView(requestedView, false);
render();