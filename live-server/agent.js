// =====================================================================
// Campaign Pulse — live AI analyst agent
// A single Claude call that watches the intraday event stream and returns
// real-time insights (structured JSON). Reuses the proven pattern from
// marketing-intel-demo/src/agents.js: role-specific system prompt,
// adaptive thinking, strict json_schema so the frontend never breaks on
// malformed output.
// =====================================================================

const Anthropic = require("@anthropic-ai/sdk");

const MODEL = process.env.CP_MODEL || "claude-sonnet-5";

// The two named agents behind Campaign Pulse's live mode. The UI shows these
// names — never the underlying model.
const AGENTS = {
  stream: { name: "Lwazi", role: "Live Stream" },     // authors the live event feed
  analyst: { name: "Ayanda", role: "Live Analyst" },  // reads the feed, surfaces insights
};

const CURRENCY_RULE =
  "All monetary amounts are South African Rand (ZAR). Always write amounts with the R " +
  "prefix (e.g. R1,250 or R48.5k) — never dollars or the $ sign.";

const insightSchema = {
  type: "object",
  additionalProperties: false,
  required: ["insights"],
  properties: {
    insights: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["severity", "kind", "title", "body", "recommendation", "confidence"],
        properties: {
          severity: { type: "string", enum: ["critical", "serious", "warning", "good"] },
          kind: {
            type: "string",
            enum: ["attribution", "fatigue", "deliverability", "dropoff", "bleeder", "scale", "surge", "other"],
          },
          campaign: { type: "string" }, // optional — omit for portfolio-level insights
          title: { type: "string" },
          body: { type: "string" },
          recommendation: { type: "string" },
          confidence: { type: "number" }, // 0..1
        },
      },
    },
  },
};

function systemPrompt() {
  return (
    "You are " + AGENTS.analyst.name + ", the real-time AI analyst inside Campaign Pulse, a marketing investment " +
    "intelligence app for Sanlam's Marketing & CX teams. You watch the LIVE intraday " +
    "stream of campaign events (leads arriving, opens, clicks, applications submitted, " +
    "policies issued) as the business day unfolds, and surface only genuinely notable, " +
    "ACTIONABLE movements a marketing lead should see right now.\n\n" +
    "What matters most (the pains this app solves):\n" +
    "• Attribution honesty — call-centre-allocated leads inflating 'digital' numbers; " +
    "flag when a campaign's call-centre share is high and its verified-digital conversion " +
    "diverges.\n" +
    "• Live creative fatigue — open/click rates decaying within the day while spend continues.\n" +
    "• Deliverability collapse — delivered rate dropping on messaging channels.\n" +
    "• Funnel drop-off — a segment abandoning at the application step.\n" +
    "• Budget bleed — spend with almost no issued policies.\n" +
    "• Scale wins / surges — a capped campaign or segment outperforming; worth more budget.\n\n" +
    "Rules: return 0–3 insights per tick — quality over quantity. Only report something a " +
    "human would act on this hour; if nothing is notable, return an empty list. Quote the " +
    "actual numbers from the snapshot (shares, rates, counts, rands). Be specific and " +
    "concise — one or two sentences per field, no preamble. 'severity': good = a positive " +
    "opportunity, warning = watch, serious = acting soon, critical = act now. 'confidence' " +
    "is 0–1. Name the exact campaign in 'campaign' unless the insight is portfolio-wide. " +
    "Do not repeat insights you were told were already shown (see RECENTLY SHOWN). " +
    CURRENCY_RULE
  );
}

function makeClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
}

// snapshot: the live intraday state built by the frontend (js/ailive.js).
// recentTitles: titles already on screen, so the agent doesn't repeat itself.
async function analyze(client, snapshot, recentTitles = []) {
  const prompt =
    "LIVE INTRADAY SNAPSHOT (today so far — this is the real event stream, as of " +
    `${snapshot.asOf}):\n` +
    JSON.stringify(snapshot) +
    "\n\nRECENTLY SHOWN (do not repeat these):\n" +
    (recentTitles.length ? recentTitles.map((t) => "• " + t).join("\n") : "(none yet)") +
    "\n\nReturn the insights JSON now.";

  const stream = client.messages.stream({
    model: MODEL,
    max_tokens: 5000, // leave headroom for adaptive thinking + the JSON
    thinking: { type: "adaptive" },
    system: systemPrompt(),
    messages: [{ role: "user", content: prompt }],
    output_config: { format: { type: "json_schema", schema: insightSchema } },
  });
  const msg = await stream.finalMessage();
  const text = msg.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error(`empty response (stop_reason=${msg.stop_reason})`);
  const parsed = JSON.parse(text);
  return { insights: parsed.insights || [], usage: msg.usage, agent: AGENTS.analyst };
}

