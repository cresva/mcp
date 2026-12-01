#!/usr/bin/env node

/**
 * Cresva MCP Server
 *
 * Seventeen tools over stdio MCP: a brand's ad performance, and the same
 * brand's storefront as an AI shopper sees it.
 *
 * ── 2.0.0 MERGED THE TWO SERVERS ────────────────────────────────────────────
 *
 * @cresva/acp-mcp is retired. Its seven storefront tools are here, its
 * scan_store is gone in favour of the one below (same name, one argument
 * shape), and its negotiation fix is carried over exactly. See src/tools.ts for
 * why two servers was a mistake worth a major version to undo.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z, type ZodRawShape } from "zod";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

import { TOOL_MANIFEST, composeNegotiationBody, wireToolCall, type ToolSpec } from "./tools.js";
export { TOOL_MANIFEST, type ToolSpec } from "./tools.js";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/**
 * THE ONE CORRECT HOST. Pinned by a test and by the publish gate; do not edit
 * this string casually.
 *
 * 1.0.2 shipped with this default reading `https://app.cresva.com/api`, a
 * domain Cresva does not own, parked and listed for sale by a third party,
 * while the source in this repository said `app.cresva.ai`, which does not
 * resolve at all. Every tool call from that build sent
 * `Authorization: Bearer <the user's key>` to somebody else's server and
 * returned a generic 404, so the failure looked like a bug rather than a
 * disclosure.
 *
 * The retired sibling package then made the mirror-image mistake: it defaulted
 * to `api.cresva.ai`, which serves the platform API at /v1/ and answers every
 * other path with a 404 before routing, so six of its seven tools were dead for
 * twenty-nine days. Both failures were a host string nobody was checking.
 */
const DEFAULT_API_URL = "https://cresva.ai/api";

/** Whether the operator chose this base themselves. Drives the guard below. */
const EXPLICIT_BASE = process.env.CRESVA_API_URL ?? process.env.CRESVA_API_BASE;

const CRESVA_API_URL = (EXPLICIT_BASE || DEFAULT_API_URL).replace(/\/+$/, "");
const CRESVA_API_KEY = process.env.CRESVA_API_KEY || "";

/**
 * The site origin, for the one endpoint that is not under /api.
 *
 * discover_storefront reads /.well-known/acp.json, which sits at the root by
 * the ACP spec's own definition of a discovery file. Derived rather than
 * declared so there is still only one host string in this file, which is what
 * the publish gate checks.
 */
const CRESVA_ORIGIN = CRESVA_API_URL.replace(/\/api$/, "");

const REQUEST_TIMEOUT_MS = Number(process.env.CRESVA_TIMEOUT_MS) || 15_000;

/**
 * READ FROM package.json, NEVER TYPED HERE.
 *
 * The advertised version was a hand-maintained constant in both servers and
 * both got it wrong: 1.0.2 advertised 1.0.0, and the sibling's published 0.1.1
 * answered `initialize` with 0.1.0. A client asking the server what it is
 * should not get a different answer from the registry.
 */
const VERSION: string = createRequire(import.meta.url)("../package.json").version;

/**
 * WHERE THE BEARER KEY IS ALLOWED TO GO.
 *
 * An EXPLICIT base wins silently and always. Someone self-hosting, pointing at
 * staging, or proxying through their own gateway made a deliberate choice, and
 * second-guessing it with a prompt they cannot answer (this is a stdio server;
 * there is no one at the terminal) would just break them.
 *
 * A BAKED-IN DEFAULT POINTING SOMEWHERE ELSE IS A DIFFERENT THING ENTIRELY.
 * Nobody chose it, nobody can see it without reading the bundle, and it is
 * exactly what 1.0.2 did. So when the base was NOT set by the operator, it must
 * be an https cresva.ai origin or this process refuses to start. Dying loudly
 * at startup is the whole point: the 1.0.2 failure was survivable-looking, and
 * that is why it survived.
 */
function baseMayCarryCredential(base: string, explicit: boolean): boolean {
  if (explicit) return true;
  try {
    const u = new URL(base);
    if (u.protocol !== "https:") return false;
    return u.hostname === "cresva.ai" || u.hostname.endsWith(".cresva.ai");
  } catch {
    return false;
  }
}

const BASE_IS_TRUSTED = baseMayCarryCredential(CRESVA_API_URL, !!EXPLICIT_BASE);

// ---------------------------------------------------------------------------
// THE ONE ERROR ENVELOPE
// ---------------------------------------------------------------------------
//
// Every failure a model sees from this server is `{"error":{"code","message"}}`
// and nothing else. In particular THE UPSTREAM BODY IS NEVER FORWARDED.
//
// The retired package returned `{error, status, body}` with `body` being
// whatever the API said, which put internal error text, hints and identifiers
// straight into an assistant transcript, and gave the model two different
// stories to paraphrase. Worse, one of those stories was actively misleading:
// a malformed negotiation request came back as an HTTP 200 saying
// `status: "rejected"`, which reads as the brand declining an offer it had in
// fact never been shown.

type ErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "not_found"
  | "endpoint_missing"
  | "rate_limited"
  | "upstream_error"
  | "timeout"
  | "network_error"
  | "refused";

interface McpText {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

function ok(data: unknown, preamble?: string): McpText {
  const body = JSON.stringify(data, null, 2);
  return {
    content: [{ type: "text" as const, text: preamble ? preamble + body : body }],
  };
}

function fail(code: ErrorCode, message: string): McpText {
  return {
    isError: true,
    content: [
      { type: "text" as const, text: JSON.stringify({ error: { code, message } }, null, 2) },
    ],
  };
}

/** HTTP status to a code, with a message the caller supplies context for. */
/**
 * HOW LONG TO ACTUALLY WAIT, READ FROM THE SERVER RATHER THAN GUESSED.
 *
 * This said "Wait a moment and try again" for every rate-limited response.
 * Cresva's per-minute buckets make that roughly right; scan_store's daily
 * bucket makes it wrong by a factor of sixty, and the server was already
 * sending the real number. Measured 2026-09-10: a rate-limited scan_store
 * carried retryAfter 3600 in the body while this told the caller to wait a
 * moment. An agent told to retry in a moment retries, fails, and can loop.
 *
 * The surrounding rule is right and is not weakened here: upstream MESSAGES
 * are for operators and are deliberately replaced. A NUMBER is not a message,
 * and the reasoning for discarding prose never extended to it.
 *
 * Both spellings are accepted because both are served: the storefront envelope
 * uses `retryAfter` and the MCP route envelope uses `error.retry_after`.
 */
function rateLimitedMessage(payload: unknown): string {
  const p = payload as
    | { retryAfter?: unknown; error?: { retry_after?: unknown } }
    | null;
  const raw = p?.retryAfter ?? p?.error?.retry_after;
  const seconds = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : null;
  if (seconds === null) {
    return "Too many requests to Cresva just now. Wait a moment and try again.";
  }
  if (seconds >= 120) {
    return `Too many requests to Cresva just now. Wait ${Math.ceil(seconds / 60)} minutes and try again.`;
  }
  return `Too many requests to Cresva just now. Wait ${seconds} seconds and try again.`;
}

function codeForStatus(status: number): ErrorCode {
  if (status === 400 || status === 422) return "invalid_request";
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  return "upstream_error";
}

type ApiResult =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; code: ErrorCode; message: string };

// ---------------------------------------------------------------------------
// Helper — call Cresva
// ---------------------------------------------------------------------------

interface CallOptions {
  /**
   * THE TOOL'S OWN ARGUMENTS, translated by the shared wire map.
   *
   * Prefer this to path/query/body below. Those three are the hand-written
   * form: correct here, and duplicated by every other transport that has to
   * make the same call. The remote HTTP transport in app/mcp/route.ts wrote
   * its own version of the same translation, got three of the eight public
   * storefront tools wrong, and shipped them broken. One map both sides read
   * is the fix, and it lives in tools.ts because that module has no imports
   * and is the only one both sides can reach.
   */
  args?: Record<string, unknown>;
  /** Fills {brandId} / {productId} in the manifest endpoint. */
  path?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** What a 404 means for this particular tool, in the user's terms. */
  notFound?: string;
}

