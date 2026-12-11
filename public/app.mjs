import { buildReview, fixture, localOrder, reviewBrief, tasks } from './review.mjs';

const $ = id => document.getElementById(id);
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const unitPrice = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 8 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
let review = buildReview(fixture());
let liveEnabled = false;
let requestId = 0;
let selected = 'native';
let brief = '';

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function link(text, url) {
  const anchor = element('a', text);
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

function showEvidence(assetId, focus = false) {
  selected = assetId;
  const row = review.rows.find(item => item.id === assetId);
  const target = $('evidence');
  for (const button of $('balances').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.asset === assetId));
  }
  if (!row) {
    target.replaceChildren(element('p', 'No positive balances were found.'));
    return;
  }
  const items = [
    ['Balance source', row.evidence],
    ['Mint', row.mint],
    ['Observed quote', row.quote ? unitPrice.format(row.quote.price) : 'Unavailable'],
    ['Last trade (UTC)', row.quote?.traded > 0 ? new Date(row.quote.traded * 1000).toISOString().replace('T', ' ').slice(0, 19) : 'Unavailable'],
  ];
  if (row.quote && Number.isFinite(row.quote.volume)) items.push(['24h trading volume', money.format(row.quote.volume)]);
  if (row.priceSource) items.push(['Quote received (UTC)', row.priceSource.received]);
  const details = element('dl');
  for (const [label, value] of items) {
    const item = element('div');
    item.append(element('dt', label), element('dd', value));
    details.append(item);
  }
  const references = element('div', null, 'references');
  if (review.mode === 'live') {
    references.append(link('Inspect wallet on Solana Explorer', 'https://explorer.solana.com/address/' + review.wallet));
    if (row.priceSource) references.append(link('CoinGecko quote endpoint (API key required)', row.priceSource.url));
    if (row.priceSource?.marketUrl) references.append(link('CoinGecko volume endpoint (API key required)', row.priceSource.marketUrl));
    for (const source of review.balanceSources) {
      references.append(element('span', source.method + (source.program ? ' · ' + source.program.slice(0, 8) + '…' : '') + ' · slot ' + source.slot));
    }
  }
  target.replaceChildren(element('h3', row.name + ' evidence'), details, references);
  if (focus) target.focus();
}

function showQueue(cards, planner) {
  $('planner').textContent = planner;
  const queue = $('checks');
  queue.replaceChildren();
  if (!cards.length) queue.append(element('li', 'No review actions for this address.'));
  for (const card of cards) {
    const item = element('li');
    item.append(element('h3', card.title), element('p', card.detail));
    for (const id of card.refs) {
      const row = review.rows.find(candidate => candidate.id === id);
      const button = element('button', row.name, 'cite');
      button.type = 'button';
      button.addEventListener('click', () => showEvidence(id, true));
      item.append(button);
    }
    queue.append(item);
  }
}

function render(order, planner) {
  const sample = review.mode === 'sample';
  $('mode').textContent = sample ? 'Synthetic sample' : 'Solana mainnet';
  $('subtotal').textContent = review.included ? money.format(review.subtotal) : '—';
  $('coverage').textContent = review.included + ' / ' + review.rows.length;
  $('covered-note').textContent = (review.rows.length - review.included) + ' excluded from the subtotal';
  $('share').textContent = review.topShare == null ? '—' : percent.format(review.topShare);
  $('timestamp').textContent = (sample ? 'Sample snapshot' : 'Fetched') + ' · ' + new Date(review.asOf).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  $('provenance').replaceChildren();
  if (sample) {
    $('provenance').textContent = 'Synthetic balances and prices for demonstration.';
  } else {
    $('provenance').append('Balances from Solana RPC. On-chain quotes powered by ',
      link('CoinGecko API', 'https://www.coingecko.com/en/api'), ' and ',
      link('GeckoTerminal', 'https://www.geckoterminal.com'), '.');
  }
  $('balances').replaceChildren();
  for (const row of review.rows) {
    const tr = element('tr');
    const name = element('td');
    const button = element('button', row.name, 'asset');
    button.type = 'button';
    button.dataset.asset = row.id;
    button.addEventListener('click', () => showEvidence(row.id));
    name.append(button);
    const status = element('td');
    status.append(element('span', row.status, row.status === 'Included' ? 'pill good' : 'pill gap'));
    tr.append(name, element('td', row.quantityText.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')),
      element('td', row.value == null ? '—' : money.format(row.value)), status);
    $('balances').append(tr);
  }
  showEvidence(review.rows.some(row => row.id === selected) ? selected : review.rows[0]?.id);
  const cards = order ? order.map(id => review.issueCards.find(card => card.id === id)) : localOrder(review.issueCards, $('focus').value);
  showQueue(cards, planner);
  brief = reviewBrief(review, cards, planner);
}

function resetSample() {
  requestId++;
  $('run').disabled = !liveEnabled;
  $('feedback').textContent = liveEnabled ? 'Enter a public address to review live balances.' : 'Live mode requires a configured CoinGecko key.';
  review = buildReview(fixture());
  selected = 'native';
  $('focus').value = 'briefing';
  render(null, 'Sample · rule-based review');
}

async function runLive(wallet, focus) {
  const request = ++requestId;
  $('run').disabled = true;
  $('feedback').textContent = 'Reading Solana balances and checking quote coverage…';
  try {
    const response = await fetch('./api/review?' + new URLSearchParams({ wallet, focus }));
    const data = await response.json();
    if (request !== requestId) return;
    if (!response.ok) throw new Error(data.error);
    if (wallet !== review.wallet) selected = undefined;
    review = data.review;
    render(data.order, data.planner);
    $('feedback').textContent = review.quoteFailures.length ? 'Some quotes could not be fetched. See the review queue.' : 'Live review ready.';
  } catch (error) {
    if (request === requestId) $('feedback').textContent = error.message;
  } finally {
    if (request === requestId) $('run').disabled = !liveEnabled;
  }
}

for (const [value, label] of Object.entries(tasks)) {
  const option = element('option', label);
  option.value = value;
  $('focus').append(option);
}
$('wallet-form').addEventListener('submit', event => {
  event.preventDefault();
  if (liveEnabled) runLive($('wallet').value.trim(), $('focus').value);
});
$('download').addEventListener('click', () => {
  const file = new Blob([brief], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const anchor = element('a');
  anchor.href = url;
  anchor.download = 'treasury-review-' + review.mode + '.md';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('sample').addEventListener('click', resetSample);
$('focus').addEventListener('change', () => {
  if (review.mode === 'live') runLive(review.wallet, $('focus').value);
  else render(null, 'Sample · rule-based review');
});
resetSample();
fetch('./api/status').then(response => response.ok ? response.json() : {}).then(status => {
  liveEnabled = Boolean(status.live);
  $('run').disabled = !liveEnabled;
  if (status.demoWallet) {
    $('wallet').value = status.demoWallet;
    $('wallet').readOnly = true;
  }
  if (liveEnabled) $('feedback').textContent = status.demoWallet
    ? 'Review the configured public demo wallet.'
    : 'Enter a public address to review live balances.';
}).catch(() => {});
