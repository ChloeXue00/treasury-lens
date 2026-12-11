export const SOL = 'So11111111111111111111111111111111111111112';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const LABELS = { [USDC]: 'USDC', [SOL]: 'Wrapped SOL' };
const FIXED_TIME = '2026-12-11T05:00:00Z';
const DAY = 24 * 3600;

export const tasks = {
  coverage: 'Which balances are still unpriced?',
  concentration: 'What drives concentration?',
  briefing: 'Prepare a treasury review brief.',
};

export function fixture() {
  return {
    mode: 'sample',
    asOf: FIXED_TIME,
    positions: [
      { id: 'native', name: 'SOL', mint: SOL, quantity: 600, quantityText: '600', evidence: 'Sample native balance' },
      { id: USDC, name: 'USDC', mint: USDC, quantity: 35000, quantityText: '35000', evidence: 'Sample SPL token account' },
      { id: 'sample-kelp', name: 'KELP', mint: 'sample-kelp', quantity: 40000, quantityText: '40000', evidence: 'Sample SPL token account' },
      { id: 'sample-reef', name: 'REEF', mint: 'sample-reef', quantity: 12400, quantityText: '12400', evidence: 'Sample SPL token account' },
    ],
    prices: {
      [SOL]: { price: 100, traded: 1796964900, volume: 25000000 },
      [USDC]: { price: 1, traded: 1796964600, volume: 6000000 },
      'sample-kelp': { price: .125, traded: 1796800000, volume: 90 },
    },
    balanceSources: [],
    quoteFailures: [],
    priceSources: {},
  };
}

export function tokenPositions(buckets, native) {
  const holdings = new Map();
  for (const bucket of buckets) {
    for (const account of bucket.value) {
      const info = account.account.data.parsed.info;
      const { amount, decimals } = info.tokenAmount;
      const existing = holdings.get(info.mint) || { amount: 0n, decimals, accounts: [] };
      if (existing.decimals !== decimals) throw new Error('RPC reported inconsistent mint decimals');
      existing.amount += BigInt(amount);
      existing.accounts.push(account.pubkey);
      holdings.set(info.mint, existing);
    }
  }
  const result = [...holdings].filter(([, asset]) => asset.amount > 0n).map(([mint, asset]) =>
    position(mint, LABELS[mint] || mint.slice(0, 8) + '…', mint, asset.amount, asset.decimals,
      'Token accounts ' + asset.accounts.join(', ')));
  if (native.value > 0) {
    if (!Number.isSafeInteger(native.value)) throw new Error('Native balance exceeded safe integer precision');
    result.unshift(position('native', 'SOL', SOL, BigInt(native.value), 9, 'Native SOL balance'));
  }
  return result;
}

function position(id, name, mint, amount, decimals, evidence) {
  const digits = String(amount).padStart(decimals + 1, '0');
  const quantityText = decimals
    ? digits.slice(0, -decimals) + '.' + digits.slice(-decimals)
    : digits;
  return { id, name, mint, quantity: Number(quantityText), quantityText, evidence };
}

