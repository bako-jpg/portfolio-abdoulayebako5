const demoSamples = [
  { id: 'TX-1001', accountId: 'COMPTE-104', daysAgo: 7, hour: 9, minute: 15, amount: 22000, country: 'Sénégal', channel: 'Carte' },
  { id: 'TX-1002', accountId: 'COMPTE-104', daysAgo: 5, hour: 12, minute: 20, amount: 18000, country: 'Sénégal', channel: 'Mobile' },
  { id: 'TX-1003', accountId: 'COMPTE-104', daysAgo: 3, hour: 16, minute: 40, amount: 27500, country: 'Sénégal', channel: 'Carte' },
  { id: 'TX-1004', accountId: 'COMPTE-104', daysAgo: 1, hour: 14, minute: 25, amount: 24000, country: 'Sénégal', channel: 'Carte' },
  { id: 'TX-1005', accountId: 'COMPTE-104', daysAgo: 0, hour: 1, minute: 5, amount: 485000, country: 'Ghana', channel: 'Web' },
  { id: 'TX-2001', accountId: 'COMPTE-208', daysAgo: 7, hour: 10, minute: 10, amount: 80000, country: 'Côte d’Ivoire', channel: 'Carte' },
  { id: 'TX-2002', accountId: 'COMPTE-208', daysAgo: 5, hour: 11, minute: 35, amount: 76000, country: 'Côte d’Ivoire', channel: 'Carte' },
  { id: 'TX-2003', accountId: 'COMPTE-208', daysAgo: 3, hour: 13, minute: 5, amount: 95000, country: 'Côte d’Ivoire', channel: 'Mobile' },
  { id: 'TX-2004', accountId: 'COMPTE-208', daysAgo: 1, hour: 18, minute: 50, amount: 87000, country: 'Côte d’Ivoire', channel: 'Carte' },
  { id: 'TX-2005', accountId: 'COMPTE-208', daysAgo: 0, hour: 19, minute: 25, amount: 650000, country: 'Togo', channel: 'Web' },
  { id: 'TX-3001', accountId: 'COMPTE-315', daysAgo: 6, hour: 9, minute: 35, amount: 30000, country: 'Mali', channel: 'Carte' },
  { id: 'TX-3002', accountId: 'COMPTE-315', daysAgo: 4, hour: 10, minute: 45, amount: 28000, country: 'Mali', channel: 'Mobile' },
  { id: 'TX-3003', accountId: 'COMPTE-315', daysAgo: 2, hour: 15, minute: 10, amount: 42000, country: 'Mali', channel: 'Carte' },
  { id: 'TX-3004', accountId: 'COMPTE-315', daysAgo: 0, hour: 13, minute: 15, amount: 28000, country: 'Mali', channel: 'Mobile' },
  { id: 'TX-3005', accountId: 'COMPTE-315', daysAgo: 0, hour: 13, minute: 27, amount: 31000, country: 'Mali', channel: 'Mobile' },
  { id: 'TX-3006', accountId: 'COMPTE-315', daysAgo: 0, hour: 13, minute: 44, amount: 29500, country: 'Mali', channel: 'Mobile' },
  { id: 'TX-4001', accountId: 'COMPTE-422', daysAgo: 6, hour: 9, minute: 45, amount: 62000, country: 'Ghana', channel: 'Carte' },
  { id: 'TX-4002', accountId: 'COMPTE-422', daysAgo: 4, hour: 13, minute: 5, amount: 58000, country: 'Ghana', channel: 'Carte' },
  { id: 'TX-4003', accountId: 'COMPTE-422', daysAgo: 2, hour: 17, minute: 55, amount: 71000, country: 'Ghana', channel: 'Mobile' },
  { id: 'TX-4004', accountId: 'COMPTE-422', daysAgo: 0, hour: 3, minute: 10, amount: 320000, country: 'Bénin', channel: 'Web' }
];

const makeRelativeDate = (daysAgo, hour, minute) => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hour, minute, 0, 0);
  return date;
};

