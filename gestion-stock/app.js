const formatXaf = (amount) => new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'XAF',
  maximumFractionDigits: 0
}).format(amount || 0);

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[character]));

const state = {
  csrfToken: '',
  user: null,
  products: [],
  dashboard: null,
  authMode: 'login',
  saleLines: [{ productId: '', quantity: 1 }]
};

const byId = (id) => document.getElementById(id);

const api = async (path, options = {}) => {
  const method = options.method || 'GET';
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (method !== 'GET' && state.csrfToken) headers.set('X-CSRF-Token', state.csrfToken);
  const response = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(response.ok ? 'Réponse illisible du serveur.' : `Erreur serveur (${response.status}).`);
  }
  if (!response.ok) throw new Error(result.error || `Erreur serveur (${response.status}).`);
  return result;
};

const showMessage = (element, message, isError = false) => {
  element.textContent = message;
  element.classList.toggle('is-error', isError);
  element.hidden = false;
};

const clearMessage = (element) => {
  element.textContent = '';
  element.classList.remove('is-error');
  element.hidden = true;
};

const showAuth = (message = '') => {
  byId('auth-screen').hidden = false;
  byId('app-screen').hidden = true;
  if (message) showMessage(byId('auth-message'), message, true);
};

const showApp = async (user) => {
  state.user = user;
  byId('auth-screen').hidden = true;
  byId('app-screen').hidden = false;
  byId('sidebar-business-name').textContent = user.businessName;
  byId('sidebar-user-email').textContent = user.email;
  byId('sidebar-user-role').textContent = user.role === 'owner' ? 'Propriétaire' : 'Équipe';
  byId('user-avatar').textContent = (user.businessName.trim()[0] || 'M').toLocaleUpperCase('fr');
  byId('today-label').textContent = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(new Date());
  await refreshDashboard();
};

const updateAuthMode = (mode) => {
  state.authMode = mode;
  const registering = mode === 'register';
  byId('login-tab').classList.toggle('is-active', !registering);
  byId('register-tab').classList.toggle('is-active', registering);
  byId('login-tab').setAttribute('aria-selected', String(!registering));
  byId('register-tab').setAttribute('aria-selected', String(registering));
  byId('business-name-field').hidden = !registering;
  byId('business-name').required = registering;
  byId('auth-heading').textContent = registering ? 'Créer votre espace' : 'Bienvenue';
  byId('auth-description').textContent = registering
    ? 'Créez un espace privé pour votre commerce.'
    : 'Connectez-vous pour gérer votre commerce.';
  byId('auth-submit').textContent = registering ? 'Créer mon espace' : 'Se connecter';
  byId('auth-password').autocomplete = registering ? 'new-password' : 'current-password';
  byId('password-hint').textContent = registering
    ? '12 caractères minimum. Votre mot de passe est stocké sous forme hachée.'
    : 'Mot de passe de votre compte.';
  clearMessage(byId('auth-message'));
};

const stockClass = (product) => product.stockStatus === 'out'
  ? 'is-out'
  : product.stockStatus === 'low'
    ? 'is-low'
    : '';

const stockLabel = (product) => product.stockStatus === 'out'
  ? 'Rupture'
  : product.stockStatus === 'low'
    ? 'Stock bas'
    : 'Disponible';

const renderMetrics = (dashboard) => {
  byId('metric-revenue').textContent = formatXaf(dashboard.stats.revenueMonthXaf);
  byId('metric-sales-today').textContent = String(dashboard.stats.salesToday);
  byId('metric-products').textContent = String(dashboard.stats.productCount);
  byId('metric-alerts').textContent = String(dashboard.stats.lowStockCount + dashboard.stats.outOfStockCount);
  byId('metric-out-of-stock').textContent = String(dashboard.stats.outOfStockCount);
  byId('metric-low-stock').textContent = String(dashboard.stats.lowStockCount);
};

