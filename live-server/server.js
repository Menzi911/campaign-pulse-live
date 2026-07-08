// =====================================================================
// Campaign Pulse — live AI analyst backend
// Holds the ANTHROPIC_API_KEY server-side (never exposed to the browser)
// and answers POST /analyze with real Claude-generated live insights.
// CORS-open so the GitHub Pages frontend can call it from any PC.
//
//   Local:  node server.js            -> http://localhost:3021
//   Cloud:  Render reads ANTHROPIC_API_KEY from a secret env var (render.yaml)
// =====================================================================

const http = require("http");
const fs = require("fs");
const path = require("path");

// ---- env: process.env first, then a local .env, then the sibling demo's .env
function loadEnv() {
  if (process.env.ANTHROPIC_API_KEY) return;
  const candidates = [
    path.join(__dirname, ".env"),
    path.join(__dirname, "..", "..", "marketing-intel-demo", ".env"),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
    if (process.env.ANTHROPIC_API_KEY) return;
  }
}
loadEnv();

const { makeClient, analyze, generate, AGENTS, MODEL } = require("./agent");
const client = makeClient();
const PORT = process.env.PORT || 3021;

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}
function sendJson(res, code, obj) {
  cors(res);
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}
function readJson(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let buf = "";
    req.on("data", (c) => {
      buf += c;
      if (buf.length > limit) { reject(new Error("payload too large")); req.destroy(); }
    });
    req.on("end", () => { try { resolve(buf ? JSON.parse(buf) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

let inFlight = 0;

const server = http.createServer(async (req, res) => {
  const url = req.url.split("?")[0];

  if (req.method === "OPTIONS") { cors(res); res.writeHead(204); return res.end(); }

  if (req.method === "GET" && (url === "/" || url === "/health")) {
    return sendJson(res, 200, {
      service: "campaign-pulse-live",
      status: "ok",
      ai: client ? "ready" : "no-key",
      agents: AGENTS,
      time: new Date().toISOString(),
    });
  }

  if (req.method === "POST" && url === "/generate") {
    if (!client) return sendJson(res, 503, { error: "No ANTHROPIC_API_KEY configured.", leads: [] });
    if (inFlight >= 4) return sendJson(res, 429, { error: "Stream busy.", leads: [] });
    inFlight++;
    try {
      const body = await readJson(req);
      if (!body.context) return sendJson(res, 400, { error: "Missing 'context'.", plan: [] });
      const started = Date.now();
      const { plan, highlights, usage, agent } = await generate(client, body.context);
      const planned = plan.reduce((s, p) => s + (Math.max(0, p.newLeads | 0)), 0);
      console.log(`[generate] plan=${plan.length} campaigns / ~${planned} leads, ${highlights.length} highlight(s) in ${((Date.now() - started) / 1000).toFixed(1)}s (${usage?.output_tokens ?? "?"} out tok)`);
      return sendJson(res, 200, { plan, highlights, agent, generatedAt: new Date().toISOString() });
    } catch (err) {
      console.error("[generate] error:", err.message || err);
      return sendJson(res, 500, { error: err.message || "generation failed", leads: [] });
    } finally {
      inFlight--;
    }
  }

  if (req.method === "POST" && url === "/analyze") {
    if (!client)
      return sendJson(res, 503, { error: "No ANTHROPIC_API_KEY configured on the server.", insights: [] });
    if (inFlight >= 4)
      return sendJson(res, 429, { error: "Analyst busy — try again shortly.", insights: [] });
    inFlight++;
    try {
      const body = await readJson(req);
      if (!body.snapshot) return sendJson(res, 400, { error: "Missing 'snapshot'.", insights: [] });
      const started = Date.now();
      const { insights, usage, agent } = await analyze(client, body.snapshot, body.recentTitles || []);
      console.log(
        `[analyze] ${insights.length} insight(s) in ${((Date.now() - started) / 1000).toFixed(1)}s ` +
        `(${usage?.output_tokens ?? "?"} out tok)`
      );
      return sendJson(res, 200, { insights, agent, generatedAt: new Date().toISOString() });
    } catch (err) {
      console.error("[analyze] error:", err.message || err);
      return sendJson(res, 500, { error: err.message || "analysis failed", insights: [] });
    } finally {
      inFlight--;
    }
  }

  sendJson(res, 404, { error: "not found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Campaign Pulse live analyst on http://0.0.0.0:${PORT}`);
  console.log(client ? `Mode: LIVE AI (${MODEL})` : "Mode: NO API KEY — /analyze returns 503");
});