export function buildReview(snapshot) {
  const now = Date.parse(snapshot.asOf) / 1000;
  const rows = snapshot.positions.map(asset => {
    const quote = snapshot.prices[asset.mint];
    const price = quote?.price;
    const traded = quote?.traded;
    const status = !Number.isFinite(price) || price <= 0 ? 'Unpriced'
      : !Number.isFinite(traded) || traded <= 0 || traded > now + 300 ? 'Freshness unknown'
      : now - traded > DAY ? 'Stale' : 'Included';
    return {
      ...asset, quote, status,
      value: status === 'Included' ? asset.quantity * price : null,
      priceSource: snapshot.priceSources[asset.mint],
    };
  }).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const included = rows.filter(row => row.status === 'Included');
  const subtotal = included.reduce((sum, row) => sum + row.value, 0);
  const top = included[0];
  const topShare = subtotal > 0 ? top.value / subtotal : null;
  const issueCards = [];
  if (snapshot.quoteFailures.length) issueCards.push({ id: 'provider', type: 'coverage', title: 'Retry the quote provider', detail: snapshot.quoteFailures.join(' '), refs: [] });
  const gaps = rows.filter(row => row.status !== 'Included');
  if (gaps.length) issueCards.push({
    id: 'gaps', type: 'coverage', title: 'Review excluded balances',
    detail: 'Check omitted mint coverage and verify last-trade times before circulating the subtotal.',
    refs: gaps.map(row => row.id),
  });
  if (top) issueCards.push({
    id: 'top', type: 'concentration', title: 'Review the largest priced balance',
    detail: 'Check the largest position against the priced subtotal. Excluded assets can change the portfolio-wide share.',
    refs: [top.id],
  });
  const lowActivity = rows.filter(row => Number.isFinite(row.quote?.volume) && row.quote.volume < 10000);
  if (lowActivity.length) issueCards.push({
    id: 'activity', type: 'coverage', title: 'Inspect low trading activity',
    detail: 'Review quoted assets below the illustrative $10,000 daily volume threshold. Volume alone cannot establish executable liquidity.',
    refs: lowActivity.map(row => row.id),
  });
  return { ...snapshot, rows, subtotal, included: included.length, topShare, issueCards };
}

export function localOrder(cards, focus) {
  const priority = focus === 'concentration' ? 'concentration' : 'coverage';
  return [...cards].sort((a, b) => Number(b.type === priority) - Number(a.type === priority));
}

export function reviewBrief(review, cards, planner) {
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const share = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
  const sample = review.mode === 'sample';
  const subtotal = review.included ? money.format(review.subtotal) : 'Unavailable';
  const lines = [
    '# Treasury Lens review',
    '',
    sample ? '**Synthetic sample.** Balances and quotes are for demonstration.' : 'Solana mainnet wallet: `' + review.wallet + '`',
    'Snapshot (UTC): ' + review.asOf,
    'Review ordering: ' + planner,
    '',
    '- Priced subtotal: ' + subtotal,
    '- Included balances: ' + review.included + ' / ' + review.rows.length,
    '- Largest priced share: ' + (review.topShare == null ? 'Unavailable' : share.format(review.topShare)),
    '',
    '## Review actions',
    '',
    ...cards.map(card => {
      const assets = card.refs.map(id => review.rows.find(row => row.id === id).mint);
      return '- **' + card.title + '**. ' + card.detail + (assets.length ? ' Mints: ' + assets.join(', ') + '.' : '');
    }),
    '',
    '## Balances and quote evidence',
    '',
    '| Asset | Mint | Balance | Status | Included USD | Last trade (UTC) |',
    '| --- | --- | ---: | --- | ---: | --- |',
    ...review.rows.map(row => {
      const trade = row.quote?.traded;
      const tradeTime = Number.isFinite(trade) && trade > 0 && trade <= 8.64e12 ? new Date(trade * 1000).toISOString() : 'Unavailable';
      return '| ' + [row.name, row.mint, row.quantityText, row.status, row.value == null ? '—' : money.format(row.value), tradeTime].join(' | ') + ' |';
    }),
  ];
  if (!sample) {
    lines.push('', '## Sources', '', '- [Wallet on Solana Explorer](https://explorer.solana.com/address/' + review.wallet + ')');
    for (const source of review.balanceSources) {
      lines.push('- Solana RPC `' + source.method + '` at slot ' + source.slot + (source.program ? ' (`' + source.program + '`)' : ''));
    }
    for (const row of review.rows) {
      lines.push('- ' + row.name + ' (`' + row.mint + '`) · ' + row.evidence);
      if (row.priceSource) {
        lines.push('  - [CoinGecko quote endpoint](' + row.priceSource.url + ') · received ' + row.priceSource.received);
      }
    }
    lines.push('', 'On-chain quotes powered by [CoinGecko API](https://www.coingecko.com/en/api) and [GeckoTerminal](https://www.geckoterminal.com).');
  }
  return lines.join('\n') + '\n';
}
