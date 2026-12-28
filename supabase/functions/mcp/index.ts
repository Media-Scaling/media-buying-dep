/**
 * Media Buying Hub: remote MCP server for the Claude connector (Client Partners).
 *
 * Supabase Edge Function `mcp`, Streamable HTTP. Auth follows Supabase's documented MCP
 * path: Supabase Auth is the OAuth 2.1 server; `withOAuthProtectedResource()` serves the
 * protected resource metadata and adds `WWW-Authenticate: Bearer resource_metadata="..."`
 * to every 401; `withSupabase({ auth: 'user' })` verifies the caller's access token
 * (project JWKS, ES256) and gives a Supabase client scoped to that user. Every tool runs
 * through that client only, so RLS and the clients triggers decide what each role may do.
 * The secret-key client (`supabaseAdmin`) is never used.
 *
 * `verify_jwt = false` in supabase/config.toml: the gateway must let the unauthenticated
 * discovery requests through; the gate below does the verification.
 *
 * Docs: docs/CLAUDE_CONNECTOR.md. Tool logic: ./tools.ts.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createMcpHandler, McpServer } from "npm:@modelcontextprotocol/server@2.4.0";
import { pipeline } from "npm:@supabase/middleware@1.0.0";
import { withOAuthProtectedResource, withSupabase } from "npm:@supabase/server@1.10.0";
import { z } from "npm:zod@^4.3.6";

import { supabaseDb } from "./db.ts";
import {
  createClient,
  explainDbError,
  getClient,
  getClientResults,
  listMyClients,
  listOptions,
  loadCaller,
  ONBOARDING_FORMS,
  OFFERS,
  ToolError,
  updateClient,
  type ToolContext,
} from "./tools.ts";

const APP_URL = Deno.env.get("HUB_APP_URL") ?? "https://media-buying-dep-media-scaling.vercel.app";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

async function run(
  context: () => Promise<ToolContext>,
  work: (ctx: ToolContext) => Promise<unknown>,
): Promise<ToolResult> {
  try {
    const result = await work(await context());
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  } catch (error) {
    const known = explainDbError(error);
    if (!(error instanceof ToolError)) console.error("mcp tool failed", error);
    return { content: [{ type: "text", text: known.message }], isError: true };
  }
}

const amount = z
  .union([z.number(), z.string()])
  .nullable()
  .optional()
  .describe('Amount in USD: 5000 or "$5,000.00". null clears it.');

const expectedLaunchDate = z
  .string()
  .nullable()
  .optional()
  .describe(
    "Expected ads launch: the day the client's ads should go live, YYYY-MM-DD, e.g. " +
      "2027-01-05. " +
      "A Client Partner can give it only when creating the client; after that only Media " +
      "Buyers and above change it. null clears it.",
  );

const detailShape = {
  niche: z
    .string()
    .nullable()
    .optional()
    .describe("Niche name from list_options (niches). null clears it."),
  ticket: amount.describe('Ticket (USD): 5000 or "$5,000.00". null clears it.'),
  close_model: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Close model name from list_options (close_models). It decides the client's checklist " +
        "(the stage requirements that apply). Once set it can't be cleared (null is refused).",
    ),
  crm: z
    .string()
    .nullable()
    .optional()
    .describe("CRM name from list_options (crms). null clears it."),
  monthly_ad_budget: amount.describe('Monthly ad budget (USD): 10000 or "$10,000.00".'),
  ad_account_id: z
    .string()
    .nullable()
    .optional()
    .describe("Meta ad account ID, e.g. act_123456789. null clears it."),
  onboarding_form: z
    .string()
    .nullable()
    .optional()
    .describe(`Onboarding form status: ${ONBOARDING_FORMS.join(", ")}. null clears it.`),
  links: z
    .string()
    .nullable()
    .optional()
    .describe("Links field: free text, one link per line. Replaces the whole field."),
};

function buildServer(context: () => Promise<ToolContext>) {
  const server = new McpServer({ name: "media-buying-hub", version: "1.0.0" });

  server.registerTool(
    "list_my_clients",
    {
      title: "List my clients",
      description:
        "List the Media Buying Hub clients you can see (a Client Partner sees only their own " +
        "clients). Returns id, name, company, status, stage, Client Partner, Media Buyer, last " +
        "update, expected ads launch (expected_launch_date), ads live since (launched_on) and " +
        "ads launch status (launched = ads live, overdue = ads launch overdue, on_track, " +
        "no_date = no ads launch date) with days the ads launch is overdue. Use it to find a client's id before " +
        "get_client or update_client.",
      inputSchema: z.object({
        search: z
          .string()
          .optional()
          .describe("Optional text to filter by client name or company (case-insensitive)."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ search }) => run(context, (ctx) => listMyClients(ctx, search)),
  );

  server.registerTool(
    "get_client",
    {
      title: "Get client details",
      description:
        "Get all Details fields of one client: Name, Company, Offer, Niche, Ticket, Close model, " +
        "CRM, Monthly ad budget, Ad account ID, Onboarding form, Status, Stage, Client Partner, " +
        "Media Buyer, Links, Expected ads launch, Ads live since, ads launch status (launched = " +
        "ads live, overdue = ads launch overdue, on_track, no_date = no ads launch date) and " +
        "days the ads launch is overdue, plus a link to the client page in the " +
        "Hub. Give client_id " +
        "(preferred) or name; a name or company that matches more than one client returns the " +
        "matches so you can retry with client_id.",
      inputSchema: z.object({
        client_id: z.string().optional().describe("Client id from list_my_clients."),
        name: z.string().optional().describe("Client name or company, when the id is unknown."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => run(context, (ctx) => getClient(ctx, input)),
  );

  server.registerTool(
    "get_client_results",
    {
      title: "Get client results",
      description:
        "Get one client's results for a period, from the daily performance reports the Media " +
        "Buyer logs in the Hub (the numbers of the Reports screen, same formulas), compared " +
        "with the previous period as the Reports screen defines it: a full calendar month " +
        "vs the full month before (Nov 1-30 vs Oct 1-31); a range from the 1st inside one " +
        "month vs the same days of the previous month (Dec 1-7 vs Nov 1-7); any other range " +
        "vs the same number of days right before it (Dec 3-9 vs Nov 26-Dec 2). " +
        "from and to are required: if the user did not say which period, ask them first; " +
        "never pick one yourself. Metrics: spend, impressions, clicks, page_views, leads, " +
        "booked_calls, sales, revenue, ctr, cpc, cpl, cost_per_booking, connect_rate, " +
        "opt_in_rate, booking_rate, close_rate, cost_per_sale, roas (units in `units`; " +
        "percent values are already x100, roas is revenue/spend). Each metric has current, " +
        "previous and change_pct. null means not reported or not computable (no data is not " +
        "zero): when `note` says no reports were logged, tell the user that instead of " +
        "showing zeros. Give client_id (preferred) or name, as in get_client.",
      inputSchema: z.object({
        client_id: z.string().optional().describe("Client id from list_my_clients."),
        name: z.string().optional().describe("Client name or company, when the id is unknown."),
        from: z.string().describe("First day of the period, YYYY-MM-DD (inclusive)."),
        to: z.string().describe("Last day of the period, YYYY-MM-DD (inclusive)."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => run(context, (ctx) => getClientResults(ctx, input)),
  );

  server.registerTool(
    "list_options",
    {
      title: "List field options",
      description:
        "List the allowed values for list fields: offers, niches, close models, CRMs, client " +
        "statuses, onboarding form values and (for Media Buyers and above) Client Partners. " +
        "Call it before create_client or update_client and use these exact names.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => run(context, (ctx) => listOptions(ctx)),
  );

  server.registerTool(
    "create_client",
    {
      title: "Create client",
      description:
        "Create a new client in the Media Buying Hub. Required: name (the client person), " +
        "company, offer and close_model. The client starts in the Onboarding stage with the default status. " +
        "A Client Partner is always set as the new client's Client Partner and cannot choose " +
        "a Media Buyer (the Media Buying team assigns one). Media Buyers, managers and admins " +
        "must also give client_partner. Every role must give close_model: it decides the " +
        "client's checklist (which stage requirements apply). Optional expected_launch_date " +
        "(YYYY-MM-DD), the expected " +
        "ads launch (the day the ads should go live): a Client Partner can set it only here, " +
        "at creation. Check list_my_clients first so you don't " +
        "create a " +
        "duplicate, and confirm the details with the user before calling.",
      inputSchema: z.object({
        name: z.string().describe("Client name (the person), e.g. Jane Doe."),
        company: z.string().describe("Client company, e.g. Bluefin Health."),
        offer: z.string().describe(`Offer: ${OFFERS.join(", ")}.`),
        client_partner: z
          .string()
          .optional()
          .describe(
            "Client Partner name from list_options. Required for Media Buyers and above; " +
              "leave it out when you are the Client Partner.",
          ),
        ...detailShape,
        close_model: z
          .string()
          .describe(
            "Close model name from list_options (close_models). Required: it decides the " +
              "client's checklist (which stage requirements apply).",
          ),
        expected_launch_date: expectedLaunchDate,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (input) => run(context, (ctx) => createClient(ctx, input)),
  );

  server.registerTool(
    "update_client",
    {
      title: "Update client details",
      description:
        "Change Details fields of one of your clients and return the updated client. Fields: " +
        "name, company, offer, niche, ticket, close_model, crm, monthly_ad_budget, " +
        "ad_account_id, onboarding_form, status, links, expected_launch_date, launched_on. Send " +
        "only the fields that change; null clears an optional field (close_model can't be " +
        "cleared). Only Media Buyers and " +
        "above can change expected_launch_date (expected ads launch) or launched_on (ads live " +
        "since) (a Client Partner gets 'Not " +
        "allowed for your role'). Stage, Media Buyer and Client Partner cannot be changed " +
        "here. Use names from list_options for niche, close_model, crm and status.",
      inputSchema: z.object({
        client_id: z.string().describe("Client id from list_my_clients."),
        fields: z
          .object({
            name: z.string().optional().describe("Client name (the person)."),
            company: z.string().optional().describe("Client company."),
            offer: z
              .string()
              .optional()
              .describe(`Offer: ${OFFERS.join(", ")}.`),
            status: z.string().optional().describe("Status name from list_options (statuses)."),
            ...detailShape,
            expected_launch_date: expectedLaunchDate,
            launched_on: z
              .string()
              .nullable()
              .optional()
              .describe(
                "Ads live since: the day the client's ads went live or are scheduled to start, " +
                  "YYYY-MM-DD (a future date means scheduled). Set " +
                  "automatically when the client moves from Go live to Optimize; Media Buyers " +
                  "and above can correct it. null clears it.",
              ),
          })
          .catchall(z.unknown())
          .describe("Only the fields to change."),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ client_id, fields }) =>
      run(context, (ctx) => updateClient(ctx, client_id, fields as Record<string, unknown>)),
  );

  return server;
}

Deno.serve(
  pipeline(
    [withOAuthProtectedResource(), withSupabase({ auth: "user" })],
    async (req, { supabase, userClaims }) => {
      const db = supabaseDb(supabase);
      let caller: ToolContext | null = null;
      // The caller's profile is read once per request, only when a tool runs.
      const context = async () => {
        caller ??= { db, caller: await loadCaller(db, userClaims?.id), appUrl: APP_URL };
        return caller;
      };
      const handler = createMcpHandler(() => buildServer(context), {
        onerror: (error: unknown) => console.error("MCP request failed", error),
      });
      return handler.fetch(req);
    },
  ),
);
