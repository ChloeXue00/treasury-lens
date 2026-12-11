import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { buildReview, localOrder, tasks, tokenPositions } from './public/review.mjs';

const env = process.env;
const RPC_URL = env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const TOKEN_PROGRAMS = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
];
const PUBLIC_WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const demoWallet = env.DEMO_WALLET?.trim() || '';
if (demoWallet && !PUBLIC_WALLET.test(demoWallet)) {
  throw new Error('DEMO_WALLET must be a public Solana address.');
}
const STATIC = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/review.mjs', ['review.mjs', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);

async function requestJson(url, options, provider) {
  let response;
  try {
    response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(12000) });
  } catch {
    throw new Error(provider + ' could not be reached');
  }
  if (!response.ok) throw new Error(provider + ' returned HTTP ' + response.status);
  return response.json().catch(() => { throw new Error(provider + ' returned invalid JSON'); });
}

async function rpc(method, params) {
  const result = await requestJson(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params }),
  }, 'Solana RPC');
  if (!result.result) throw new Error('Solana RPC rejected ' + method);
  return result.result;
}

async function balances(wallet) {
  const config = { commitment: 'finalized' };
  const [native, ...buckets] = await Promise.all([
    rpc('getBalance', [wallet, config]),
    ...TOKEN_PROGRAMS.map(programId =>
      rpc('getTokenAccountsByOwner', [wallet, { programId }, { ...config, encoding: 'jsonParsed' }])),
  ]);
  return {
    positions: tokenPositions(buckets, native),
    balanceSources: [native, ...buckets].map((item, index) => ({
      method: index === 0 ? 'getBalance' : 'getTokenAccountsByOwner',
      slot: item.context.slot,
      program: TOKEN_PROGRAMS[index - 1],
    })),
  };
}

async function quotes(positions) {
  const mints = [...new Set(positions.map(asset => asset.mint))];
  const prices = Object.create(null);
  const priceSources = Object.create(null);
  const quoteFailures = [];
  const batchSize = 100;
  const base = 'https://pro-api.coingecko.com/api/v3';
  const maxMints = 300;
  const headers = { 'x-cg-pro-api-key': env.COINGECKO_API_KEY };
  if (mints.length > maxMints) quoteFailures.push('Quote limit reached. Remaining assets are shown without prices.');
  for (let offset = 0; offset < Math.min(maxMints, mints.length); offset += batchSize) {
    const batch = mints.slice(offset, offset + batchSize);
    const url = base + '/onchain/simple/networks/solana/token_price/' + batch.join(',') + '?include_24hr_vol=true';
    try {
      const response = await requestJson(url, { headers }, 'CoinGecko');
      const attributes = response.data?.attributes;
      if (!attributes?.token_prices) throw new Error('CoinGecko returned an unexpected quote response');
      for (const mint of batch) {
        const price = attributes.token_prices[mint];
        if (price != null) {
          prices[mint] = {
            price: Number(price),
            traded: Number(attributes.last_trade_timestamp?.[mint] ?? NaN),
            volume: Number(attributes.h24_volume_usd?.[mint] ?? NaN),
          };
        }
        priceSources[mint] = { url, received: new Date().toISOString() };
      }
    } catch (error) {
      quoteFailures.push(error.message);
      break;
    }
  }
  const needsTrade = mints.filter(mint => prices[mint] && !Number.isFinite(prices[mint].traded));
  await Promise.all(needsTrade.slice(0, 8).map(async mint => {
    const url = base + '/onchain/networks/solana/tokens/' + mint + '/trades';
    try {
      const response = await requestJson(url, { headers }, 'CoinGecko trades');
      const candidates = (response.data || []).map(({ attributes: trade }) => ({
        price: Number(trade.from_token_address === mint ? trade.price_from_in_usd
          : trade.to_token_address === mint ? trade.price_to_in_usd : NaN),
        traded: Date.parse(trade.block_timestamp) / 1000,
      })).filter(trade => trade.price > 0 && Number.isFinite(trade.price) && Number.isFinite(trade.traded));
      candidates.sort((a, b) => b.traded - a.traded);
      if (!candidates.length) return;
      Object.assign(prices[mint], candidates[0]);
      priceSources[mint] = { ...priceSources[mint], marketUrl: priceSources[mint].url, url, received: new Date().toISOString() };
    } catch (error) {
      quoteFailures.push(error.message + ' (' + mint + ')');
    }
  }));
  return { prices, priceSources, quoteFailures };
}

