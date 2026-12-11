import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReview, fixture, localOrder, reviewBrief, tokenPositions, USDC } from './public/review.mjs';

test('excludes stale and unpriced holdings from the subtotal and denominator', () => {
  const report = buildReview(fixture());
  assert.equal(report.subtotal, 95000);
  assert.equal(report.included, 2);
  assert.equal(report.topShare, 60000 / 95000);
  assert.deepEqual(report.rows.map(row => row.status), ['Included', 'Included', 'Stale', 'Unpriced']);
  assert.deepEqual(report.issueCards.find(card => card.id === 'gaps').refs, ['sample-kelp', 'sample-reef']);
});

test('quote failure and unknown freshness stay visible', () => {
  const input = fixture();
  delete input.prices[USDC].traded;
  input.quoteFailures.push('CoinGecko returned HTTP 429');
  const report = buildReview(input);
  assert.equal(report.rows.find(row => row.mint === USDC).value, null);
  assert.equal(report.rows.find(row => row.mint === USDC).status, 'Freshness unknown');
  assert.equal(report.subtotal, 60000);
  assert.match(report.issueCards.find(card => card.id === 'provider').detail, /429/);
});

test('aggregates two token programs by mint without integer precision loss', () => {
  function walletResult(pubkey, amount) {
    return { value: [{
      pubkey,
      account: { data: { parsed: { info: { mint: USDC, tokenAmount: { amount, decimals: 6 } } } } },
    }] };
  }
  const rows = tokenPositions([walletResult('first', '9007199254740992'), walletResult('second', '1')], { value: 100 });
  assert.equal(rows[1].quantityText, '9007199254.740993');
  assert.match(rows[1].evidence, /first, second/);
  assert.equal(rows[0].quantityText, '0.000000100');
});

test('updates the order with the reviewer question and supports an empty wallet', () => {
  const report = buildReview(fixture());
  assert.equal(localOrder(report.issueCards, 'coverage')[0].id, 'gaps');
  assert.equal(localOrder(report.issueCards, 'concentration')[0].id, 'top');
  const empty = buildReview({ ...fixture(), positions: [] });
  assert.equal(empty.topShare, null);
  assert.deepEqual(empty.issueCards, []);
});

test('exports excluded positions and clearly labels the synthetic brief', () => {
  const report = buildReview(fixture());
  const cards = localOrder(report.issueCards, 'concentration');
  const markdown = reviewBrief(report, cards, 'Sample · rule-based review');
  assert.match(markdown, /Synthetic sample/);
  assert.match(markdown, /KELP.*Stale \| —/);
  assert.match(markdown, /REEF.*Unpriced \| —/);
  assert.match(markdown, /Review the largest priced balance/);
  assert.doesNotMatch(markdown, /CoinGecko quote endpoint/);
});

test('exports live quote attribution and Solana provenance', () => {
  const input = fixture();
  input.mode = 'live';
  input.wallet = USDC;
  input.balanceSources = [{ method: 'getBalance', slot: 123 }];
  input.priceSources[USDC] = { url: 'https://example.test/quotes', received: input.asOf };
  const report = buildReview(input);
  const markdown = reviewBrief(report, report.issueCards, 'AI-prioritized review');
  assert.match(markdown, /getBalance.*slot 123/);
  assert.match(markdown, /CoinGecko quote endpoint.*received/);
  assert.match(markdown, /GeckoTerminal/);
});