const demoTransactions = demoSamples.map((sample) => ({
  id: sample.id,
  accountId: sample.accountId,
  date: makeRelativeDate(sample.daysAgo, sample.hour, sample.minute),
  amount: sample.amount,
  country: sample.country,
  channel: sample.channel
}));

const riskLabels = { high: 'Élevé', medium: 'Moyen', low: 'Faible' };
let currencyCode = 'XOF';
const currency = (amount) => new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: currencyCode,
  maximumFractionDigits: 2
}).format(amount);
const dateTimeLabel = (date) => new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: 'short',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
}).format(date);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));

let sourceLabel = 'Données de démonstration';
let analyzedTransactions = [];

const median = (values) => {
  const ordered = [...values].sort((first, second) => first - second);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
};

const lowerBound = (values, target) => {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
};

const upperBound = (values, target) => {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] <= target) low = middle + 1;
    else high = middle;
  }
  return low;
};

const analyzeTransactions = (transactions) => {
  const byAccount = new Map();
  transactions.forEach((transaction) => {
    if (!byAccount.has(transaction.accountId)) byAccount.set(transaction.accountId, []);
    byAccount.get(transaction.accountId).push(transaction);
  });

  const findings = new Map();
  byAccount.forEach((accountTransactions) => {
    const ordered = [...accountTransactions].sort((first, second) => first.date - second.date);
    const timestamps = ordered.map((transaction) => transaction.date.getTime());
    const previousAmounts = [];
    const previousCountries = new Set();

    ordered.forEach((transaction) => {
      const typicalAmount = previousAmounts.length ? median(previousAmounts) : 0;
      const signals = [];
      let score = 0;
      if (typicalAmount > 0 && transaction.amount >= typicalAmount * 3) {
        score += 35;
        signals.push('Montant supérieur à 3× la médiane habituelle');
      }

      const country = transaction.country.toLocaleLowerCase('fr');
      if (previousAmounts.length && !previousCountries.has(country)) {
        score += 25;
        signals.push('Pays jamais observé dans l’historique chargé');
      }

      const time = transaction.date.getTime();
      const recentCount = upperBound(timestamps, time) - lowerBound(timestamps, time - 60 * 60 * 1000);
      if (recentCount >= 3) {
        score += 40;
        signals.push(`${recentCount} opérations sur une heure`);
      }

      const hour = transaction.date.getHours();
      if (hour < 5 || hour >= 23) {
        score += 15;
        signals.push('Horaire inhabituel');
      }

      const riskScore = Math.min(score, 100);
      const riskLevel = riskScore >= 70 ? 'high' : riskScore >= 35 ? 'medium' : 'low';
      findings.set(transaction, { typicalAmount, signals, riskScore, riskLevel });
      previousAmounts.push(transaction.amount);
      previousCountries.add(country);
    });
  });

  return transactions.map((transaction) => ({ ...transaction, ...findings.get(transaction) }));
};

const setMessage = (message, isError = false) => {
  const element = document.querySelector('#system-message');
  element.textContent = message;
  element.classList.toggle('is-error', isError);
  element.hidden = false;
};

const getFilteredTransactions = () => {
  const query = document.querySelector('#transaction-search').value.trim().toLocaleLowerCase('fr');
  const filter = document.querySelector('#risk-filter').value;
  return [...analyzedTransactions]
    .sort((first, second) => second.date - first.date)
    .filter((transaction) => {
      const matchesQuery = !query || `${transaction.id} ${transaction.accountId} ${transaction.country}`.toLocaleLowerCase('fr').includes(query);
      const matchesRisk = filter === 'all' || transaction.riskLevel === filter || (filter === 'alert' && transaction.riskLevel !== 'low');
      return matchesQuery && matchesRisk;
    });
};

