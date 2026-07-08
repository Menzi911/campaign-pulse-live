// =====================================================================
// Campaign Pulse — live AI analyst agent
// A single Claude call that watches the intraday event stream and returns
// real-time insights (structured JSON). Reuses the proven pattern from
// marketing-intel-demo/src/agents.js: role-specific system prompt,
// adaptive thinking, strict json_schema so the frontend never breaks on
// malformed output.
// =====================================================================

const Anthropic = require("@anthropic-ai/sdk");

// Per the claude-api skill's default; matches the sibling demo. Swap to
// claude-haiku-4-5 or claude-sonnet-5 here if you want cheaper/faster ticks.
const MODEL = process.env.CP_MODEL || "claude-opus-4-8";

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
    "You are the real-time AI analyst inside Campaign Pulse, a marketing investment " +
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
    max_tokens: 2500,
    thinking: { type: "adaptive" },
    system: systemPrompt(),
    messages: [{ role: "user", content: prompt }],
    output_config: { format: { type: "json_schema", schema: insightSchema } },
  });
  const msg = await stream.finalMessage();
  const text = msg.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error(`empty response (stop_reason=${msg.stop_reason})`);
  const parsed = JSON.parse(text);
  return { insights: parsed.insights || [], usage: msg.usage, model: MODEL };
}

module.exports = { makeClient, analyze, MODEL };