const renderProducts = () => {
  const query = byId('product-search').value.trim().toLocaleLowerCase('fr');
  const filtered = state.products.filter((product) =>
    `${product.name} ${product.sku} ${product.category}`.toLocaleLowerCase('fr').includes(query)
  );
  byId('products-empty').hidden = state.products.length !== 0;
  byId('products-no-match').hidden = state.products.length === 0 || filtered.length !== 0;
  byId('product-rows').innerHTML = filtered.map((product) => `<tr>
    <td><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.category)} · ${escapeHtml(product.unit)}</small></td>
    <td class="sku-label">${escapeHtml(product.sku)}</td>
    <td>${formatXaf(product.priceXaf)}</td>
    <td><strong>${product.quantity} ${escapeHtml(product.unit)}</strong><small>Seuil : ${product.minimumStock}</small></td>
    <td><span class="stock-chip ${stockClass(product)}">${stockLabel(product)}</span></td>
    <td><div class="row-actions">
      <button class="row-action" type="button" data-action="restock" data-id="${escapeHtml(product.id)}">＋ Stock</button>
      <button class="row-action" type="button" data-action="edit" data-id="${escapeHtml(product.id)}">Modifier</button>
      <button class="row-action row-action-danger" type="button" data-action="delete" data-id="${escapeHtml(product.id)}">Supprimer</button>
    </div></td>
  </tr>`).join('');
};

const renderReorderList = (dashboard) => {
  const suggestions = dashboard.reorderSuggestions;
  byId('reorder-count').textContent = String(suggestions.length);
  byId('reorder-list').innerHTML = suggestions.length
    ? suggestions.slice(0, 6).map((product) => `<div class="list-row">
        <div class="list-row-copy">
          <strong>${escapeHtml(product.name)}</strong>
          <small>${product.soldLast30Days
            ? `${product.soldLast30Days} vendu(s) en 30 j · délai ${product.leadTimeDays} j`
            : `Pas encore d’historique · seuil manuel ${product.minimumStock}`}</small>
        </div>
        <span class="list-row-amount">+${product.reorderQuantity}</span>
        <button class="button button-quiet" type="button" data-action="restock" data-id="${escapeHtml(product.id)}">Réceptionner</button>
      </div>`).join('')
    : '<p class="empty-inline">Aucun besoin de réapprovisionnement estimé pour le moment.</p>';
};

const renderStockAlerts = (dashboard) => {
  const alerts = dashboard.lowStock;
  byId('stock-alert-count').textContent = String(alerts.length);
  byId('stock-alert-list').innerHTML = alerts.length
    ? alerts.slice(0, 6).map((product) => `<div class="list-row">
        <div class="list-row-copy">
          <strong>${escapeHtml(product.name)}</strong>
          <small>${escapeHtml(product.sku)} · seuil ${product.minimumStock}</small>
        </div>
        <span class="list-row-amount">${product.quantity} restant(s)</span>
        <button class="button button-quiet" type="button" data-action="restock" data-id="${escapeHtml(product.id)}">+ Stock</button>
      </div>`).join('')
    : '<p class="empty-inline">Aucun produit en rupture ou sous son seuil minimum.</p>';
};

const renderTopProducts = (dashboard) => {
  const rows = dashboard.topProducts;
  byId('top-products').innerHTML = rows.length
    ? rows.map((product, index) => `<div class="ranking-row">
        <span class="ranking-position">${String(index + 1).padStart(2, '0')}</span>
        <span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.sku)}</small></span>
        <span class="ranking-units">${product.units_sold} vendu(s)</span>
      </div>`).join('')
    : '<p class="empty-inline">Les produits les plus vendus apparaîtront après vos premières ventes.</p>';
};

const formatDate = (dateText) => new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit'
}).format(new Date(dateText));

const renderRecentSales = (dashboard) => {
  const sales = dashboard.recentSales;
  byId('sales-empty').hidden = sales.length !== 0;
  byId('sales-rows').innerHTML = sales.map((sale) => `<tr>
    <td><strong>#${escapeHtml(sale.id.slice(0, 8).toUpperCase())}</strong></td>
    <td>${sale.units} article(s)</td>
    <td>${formatXaf(sale.total_xaf)}</td>
    <td>${formatDate(sale.created_at)}</td>
    <td><button class="row-action" type="button" data-invoice-id="${escapeHtml(sale.id)}">Facture</button></td>
  </tr>`).join('');
};