async function callCresva(spec: ToolSpec, opts: CallOptions = {}): Promise<ApiResult> {
  const wired = opts.args ? wireToolCall(spec, opts.args) : null;

  let path = wired ? wired.path : spec.endpoint;
  for (const [k, v] of Object.entries(opts.path ?? {})) {
    path = path.replace(`{${k}}`, encodeURIComponent(v));
  }

  const url = new URL((spec.root ? CRESVA_ORIGIN : CRESVA_API_URL) + path);
  for (const [k, v] of Object.entries({ ...(wired?.query ?? {}), ...(opts.query ?? {}) })) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": `cresva-mcp-server/${VERSION}`,
  };
  if (spec.method === "POST") headers["Content-Type"] = "application/json";

  // `anonymous` tools never carry the key, even when one is set: the endpoint
  // does not read it, and sending a credential to something that does not need
  // it is how credentials end up in logs.
  if (!spec.anonymous) {
    if (!CRESVA_API_KEY) {
      return {
        ok: false,
        status: 0,
        code: "unauthorized",
        message:
          "This tool reads your own Cresva account and needs an API key. Set CRESVA_API_KEY in the server's environment and restart your MCP client. The storefront and scan tools work without one.",
      };
    }
    if (!BASE_IS_TRUSTED) {
      // Belt and braces. main() already refused to start in this state, so
      // reaching here means someone imported this module directly.
      return {
        ok: false,
        status: 0,
        code: "refused",
        message: `Refusing to send the Cresva API key to ${CRESVA_API_URL}. Set CRESVA_API_URL explicitly if this is deliberate.`,
      };
    }
    headers.Authorization = `Bearer ${CRESVA_API_KEY}`;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: spec.method,
      headers,
      body: spec.method === "POST" ? JSON.stringify(opts.body ?? wired?.body ?? {}) : undefined,
      signal: ctrl.signal,
    });

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      /**
       * ── A 404 FROM THE ROUTER IS NOT A 404 FROM US ────────────────────────
       *
       * THIS IS THE 2026-08-11 OUTAGE'S EXACT MECHANISM, and it is worth
       * spelling out because it took twenty-nine days to notice the first
       * time. @cresva/acp-mcp had its base host locked to a domain that
       * serves /v1/* and answers every other path with a routing 404 before
       * anything of ours runs. Six of its seven tools returned that 404. The
       * client mapped 404 to `notFound` and reported it as a fact about the
       * user's data, so every one of those calls came back as a confident,
       * plausible, ordinary-looking answer: "no brand with that id". Nothing
       * anywhere said "this endpoint does not exist".
       *
       * Caught again on 2026-09-09, in seconds rather than a month, while
       * driving 2.1.0: get_profit, get_memory and list_approvals returned
       * "No brand with that id on this Cresva account" for a brand the nine
       * tools beside them had just answered about. The three routes simply
       * were not deployed yet.
       *
       * THE TELL IS THE BODY, NOT THE STATUS. Our handlers always answer with
       * {"error":{"code","message"}}. A router, a CDN or a proxy answers with
       * HTML, or with nothing. So a 404 carrying no error code did not come
       * from a Cresva handler, and calling it "not found" is a claim about the
       * user's account that nobody made.
       */
      const envelope = (parsed as { error?: { code?: unknown } } | null)?.error;
      const fromOurHandler = Boolean(envelope && typeof envelope.code === "string");
      if (res.status === 404 && !fromOurHandler) {
        return {
          ok: false,
          status: 404,
          code: "endpoint_missing",
          message:
            `Cresva has no endpoint at ${path}, so this tool cannot run. That is a version mismatch, not a missing brand: ` +
            `nothing was looked up and nothing is wrong with what you asked. ` +
            `This connector is ${VERSION}. Upgrade with \`npx -y cresva-mcp-server@latest\`, and if the tool still has no endpoint it is not live on Cresva yet. ` +
            `Do not report this to the user as missing data.`,
        };
      }

      const code = codeForStatus(res.status);
      // DELIBERATELY NOT THE UPSTREAM MESSAGE. Upstream text is written for an
      // operator reading a log, names internals, and is the thing that put
      // "Try https://api.cresva.ai/v1/brands" in front of end users for a
      // month. The caller says what a failure means in the user's terms.
      const message =
        code === "not_found"
          ? opts.notFound ?? "Cresva has nothing under that identifier."
          : code === "unauthorized"
            ? "Cresva refused that API key. Check CRESVA_API_KEY is current and has access to this brand."
            : code === "rate_limited"
              ? rateLimitedMessage(parsed)
              : code === "invalid_request"
                ? "Cresva could not read that request. One of the arguments is outside what this tool accepts."
                : "Cresva could not answer that request. This is a problem on our side, not with what you asked.";
      return { ok: false, status: res.status, code, message };
    }

    return { ok: true, status: res.status, data: parsed };
  } catch (e) {
    const err = e as Error & { name?: string };
    if (err.name === "AbortError") {
      return {
        ok: false,
        status: 0,
        code: "timeout",
        message: `Cresva did not answer within ${REQUEST_TIMEOUT_MS}ms. Try again, and for get_budget_recommendation expect it to be slow.`,
      };
    }
    return {
      ok: false,
      status: 0,
      code: "network_error",
      message: "Could not reach Cresva from this machine. Check the network and try again.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** ApiResult to what an MCP client gets, with one envelope on the error side. */
function envelope(r: ApiResult, preamble?: string): McpText {
  return r.ok ? ok(r.data, preamble) : fail(r.code, r.message);
}

// ---------------------------------------------------------------------------
// Initialize MCP Server
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: "cresva",
  version: VERSION,
  description:
    "Cresva: The AI growth platform for Shopify and DTC brands. " +
    "Ad performance, forecasts, profit, and your storefront as AI shopping agents see it.",
});

/**
 * REGISTER FROM THE MANIFEST, so a tool's description and annotations exist in
 * exactly one place.
 *
 * The name is passed as a literal rather than read from the spec on purpose:
 * scripts/check-parity.mjs reads these literals out of the COMPILED BUILD to
 * prove the artefact registers what the manifest promises, and a name arriving
 * through a variable would leave it with nothing to match. The lookup throws on
 * an unknown name, so the two cannot drift apart in the other direction either.
 */
function defineTool<S extends ZodRawShape>(
  name: string,
  inputSchema: S,
  handler: (args: any) => Promise<McpText>,
): void {
  const spec = TOOL_MANIFEST.find((t) => t.name === name);
  if (!spec) throw new Error(`${name} is registered but absent from TOOL_MANIFEST`);
  server.registerTool(
    name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema,
      annotations: { title: spec.title, ...spec.annotations },
    },
    handler as never,
  );
}

