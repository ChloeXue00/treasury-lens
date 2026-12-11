# Treasury Lens

Treasury Lens helps a small DAO finance team review a public Solana wallet before circulating a treasury update. It shows which balances support the USD subtotal, which ones need follow-up, and the evidence for each judgment.

Built in December 2026 for the [Long Tail AI Agents track](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/).

## Run the demo

[Open the hosted synthetic sample](https://chloexue00.github.io/treasury-lens/). Live wallet reviews run on the Node.js server described below.

With Node.js 22 or later, run:

```sh
npm test
npm start
```

Open [localhost:4173](http://127.0.0.1:4173). The built-in synthetic sample requires zero credentials. Open the KELP and REEF evidence, switch the review question to reorder the queue, then download the Markdown brief for review. The sample includes a stale trade and a mint with no quote.

For a live Solana mainnet review, copy `.env.example` to `.env`, fill in `COINGECKO_API_KEY` with a Pro API key such as the event’s Analyst key, and restart the server. Enter a public address that owns token accounts. A Squads treasury should use the vault address that holds the assets. Set `SOLANA_RPC_URL` if you use your own mainnet RPC service.

Set `OPENAI_API_KEY` to enable model-assisted ordering of live review actions. The model receives the selected review question and allowed action identifiers, categories and titles. It returns an ordering of those actions. The application validates that every action appears exactly once, fills in the evidence, and uses a labeled rules-based ordering when AI is unavailable. Calculations and inclusion decisions are deterministic.

## Host the live demo

Deploy the Dockerfile to a Node container host and set the CoinGecko key as a server-side secret. Set `DEMO_WALLET` to the public mainnet address you want judges to review. The server restricts the hosted demo to that address and pre-fills the form. Configure a host-level request limit before publishing the live URL. Leave `DEMO_WALLET` blank for local use with any public address.

For a real-data walkthrough, use the [publicly documented Marinade DAO treasury](https://blockworks.com/token-transparency/filing/marinade) at `B56RWQGf9RFw7t8gxPzrRvk5VRmB5DoF94aLoJ25YtvG`. This review covers holdings directly owned by that address.

Open the deployed URL in a signed-out window. Run the public-wallet review and confirm that the Solana slots, the CoinGecko quote and its last-trade timestamp are visible. Download the brief to check that it retains the evidence and excluded balances.

## How CoinGecko API is used

The [on-chain token price endpoint](https://docs.coingecko.com/reference/onchain-simple-price) provides Solana mint-level USD quotes, last-trade timestamps and requested 24-hour trading volume. When a batch quote has no trade timestamp, the app checks up to eight quoted mints through the [trades endpoint](https://docs.coingecko.com/reference/token-trades-contract-address) and uses a matching trade’s USD price and timestamp together. CoinGecko data determines valuation coverage, USD exposure, concentration among included assets, and whether a low-activity review is suggested. Missing quotes, timestamps that cannot be verified and quotes older than 24 hours remain outside the subtotal. A 24-hour volume below $10,000 is an illustrative review threshold. Volume is a trading activity signal.

Each live quote shows the mint, reported last-trade timestamp, application receipt time and quote endpoint. The UI links to [CoinGecko API](https://www.coingecko.com/en/api) and [GeckoTerminal](https://www.geckoterminal.com) beside market-derived figures.

## How Solana is used

[Solana mainnet RPC](https://solana.com/developers/docs/rpc/http) supplies finalized native SOL balances and parsed accounts for both SPL Token and Token-2022. The app aggregates token accounts by mint and shows account identifiers and RPC response slots. Native SOL uses the wrapped SOL mint as the market-price reference. The service accepts public addresses and performs read-only RPC calls.

Coverage is limited to native SOL and positive SPL balances directly owned by the supplied address. The tool does not look through stake, lending positions, liabilities, protocol vaults or other addresses. Balances and prices are read independently, and the retrieved RPC slots can differ. The subtotal is an indicative mark of included holdings. The implementation uses decimal balances as evidence and JavaScript numbers for indicative USD estimates.

## Screenshots

All screens below use the synthetic sample.

| Wallet overview | Quote evidence | Review focus |
| --- | --- | --- |
| ![Wallet overview](docs/overview.png) | ![Stale quote evidence](docs/quote-evidence.png) | ![Concentration review](docs/review-focus.png) |