const openReceipt = (sale) => {
  byId('receipt-business').textContent = sale.businessName;
  byId('receipt-number').textContent = `#${sale.id.slice(0, 8).toUpperCase()}`;
  byId('receipt-date').textContent = new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'long',
    timeStyle: 'short'
  }).format(new Date(sale.createdAt));
  byId('receipt-lines').innerHTML = sale.items.map((item) => `<tr>
    <td><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.sku)}</small></td>
    <td>${item.quantity} ${escapeHtml(item.unit)}</td>
    <td>${formatXaf(item.unitPriceXaf)}</td>
    <td>${formatXaf(item.lineTotalXaf)}</td>
  </tr>`).join('');
  byId('receipt-total').textContent = formatXaf(sale.totalXaf);
  const hasStockSnapshots = sale.items.every((item) => Number.isSafeInteger(item.stockAfter));
  byId('receipt-stock-section').hidden = !hasStockSnapshots;
  byId('receipt-stock-note').hidden = hasStockSnapshots;
  byId('receipt-stock-rows').innerHTML = hasStockSnapshots
    ? sale.items.map((item) => `<tr>
        <td><strong>${escapeHtml(item.name)}</strong></td>
        <td>${escapeHtml(item.sku)}</td>
        <td>${item.stockAfter} ${escapeHtml(item.unit)}</td>
      </tr>`).join('')
    : '';
  byId('receipt-dialog').showModal();
};

const refreshDashboard = async () => {
  clearMessage(byId('app-message'));
  try {
    const [dashboard, productResponse] = await Promise.all([
      api('/api/dashboard'),
      api('/api/products')
    ]);
    state.dashboard = dashboard;
    state.products = productResponse.products;
    renderMetrics(dashboard);
    renderProducts();
    renderReorderList(dashboard);
    renderStockAlerts(dashboard);
    renderTopProducts(dashboard);
    renderRecentSales(dashboard);
  } catch (error) {
    showMessage(byId('app-message'), error.message, true);
    if (error.message.includes('Connecte-toi')) showAuth(error.message);
  }
};

const openProductDialog = (productId = '') => {
  const form = byId('product-form');
  form.reset();
  clearMessage(byId('product-form-message'));
  const product = state.products.find((item) => item.id === productId);
  byId('product-id').value = product ? product.id : '';
  byId('product-dialog-title').textContent = product ? 'Modifier le produit' : 'Ajouter un produit';
  byId('product-submit').textContent = product ? 'Enregistrer les changements' : 'Enregistrer le produit';
  byId('initial-quantity-field').hidden = Boolean(product);
  byId('product-name').value = product ? product.name : '';
  byId('product-sku').value = product ? product.sku : '';
  byId('product-category').value = product ? product.category : '';
  byId('product-unit').value = product ? product.unit : 'pièce';
  byId('product-price').value = product ? product.priceXaf : '';
  byId('product-cost').value = product ? product.costXaf : 0;
  byId('product-quantity').value = 0;
  byId('product-minimum').value = product ? product.minimumStock : 5;
  byId('product-lead-time').value = product ? product.leadTimeDays : 7;
  byId('product-dialog').showModal();
  byId('product-name').focus();
};

const productPayload = () => ({
  name: byId('product-name').value.trim(),
  sku: byId('product-sku').value.trim(),
  category: byId('product-category').value.trim(),
  unit: byId('product-unit').value.trim(),
  priceXaf: Number(byId('product-price').value),
  costXaf: Number(byId('product-cost').value),
  quantity: Number(byId('product-quantity').value),
  minimumStock: Number(byId('product-minimum').value),
  leadTimeDays: Number(byId('product-lead-time').value)
});

const openRestockDialog = (productId) => {
  const product = state.products.find((item) => item.id === productId);
  if (!product) {
    showMessage(byId('app-message'), 'Produit introuvable. Actualise les données et réessaie.', true);
    return;
  }
  byId('restock-form').reset();
  clearMessage(byId('restock-form-message'));
  byId('restock-product-id').value = product.id;
  byId('restock-title').textContent = `Réapprovisionner · ${product.name}`;
  byId('restock-quantity').value = 1;
  byId('restock-dialog').showModal();
};