const renderMetrics = () => {
  const alerts = analyzedTransactions.filter((transaction) => transaction.riskScore >= 35);
  document.querySelector('#metric-total').textContent = String(analyzedTransactions.length);
  document.querySelector('#metric-alerts').textContent = String(alerts.length);
  document.querySelector('#metric-high').textContent = String(analyzedTransactions.filter((transaction) => transaction.riskLevel === 'high').length);
  document.querySelector('#metric-amount').textContent = currency(alerts.reduce((sum, transaction) => sum + transaction.amount, 0));
};

const renderTrendChart = () => {
  const chart = document.querySelector('#trend-chart');
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    const dayTransactions = analyzedTransactions.filter((transaction) => transaction.date.toDateString() === date.toDateString());
    return {
      label: new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(date).replace('.', ''),
      total: dayTransactions.length,
      alerts: dayTransactions.filter((transaction) => transaction.riskScore >= 35).length
    };
  });
  const peak = Math.max(...days.map((day) => day.total), 1);
  chart.innerHTML = days.map((day) => {
    const totalHeight = day.total ? Math.max(8, (day.total / peak) * 100) : 2;
    const alertHeight = day.alerts ? Math.max(8, (day.alerts / peak) * 100) : 0;
    return `<div class="trend-column" aria-label="${escapeHtml(day.label)} : ${day.total} transactions, ${day.alerts} alertes">
      <div class="trend-bars"><span class="trend-bar-total" style="height:${totalHeight}%"></span><span class="trend-bar-alert" style="height:${alertHeight}%"></span></div>
      <span class="trend-day">${escapeHtml(day.label)}</span>
    </div>`;
  }).join('');
};

const renderPriorityAlerts = () => {
  const alerts = [...analyzedTransactions]
    .filter((transaction) => transaction.riskLevel === 'high')
    .sort((first, second) => second.riskScore - first.riskScore)
    .slice(0, 3);
  document.querySelector('#priority-count').textContent = String(alerts.length).padStart(2, '0');
  document.querySelector('#priority-alerts').innerHTML = alerts.length
    ? alerts.map((transaction) => `<button class="priority-item" type="button" data-open-transaction="${escapeHtml(transaction.id)}">
        <span class="priority-mark">!</span>
        <span class="priority-copy"><strong>${escapeHtml(transaction.id)} · ${escapeHtml(transaction.country)}</strong><small>${escapeHtml(transaction.signals.slice(0, 2).join(' · '))}</small></span>
        <span class="priority-score">${transaction.riskScore}</span>
      </button>`).join('')
    : '<p class="no-priority-alerts">Aucune alerte prioritaire dans ces données.</p>';
};

const renderTransactions = () => {
  const filtered = getFilteredTransactions();
  document.querySelector('#empty-transactions').hidden = filtered.length !== 0;
  document.querySelector('#transaction-rows').innerHTML = filtered.map((transaction) => `<tr>
    <td><strong class="transaction-id">${escapeHtml(transaction.id)}</strong><small>${escapeHtml(transaction.channel || 'Canal non précisé')}</small></td>
    <td><strong>${escapeHtml(transaction.accountId)}</strong><small>${escapeHtml(transaction.country)}</small></td>
    <td>${escapeHtml(dateTimeLabel(transaction.date))}</td>
    <td class="amount-cell">${currency(transaction.amount)}</td>
    <td><span class="signal-summary">${transaction.signals.length ? escapeHtml(transaction.signals[0]) : 'Aucun signal détecté'}</span>${transaction.signals.length > 1 ? `<small>+${transaction.signals.length - 1} autre${transaction.signals.length > 2 ? 's' : ''}</small>` : ''}</td>
    <td><button class="risk-score-button risk-${transaction.riskLevel}" type="button" data-open-transaction="${escapeHtml(transaction.id)}" aria-label="Voir ${escapeHtml(transaction.id)}, risque ${riskLabels[transaction.riskLevel]}, score ${transaction.riskScore} sur 100"><span>${transaction.riskScore}</span><small>${riskLabels[transaction.riskLevel]}</small></button></td>
  </tr>`).join('');
};

