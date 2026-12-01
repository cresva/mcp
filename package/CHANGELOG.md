# Changelog

## 2.5.2 (prepared 2026-12-01, published after the 2026-12-01 deploy)

The tools are 2.5.0's, with one annotation corrected.

### Changed

- `run_ai_shopper` is annotated `destructiveHint: true` (it was `false`). A
  run replaces the store's earlier public page on cresva.ai, and OpenAI's
  plugin guidelines allow `false` only for additive writes. It never writes
  to the store, and both assistants confirm before running it either way.
  The source changed on 2026-11-21; this is the first build published with it.

### Security

- `cross-spawn` is held at `^7.1.0` by an `overrides` entry (7.1.2 in the
  lockfile). 7.0.6, which `@modelcontextprotocol/sdk` pulled in, carried
  GHSA-ghv9-86vm-4v8m (critical): command injection on Windows when
  spawning batch files.

## 2.5.1 (published 2026-11-27)

Packaging only; the tools are 2.5.0's.

### Changed

- `mcpName` is `ai.cresva/cresva`, the name the official MCP Registry checks
  this package against.
- The `bin` path is `build/index.js`. npm 11 drops a bin path that starts with
  `./` when it publishes, which would leave `npx cresva-mcp-server` with no
  command.

## 2.5.0 (published 2026-11-04)

An AI shopper on any public Shopify store, and the new description.

### Added

- **`run_ai_shopper`** runs Cresva's Store run on any public online store
  (Shopify, WooCommerce, BigCommerce, Salesforce Commerce, Magento or a
  custom-built store, read from its storefront): an AI shopper reads the
  catalogue, picks something from the store's own categories, negotiates
  against an estimated margin floor, offers a bundle, and stops at payment:
  nothing is bought and nothing is charged. It also reads the store's ads and
  asks AI assistants shopping questions in the store's category. No key and no
  account. It never creates a cart, an order or a draft order on the store,
  and it returns a public page with the result.

### Changed

- The package, README and server description read "Cresva: AI agents that run your brand's growth."
- `run_ai_shopper` reports its last step as "Stopped at payment, nothing bought", and its instructions tell the assistant the shopper never buys or pays.

## 2.4.0 (2026-10-16)

Every budget states its currency.

### Changed

- **`propose_budget_change` takes `currency`**, the Google Ads account's
  three-letter code, beside `new_daily_budget`. Cresva refuses a budget stated
  in any other currency, so an amount meant in euros is never proposed to a
  dollar account as dollars. The result still names the account's currency.

- **Update to this version.** Cresva now refuses a budget that does not say
  what currency it is in, and tells an older client to update. Nothing else on
  this server sends an amount.

## 2.3.0 (2026-09-14)

The first tool here that can put something in front of a person.

Every other tool on this server reads. `propose_budget_change` writes one row
into the merchant's approvals queue and stops, which is a different thing from
both a read and a write to an ad account, and the distinction is the whole
design: an assistant can now finish the sentence "your non-brand search is at
2.04x, here is what I would move" instead of leaving the operator to retype it
somewhere else.

### Added

- **`propose_budget_change`.** Proposes a daily budget for one Google campaign.
  It creates an `ActionAudit` with status `proposed` and an expiry, through the
  same writer the Cresva dashboard uses, so a proposal from an assistant and a
  proposal from the product are the same kind of thing and cannot drift apart.

  **It cannot approve and it cannot execute.** There is no approve tool and no
  execute tool on this server, so the most a client holding this can do is put a
  suggestion in a queue. Approving flips the row behind a session in Cresva, and
  executing happens behind that. Propose from anywhere, approve in Cresva.

  It needs the `write:proposals` scope, which is OFF BY DEFAULT and has its own
  line on the consent screen. That default is a statement about the class rather
  than a risk assessment of this member of it: a scope whose name begins with
  `write:` being pre-ticked would teach people to stop reading the ticks.

  A zero budget is refused. "Set the budget to nothing" is pausing a campaign
  wearing a budget change's clothes, and pausing has its own verb, its own audit
  row and its own rollback.


## 2.2.0 (2026-09-09)

Two tools that obviously compose can finally be composed.

Driving 2.1.1 against production found that `compare_campaigns` requires
`entity_ids` with a minimum of two, and the tool a model would naturally call
first to obtain them returned rows carrying a display name and no identifier of
any kind. The ids used in that drive were read out of the database by hand,
which no assistant can do. Both halves are fixed here, and they answer
different questions.

### Added