// =====================================================================
// Generator agent (Lwazi) — authors the live event feed.
// Given the current time and the campaign roster, returns a batch of new
// leads (each with a resolved funnel outcome) for the next interval. The
// frontend plays them out on the live clock, so the ticker + dashboards are
// driven by the agent instead of the client-side PRNG.
// =====================================================================

// Lwazi returns a PLAN for the window — how many new leads each campaign gets,
// the call-centre share to apply, and a few notable "highlight" events. The
// client instantiates the plan (reliable volume) while the agent authors the
// feed's shape and story every cycle.
const streamSchema = {
  type: "object",
  additionalProperties: false,
  required: ["plan"],
  properties: {
    plan: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["campaignId", "newLeads", "ccShareThisBatch"],
        properties: {
          campaignId: { type: "string" },
          newLeads: { type: "integer" },        // new leads this campaign gets this window
          ccShareThisBatch: { type: "number" }, // 0..1 call-centre share to apply now
          note: { type: "string" },             // what's happening (surge, fatigue dip, etc.)
        },
      },
    },
    highlights: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["campaignId", "kind", "segment", "channel", "source"],
        properties: {
          campaignId: { type: "string" },
          kind: { type: "string", enum: ["applied", "issued"] },
          segment: { type: "string" },
          channel: { type: "string" },
          source: { type: "string", enum: ["Verified Digital", "Call-Centre Allocated"] },
          premium: { type: "number" },
          note: { type: "string" },
        },
      },
    },
  },
};

function streamSystem() {
  return (
    "You are " + AGENTS.stream.name + ", the live event-stream director for Campaign Pulse, Sanlam's " +
    "marketing intelligence app. Each cycle you DIRECT the real-time feed for the next window — " +
    "the ticker and every dashboard render what you plan.\n\n" +
    "Given the current time and the campaign roster (channels, segments, call-centre share, and " +
    "each campaign's known situation), return a plan:\n" +
    "• 'plan': one entry per ACTIVE campaign — 'newLeads' (how many new leads it gets this window) " +
    "and 'ccShareThisBatch' (0..1 call-centre-allocated share to apply). Weight volume toward busier " +
    "campaigns; honour each campaign's call-centre tendency (some are heavily allocated — that's the " +
    "attribution story). Reflect situations: a fatigued campaign gets fewer/slower leads, a capped " +
    "winner stays strong, a deliverability issue dips, etc. Use 'note' to say what's happening.\n" +
    "• 'highlights': 0–4 notable events to surface prominently (a fresh application or an issued " +
    "policy) — real campaignId/segment/channel/source, 'premium' when issued.\n" +
    "Only use campaignId/segment/channel values from the roster. " + CURRENCY_RULE
  );
}

async function generate(client, context) {
  const total = Math.max(6, Math.min(30, context.count || 16));
  const prompt =
    "CURRENT TIME: " + context.timeLabel + " (hour " + context.hour + "). Window: next " +
    context.intervalSec + " seconds — plan about " + total + " new leads TOTAL across the roster.\n\n" +
    "CAMPAIGN ROSTER:\n" + JSON.stringify(context.campaigns) +
    "\n\nRECENT ACTIVITY:\n" + JSON.stringify(context.recent || []) +
    "\n\nReturn the plan JSON now.";
  const stream = client.messages.stream({
    model: MODEL,
    max_tokens: 3000,
    thinking: { type: "adaptive" },
    system: streamSystem(),
    messages: [{ role: "user", content: prompt }],
    output_config: { format: { type: "json_schema", schema: streamSchema } },
  });
  const msg = await stream.finalMessage();
  const text = msg.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error(`empty response (stop_reason=${msg.stop_reason})`);
  const parsed = JSON.parse(text);
  return { plan: parsed.plan || [], highlights: parsed.highlights || [], usage: msg.usage, agent: AGENTS.stream };
}

module.exports = { makeClient, analyze, generate, AGENTS, MODEL };