const showTransactionDetails = (id) => {
  const transaction = analyzedTransactions.find((item) => item.id === id);
  if (!transaction) return;
  const details = document.querySelector('#transaction-details');
  const explanation = transaction.signals.length
    ? `Signaux : ${transaction.signals.join(' ; ')}.`
    : 'Aucun des signaux configurés n’a été observé.';
  details.innerHTML = `<button class="detail-close" type="button" aria-label="Fermer le détail">×</button>
    <div><p class="eyebrow">Détail du score</p><h3>${escapeHtml(transaction.id)} <span class="risk-label risk-label-${transaction.riskLevel}">${riskLabels[transaction.riskLevel]} · ${transaction.riskScore}/100</span></h3></div>
    <p><strong>${currency(transaction.amount)}</strong> · ${escapeHtml(transaction.accountId)} · ${escapeHtml(transaction.country)} · ${escapeHtml(dateTimeLabel(transaction.date))}</p>
    <p>${escapeHtml(explanation)} Montant médian observé pour ce compte : ${currency(transaction.typicalAmount)}. Ce résultat est indicatif et nécessite une vérification humaine.</p>`;
  details.hidden = false;
};

const renderDashboard = () => {
  renderMetrics();
  renderTrendChart();
  renderPriorityAlerts();
  renderTransactions();
  document.querySelector('#data-source-label').textContent = sourceLabel;
};

const runAnalysis = (transactions, message) => {
  analyzedTransactions = analyzeTransactions(transactions);
  document.querySelector('#transaction-search').value = '';
  document.querySelector('#risk-filter').value = 'all';
  renderDashboard();
  document.querySelector('#transaction-details').hidden = true;
  setMessage(message);
};