- **`list_campaigns`.** A brand's campaigns that delivered in a window, each
  with its campaign id, platform, spend, days with delivery and when it last
  ran, ordered by spend. `list_brands` exists because "I do not know the id"
  was already solved one level up, and its own description tells a model to
  call it first. There was no equivalent for campaigns. There is now, and it is
  the same shape.

  Spend is labelled with the currency the ad account reports in, and there is
  deliberately no account level total. Summing spend across accounts reporting
  in different currencies is a number nobody can act on, and this codebase has
  already shipped one.

### Fixed

- **`get_campaign_metrics` rows carry `id` and `name` at every level.** A row
  that cannot name itself cannot be handed to any tool that takes an
  identifier. `id` is null rather than absent where the underlying rollup
  genuinely has none, so a model can tell "this cannot be compared" from "the
  field was not set".

- **An API key now buys the key's own rate limit.** Server side, so it reaches
  2.1.1 clients too, but it is what the drive was measuring. Both the per-key
  bucket at 300 a minute and the anonymous per-address bucket at 10 were
  charged on every authenticated request, so the anonymous one always bound
  first: eleven authenticated calls in a window gave ten answers and a 429,
  while the refusal quoted 300. The address bucket is now charged only on
  requests that carry no key, which is also the first time it has ever bounded
  a caller hammering us with bad credentials.

## 2.1.1 (2026-09-09)

A routing 404 is no longer reported as a missing brand.

### Fixed

- **`callCresva` tells a 404 from Cresva apart from a 404 from the router.**
  Our handlers always answer with `{"error":{"code","message"}}`. A router, a
  CDN or a proxy answers with HTML, or with nothing. A 404 carrying no error
  code did not come from a Cresva handler, so calling it "not found" was a
  claim about the caller's account that nobody had made.

  **This is the 2026-08-11 outage's exact mechanism.** `@cresva/acp-mcp` had
  its base host locked to a domain serving `/v1/*` that answers every other
  path with a routing 404. Six of its seven tools got that 404, the client
  mapped it to the tool's `notFound` sentence, and every call came back as a
  confident, ordinary-looking answer about the user's data. Twenty-nine days,
  nothing noticed.

  Caught again in seconds while driving 2.1.0: `get_profit`, `get_memory` and
  `list_approvals` returned "No brand with that id on this Cresva account" for
  a brand the nine tools beside them had just answered about. The three routes
  were simply not deployed. The message now says the endpoint does not exist,
  that it is a version mismatch rather than missing data, how to upgrade, and
  not to report it to the user as missing data.

  New error code `endpoint_missing`, distinct from `not_found`.

## 2.1.0 (2026-09-09)

Three read-only tools about the account itself, taking the surface to twenty.

Everything in 2.0.0 answers a question about ADS. The questions an assistant is
asked immediately after explaining a ROAS were not reachable: did the brand
actually make money, has this been tried before, and what is waiting on a human.

### Added

- **`get_profit`**: contribution margin, gross profit, ad spend against what
  the shop banked, break-even ROAS and CPA, the fee-loaded target ROAS, the AOV
  lever, and which SKUs lose money at their current price.

  When contribution margin cannot be resolved it returns `available: false` with
  the reason and **no numbers at all**. That is the point of the tool rather
  than a limitation of it: a profit figure computed from a guessed margin is a
  confident wrong answer to the only question being asked. The reply also names
  how the margin was determined, because a margin from real product costs and
  one from a configured percentage deserve different confidence.

  Profit is measured against store revenue, never the ad platform's attributed
  revenue.

- **`get_memory`**: the patterns Cresva has found for a brand, the decisions
  taken and how they turned out, and the recent questions the team asked. Reads
  both memory stores, so what you see is what the agents reason from.

- **`list_approvals`**: what a Cresva agent has proposed and is waiting on a
  human to approve, with the agent that raised it, what it would touch, the
  spend cap it may not cross and when the proposal lapses. Recently decided
  actions come back too.

  **Read only, and there is no companion tool that decides.** Approving happens
  in the Cresva app. The tool description says so, and so does the payload.

### Notes

- All three call the same loaders the corresponding Cresva pages render, so a
  tool and a screen cannot describe one brand differently. No new queries.
- All three are `readOnlyHint: true`. `negotiate_price` remains the only tool
  here that is not a read.
- `get_memory` refuses with a `forbidden` envelope when the API key's creating
  user no longer exists, which is possible because that link is set null on user
  deletion. The message says to mint a new key rather than implying a permission
  problem.

## 2.0.0 (2026-09-09)