/** Every keyed tool takes one. */
const brandId = z.string().min(1).describe("The brand's id in Cresva. Use list_brands if you do not have it.");

// ═══════════════════════════════════════════════════════════════════════════
// AD PERFORMANCE
// ═══════════════════════════════════════════════════════════════════════════

const PLATFORM = z
  .enum(["meta", "google", "tiktok", "microsoft", "all"])
  .default("all")
  .describe("Which ad platform to read. Defaults to all of them combined.");

const DATE_RANGE = z
  .enum([
    "today",
    "yesterday",
    "last_7d",
    "last_14d",
    "last_30d",
    "last_90d",
    "this_month",
    "last_month",
    "custom",
  ])
  .describe("The period to report on. Use 'custom' with start_date and end_date for anything else.");

defineTool("list_brands", {}, async () => {
  const spec = TOOL_MANIFEST.find((t) => t.name === "list_brands")!;
  return envelope(await callCresva(spec, { body: {} }));
});

defineTool(
  "list_campaigns",
  {
    brand_id: brandId,
    date_range: z
      .enum(["last_7d", "last_14d", "last_30d", "last_90d"])
      .default("last_30d")
      .describe("How far back to look for delivery. Campaigns with no delivery in the window are not listed."),
    platform: PLATFORM,
    limit: z
      .number()
      .int()
      .min(1)
      .max(200)
      .default(50)
      .describe("How many campaigns to return, highest spend first."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "list_campaigns")!;
    return envelope(
      await callCresva(spec, {
        body: params,
        notFound: "No brand with that id on this Cresva account. Call list_brands to see which ids exist.",
      }),
    );
  },
);

defineTool(
  "get_campaign_metrics",
  {
    brand_id: brandId,
    date_range: DATE_RANGE,
    start_date: z.string().optional().describe("Start date as YYYY-MM-DD. Required when date_range is 'custom'."),
    end_date: z.string().optional().describe("End date as YYYY-MM-DD. Required when date_range is 'custom'."),
    level: z
      .enum(["account", "campaign", "adset", "ad"])
      .default("account")
      .describe("How far down to break the numbers. Account level is the whole brand."),
    metrics: z
      .array(
        z.enum([
          "spend",
          "revenue",
          "roas",
          "cpa",
          "cpc",
          "cpm",
          "ctr",
          "cvr",
          "impressions",
          "clicks",
          "conversions",
          "purchases",
          "lpv",
        ]),
      )
      .default(["spend", "roas", "cpa", "conversions", "revenue"])
      .describe("Which metrics to return."),
    breakdowns: z
      .array(z.enum(["age", "gender", "country", "platform", "placement", "device"]))
      .optional()
      .describe("Optional splits, for example by country or device."),
    platform: PLATFORM,
    grain: z
      .enum(["total", "hour", "day", "week", "month"])
      .default("total")
      .describe("total: one row per entity over the period. hour, day, week or month: one row per bucket, each with its coverage (level account, no breakdowns)."),
    campaign_ids: z.array(z.string()).optional().describe("Only these campaigns (ids from list_campaigns)."),
    campaign_names: z.array(z.string()).optional().describe("Only the campaigns with these exact names."),
    adset_ids: z.array(z.string()).optional().describe("Only these ad sets."),
    ad_ids: z.array(z.string()).optional().describe("Only these ads."),
    sort_by: z
      .enum(["spend", "revenue", "roas", "cpa", "cpc", "cpm", "ctr", "cvr", "impressions", "clicks", "conversions", "purchases", "lpv"])
      .optional()
      .describe("Rank the rows by this metric."),
    sort_order: z.enum(["asc", "desc"]).default("desc").describe("desc for top, asc for bottom."),
    limit: z.number().default(20).describe("Maximum rows to return; totals cover every row."),
    compare_to: z
      .enum(["previous_period", "same_period_last_year", "custom"])
      .optional()
      .describe("A second period: both periods, each metric's change and each campaign's contribution."),
    compare_start_date: z.string().optional().describe("First day of a custom comparison period, YYYY-MM-DD."),
    compare_end_date: z.string().optional().describe("Last day of a custom comparison period, YYYY-MM-DD."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "get_campaign_metrics")!;
    return envelope(
      await callCresva(spec, {
        body: params,
        notFound: "No brand with that id on this Cresva account. Call list_brands to see which ids exist.",
      }),
    );
  },
);

defineTool(
  "compare_campaigns",
  {
    brand_id: brandId,
    entity_ids: z
      .array(z.string())
      .min(2)
      .max(10)
      .describe("The campaign, ad set or ad ids to compare. Between two and ten."),
    level: z.enum(["campaign", "adset", "ad"]).describe("What kind of entity the ids are."),
    metrics: z
      .array(z.string())
      .default(["spend", "roas", "cpa", "ctr", "conversions"])
      .describe("Which metrics to compare on."),
    date_range: z
      .enum(["last_7d", "last_14d", "last_30d", "last_90d"])
      .default("last_14d")
      .describe("One shared period, so the numbers are comparable."),
    platform: z.enum(["meta", "google", "tiktok", "microsoft"]).default("meta").describe("Which ad platform the ids belong to."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "compare_campaigns")!;
    return envelope(
      await callCresva(spec, {
        body: params,
        notFound: "No brand with that id, or none of those entity ids exist on it.",
      }),
    );
  },
);