const renderSaleItems = () => {
  const availableProducts = state.products.filter((product) => product.quantity > 0);
  byId('sale-items').innerHTML = state.saleLines.map((line, index) => `<div class="sale-row" data-line="${index}">
    <label>Produit
      <select data-sale-product="${index}" required>
        <option value="">Choisir un produit</option>
        ${availableProducts.map((product) => {
          const usedElsewhere = state.saleLines.some((other, otherIndex) => otherIndex !== index && other.productId === product.id);
          return `<option value="${escapeHtml(product.id)}" ${line.productId === product.id ? 'selected' : ''} ${usedElsewhere ? 'disabled' : ''}>${escapeHtml(product.name)} · ${product.quantity} en stock · ${formatXaf(product.priceXaf)}</option>`;
        }).join('')}
      </select>
    </label>
    <label>Quantité<input data-sale-quantity="${index}" type="number" min="1" max="1000000" step="1" value="${line.quantity}" required /></label>
    <button class="remove-sale-row" type="button" data-remove-sale-row="${index}" aria-label="Retirer cette ligne">×</button>
  </div>`).join('');
  updateSaleTotal();
  byId('add-sale-item').disabled = availableProducts.length <= state.saleLines.length;
};

const updateSaleTotal = () => {
  const total = state.saleLines.reduce((sum, line) => {
    const product = state.products.find((item) => item.id === line.productId);
    return sum + (product ? product.priceXaf * Number(line.quantity || 0) : 0);
  }, 0);
  byId('sale-total-preview').textContent = formatXaf(total);
};

const openSaleDialog = () => {
  clearMessage(byId('sale-form-message'));
  if (!state.products.some((product) => product.quantity > 0)) {
    showMessage(byId('app-message'), 'Ajoute un produit avec du stock avant d’enregistrer une vente.', true);
    return;
  }
  state.saleLines = [{ productId: '', quantity: 1 }];
  renderSaleItems();
  byId('sale-dialog').showModal();
};

const handleProductAction = async (button) => {
  const product = state.products.find((item) => item.id === button.dataset.id);
  if (!product) {
    showMessage(byId('app-message'), 'Produit introuvable. Actualise les données et réessaie.', true);
    return;
  }
  if (button.dataset.action === 'restock') {
    openRestockDialog(product.id);
    return;
  }
  if (button.dataset.action === 'edit') {
    openProductDialog(product.id);
    return;
  }
  if (button.dataset.action === 'delete') {
    const confirmed = window.confirm(`Supprimer « ${product.name} » de l’inventaire ? Les ventes passées seront conservées.`);
    if (!confirmed) return;
    try {
      const result = await api(`/api/products/${encodeURIComponent(product.id)}`, { method: 'DELETE' });
      showMessage(byId('app-message'), result.archived
        ? 'Produit archivé : son historique de ventes est conservé.'
        : 'Produit supprimé.');
      await refreshDashboard();
    } catch (error) {
      showMessage(byId('app-message'), error.message, true);
    }
  }
};

byId('login-tab').addEventListener('click', () => updateAuthMode('login'));
byId('register-tab').addEventListener('click', () => updateAuthMode('register'));

byId('auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitButton = byId('auth-submit');
  submitButton.disabled = true;
  clearMessage(byId('auth-message'));
  const registering = state.authMode === 'register';
  const payload = {
    email: byId('auth-email').value.trim(),
    password: byId('auth-password').value
  };
  if (registering) payload.businessName = byId('business-name').value.trim();
  try {
    const result = await api(registering ? '/api/auth/register' : '/api/auth/login', {
      method: 'POST',
      body: payload
    });
    state.csrfToken = result.csrfToken;
    byId('auth-password').value = '';
    await showApp(result.user);
  } catch (error) {
    showMessage(byId('auth-message'), error.message, true);
  } finally {
    submitButton.disabled = false;
  }
});

byId('logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: {} });
    state.user = null;
    state.csrfToken = '';
    showAuth();
    updateAuthMode('login');
  } catch (error) {
    showMessage(byId('app-message'), error.message, true);
  }
});

byId('new-product-button').addEventListener('click', () => openProductDialog());
byId('new-sale-button').addEventListener('click', openSaleDialog);
byId('product-search').addEventListener('input', renderProducts);

byId('product-rows').addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (button) handleProductAction(button);
});

document.querySelectorAll('#reorder-list, #stock-alert-list').forEach((list) => {
  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="restock"]');
    if (button) openRestockDialog(button.dataset.id);
  });
});