**Breaking: this package replaces `@cresva/acp-mcp`, which is now deprecated.**

Cresva shipped two MCP servers for five months. `/ai` sold ten ad analytics
tools, `/claude` sold seven storefront tools, and `/chatgpt` said both were the
same thing. None of those three statements agreed with the other two, and the
storefront package spent twenty-nine days returning a routing 404 on six of its
seven tools because the guard that would have caught it existed for this package
and had no counterpart over there. 2.0.0 is one connector: seventeen tools, one
manifest, one guard, one npm page.

### If you are on `@cresva/acp-mcp`

Point your config at `cresva-mcp-server` instead. Every tool name is unchanged.
If you ever ran `npm install -g @cresva/acp-mcp`, remove it: a global install
puts the binary on PATH, where `npx` prefers it over the registry.

### The seventeen tools

Nine read your own connected ad accounts and need `CRESVA_API_KEY`:

- `list_brands`, `get_campaign_metrics`, `compare_campaigns`, `detect_anomalies`,
  `get_pacing_status`, `forecast_performance`, `get_benchmarks`,
  `get_budget_recommendation`, `ask_cresva`

Eight need no key and work against any public storefront, including brands you
do not own:

- `discover_storefront`, `search_products`, `list_products`, `get_product`,
  `compare_products`, `get_trust_score`, `negotiate_price`, `scan_store`

### Added

- **The seven storefront tools**, merged from `@cresva/acp-mcp` with their names
  unchanged.
- **MCP annotations on every tool.** Sixteen declare `readOnlyHint`.
  `negotiate_price` declares `readOnlyHint: false`, `destructiveHint: true` and
  `openWorldHint: true`, because it opens a real negotiation and the reply can
  be an accepted order with an order reference.
- **One error envelope**, `{"error":{"code","message"}}`, on every failure path.

### Changed

- **Every tool description rewritten for the person asking**, not for a
  developer. Each says when to call it, what it returns, what it costs, and
  where the data comes from. Specifically: `forecast_performance` now says it
  returns a stored forecast or states plainly that none exists, rather than
  claiming to generate one; `get_benchmarks` points at the `benchmark_source`
  field in its own response instead of implying a single authority;
  `get_budget_recommendation` says it is the slowest call here and should not be
  run speculatively; `ask_cresva` says it is the fallback and names the tools to
  prefer over it. Internal agent names are gone from every model-facing string.
- **`scan_store` is one tool with one argument shape** (`url`, `page_kind`,
  `fresh`). The `@cresva/acp-mcp` variant, which took only a URL, is gone.
- **The version is read from `package.json`** rather than a hand-typed constant.
  That constant was wrong in two published builds: 1.0.2 advertised 1.0.0, and
  `@cresva/acp-mcp@0.1.1` advertised 0.1.0.

### Fixed

- **`negotiate_price` sends an offer the protocol accepts.** Carried over from
  `@cresva/acp-mcp@0.2.2`. It previously sent
  `offer: { product_id, offered_price, quantity }`; ACP negotiation requires
  `offer.products[]` with `original_unit_price` on each line, plus
  `total_proposed` and `currency`. Every call was answered with an HTTP 200
  saying `status: "rejected"`, which a model reported to the user as the brand
  declining. The brand had never been shown an offer. The tool now reads the
  product's list price and currency itself and builds a valid offer.
- **A malformed negotiation is no longer reported as a brand decision.** The
  engine uses `reason: "policy"` only for request validation failures, so those
  now surface as `invalid_request` with a message saying the brand never saw an
  offer. Genuine outcomes such as `below_margin` pass through untouched.
- **The upstream response body is never forwarded to the model.** It used to
  ride along in errors, putting internal text and hints into assistant
  transcripts and giving the model two stories to paraphrase.

### Kept

The credential host allowlist (an unset base must be an https `cresva.ai`
origin or the server refuses to start), the `prepublishOnly` build and parity
gates, and the parity guard, which now also models the middleware host rule that
the `@cresva/acp-mcp` outage went through undetected.

## 1.2.0 (2026-08-11)

- Default API base corrected to `https://cresva.ai/api`. 1.0.2 shipped pointing
  at `app.cresva.com`, a parked domain listed for sale, and sent the user's
  bearer key there on every call. If you used 1.0.2 with a real key, rotate it.
- Added the credential host allowlist and the startup refusal.
- Added `scan_store`.

## 1.0.2 (2026-03-08)

- Withdrawn in effect. See 1.2.0.

## 1.0.0 (2026-03-08)

- Initial release.