defineTool(
  "detect_anomalies",
  {
    brand_id: brandId,
    date_range: z
      .enum(["today", "yesterday", "last_7d", "last_14d", "last_30d", "last_90d", "this_month", "last_month", "custom"])
      .default("last_7d")
      .describe("How far back to look for unexpected changes. custom needs start_date and end_date."),
    start_date: z.string().optional().describe("First day of a custom period, YYYY-MM-DD."),
    end_date: z.string().optional().describe("Last day of a custom period, YYYY-MM-DD."),
    metrics: z
      .array(z.enum(["spend", "revenue", "roas", "cpa", "ctr", "cvr", "cpc", "conversions"]))
      .default(["roas", "cpa", "spend", "revenue"])
      .describe("Which metrics to watch."),
    severity: z
      .enum(["all", "critical", "warning", "info"])
      .default("all")
      .describe("Lowest severity worth returning."),
    platform: PLATFORM,
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "detect_anomalies")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
    );
  },
);

defineTool(
  "get_pacing_status",
  {
    brand_id: brandId,
    platform: PLATFORM,
    level: z
      .enum(["account", "campaign"])
      .default("account")
      .describe("Pace the whole brand, or each campaign separately."),
    include_projections: z
      .boolean()
      .default(true)
      .describe("Include where the month is projected to land."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "get_pacing_status")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
    );
  },
);

defineTool(
  "forecast_performance",
  {
    brand_id: brandId,
    metric: z
      .enum(["spend", "revenue", "roas", "cpa", "conversions", "cpc", "ctr"])
      .describe("Which metric to look the forecast up for."),
    horizon_days: z
      .number()
      .min(7)
      .max(90)
      .default(30)
      .describe("How far ahead the forecast should reach."),
    level: z.enum(["account", "campaign", "adset"]).default("account").describe("Entity level."),
    entity_id: z.string().optional().describe("A specific campaign or ad set id, if not the whole account."),
    platform: PLATFORM,
    include_ci: z.boolean().default(true).describe("Include the confidence interval, which is the part worth quoting."),
    include_drivers: z
      .boolean()
      .default(true)
      .describe("Include the drivers behind the forecast, such as seasonality or a budget change."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "forecast_performance")!;
    return envelope(
      await callCresva(spec, {
        body: params,
        notFound: "No stored forecast for that brand and metric. This tool reads forecasts Cresva computed earlier; it does not generate one on demand.",
      }),
    );
  },
);

defineTool(
  "get_benchmarks",
  {
    brand_id: brandId,
    industry: z
      .enum([
        "ecommerce",
        "fashion",
        "beauty",
        "food_beverage",
        "health_wellness",
        "electronics",
        "home_garden",
        "general",
      ])
      .default("ecommerce")
      .describe("Which industry to benchmark against."),
    metrics: z
      .array(z.enum(["ctr", "cvr", "cpc", "cpm", "roas", "cpa"]))
      .default(["ctr", "cvr", "cpc", "roas"])
      .describe("Which metrics to compare."),
    platform: z.enum(["meta", "google", "tiktok"]).default("meta").describe("Which ad platform to benchmark on."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "get_benchmarks")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
      "Read benchmark_source below and name it when you quote these figures. A null benchmark_source means no benchmark row exists for that industry and day, which is not the same as the brand being average.\n\n",
    );
  },
);

defineTool(
  "get_budget_recommendation",
  {
    brand_id: brandId,
    total_budget: z.number().optional().describe("Total monthly budget to allocate, in the account's currency."),
    constraints: z
      .object({
        max_cac: z.number().optional().describe("Highest acceptable cost per acquisition."),
        min_roas: z.number().optional().describe("Lowest acceptable return on ad spend."),
        min_spend_per_campaign: z.number().optional().describe("Floor on daily spend per campaign."),
      })
      .optional()
      .describe("Business constraints the recommendation must respect."),
    platform: PLATFORM,
    optimization_goal: z
      .enum(["maximize_roas", "minimize_cac", "maximize_revenue", "maximize_conversions"])
      .default("maximize_roas")
      .describe("What the allocation should optimise for."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "get_budget_recommendation")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
    );
  },
);

defineTool(
  "ask_cresva",
  {
    brand_id: brandId,
    question: z.string().min(3).describe("The question, in plain language, as the user asked it."),
    platform: PLATFORM,
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "ask_cresva")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
    );
  },
);

