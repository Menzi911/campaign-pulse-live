# Campaign Pulse

Interactive marketing investment intelligence app — *from campaign activity to
real-time marketing decisions*. Built for the Sanlam Marketing & CX brief:
ROI per campaign/team/area, verified-digital vs call-centre-allocated lead
attribution, live underperformance detection, journey drop-off analysis, spend
simulation and a recorded decision loop.

## Run it

No build step, no dependencies. Serve the folder statically:

```powershell
& "C:\Users\User\.tools\node20\node.exe" server.js
# → http://localhost:3020
```

(Any static server works; opening index.html directly also works in most browsers.)

**If the dashboards ever show all zeros**, your browser cached a stale mix of the
JS files. `server.js` now sends `no-store` and the assets are version-tagged, so
this shouldn't recur — but to clear an already-cached bad copy once, **hard-refresh**
(Ctrl+Shift+R). Zeros = stale cache, never real data (the data is generated in the
browser on every load).

## Products & segments

The real taxonomy is in **`js/config.js`** (kept verbatim as provided):
products `funeral`, `retirement_annuity`, `life`, `savings`; segments
`Young_Earners`, `Family_Providers`, `existing_policyholder`,
`affluent_professsionals`, `mass_market_funeral`, `pre_retires`. To rename,
edit those two lists plus the `product:`/`segments:` references in
`CAMPAIGN_DEFS`; everything regenerates on reload.

## Live mode

The board is anchored to your **real wall clock**. On load, today is
pre-populated from 08:00 up to the current time (floored to mid-afternoon so
it's always a believable half-day+, even first thing in the morning), and the
stream continues live from there. Home always shows a **"Today so far — live"**
card whose cumulative funnel chart climbs through the day; pick **"Today (live)"**
in the time filter to scope every dashboard to today.

`js/live.js` runs a simulated intraday clock from "now":

- New leads arrive per campaign at realistic business-hours rates; each lead's
  downstream funnel events (delivered → opened → clicked → application →
  policy issued) fire later on the same clock (compressed same-day timing).
- Today's spend accrues minute by minute, so live ROI is honest.
- The **ticker bar** streams every event (click a chip to open that campaign),
  with today's running totals, a sim clock, pause/resume and 1×/3×/10× speed.
- Dashboards **auto-refresh every ~5s** on Home, Explorer, Attribution,
  Journeys and Accountability — paused while you're interacting (typing,
  clicking, adjusting sliders) and resumed after ~8s idle. Insights re-detect
  every 90s. Simulator/Insights/GEAR don't auto-refresh (decision surfaces).
- At day end the stream stops with a "replay day" control (reload).

## Live AI analyst (real Claude agent)

By default the AI Insight Engine is rule-based (runs entirely in the browser).
You can optionally wire it to a **real Claude analyst agent** that reads the live
intraday stream and streams genuine insights in as they happen.

**Architecture** — the agent can't run in the browser (the API key would be
exposed), so there's a small backend in `live-server/`. `js/ailive.js` snapshots
today's evolving state (per-campaign funnel, CC-share, open-rate movement, recent
events) every `AI_TICK_SECONDS` and POSTs it to `live-server /analyze`, which is
one Claude call (`claude-opus-4-8`, adaptive thinking, strict JSON schema)
returning 0–3 actionable insights — attribution inflation, live fatigue,
deliverability, drop-off, budget bleed, scale wins. They appear in AI Insights
(tagged `LIVE AI`), Home alerts, the nav badge and a toast; a sidebar pill shows
the analyst's connection state.

**Fallback:** if no backend is configured or it's unreachable, the rule-based
engine runs unchanged — so the public GitHub Pages demo works standalone.

### Run the backend locally

```powershell
cd live-server
npm install                      # or reuse ../../marketing-intel-demo/node_modules
node server.js                   # -> http://localhost:3021  (reads ANTHROPIC_API_KEY)
```

Then, in the app's browser console (one-time, no file edit):

```js
localStorage.setItem('cp_live_url', 'http://localhost:3021'); location.reload();
```

The key is read from `live-server/.env` or, as a fallback, the sibling
`marketing-intel-demo/.env`. It never reaches the browser.

### Deploy it (so another PC can use the live AI)

The frontend is on GitHub Pages; the backend needs a host that holds the secret
key. A Render Blueprint is included (`render.yaml`):

1. On render.com: New -> Blueprint -> connect the `Menzi911/campaign-pulse` repo
   -> Apply (uses `campaign-pulse/live-server`).
2. In the service's Environment tab, set `ANTHROPIC_API_KEY` (secret).
3. Copy the service URL (e.g. `https://campaign-pulse-live.onrender.com`) into
   `js/config.js` -> `LIVE_BACKEND_URL`, commit and push. GitHub Pages redeploys
   and the live AI works from any PC.

Model/cost: each tick is one `claude-opus-4-8` call (~40s, adaptive thinking),
throttled to every 45s and only while the tab is visible. Switch to
`claude-haiku-4-5` or `claude-sonnet-5` in `live-server/agent.js` (or the
`CP_MODEL` env var) for cheaper/faster ticks. Render's free tier sleeps when
idle; the first request after a nap wakes it (the frontend shows "connecting"
until it responds).

## Simulated data

`js/gen.js` generates ~25k individual lead records over 90 days with a seeded
PRNG (reproducible). **Each lead carries the full event timeline**:

| Field | Meaning |
|---|---|
| `sentAt` | message send timestamp (business-hours weighted) |
| `delivered` | true/false |
| `openedAt` | timestamp or null |
| `clickedAt` | timestamp or null |
| `applicationSubmitted` / `appliedAt` | true/false + timestamp |
| `policyIssued` / `issuedAt` | true/false + timestamp |
| `premium` | annualised premium (ZAR) if issued |
| plus | campaign, channel, segment, region, product, team, business area, lead source (Verified Digital / Call-Centre Allocated), agent |

### Planted stories the AI Insight Engine discovers

1. **Funeral Cover Digital Drive** — 43% call-centre allocated leads inflating "digital" ROI (attribution hero story)
2. **Life Cover Winter Push** / **WhatsApp Reactivation** — budget-capped winners → scale opportunities
3. **Income Protection Always-On** — creative fatigue decaying *while live*
4. **Education Saver Awareness** — display budget bleeder (−98% ROI)
5. **Retirement Annuity Booster** — email deliverability collapse in the last 3 weeks
6. **Tax-Free Savings Sprint** — Young Professionals abandon at the application step

## Views

- **Home** — executive KPI cards, global filter bar, natural-language Q bar (answers are interactive visuals)
- **Campaign Explorer** — drill into any campaign, compare side-by-side, trends, channel/segment/attribution breakdowns
- **ROI Simulator** — drag budget sliders; diminishing-returns projections; one-click optimal reallocation (total budget held constant)
- **Attribution Investigator** — digital vs call-centre split, variance per campaign, per-agent allocation quality, live attribution-weighting slider (applies app-wide)
- **Customer Journeys** — clickable funnel with lost-revenue estimates and interventions; A/B morph slider across time/campaign/segment/channel
- **AI Insights** — anomaly detections with confidence scores; accept / reject / note with commentary; drill to underlying data + comparable historical events
- **Accountability** — Business Area → Team → Campaign → Channel → Segment → Agent drill table with alerts and recommendations
- **GEAR Loop** — Generate / Enhance / Apply / Refine, each phase showing live examples; Refine tracks accepted decisions vs projection
- **Decision History** — the local decision system of record

Personalisation (filter prefs, saved views, decision history, attribution
weighting) persists in `localStorage` per browser profile.