const normalizeHeader = (header) => {
  const normalized = header.trim().replace(/^\uFEFF/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const aliases = {
    transaction_id: 'id',
    identifiant: 'id',
    compte: 'account_id',
    compte_id: 'account_id',
    account: 'account_id',
    timestamp: 'date',
    date_heure: 'date',
    montant: 'amount',
    pays: 'country',
    lieu: 'country',
    location: 'country'
  };
  return aliases[normalized] || normalized;
};

const detectDelimiter = (text) => {
  const firstLine = text.split(/\r?\n/, 1)[0];
  let quoted = false;
  let commas = 0;
  let semicolons = 0;
  for (let index = 0; index < firstLine.length; index += 1) {
    if (firstLine[index] === '"' && firstLine[index + 1] === '"') {
      index += 1;
    } else if (firstLine[index] === '"') {
      quoted = !quoted;
    } else if (!quoted && firstLine[index] === ',') {
      commas += 1;
    } else if (!quoted && firstLine[index] === ';') {
      semicolons += 1;
    }
  }
  return semicolons > commas ? ';' : ',';
};

const parseCsvRows = (text, delimiter) => {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted && character === '"' && text[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && character === delimiter) {
      row.push(cell);
      cell = '';
    } else if (!quoted && (character === '\n' || character === '\r')) {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error('Le fichier contient un champ entre guillemets qui n’est pas terminé.');
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
};

const parseCsv = (text) => {
  const rows = parseCsvRows(text, detectDelimiter(text));
  if (rows.length < 2) throw new Error('Le fichier doit contenir une ligne d’en-têtes et au moins une transaction.');
  const headers = rows[0].map(normalizeHeader);
  const required = ['id', 'account_id', 'date', 'amount', 'country'];
  const missing = required.filter((header) => !headers.includes(header));
  if (missing.length) throw new Error(`Colonnes obligatoires manquantes : ${missing.join(', ')}. Télécharge le modèle CSV pour voir le format attendu.`);

  const indexes = Object.fromEntries(headers.map((header, index) => [header, index]));
  const seenIds = new Set();
  return rows.slice(1).map((cells, rowIndex) => {
    const lineNumber = rowIndex + 2;
    if (cells.length !== headers.length) {
      throw new Error(`Nombre de colonnes inattendu à la ligne ${lineNumber}. Vérifie le séparateur et les guillemets du CSV.`);
    }
    const read = (header) => (cells[indexes[header]] || '').trim();
    const id = read('id');
    const accountId = read('account_id');
    const dateText = read('date');
    const country = read('country');
    const rawAmount = read('amount');
    const amountText = rawAmount.replace(/\s/g, '').replace(',', '.');
    const amount = Number(amountText);
    const date = new Date(/^\d{4}-\d{2}-\d{2} \d/.test(dateText) ? dateText.replace(' ', 'T') : dateText);
    if (!id || !accountId || !dateText || !country || !amountText || !Number.isFinite(amount) || amount < 0 || Number.isNaN(date.getTime())) {
      throw new Error(`Données manquantes ou invalides à la ligne ${lineNumber}. Vérifie l’identifiant, le compte, la date, le montant et le pays.`);
    }
    if (seenIds.has(id)) throw new Error(`Identifiant de transaction en double à la ligne ${lineNumber} : ${id}.`);
    seenIds.add(id);
    return { id, accountId, date, amount, country, channel: read('channel') };
  });
};

const downloadCsv = (filename, headers, rows) => {
  const safeCell = (value) => {
    const text = String(value ?? '');
    const protectedText = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${protectedText.replace(/"/g, '""')}"`;
  };
  const contents = `\uFEFF${[headers, ...rows].map((row) => row.map(safeCell).join(';')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

document.querySelector('#analyze-button').addEventListener('click', () => {
  runAnalysis(analyzedTransactions, `${analyzedTransactions.length} transactions réanalysées.`);
});

document.querySelector('#load-demo').addEventListener('click', () => {
  sourceLabel = 'Données de démonstration';
  document.querySelector('#csv-file').value = '';
  runAnalysis(demoTransactions, `Jeu d’exemple chargé : ${demoTransactions.length} transactions analysées.`);
});

document.querySelector('#csv-file').addEventListener('change', (event) => {
  const file = event.currentTarget.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => setMessage('Impossible de lire ce fichier. Vérifie le fichier et réessaie.', true);
  reader.onload = () => {
    try {
      const transactions = parseCsv(String(reader.result || ''));
      sourceLabel = `CSV importé · ${file.name}`;
      runAnalysis(transactions, `${transactions.length} transactions importées et analysées.`);
    } catch (error) {
      setMessage(error.message, true);
    }
  };
  reader.readAsText(file, 'UTF-8');
});

document.querySelector('#transaction-search').addEventListener('input', renderTransactions);
document.querySelector('#risk-filter').addEventListener('change', renderTransactions);
document.querySelector('#currency-code').addEventListener('change', (event) => {
  currencyCode = event.currentTarget.value;
  renderDashboard();
});
document.querySelector('#export-transactions').addEventListener('click', () => {
  const rows = getFilteredTransactions().map((transaction) => [
    transaction.id,
    transaction.accountId,
    transaction.date.toISOString(),
    transaction.amount,
    currencyCode,
    transaction.country,
    transaction.channel || '',
    transaction.riskScore,
    riskLabels[transaction.riskLevel],
    transaction.signals.join(' | ') || 'Aucun signal'
  ]);
  downloadCsv('analyse-transactions.csv', ['id', 'account_id', 'date', 'amount', 'currency_code', 'country', 'channel', 'risk_score', 'risk_level', 'signals'], rows);
});

document.querySelector('#download-template').addEventListener('click', () => {
  downloadCsv('modele-transactions.csv', ['id', 'account_id', 'date', 'amount', 'country', 'channel'], []);
});

document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-open-transaction]');
  if (trigger) showTransactionDetails(trigger.dataset.openTransaction);
  if (event.target.closest('.detail-close')) document.querySelector('#transaction-details').hidden = true;
});

runAnalysis(demoTransactions, `Application prête : ${demoTransactions.length} transactions de démonstration analysées.`);