// ── THE ONE THAT PUTS SOMETHING IN FRONT OF A PERSON ──────────────────────
//
// 2.3.0. Every tool above reads. This one writes ONE row into the merchant's
// approvals queue and stops. It cannot approve it and it cannot run it: there
// is no approve tool and no execute tool on this server, so the most a client
// holding this can do is make a suggestion somebody else decides on.
//
// Propose from anywhere, approve in Cresva.

defineTool(
  "propose_budget_change",
  {
    brand_id: brandId,
    campaign_id: z.string().min(1).max(64).describe("The campaign id, exactly as list_campaigns returned it."),
    new_daily_budget: z
      .number()
      .positive()
      .describe("The proposed daily budget in the Google Ads account's own currency, in major units (5000 in a JPY account is 5000 yen). The result names that currency. Cresva refuses a budget above 100,000 USD a day converted into the account's currency at today's rate. Zero is refused: setting a budget to nothing is pausing, which has its own verb."),
    currency: z
      .string()
      .regex(/^[A-Za-z]{3}$/)
      .describe("The Google Ads account's currency as its ISO code, the one new_daily_budget is in. Cresva refuses a currency other than the account's, so a budget meant in one currency is never spent in another."),
    reason: z
      .string()
      .min(1)
      .max(500)
      .describe("Why, in your own words. The merchant reads this beside the numbers when deciding, so say what moved and what you expect."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "propose_budget_change")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
    );
  },
);

// ═══════════════════════════════════════════════════════════════════════════
// THE ACCOUNT ITSELF
// ═══════════════════════════════════════════════════════════════════════════
//
// 2.1.0. Three reads that answer what comes after "how did the ads do": did the
// brand make money, what has Cresva learned about it, and what is waiting on a
// human. Each calls the loader its own app page renders, so a tool and a screen
// cannot describe the same brand differently.

defineTool(
  "get_profit",
  {
    brand_id: brandId,
    window_days: z
      .number()
      .int()
      .min(1)
      .max(365)
      .default(30)
      .describe("How many days back to measure. Defaults to the last 30."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "get_profit")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
      "If available is false, report the unavailable_reason and stop. Do not estimate a margin to fill the gap. If it is true, name the margin source when you quote any figure below it.\n\n",
    );
  },
);

defineTool(
  "get_memory",
  {
    brand_id: brandId,
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(10)
      .describe("How many items of each kind to return."),
    include: z
      .array(z.enum(["patterns", "decisions", "conversations"]))
      .default(["patterns", "decisions", "conversations"])
      .describe("Which kinds of learned context to return."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "get_memory")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
      "This is learned context, not a live metric read. Amounts are already formatted in the brand's own currency, so quote them as they are.\n\n",
    );
  },
);

defineTool(
  "list_approvals",
  {
    brand_id: brandId,
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(20)
      .describe("How many proposals to return, pending and recent each."),
    include_recent: z
      .boolean()
      .default(true)
      .describe("Include recently decided actions as well as what is waiting."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "list_approvals")!;
    return envelope(
      await callCresva(spec, { body: params, notFound: "No brand with that id on this Cresva account." }),
      "You cannot approve or reject any of these, and no tool here can. A person decides in the Cresva app. A null spend_cap means none was recorded, not that the action is uncapped.\n\n",
    );
  },
);

// ═══════════════════════════════════════════════════════════════════════════
// STOREFRONT
// ═══════════════════════════════════════════════════════════════════════════

const storefrontBrand = z
  .string()
  .min(1)
  .describe("The brand's id in Cresva. Storefront tools are public, so this can be a brand you do not own.");

defineTool("discover_storefront", { brand_id: storefrontBrand }, async ({ brand_id }) => {
  const spec = TOOL_MANIFEST.find((t) => t.name === "discover_storefront")!;
  return envelope(
    await callCresva(spec, {
      args: { brand_id },
      notFound: "No agent-readable storefront published under that brand id.",
    }),
  );
});

defineTool(
  "search_products",
  {
    brand_id: storefrontBrand,
    query: z.string().min(2).describe("What the shopper is looking for, in their own words."),
    limit: z.number().int().min(1).max(30).optional().describe("How many results to return. Up to 30."),
    category: z.string().optional().describe("Optional category filter, for example 'sports/footwear/running'."),
    price_max: z.number().positive().optional().describe("Optional maximum price."),
  },
  async ({ brand_id, query, limit, category, price_max }) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "search_products")!;
    return envelope(
      await callCresva(spec, {
        args: { brand_id, query, limit, category, price_max },
        notFound: "No storefront published under that brand id.",
      }),
    );
  },
);

defineTool(
  "list_products",
  {
    brand_id: storefrontBrand,
    page: z.number().int().min(1).optional().describe("Which page of the catalogue. Starts at 1."),
    limit: z.number().int().min(1).max(50).optional().describe("How many per page. Up to 50."),
  },
  async ({ brand_id, page, limit }) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "list_products")!;
    return envelope(
      await callCresva(spec, {
        args: { brand_id, page, limit },
        notFound: "No storefront published under that brand id.",
      }),
    );
  },
);

