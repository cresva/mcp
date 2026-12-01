// cresva-mcp-server/src/tools.ts
//
// THE TOOL MANIFEST. A separate module so the README generator and the parity
// check can import it WITHOUT importing index.ts, which connects a stdio
// transport as a side effect of being loaded. A build check that boots the
// thing it is checking is not a check.
//
// THE README IS GENERATED FROM THIS, and both parity checks read it. Nothing
// about the tool surface is hand-typed anywhere else.
//
// The reason is a specific failure this project already had once, on a
// different surface: cresva.ai/ai described an MCP integration that had drifted
// away from the code behind it, and nothing could tell, because the page was
// prose and the code was code. A README listing tools by hand is the same
// mechanism waiting to happen on npm, where the page is the first thing a user
// reads and the last thing anyone updates.
//
// So: add a tool here, run `npm run readme`, and the npm page cannot describe a
// server that does not exist. `npm run check:parity` then refuses to publish a
// BUILD whose registered tools do not match this list, which is the other half
// of the same guarantee.
//
// ── 2.0.0: ONE CONNECTOR ────────────────────────────────────────────────────
//
// Cresva shipped two MCP servers for five months and it cost us. `/ai` sold ten
// ad-analytics tools, `/claude` sold seven storefront tools, `/chatgpt` said
// both were "the same intelligence layer", and none of those three statements
// agreed with the other two. Worse, the storefront package spent twenty-nine
// days returning a routing 404 on six of its seven tools while nothing watched
// it, because the guard that would have caught it existed for THIS package and
// had no counterpart over there.
//
// 2.0.0 merges @cresva/acp-mcp into this package and retires it. Seventeen
// tools, one manifest, one guard, one npm page. The rename is breaking, which
// is what the major version is for.
//
// ── 2.1.0: THE ACCOUNT ITSELF ───────────────────────────────────────────────
//
// Three read-only tools, taking the surface to twenty. Every tool up to here
// answered a question about ADS. An assistant that has just explained a ROAS is
// then asked whether the brand made money, whether this has been tried before,
// and what is waiting on a human, and could reach none of it.
//
// They add no queries. Each one calls the loader its own app page already
// renders (lib/data/profit-report.ts, lib/data/memory.ts, and the shared
// predicate in lib/data/approvals-queue.ts), which is what stops a tool and a
// screen from telling a merchant two different things.
//
// ── WHAT EACH FIELD IS FOR ──────────────────────────────────────────────────
//
// `endpoint` is the path a tool calls, relative to the API base
// (https://cresva.ai/api) unless `root` is set, in which case it is relative to
// the site origin. `{brandId}` and `{productId}` are filled at call time.
//
// `route` is the file in this repository that answers it, written the way Next
// spells it, dynamic segments included. It is hand-written and that is
// deliberate: check-parity stats the file, so a wrong path fails loudly instead
// of being derived into looking right.
//
// `description` is what the MODEL reads. It lives here rather than in index.ts
// so there is exactly one copy, and index.ts registers from it.
//
// `annotations` are the MCP tool annotations. Every read declares
// readOnlyHint. negotiate_price is the only tool that is not a read, and it
// says so in all three fields a client checks.
//
// PUNCTUATION. No em dashes anywhere in this file, and in particular none in a
// `description` or a `summary`: those are strings a person reads in a client.