async function prioritize(cards, focus) {
  const fallback = localOrder(cards, focus).map(card => card.id);
  if (cards.length < 2) return { order: fallback, planner: 'Single-step review' };
  if (!env.OPENAI_API_KEY) return { order: fallback, planner: 'Rule-based review' };
  try {
    const response = await requestJson((env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '') + '/responses', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.OPENAI_API_KEY },
      body: JSON.stringify({
        model: env.OPENAI_MODEL || 'gpt-4.1-mini',
        store: false,
        max_output_tokens: 250,
        instructions: 'You are a treasury review agent. Order all provided action IDs by relevance to the review question. For a general brief, surface reliability and coverage gaps before concentration. Return each ID exactly once.',
        input: JSON.stringify({ question: tasks[focus], actions: cards }),
        text: { format: {
          type: 'json_schema', name: 'review_order', strict: true,
          schema: {
            type: 'object',
            properties: { order: { type: 'array', items: { type: 'string', enum: fallback } } },
            required: ['order'], additionalProperties: false,
          },
        } },
      }),
    }, 'Review model');
    const result = response.output?.flatMap(item => item.content || []).find(item => item.type === 'output_text');
    const { order } = JSON.parse(result.text);
    if (order.length !== fallback.length || new Set(order).size !== fallback.length || order.some(id => !fallback.includes(id))) {
      throw new Error('Model output did not match action IDs');
    }
    return { order, planner: 'AI-prioritized review' };
  } catch {
    return { order: fallback, planner: 'Rule-based review · model unavailable' };
  }
}

function send(response, status, body, type = 'application/json') {
  response.writeHead(status, {
    'content-type': type + '; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  response.end(type === 'application/json' ? JSON.stringify(body) : body);
}

const cache = new Map();
const active = new Map();
async function liveReview(wallet) {
  const cached = cache.get(wallet);
  if (cached && Date.now() - cached.time < 60_000) return cached.review;
  if (active.has(wallet)) return active.get(wallet);
  if (active.size >= 4) throw new Error('Live reviews are busy. Try again shortly.');
  const pending = (async () => {
    const holdings = await balances(wallet);
    const market = await quotes(holdings.positions);
    const review = buildReview({ ...holdings, ...market, wallet, mode: 'live', asOf: new Date().toISOString() });
    if (cache.size >= 32) cache.delete(cache.keys().next().value);
    if (!review.quoteFailures.length) cache.set(wallet, { time: Date.now(), review });
    return review;
  })();
  active.set(wallet, pending);
  try {
    return await pending;
  } finally {
    active.delete(wallet);
  }
}

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (request.method !== 'GET') return send(response, 405, { error: 'Method not allowed' });
  const file = STATIC.get(url.pathname);
  try {
    if (file) {
      return send(response, 200, await readFile(new URL('./public/' + file[0], import.meta.url)), file[1]);
    }
    if (url.pathname === '/api/status') return send(response, 200, { live: Boolean(env.COINGECKO_API_KEY), demoWallet });
    const wallet = url.searchParams.get('wallet') || '';
    if (url.pathname !== '/api/review') return send(response, 404, { error: 'Page not found' });
    if (!PUBLIC_WALLET.test(wallet)) return send(response, 400, { error: 'Enter a valid public Solana address.' });
    if (demoWallet && wallet !== demoWallet) return send(response, 403, { error: 'This demo reviews one configured public wallet.' });
    const focus = url.searchParams.get('focus') || 'briefing';
    if (!Object.hasOwn(tasks, focus)) return send(response, 400, { error: 'Choose a review question.' });
    if (!env.COINGECKO_API_KEY) return send(response, 503, { error: 'Live mode needs a server-side CoinGecko key.' });
    const review = await liveReview(wallet);
    const cards = review.issueCards.map(({ id, type, title }) => ({ id, type, title }));
    return send(response, 200, { review, ...(await prioritize(cards, focus)) });
  } catch (error) {
    if (/^(Solana RPC|Live reviews)/.test(error.message)) return send(response, 502, { error: error.message });
    return send(response, 500, { error: 'The review could not be completed.' });
  }
}).listen(Number(env.PORT || 4173), env.HOST || '127.0.0.1', () => {
  console.log('Treasury Lens is ready on port ' + (env.PORT || 4173));
});