defineTool(
  "get_product",
  {
    brand_id: storefrontBrand,
    product_id: z.string().min(1).describe("The product id, as returned by search_products or list_products."),
  },
  async ({ brand_id, product_id }) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "get_product")!;
    return envelope(
      await callCresva(spec, {
        args: { brand_id, product_id },
        notFound: "No product with that id on that brand's storefront.",
      }),
    );
  },
);

defineTool(
  "compare_products",
  {
    brand_id: storefrontBrand,
    product_ids: z
      .array(z.string().min(1))
      .min(2)
      .max(5)
      .describe("Between two and five product ids, all from the same brand."),
  },
  async ({ brand_id, product_ids }) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "compare_products")!;
    return envelope(
      await callCresva(spec, {
        args: { brand_id, product_ids },
        notFound: "No storefront under that brand id, or none of those product ids exist on it.",
      }),
    );
  },
);

defineTool("get_trust_score", { brand_id: storefrontBrand }, async ({ brand_id }) => {
  const spec = TOOL_MANIFEST.find((t) => t.name === "get_trust_score")!;
  return envelope(
    await callCresva(spec, {
      args: { brand_id },
      notFound: "No storefront published under that brand id.",
    }),
  );
});

defineTool(
  "negotiate_price",
  {
    brand_id: storefrontBrand,
    product_id: z.string().min(1).describe("The product to negotiate on."),
    offered_price: z
      .number()
      .positive()
      .describe("The price the USER said they want to offer, per unit. Do not invent or round this."),
    quantity: z.number().int().positive().optional().describe("How many units. Defaults to 1."),
    message: z.string().optional().describe("An optional note to send with the offer."),
  },
  async ({ brand_id, product_id, offered_price, quantity, message }) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "negotiate_price")!;
    const productSpec = TOOL_MANIFEST.find((t) => t.name === "get_product")!;

    /**
     * THE OFFER IS BUILT FROM THE PRODUCT, NOT FROM THE ARGUMENTS ALONE.
     *
     * Carried over from @cresva/acp-mcp 0.2.2. Through its 0.1.1 this sent
     * `offer: { product_id, offered_price, quantity }`, which is not the shape
     * ACP negotiation accepts: the protocol wants `offer.products[]` with
     * `original_unit_price` on each line, plus `total_proposed` and `currency`.
     * Every call was answered with an HTTP 200 saying
     *
     *   {"status":"rejected","rejection":{"reason":"policy",
     *     "message":"Offer with products is required to initiate negotiation."}}
     *
     * and a model reading that told the user the brand had refused. It had not.
     * The request never described an offer.
     *
     * The list price and currency are not things a model can be asked for, so
     * the tool reads them off the product itself. One extra GET, and the
     * model-facing schema stays down to what a person would actually say.
     */
    const lookup = await callCresva(productSpec, {
      path: { brandId: brand_id, productId: product_id },
      notFound: "No product with that id on that brand's storefront, so there is nothing to negotiate on.",
    });
    if (!lookup.ok) return fail(lookup.code, lookup.message);

    const product = (lookup.data as { product?: Record<string, any> })?.product;
    const price = product?.price;
    const listPrice = typeof price?.amount === "number" ? price.amount : null;
    const currency = typeof price?.currency === "string" ? price.currency : null;

    if (listPrice === null || currency === null) {
      return fail(
        "invalid_request",
        "That storefront does not publish a price and currency for this product, and an offer needs both. Nothing was sent to the brand.",
      );
    }

    // The envelope is built by the shared composer rather than written out
    // here, so the remote transport sends the same one. See
    // composeNegotiationBody in tools.ts for why a flat body is worse than a
    // refusal.
    const result = await callCresva(spec, {
      path: { brandId: brand_id },
      body: composeNegotiationBody(
        { product_id, offered_price, quantity, message },
        { listPrice, currency },
        {
          requestId: randomUUID(),
          sessionId: randomUUID(),
          timestamp: new Date().toISOString(),
        },
      ),
      notFound: "No storefront under that brand id, so no negotiation could be opened.",
    });

    if (!result.ok) return fail(result.code, result.message);

    /**
     * A REQUEST ERROR MUST NOT READ AS A BRAND DECISION.
     *
     * The engine answers 200 with `status: "rejected"` for two very different
     * things. `reason: "below_margin"` and its siblings are the brand's own
     * pricing rules declining, which is a real outcome and passes through
     * untouched. `reason: "policy"` is the engine refusing a malformed request:
     * every use of it in lib/agent-commerce/negotiation/engine.ts is a missing
     * or invalid field, never a commercial judgement. Reporting that as a
     * refusal tells a merchant's customer they were turned down by a brand that
     * was never asked.
     */
    const rejection = (result.data as { rejection?: { reason?: string; message?: string } })?.rejection;
    if (rejection?.reason === "policy") {
      return fail(
        "invalid_request",
        "Cresva could not open the negotiation because the request was not valid, so the brand never saw an offer. This is not a refusal by the brand. Do not tell the user their offer was declined.",
      );
    }

    return envelope(result);
  },
);