export interface ToolAnnotationSet {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolSpec {
  name: string;
  /** A readable title a client shows instead of the snake_case name. */
  title: string;
  endpoint: string;
  method: "GET" | "POST";
  /** Endpoint is relative to the site origin rather than the /api base. */
  root?: true;
  /** Sends no API key, ever, even when one is configured. */
  anonymous?: boolean;
  /** The route file under app/ that answers this endpoint. */
  route: string;
  /** One line, used verbatim as the README table's description column. */
  summary: string;
  /** What the model reads when it decides whether to call this. */
  description: string;
  annotations: ToolAnnotationSet;
}

/**
 * Every tool here is a read except where the annotations say otherwise.
 *
 * ALL FOUR HINTS ARE SET EXPLICITLY (owner, 2026-10-10, directory work gap 3).
 * The MCP defaults are destructiveHint true and openWorldHint true, so a hint
 * left out claims the opposite of what these tools do. READ is a read of the
 * account's own data (a closed world). CATALOGUE_READ reads one brand's
 * catalogue as Cresva holds it, a bounded set, so it is closed-world too
 * (owner, 2026-10-18: OpenAI's reference says openWorldHint is false for
 * "bounded private accounts or catalogs, even when externally hosted").
 * scan_store, which reads any public URL, sets openWorldHint true itself.
 */
const READ: ToolAnnotationSet = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const CATALOGUE_READ: ToolAnnotationSet = { ...READ };

export const TOOL_MANIFEST: ToolSpec[] = [
  // ══ AD PERFORMANCE. Reads the brand's connected ad accounts. Key required. ══
  {
    name: "list_brands",
    title: "List brands",
    endpoint: "/mcp/brands",
    method: "POST",
    route: "app/api/mcp/brands/route.ts",
    summary: "Every brand on the account with connected platforms, status and last sync.",
    description:
      "List the brands on this Cresva account, each with the ad platforms it has connected, its status, and when it last synced. " +
      "Call this FIRST whenever you do not already know which brand id to use, because every other ad performance tool needs one. " +
      "Takes no arguments and is one of the cheapest calls here. " +
      "Returns what Cresva has on the account, so a brand that was never set up will not appear. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "list_campaigns",
    title: "List campaigns",
    endpoint: "/mcp/campaigns",
    method: "POST",
    route: "app/api/mcp/campaigns/route.ts",
    summary: "Every campaign that delivered in a window, with its id, platform and spend.",
    description:
      "List a brand's campaigns that actually delivered in a window, each with its campaign id, the platform it ran on, what it spent and when it last delivered. " +
      "Call this whenever you need a campaign id and do not have one, which is every time before compare_campaigns, and to find out what a brand is currently running. " +
      "Ordered by spend, so the campaigns that matter come first. " +
      "Returns only campaigns with delivery in the range, so a campaign that has been off all month will not appear: widen date_range to see it. " +
      "Spend is labelled with the currency the ad account reports in, and there is deliberately no account total, because summing across accounts reporting in different currencies produces a number nobody can act on. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "get_campaign_metrics",
    title: "Get campaign metrics",
    endpoint: "/mcp/metrics",
    method: "POST",
    route: "app/api/mcp/metrics/route.ts",
    summary: "Spend, ROAS, CPA, CTR and more, by account, campaign, adset or ad.",
    description:
      "Read what a brand's ads actually did: spend, revenue, ROAS, CPA, CPC, CPM, CTR, CVR, impressions, clicks, conversions and purchases. " +
      "Works at account, campaign, ad set or ad level, over exact start_date and end_date or a named date range, with optional breakdowns by age, gender, country, platform, placement or device. " +
      "Narrow it to campaigns, ad sets or ads by id or exact name; rank with sort_by, sort_order and limit; read a series with grain hour, day, week or month, each bucket with its coverage; and set one period against another with compare_to (previous_period, same_period_last_year or custom dates), which returns both periods, each metric's change and each campaign's contribution to it. " +
      "Call this for any question about how a brand, a campaign or an ad performed, ranked, moved over time or changed between periods. " +
      "Returns rows plus totals, and attribution_windows: the window each platform counted its revenue and ROAS over (a total across platforms mixes them). " +
      "The numbers come from the ad data Cresva has already synced from Meta, Google, TikTok and Microsoft, so they reflect the last completed sync rather than what the platform's own dashboard is showing this minute. " +
      "A brand whose ad accounts are not connected gets an explicit empty answer rather than a screen of zeroes. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "compare_campaigns",
    title: "Compare campaigns",
    endpoint: "/mcp/compare",
    method: "POST",
    route: "app/api/mcp/compare/route.ts",
    summary: "Campaigns, adsets or ads side by side for A/B calls and budget decisions.",
    description:
      "Put two to ten campaigns, ad sets or ads side by side on the metrics you name, over one shared date range so the numbers are actually comparable. " +
      "Call this when someone is choosing between them: picking an A/B winner, deciding what to scale, deciding what to switch off. " +
      "Returns one row per entity. " +
      "Reads the same synced ad data as get_campaign_metrics, so the same freshness caveat applies. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "detect_anomalies",
    title: "Detect anomalies",
    endpoint: "/mcp/anomalies",
    method: "POST",
    route: "app/api/mcp/anomalies/route.ts",
    summary: "CPA spikes, ROAS drops and spend surges, with severity and the baseline they broke from.",
    description:
      "Find what changed unexpectedly in a brand's ad performance: CPA spikes, ROAS drops, spend surges, conversion dips. " +
      "Call this when someone asks what went wrong, or before a client check-in when you want to walk in already knowing. " +
      "Returns each anomaly with a severity, its z-score and the baseline it was scored against (the brand's own recent days, not an industry rule of thumb), the platform, and the campaign when the detector recorded one; otherwise the scope is the whole brand. " +
      "Only changes of at least 2.5 standard deviations are returned. It does not state a cause. " +
      "Computed from the synced ad data, so a brand with only a few days of history will surface little. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "get_pacing_status",
    title: "Get budget pacing",
    endpoint: "/mcp/pacing",
    method: "POST",
    route: "app/api/mcp/pacing/route.ts",
    summary: "Whether spend is on pace against monthly targets, with end-of-month projections.",
    description:
      "Answer whether a brand is on track to spend its monthly budget, and what it will land on if nothing changes. " +
      "Call this for a mid-month check, or when someone asks whether they are going to overspend. " +
      "Returns spend so far against expected spend to date, a projected end-of-month figure, and a flag where an account or campaign is pacing over or under against its cap or KPI target. " +
      "The targets are the ones configured in Cresva, so a brand with no budget set will get pacing without a target to judge it against. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "forecast_performance",
    title: "Read stored forecast",
    endpoint: "/mcp/forecast",
    method: "POST",
    route: "app/api/mcp/forecast/route.ts",
    summary: "The stored forecast of net sales, ad spend or orders with its range, or an explicit statement that none exists.",
    description:
      "Read the forecast Cresva has already computed for net sales (the store's own orders, not ad-platform revenue), ad spend or store orders, for the whole brand. Other metrics and levels answer 'not forecast'. " +
      "Call this when someone asks where a number is heading. " +
      "IT RETURNS A STORED FORECAST, OR SAYS PLAINLY THAT NONE EXISTS. It does not generate one on demand, so a brand that has not been through Cresva's forecasting job gets an explicit 'no forecast available' rather than a number. " +
      "Do not describe the result as a live prediction or as something computed for this question; it is a lookup of work done earlier. " +
      "When a forecast does exist it comes with its range (low to high), the range's coverage level, the date it is for and its currency, and the range is the part worth quoting. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "get_benchmarks",
    title: "Compare against benchmarks",
    endpoint: "/mcp/benchmarks",
    method: "POST",
    route: "app/api/mcp/benchmarks/route.ts",
    summary: "Industry benchmark CTR, CVR, CPC and ROAS to compare a brand against.",
    description:
      "Compare a brand's CTR, CVR, CPC, CPM, ROAS or CPA against an industry benchmark. " +
      "Call this when someone asks whether a number is good, rather than just what it is. " +
      "WHERE THE BENCHMARK COMES FROM MATTERS AND THE RESPONSE TELLS YOU: every answer carries a benchmark_source field naming the provenance of the row it used, and that provenance is not the same for every industry and day. " +
      "Read that field and say where the comparison came from; when it is null there is no benchmark row for that industry and day and you should say so rather than implying the brand is average. " +
      "Treat the result as a directional comparison, not an audited market figure. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "get_budget_recommendation",
    title: "Recommend budget shifts",
    endpoint: "/mcp/budget-recommendation",
    method: "POST",
    route: "app/api/mcp/budget-recommendation/route.ts",
    summary: "A suggested daily budget split across channels, from measured response curves. The slowest tool here.",
    description:
      "Suggest how a brand's daily ad budget should be split across its channels: today's total, or a total_budget you give as a daily figure in the brand's reporting currency. " +
      "It is the Scenarios page's best split: measured response curves, within the brand's Limits caps, never past break-even, maximising contribution after ad spend when Profit states a margin and net sales otherwise. Constraints you pass are reported back as not applied. " +
      "THIS IS THE SLOWEST TOOL IN THIS SERVER. It reads performance history and forecasts and runs an allocation pass, so it takes noticeably longer than every other call here. Do not call it speculatively or to fill out an answer; call it when someone has actually asked what to change. " +
      "Returns each channel's current and suggested daily amount, or says plainly that a spending channel has no measured curve yet. " +
      "IT RECOMMENDS ONLY. Nothing is applied to any ad account by this tool or by this server, and no budget changes as a result of calling it. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "ask_cresva",
    title: "Ask Cresva a question",
    endpoint: "/mcp/ask",
    method: "POST",
    route: "app/api/mcp/ask/route.ts",
    summary: "The fallback: a marketing question in plain language when no specific tool fits.",
    description:
      "Ask a marketing performance question about a brand in plain language. " +
      "THIS IS THE FALLBACK. Use a specific tool whenever one fits: get_campaign_metrics for performance, detect_anomalies for what changed, get_pacing_status for budget pacing, compare_campaigns for a head to head. Reach for this one only when the question does not fit any of them, or spans several. " +
      "It answers these kinds of question: an overview, one metric, a ratio such as ROAS, a breakdown by platform or another dimension, a top or bottom ranking, two named platforms against each other, two campaigns by their ids or by their whole names, one period against another, why a metric changed, and a metric over time. Pass campaign_ids to compare two campaigns. " +
      "Any other kind (advice, a question that is not about marketing, a metric, shape or time period it does not read) comes back as answer_kind not_supported with what it does answer, and no data is read: say so rather than guessing a figure. " +
      "It reads these time periods: today, yesterday, the last N days, weeks or months, this week (week to date), last week, this month (month to date, MTD), last month, this quarter (quarter to date), last quarter, a quarter such as Q3 or Q3 2026, this year (year to date, YTD), last year, a month such as September, in September 2026 or since March, the week before last, the month before last, the quarter before last, or the year before last; by hour, day, week or month (for example \"by week\" or \"monthly\"). Any other time period is not supported. " +
      "Returns the rows it found alongside the question type and the interpretation it made of the question, so you can tell the user how it was read and be corrected. Quote that interpretation back; a confident table with an invisible reading behind it is how a wrong answer survives. " +
      "Reads the same synced ad data as the other tools here. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },

  {
    name: "propose_budget_change",
    title: "Propose a budget change",
    endpoint: "/mcp/propose-budget",
    method: "POST",
    route: "app/api/mcp/propose-budget/route.ts",
    summary: "Puts a budget change into the merchant's approvals queue for a person to decide. It cannot approve or run one.",
    description:
      "Propose a daily budget for one Google campaign, stated with the Google Ads account's currency (its three-letter code); a budget in any other currency is refused. THIS DOES NOT CHANGE THE AD ACCOUNT and cannot be made to: it writes one row into the merchant's approvals queue with status 'proposed' and an expiry, through the same writer the Cresva dashboard uses. " +
      "APPROVING AND RUNNING BOTH HAPPEN IN CRESVA, behind a person and a session. There is no approve tool and no execute tool on this server, so the most this can do is put a suggestion in front of somebody. Propose from anywhere, approve in Cresva. " +
      "A campaign id that is not this brand's is refused as campaign_not_found (list_campaigns has the ids), a campaign on another platform as not_a_google_campaign, a budget in another currency as currency_mismatch, the current budget again as no_change, one below 1 or with fractions of a cent as budget_below_minimum or budget_precision, and an implausibly large budget as budget_above_limit or, past three times the current one, budget_jump_too_large; nothing is proposed in each case. With dry_run set it says the change it would propose from and to, or that it is already queued. " +
      "Say so when you use it. A user who hears 'I have changed your budget' and finds an unapproved row in a queue has been told something false, and the opposite error, silently queuing something they did not ask for, is worse. Tell them what you are proposing and what it will cost before you call this. " +
      "Needs a Cresva API key AND the write:proposals scope, which is off by default and has to be granted explicitly on the consent screen.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },

  // ══ THE ACCOUNT ITSELF. What Cresva knows, decided and is waiting on. ══
  //
  // Added in 2.1.0. Everything above answers "how did the ads do". These three
  // answer questions an assistant is asked immediately afterwards and could not
  // reach: did the brand make money, what has Cresva learned about it, and what
  // is sitting waiting for a human. All three read the SAME loaders the app's
  // own pages render, so a tool and a screen cannot disagree.
  {
    name: "get_profit",
    title: "Get profit and margin",
    endpoint: "/mcp/profit",
    method: "POST",
    route: "app/api/mcp/profit/route.ts",
    summary: "Did the brand make money: contribution margin, break-even ROAS and losing SKUs.",
    description:
      "Read whether a brand actually made money, not just revenue: contribution margin, gross profit, ad spend against what the shop banked, break-even ROAS and CPA, the fee-loaded target ROAS, and which SKUs lose money at their current price. " +
      "Call this whenever someone asks about profit, margin, break-even, or whether a ROAS figure is good, because a ROAS is only good or bad against a break-even and this is the tool that knows the break-even. " +
      "Profit here is measured against NET SALES, which is what the shop banked, never the ad platform's attributed revenue. Say so when you quote it. " +
      "When contribution margin cannot be resolved this returns available: false with the reason, and NO numbers at all. That is deliberate: do not fill the gap with an assumed margin, tell the user which input is missing. " +
      "The reply names how the margin was determined, and that is worth repeating to the user, because a margin from real product costs and one from a configured percentage deserve different confidence. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "get_memory",
    title: "Read brand memory",
    endpoint: "/mcp/memory",
    method: "POST",
    route: "app/api/mcp/memory/route.ts",
    summary: "What Cresva has learned about a brand: patterns, past decisions and their outcomes.",
    description:
      "Read what Cresva has learned about a brand over time: recurring patterns it has spotted, decisions that were taken and how they turned out, and recent questions the team asked. " +
      "Call this before recommending anything, so you can say whether a brand has tried this before and what happened. Repeating an idea that failed here in March is the fastest way to lose a marketer's trust. " +
      "This is learned context, not a live metric read. For numbers use get_campaign_metrics. " +
      "Amounts in these strings are already formatted in the brand's own currency, so quote them as they are rather than converting or re-prefixing them. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },
  {
    name: "list_approvals",
    title: "List approvals",
    endpoint: "/mcp/approvals",
    method: "POST",
    route: "app/api/mcp/approvals/route.ts",
    summary: "What is waiting on a human decision, and what was recently decided.",
    description:
      "List the actions a Cresva agent has proposed and is waiting on a human to approve, each with the agent that raised it, what it would touch, the spend cap it may not cross, and when the proposal lapses. Recently decided actions come back too, with their outcome. " +
      "Call this when someone asks what is waiting on them, what the agents want to do, or why a recommendation has not happened yet. " +
      "READ ONLY. You cannot approve, reject or expedite anything from here, and there is no tool that can: a person decides in the Cresva app. Say that plainly rather than offering to do it. " +
      "Each status is one of pending, done, not_confirmed (sent, but the platform did not confirm it took effect), not_sent (approved and recorded, nothing sent to the platform), no_change, undone, rejected, expired or not_run, the words the Cresva approvals page uses. " +
      "A null spend cap means none was recorded on that proposal, not that the action is uncapped. Do not describe it as unlimited. " +
      "The limit applies to each list on its own: up to that many waiting and up to that many recent. " +
      "Needs a Cresva API key.",
    annotations: READ,
  },

  // ══ STOREFRONT. How AI shoppers see a brand's catalogue. No key required. ══
  {
    name: "discover_storefront",
    title: "Discover a storefront",
    endpoint: "/.well-known/acp.json",
    method: "GET",
    root: true,
    anonymous: true,
    route: "app/(public)/.well-known/acp.json/route.ts",
    summary: "What a brand's agent-readable storefront publishes, and what it supports.",
    description:
      "Check what a brand publishes for AI shopping agents: whether there is an agent-readable storefront at all, and what it supports (search, recommend, compare, negotiate, buy), which currencies and languages, and its rate limits. " +
      "Call this FIRST when working with a storefront, because it tells you which of the other storefront tools will work for that brand. " +
      "Returns the brand's published capability manifest, which is what the brand declares about itself rather than anything Cresva measured. " +
      "No API key and no Cresva account needed.",
    annotations: CATALOGUE_READ,
  },
  {
    name: "search_products",
    title: "Search products",
    endpoint: "/storefront/{brandId}/search",
    method: "GET",
    anonymous: true,
    route: "app/api/storefront/[brandId]/search/route.ts",
    summary: "Search a storefront's catalogue the way a shopper would ask.",
    description:
      "Search a brand's catalogue using the words a shopper would actually use, with an optional category filter and price cap. " +
      "Call this when someone describes what they are looking for rather than naming a product. " +
      "Returns ranked product cards with price, currency and availability; a product holding the whole phrase ranks above one matching only some of its words. A price cap needs a catalogue priced in one currency. " +
      "Matching is done by the storefront, not by you: words match whole, singular or plural, so tea does not match teapot. A query that returns nothing may mean the catalogue words it differently rather than that the product is absent, so try list_products before telling someone a brand does not sell something. " +
      "No API key needed.",
    annotations: CATALOGUE_READ,
  },
  {
    name: "list_products",
    title: "List products",
    endpoint: "/storefront/{brandId}/products",
    method: "GET",
    anonymous: true,
    route: "app/api/storefront/[brandId]/products/route.ts",
    summary: "Page through a storefront's catalogue with the offer fields agents read.",
    description:
      "Page through a brand's catalogue in order, rather than searching it. " +
      "Call this when someone wants to browse, when you need to know how big a catalogue is, or when a search came back empty and you want to check whether the catalogue is empty or just worded differently. " +
      "Returns product cards with price, currency and availability, plus a total count. " +
      "No API key needed.",
    annotations: CATALOGUE_READ,
  },
  {
    name: "get_product",
    title: "Get a product",
    endpoint: "/storefront/{brandId}/products/{productId}",
    method: "GET",
    anonymous: true,
    route: "app/api/storefront/[brandId]/products/[productId]/route.ts",
    summary: "One product in full, including price, currency and availability.",
    description:
      "Read one product in full: price, currency, availability, description, attributes such as colour, size and material, images, and any review summary the storefront publishes. " +
      "Call this after a search or a listing when you need more than a card, and always before quoting a price to someone as fact. " +
      "Returns the fields a purchase decision actually needs. " +
      "No API key needed.",
    annotations: CATALOGUE_READ,
  },
  {
    name: "compare_products",
    title: "Compare products",
    endpoint: "/storefront/{brandId}/compare",
    method: "GET",
    anonymous: true,
    route: "app/api/storefront/[brandId]/compare/route.ts",
    summary: "Two to five products from one brand, side by side on the fields agents read.",
    description:
      "Put two to five products from the same brand side by side on the fields an agent reads: price, availability, attributes, and what differentiates them. " +
      "Call this when someone is choosing between specific products they have already found. " +
      "All the products must belong to the same brand; this does not compare across brands. " +
      "No API key needed.",
    annotations: CATALOGUE_READ,
  },
  {
    name: "get_trust_score",
    title: "Get trust score",
    endpoint: "/storefront/{brandId}/trust",
    method: "GET",
    anonymous: true,
    route: "app/api/storefront/[brandId]/trust/route.ts",
    summary: "The trust signals a storefront publishes about itself, and its tier.",
    description:
      "Read the trust signals a storefront publishes about itself: a composite score out of 100, a tier, the components behind it such as fulfilment reliability and pricing transparency, and any certification. " +
      "Call this when weighing whether to recommend a brand, alongside price and availability rather than instead of them. " +
      "The tier is 'unrated', with a tier_reason, when too little is measured, when the score is provisional, or when the storefront's orders were seeded rather than real; unrated means not yet measured, never badly rated. Say it that way. " +
      "A component that is unmeasured or not applicable is null, measured_components says which are measured, and a seeded storefront publishes no stored score (unweighted_score is null). " +
      "No API key needed.",
    annotations: CATALOGUE_READ,
  },
  {
    name: "negotiate_price",
    title: "Negotiate a price",
    endpoint: "/storefront/{brandId}/negotiate",
    method: "POST",
    anonymous: true,
    route: "app/api/storefront/[brandId]/negotiate/route.ts",
    summary: "Opens a live negotiation with the brand. Can return an accepted order. Confirm the price with the user first.",
    description:
      "Open a live price negotiation with a brand for one of its products. " +
      "THIS IS NOT A READ. It creates a real negotiation session against the brand's own pricing rules, and the reply can be an ACCEPTED OFFER WITH AN ORDER REFERENCE and a hold on the price. Other replies are a counter-offer at a different price, a rejection, or an alternative such as a bundle. " +
      "CONFIRM THE EXACT NUMBER WITH THE USER BEFORE YOU CALL THIS. Do not pick an offer price yourself, do not round one you were given, and do not call it to find out what would happen. Every call is a fresh negotiation and the brand's rules decide the outcome, not you. " +
      "Call it only when the user has said what they want to offer and has understood that it may be accepted on the spot. " +
      "The tool reads the product's list price and currency itself, so you supply only the offer. " +
      "No API key needed, which means anyone can open a negotiation: treat that as a reason for more care, not less.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "scan_store",
    title: "Scan a store for AI shopping agents",
    endpoint: "/public/mcp/scan-store",
    method: "POST",
    anonymous: true,
    route: "app/api/public/mcp/scan-store/route.ts",
    summary: "Whether an AI agent can find, understand and buy from any public store URL. No key, no account.",
    description:
      "Point this at any public store URL and it reports whether AI shopping agents can find it, understand what it sells, and buy from it. " +
      "Returns a three-axis verdict with the individual checks behind each one, quoted evidence from the page, what the store's robots.txt declares per crawler, and specific fixes. " +
      "NO BRAND ID AND NO API KEY. It works on any public store, including one the user does not own, so it answers both 'is my store ready for AI shopping agents' and 'how does this competitor compare'. " +
      "Takes a few seconds and makes no model calls, so it is cheap to run. " +
      "This is the tool to reach for when someone names a store by its web address rather than by a Cresva brand. " +
      "Returns storePage, the store's one public page on cresva.ai when it has one (its Store run, else its AI Shopper Index entry), the same page run_ai_shopper hands off to. " +
      "OPTIONALLY, pass tryToBuy: true and it also WALKS the store's checkout the way a shopping assistant would: it finds the machine-readable route, reads the offer for that product, adds one to a cart, and asks what shipping costs to an address in the store's own market. It stops before payment, never completes a checkout and never sends card details. " +
      "Use tryToBuy only when someone asks whether an agent can actually BUY, and only on a product URL, because it puts one item in a real cart on somebody's shop. Without it this tool only reads what the store publishes.",
    // readOnlyHint stays TRUE for the default call and is the honest value for
    // it: a scan reads published documents and changes nothing. A tryToBuy
    // call is not read-only, which is exactly why it is opt in, default off,
    // and described in the sentence above as putting an item in a real cart.
    // The annotation describes the tool's ordinary behaviour and the
    // description carries the exception, because an assistant reads both.
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    // ONE RUN, EVERY DOOR (owner, 2026-10-24): the same run and the same
    // public URL as the homepage, the store page and the Chrome extension.
    // Its public name is "Store run"; the tool NAME stays run_ai_shopper,
    // an API name in a published package.
    name: "run_ai_shopper",
    title: "Store run: an AI shopper on any store",
    endpoint: "/public/shopper-run",
    method: "POST",
    anonymous: true,
    route: "app/api/public/shopper-run/route.ts",
    summary: "Run the Store run on any public online store: an AI shopper shops it up to payment and stops there, so nothing is bought, the store's ads and AI assistants are read, and you get a public page to share. No API key.",
    description:
      "Runs Cresva's Store run on any public online store and returns a public page with the result. The store's platform is read from its storefront: Shopify, WooCommerce, BigCommerce, Salesforce Commerce, Magento or a custom-built store. An AI shopper reads the catalogue (on Shopify its product list, elsewhere the store's public store API or its product pages), picks something to buy from the store's own categories, negotiates against an estimated margin floor, offers a bundle and prices the cart against the live product, then stops at payment: nothing is added to a cart, checked out, ordered or charged. Alongside it the run reads the store's live ads in the Meta Ad Library and asks an AI assistant (ChatGPT, or Gemini when ChatGPT cannot answer) ten generic shopping questions in the store's category. When the storefront blocks automated visitors, times out or does not resolve, the shopper's steps are skipped with the reason and the ads and the assistants still run on the brand's name. NO BRAND ID AND NO API KEY. It never creates a cart, an order or a draft order on the store. It answers once the payment step and the ads are done, usually under a minute after the call; the assistants check may land after the answer (assistantsPending is true until it lands) and then fills the public page. The assistants act always ends in a state: assistants.state is asking, answered or not_asked, and not_asked carries the reason (the check could not start or did not answer in time). The negotiation is against the list price under Cresva's rules and no offer reaches the store unless its agent storefront publishes negotiate; negotiationLine says so in one sentence whenever that applies. sentence is the run's top finding in one sentence, never empty. storePage is the store's one public page, the same one scan_store returns. Returns the same public cresva.ai/store/<domain> link the homepage and the Chrome extension return, plus each step with the time it finished.",
    // Not read-only: it publishes (or rewrites) the store's public page on
    // cresva.ai. It never writes to the store itself.
    // destructiveHint TRUE (surfaces launch audit, 2026-11-21): OpenAI's plugin
    // guidelines allow false "only for additive writes", and a run replaces
    // the store's earlier public page on cresva.ai. It never writes to the
    // store; both assistants confirm before running it either way.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
];

// ═══════════════════════════════════════════════════════════════════════════
// THE WIRE MAP: TOOL ARGUMENT NAME -> WHERE IT GOES ON THE REQUEST
// ═══════════════════════════════════════════════════════════════════════════
//
// ── WHAT WENT WRONG WITHOUT IT (measured against production, 2026-09-11) ────
//
// This project ships the same 21 tools over TWO transports. The stdio package
// (index.ts, below) hand-wrote the argument-to-parameter mapping per tool, and
// got it right. The remote HTTP transport (app/mcp/route.ts) did not have a
// mapping at all: it iterated the tool's arguments straight into
// url.searchParams. So three of the eight public storefront tools were broken
// on the remote transport for as long as it has existed:
//
//   discover_storefront  sent ?brand_id= where the route reads ?brand=
//   search_products      sent ?query=    where the route reads ?q=
//   compare_products     sent ?product_ids= where the route reads ?ids=
//
// search_products and compare_products answered 400 with the route's own
// complaint. discover_storefront is the expensive one: the apex answers a
// PLATFORM document rather than refusing, so a brand_id that never arrived
// produced a 200 carrying no catalogue, no capabilities and no brand. An
// assistant reads that as "this brand publishes nothing", about a brand whose
// storefront is live. tool-endpoints.ts already warns about exactly this
// outcome in prose, one file away from the code that caused it.
//
// ── WHY A MAP RATHER THAN FIXING THE THREE ─────────────────────────────────
//
// Fixing three renames leaves the next tool free to drift the same way, and
// the drift is silent in the direction that matters: a wrong parameter name is
// not a type error, not a lint error, and on the apex not even an HTTP error.
//
// So the mapping becomes DATA, in the one module both transports already
// import, and it is TOTAL: every argument of every tool has an entry, asserted
// at module load below. A new tool with an unmapped argument fails loudly at
// import rather than quietly at request time. There is deliberately no
// "pass it through unchanged" default, because passing through unchanged is
// precisely the behaviour that shipped the bug.
//
// ── WHY IT LIVES HERE ──────────────────────────────────────────────────────
//
// tools.ts has NO IMPORTS, by design, and is the only module both sides can
// reach: the package publishes standalone to npm and cannot import from the
// app, while the app imports this file as @/cresva-mcp-server/src/tools. So
// this is the one place a fact can be stated once and read by both. The same
// reasoning is already recorded at the top of lib/mcp/tool-registry.ts as the
// honest limit of "one tool list"; this closes it for the wire format.
//
// PUNCTUATION. No em dashes in this file.

/** Where one tool argument travels on the outgoing HTTP request. */
export type WireTarget =
  /** Fills a {placeholder} in the endpoint template. Never also sent as data. */
  | { in: "path"; name: string }
  /**
   * A query string parameter. `join` serialises an array argument.
   *
   * `required` is what the ROUTE demands, not what the tool schema happens to
   * mark. It is here so the published OpenAPI document says so: an operation a
   * generated client cannot call without a parameter has to declare it, and
   * that exact defect (discover_storefront documented with no parameters,
   * against a URL that 404s) is already recorded in openapi-connector.ts.
   */
  | { in: "query"; name: string; join?: ","; required?: true }
  /** A JSON body field on a POST. */
  | { in: "body"; name: string }
  /**
   * Part of a body this table cannot build. wireToolCall throws on these, so a
   * transport has to reach for the tool's own composer rather than forward the
   * argument and hope. Today only negotiate_price uses it.
   */
  | { in: "composed"; name: string };

/**
 * Every tool, every argument, and the parameter the route actually reads.
 *
 * The keys on the right are the SERVER'S names. Where they differ from the
 * tool's argument name, that difference is the whole point of this table, and
 * the three that differ are the three that were broken.
 */
export const TOOL_ARGUMENT_WIRE: Record<string, Record<string, WireTarget>> = {
  // ── Keyed ad performance tools. All POST, all body. ──
  list_brands: {},
  list_campaigns: {
    brand_id: { in: "body", name: "brand_id" },
    date_range: { in: "body", name: "date_range" },
    platform: { in: "body", name: "platform" },
    limit: { in: "body", name: "limit" },
  },
  get_campaign_metrics: {
    brand_id: { in: "body", name: "brand_id" },
    date_range: { in: "body", name: "date_range" },
    start_date: { in: "body", name: "start_date" },
    end_date: { in: "body", name: "end_date" },
    level: { in: "body", name: "level" },
    metrics: { in: "body", name: "metrics" },
    breakdowns: { in: "body", name: "breakdowns" },
    platform: { in: "body", name: "platform" },
    limit: { in: "body", name: "limit" },
    grain: { in: "body", name: "grain" },
    campaign_ids: { in: "body", name: "campaign_ids" },
    campaign_names: { in: "body", name: "campaign_names" },
    adset_ids: { in: "body", name: "adset_ids" },
    ad_ids: { in: "body", name: "ad_ids" },
    sort_by: { in: "body", name: "sort_by" },
    sort_order: { in: "body", name: "sort_order" },
    compare_to: { in: "body", name: "compare_to" },
    compare_start_date: { in: "body", name: "compare_start_date" },
    compare_end_date: { in: "body", name: "compare_end_date" },
  },
  compare_campaigns: {
    brand_id: { in: "body", name: "brand_id" },
    entity_ids: { in: "body", name: "entity_ids" },
    level: { in: "body", name: "level" },
    metrics: { in: "body", name: "metrics" },
    date_range: { in: "body", name: "date_range" },
  },
  detect_anomalies: {
    brand_id: { in: "body", name: "brand_id" },
    date_range: { in: "body", name: "date_range" },
    start_date: { in: "body", name: "start_date" },
    end_date: { in: "body", name: "end_date" },
    metrics: { in: "body", name: "metrics" },
    severity: { in: "body", name: "severity" },
    platform: { in: "body", name: "platform" },
  },
  get_pacing_status: {
    brand_id: { in: "body", name: "brand_id" },
    level: { in: "body", name: "level" },
    include_projections: { in: "body", name: "include_projections" },
    platform: { in: "body", name: "platform" },
  },
  forecast_performance: {
    brand_id: { in: "body", name: "brand_id" },
    metric: { in: "body", name: "metric" },
    horizon_days: { in: "body", name: "horizon_days" },
    level: { in: "body", name: "level" },
    entity_id: { in: "body", name: "entity_id" },
    platform: { in: "body", name: "platform" },
    include_ci: { in: "body", name: "include_ci" },
    include_drivers: { in: "body", name: "include_drivers" },
  },
  get_benchmarks: {
    brand_id: { in: "body", name: "brand_id" },
    industry: { in: "body", name: "industry" },
  },
  get_budget_recommendation: {
    brand_id: { in: "body", name: "brand_id" },
    total_budget: { in: "body", name: "total_budget" },
    // Accepted by the route, which reports them as not applied: the split
    // takes neither (app/api/mcp/budget-recommendation/route.ts).
    constraints: { in: "body", name: "constraints" },
    optimization_goal: { in: "body", name: "optimization_goal" },
  },
  ask_cresva: {
    brand_id: { in: "body", name: "brand_id" },
    question: { in: "body", name: "question" },
    platform: { in: "body", name: "platform" },
    campaign_ids: { in: "body", name: "campaign_ids" },
  },
  propose_budget_change: {
    brand_id: { in: "body", name: "brand_id" },
    campaign_id: { in: "body", name: "campaign_id" },
    new_daily_budget: { in: "body", name: "new_daily_budget" },
    currency: { in: "body", name: "currency" },
    reason: { in: "body", name: "reason" },
    // Check everything, propose nothing (owner, 2026-10-19). Advertised by
    // the hosted connector; this package does not offer it yet.
    dry_run: { in: "body", name: "dry_run" },
  },
  get_profit: {
    brand_id: { in: "body", name: "brand_id" },
    window_days: { in: "body", name: "window_days" },
  },
  get_memory: {
    brand_id: { in: "body", name: "brand_id" },
    limit: { in: "body", name: "limit" },
  },
  list_approvals: {
    brand_id: { in: "body", name: "brand_id" },
    limit: { in: "body", name: "limit" },
  },

  // ── Public storefront tools. The three renames live here. ──
  //
  // discover_storefront: the apex reads ?brand=. Sending brand_id produced a
  // 200 platform document instead of this brand's storefront.
  discover_storefront: {
    brand_id: { in: "query", name: "brand" },
  },
  // search_products: the route reads ?q=. Sending query produced
  // 400 "Query parameter 'q' is required (min 2 chars)".
  search_products: {
    brand_id: { in: "path", name: "brandId" },
    query: { in: "query", name: "q", required: true },
    limit: { in: "query", name: "limit" },
    category: { in: "query", name: "category" },
    price_max: { in: "query", name: "price_max" },
  },
  list_products: {
    brand_id: { in: "path", name: "brandId" },
    page: { in: "query", name: "page" },
    limit: { in: "query", name: "limit" },
  },
  get_product: {
    brand_id: { in: "path", name: "brandId" },
    product_id: { in: "path", name: "productId" },
  },
  // compare_products: the route reads ?ids= as one comma separated string.
  // Sending product_ids produced 400 "Provide 2-5 comma-separated product IDs
  // via 'ids' param".
  compare_products: {
    brand_id: { in: "path", name: "brandId" },
    product_ids: { in: "query", name: "ids", join: "," },
  },
  get_trust_score: {
    brand_id: { in: "path", name: "brandId" },
  },
  // negotiate_price is the one tool whose body is COMPOSED rather than mapped,
  // and marking it so is what stops a transport shipping a fifth broken tool.
  //
  // The route takes an ACP offer envelope: protocol_version, request_id,
  // timestamp, agent, action, and an offer carrying the ORIGINAL unit price
  // alongside the proposed one. The original is not something a model can be
  // asked for, so it has to be read off the product first, which means a
  // second HTTP call before this one. A flat {product_id, offered_price}
  // body is accepted by the route and answered 200 with status "rejected",
  // reason "policy", which the engine uses for a malformed request. An
  // assistant reads that as the BRAND declining the offer. So the failure is
  // not a 400 anybody would notice, it is a fabricated commercial answer.
  //
  // wireToolCall REFUSES these arguments rather than guessing. Both transports
  // build the body through composeNegotiationBody below.
  negotiate_price: {
    brand_id: { in: "path", name: "brandId" },
    product_id: { in: "composed", name: "product_id" },
    offered_price: { in: "composed", name: "offered_price" },
    quantity: { in: "composed", name: "quantity" },
    message: { in: "composed", name: "message" },
  },
  // scan_store: the route reads `pageKind`, with the enum
  // product|collection|home|other. A FOURTH instance of the same drift, found
  // while building this table: the stdio package declares `page_kind` and maps
  // it correctly, while lib/mcp/tool-registry.ts declared `page_type` with the
  // enum product|homepage|unknown. The route's body schema is a zod object, so
  // an unknown key is STRIPPED rather than refused: every remote scan_store
  // call has silently fallen back to pageKind "other" since the remote
  // transport shipped, and nothing anywhere could have reported it. The two
  // transports now name the argument the same thing, which is what
  // __tests__/mcp-oauth/remote-and-stdio-agree.test.ts was meant to guarantee
  // and could not, because it compared only REQUIRED arguments and this one is
  // optional on both sides.
  scan_store: {
    url: { in: "body", name: "url" },
    page_kind: { in: "body", name: "pageKind" },
    fresh: { in: "body", name: "fresh" },
  },
  // run_ai_shopper: the route's body is { url, source }; source is fixed by
  // the transport, never chosen by the caller.
  run_ai_shopper: {
    url: { in: "body", name: "url" },
  },
};

/**
 * THE DENOMINATOR, ASSERTED AT MODULE LOAD.
 *
 * A map with a missing tool does not fail: it falls through to "no mapping"
 * and the caller has to decide what that means, which is how the pass-through
 * default got written in the first place. So the absence is made loud here,
 * at import, before any request exists. Same shape as the assertion
 * lib/mcp/tool-endpoints.ts already makes for paths.
 */
for (const spec of TOOL_MANIFEST) {
  if (!(spec.name in TOOL_ARGUMENT_WIRE)) {
    throw new Error(
      `TOOL_ARGUMENT_WIRE is missing ${spec.name}. Every tool must say where each of its arguments goes on the request, or a transport will guess and guess wrong.`,
    );
  }
}
for (const name of Object.keys(TOOL_ARGUMENT_WIRE)) {
  if (!TOOL_MANIFEST.some((t) => t.name === name)) {
    throw new Error(
      `TOOL_ARGUMENT_WIRE names ${name}, which is not a tool in TOOL_MANIFEST. Remove it or add the tool.`,
    );
  }
}

/** What a transport needs to build one outgoing request. */
export interface WiredCall {
  /** The endpoint template with every {placeholder} filled. */
  path: string;
  /** Query parameters, already serialised to strings. */
  query: Record<string, string>;
  /** JSON body fields, or null when the method takes no body. */
  body: Record<string, unknown> | null;
}

/**
 * Turn one tool call's arguments into the request the route actually accepts.
 *
 * THE ARGUMENT NAMES ARE VALIDATED, NOT TRUSTED. An argument with no entry in
 * the map throws rather than being passed through under its own name, because
 * passing it through under its own name is the bug this file exists to close.
 * A client that sends an unknown key is a client running against a different
 * version of the tool list, and answering it with a silently wrong request is
 * worse than refusing.
 */
export function wireToolCall(
  spec: ToolSpec,
  args: Record<string, unknown>,
): WiredCall {
  const map = TOOL_ARGUMENT_WIRE[spec.name];
  if (!map) {
    throw new Error(`No wire mapping for ${spec.name}.`);
  }

  let path = spec.endpoint;
  const query: Record<string, string> = {};
  const body: Record<string, unknown> = {};

  for (const [arg, value] of Object.entries(args)) {
    const target = map[arg];
    if (!target) {
      throw new Error(
        `${spec.name} was called with an argument this server does not know: ${arg}. Known arguments: ${Object.keys(map).join(", ") || "(none)"}.`,
      );
    }
    if (value === undefined || value === null) continue;

    if (target.in === "path") {
      if (typeof value !== "string" || value.length === 0) {
        throw new Error(`${spec.name} needs ${arg} as a non-empty string.`);
      }
      path = path.replace(`{${target.name}}`, encodeURIComponent(value));
      continue;
    }
    if (target.in === "composed") {
      throw new Error(
        `${spec.name} builds its body from ${arg} rather than sending it as a field. Use its composer, not wireToolCall, for the body.`,
      );
    }
    if (target.in === "query") {
      const serialised = Array.isArray(value)
        ? value.join(target.join ?? ",")
        : String(value);
      if (serialised === "") continue;
      query[target.name] = serialised;
      continue;
    }
    body[target.name] = value;
  }

  // A template placeholder left unfilled would be requested literally, as
  // "/storefront/%7BbrandId%7D/search", which 404s in a way that reads like a
  // missing route rather than a missing argument.
  const unfilled = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (unfilled.length) {
    throw new Error(
      `${spec.name} is missing the argument that fills ${unfilled.join(", ")}.`,
    );
  }

  return {
    path,
    query,
    body: spec.method === "POST" ? body : null,
  };
}


// ---------------------------------------------------------------------------
// THE ONE COMPOSED BODY
// ---------------------------------------------------------------------------

/** What an offer needs that the model cannot be asked for. */
export interface NegotiationListing {
  /** The product's published unit price, read off the storefront. */
  listPrice: number;
  /** The currency that price is in. Never assumed, never defaulted. */
  currency: string;
}

export interface NegotiationArgs {
  product_id: string;
  offered_price: number;
  quantity?: number;
  message?: string;
}

/**
 * Build the ACP offer envelope POST /storefront/{brandId}/negotiate expects.
 *
 * BOTH TRANSPORTS CALL THIS. It was previously written out once, inside the
 * stdio package's handler, and the remote transport had no equivalent at all:
 * it forwarded the four flat arguments, which the engine answers 200
 * "rejected" / "policy" for, and that reads as the brand saying no.
 *
 * `ids` is injected rather than generated here so the function is pure and a
 * test can pin the envelope exactly.
 */
export function composeNegotiationBody(
  args: NegotiationArgs,
  listing: NegotiationListing,
  ids: { requestId: string; sessionId: string; timestamp: string },
): Record<string, unknown> {
  const qty = args.quantity ?? 1;
  return {
    protocol_version: "1.0",
    request_id: ids.requestId,
    timestamp: ids.timestamp,
    agent: { platform: "mcp", session_id: ids.sessionId },
    action: "initiate",
    offer: {
      products: [
        {
          product_id: args.product_id,
          quantity: qty,
          proposed_unit_price: args.offered_price,
          original_unit_price: listing.listPrice,
        },
      ],
      total_proposed: args.offered_price * qty,
      currency: listing.currency,
      ...(args.message ? { message: args.message } : {}),
    },
  };
}