byId('product-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const productId = byId('product-id').value;
  const submitButton = byId('product-submit');
  submitButton.disabled = true;
  clearMessage(byId('product-form-message'));
  try {
    await api(productId ? `/api/products/${encodeURIComponent(productId)}` : '/api/products', {
      method: productId ? 'PUT' : 'POST',
      body: productPayload()
    });
    byId('product-dialog').close();
    showMessage(byId('app-message'), productId ? 'Produit modifié.' : 'Produit ajouté à l’inventaire.');
    await refreshDashboard();
  } catch (error) {
    showMessage(byId('product-form-message'), error.message, true);
  } finally {
    submitButton.disabled = false;
  }
});

byId('restock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const productId = byId('restock-product-id').value;
  const submitButton = event.submitter;
  if (submitButton) submitButton.disabled = true;
  clearMessage(byId('restock-form-message'));
  try {
    await api(`/api/products/${encodeURIComponent(productId)}/restock`, {
      method: 'POST',
      body: {
        quantity: Number(byId('restock-quantity').value),
        reason: byId('restock-reason').value.trim()
      }
    });
    byId('restock-dialog').close();
    showMessage(byId('app-message'), 'Réception enregistrée et stock mis à jour.');
    await refreshDashboard();
  } catch (error) {
    showMessage(byId('restock-form-message'), error.message, true);
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
});

byId('add-sale-item').addEventListener('click', () => {
  state.saleLines.push({ productId: '', quantity: 1 });
  renderSaleItems();
});

byId('sale-items').addEventListener('change', (event) => {
  const select = event.target.closest('[data-sale-product]');
  if (select) {
    state.saleLines[Number(select.dataset.saleProduct)].productId = select.value;
    renderSaleItems();
  }
});

byId('sale-items').addEventListener('input', (event) => {
  const quantity = event.target.closest('[data-sale-quantity]');
  if (quantity) {
    state.saleLines[Number(quantity.dataset.saleQuantity)].quantity = Number(quantity.value);
    updateSaleTotal();
  }
});

byId('sale-items').addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-sale-row]');
  if (!button) return;
  const index = Number(button.dataset.removeSaleRow);
  if (state.saleLines.length === 1) {
    state.saleLines[0] = { productId: '', quantity: 1 };
  } else {
    state.saleLines.splice(index, 1);
  }
  renderSaleItems();
});

byId('sale-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitButton = event.submitter;
  if (submitButton) submitButton.disabled = true;
  clearMessage(byId('sale-form-message'));
  const items = state.saleLines.map((line) => ({
    productId: line.productId,
    quantity: Number(line.quantity)
  }));
  try {
    const result = await api('/api/sales', { method: 'POST', body: { items } });
    byId('sale-dialog').close();
    await refreshDashboard();
    openReceipt(result.sale);
  } catch (error) {
    showMessage(byId('sale-form-message'), error.message, true);
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
});

byId('sales-rows').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-invoice-id]');
  if (!button) return;
  button.disabled = true;
  try {
    const result = await api(`/api/sales/${encodeURIComponent(button.dataset.invoiceId)}`);
    openReceipt(result.sale);
  } catch (error) {
    showMessage(byId('app-message'), error.message, true);
  } finally {
    button.disabled = false;
  }
});

byId('print-receipt-button').addEventListener('click', () => window.print());

document.querySelectorAll('[data-close-dialog]').forEach((button) => {
  button.addEventListener('click', () => byId(button.dataset.closeDialog).close());
});

document.querySelectorAll('.side-link').forEach((link) => {
  link.addEventListener('click', () => {
    document.querySelectorAll('.side-link').forEach((item) => item.classList.remove('is-active'));
    link.classList.add('is-active');
    byId('page-title').textContent = link.textContent.trim();
  });
});

const startApplication = async () => {
  try {
    const session = await api('/api/session');
    state.csrfToken = session.csrfToken;
    if (session.authenticated) {
      await showApp(session.user);
    } else {
      showAuth();
    }
  } catch (error) {
    showAuth('Le serveur n’est pas lancé. Dans le dossier gestion-stock, exécute « npm start », puis ouvre http://127.0.0.1:4173.');
  }
};

startApplication();