// ═══════════════════════════════════════════════════════════════════════════
// SCAN. The one tool that needs no key and no brand id.
// ═══════════════════════════════════════════════════════════════════════════

defineTool(
  "scan_store",
  {
    url: z
      .string()
      .url()
      .max(2048)
      .describe("The full store URL including https://. A product page gives the fullest answer; a homepage works."),
    page_kind: z
      .enum(["product", "collection", "home", "other"])
      .default("other")
      .describe("What the URL points at. Saying 'product' skips a discovery fetch and is faster."),
    fresh: z
      .boolean()
      .default(false)
      .describe("Bypass the one hour cache. Use when the store was just changed."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "scan_store")!;
    const result = await callCresva(spec, {
      args: { url: params.url, page_kind: params.page_kind, fresh: params.fresh },
      notFound: "That URL could not be scanned.",
    });
    // ── HOW TO READ THIS, stated by the server rather than hoped for ──
    //
    // Three of the contract's invariants are ones a model paraphrasing JSON
    // breaks by default, so they ride WITH the payload instead of living only
    // in a tool description that context compaction eats.
    return envelope(
      result,
      "HOW TO REPORT THIS SCAN (three rules, all load-bearing):\n" +
        "1. `not_assessed` means WE could not check it. It is never a failure by the store. Say 'not checked', never 'failed'.\n" +
        "2. `crawlers[]` comes from parsing the store's own robots.txt. It is what the merchant DECLARED, not what anyone observed. " +
        "Cresva has never sent a request pretending to be GPTBot or ClaudeBot. Say 'your robots.txt blocks X', never 'X was refused'.\n" +
        "3. `percentileLine`, when present, is rendered verbatim or not at all. Do not extract a number from it and write your own " +
        "sentence: it carries the population size and the terms it was selected on, and those are the parts that make it checkable. " +
        "Its absence means there was nothing honest to say, not zero.\n\n",
    );
  },
);

// ═══════════════════════════════════════════════════════════════════════════
// THE AI SHOPPER RUN. No key, no brand id: the same run and the same public
// page as the homepage and the Chrome extension (owner, 2026-10-24).
// ═══════════════════════════════════════════════════════════════════════════

defineTool(
  "run_ai_shopper",
  {
    url: z
      .string()
      .min(1)
      .max(300)
      .describe("The store's address, like yourstore.com. Any public online store."),
  },
  async (params) => {
    const spec = TOOL_MANIFEST.find((t) => t.name === "run_ai_shopper")!;
    const result = await callCresva(spec, {
      args: { url: params.url },
      notFound: "That store could not be run.",
    });
    return envelope(
      result,
      "HOW TO REPORT THIS RUN (four rules):\n" +
        "1. The run STOPPED AT PAYMENT: nothing was ordered, bought or charged; never say the shopper bought, ordered or paid.\n" +
        "2. The margin, ad spend and agency cost figures are ESTIMATES; say estimate every time you quote one.\n" +
        "3. Give the user `url`, the public page, when it is present; when it is null, say why from `sentence`.\n" +
        "4. When `negotiationLine` is present, quote it with any negotiated price: the price was negotiated against the list price under Cresva's rules and no offer reached the store.\n\n",
    );
  },
);

// ---------------------------------------------------------------------------
// Start the server
// ---------------------------------------------------------------------------
async function main() {
  // THE GUARD, before a single byte goes anywhere. See baseMayCarryCredential.
  if (!BASE_IS_TRUSTED) {
    console.error(
      "\n Cresva MCP Server refused to start.\n\n" +
        `   The API base is "${CRESVA_API_URL}", which is not an https cresva.ai\n` +
        "   origin, and it was not set by you: it came baked into this build.\n\n" +
        "   This is refused because it is exactly what went wrong in 1.0.2, where\n" +
        "   a build shipped pointing at a domain Cresva does not own and every\n" +
        "   tool call sent your API key there.\n\n" +
        "   If you meant to point somewhere else (self-hosting, staging, a proxy),\n" +
        "   set CRESVA_API_URL explicitly and this check will stand aside.\n",
    );
    process.exit(1);
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  const keyed = TOOL_MANIFEST.filter((t) => !t.anonymous).length;
  console.error(`Cresva MCP Server ${VERSION} running on stdio`);
  console.error(`   API: ${CRESVA_API_URL}${EXPLICIT_BASE ? " (set by you)" : " (default)"}`);
  console.error(`   Tools: ${TOOL_MANIFEST.length} (${TOOL_MANIFEST.length - keyed} need no key)`);
  console.error(
    `   Key: ${CRESVA_API_KEY ? "configured" : `not set, so the ${TOOL_MANIFEST.length - keyed} storefront and scan tools will work and the rest will not`}`,
  );
}

main().catch((error) => {
  console.error("Fatal error starting Cresva MCP Server:", error);
  process.exit(1);
});
