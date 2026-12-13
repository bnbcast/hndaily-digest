# Hao Grid — expand significantly, stay $0/month

> Synthesized Dec 2026 from three research passes (free-infra quota audit,
> feature gaps vs. worldmonitor/osiris/Crucix/world-intel-mcp/ShadowBroker,
> next-level UI audit) against official vendor docs. Companion to
> `FREE-STREAMING.md` (architecture + social reality).
>
> **Rule zero:** stay on Cloudflare *Free* — limits fail closed with errors
> (HTTP 1027 etc.), they never bill. The moment a paid/egress-priced service
> enters the hot path, $0 dies. All items below are $0 on free tiers.

## Where the ceilings actually are (verified free limits)

| Limit | Free value | You now | Breaks at |
|---|---|---|---|
| Workers requests/day | 100,000 | cron 1,440/day @ `*/1` + ~1,440/tab-day polling | ~34 tabs @30s polling (pause polling when tab hidden!) |
| Worker CPU / invocation | 10 ms | regex parse ≤10 items × ≤12 feeds — **measure in Workers Logs** (free 0.5 GB/day) before raising caps | parse-heavy feeds; shard across invocations, never bigger invocations |
| D1 queries/invocation | 50 (`DB.batch()` = 1) | **fixed**: batch per feed (was up to 120 — latent bug) | — |
| D1 rows written/day | 100,000 | ~3,144 expected fetches/day (57-feed pack), mostly duplicate no-ops | ~100k *unique new*/day (~192 all-new feeds) |
| D1 storage | 500 MB/DB, 5 GB acct | retention now prunes to newest 20,000 rows (~24 MB) in cron | never, with prune; never store full article bodies |
| Pages static | unlimited requests | React build only | 500 builds/mo, 25 MiB/file |
| Resend email | 3,000/mo, **100/day hard cap** | digest + High/Critical only | per-signal email storms |
| Telegram bot | free, ~1 msg/s/chat | throttle + respect 429 `retry_after` | burst storms |
| Discord webhook | parse `X-RateLimit-*`; 10k invalid/10min → IP ban | drop dead webhooks (404), digest in ≤2,000-char messages | retry storms |
| Supabase (trap) | 5 GB/mo egress free | **avoid for read hot-path**: 30s polling burns it in ~44 days/tab | egress bill $25/mo |

Next tiers when you approach them, in order: cache/ETag on `/api/signals`
(done in Worker) → category-sharded crons (5 free triggers) → batched
Queues (10k ops/day ≈ 3,333 msgs/day — enqueue per *run*, not per poll) →
R2 for evidence/media (10 GB free, confirm billing behaviour in dashboard
first) → Durable Objects past ~30 readers → Supabase Edge (2s CPU) only for
individual monster feeds. Sharing read-only with a few people: keep
`/api/signals` public-read, gate writes behind Cloudflare Access on a
custom domain (users-cap unverified — confirm at signup). Backups are free:
D1 Time Travel (7-day restore, always on) + weekly `wrangler d1 export`.
Monitoring freebies: Healthchecks.io (20 jobs) dead-man on cron success +
UptimeRobot (50 monitors) on `/api/health` + a freshness check
(`max(published_at)` older than ~2× slowest cadence = feeds all dead).

## Already shipped (this session)

- **Infra fixes**: `DB.batch()` per feed, `*/1` cron + deterministic
  per-feed stagger (kills minute-0 starvation), ETag/304 + explicit columns
  on `/api/signals`, 20k-row D1 retention prune.
- **Signal Desk**: time ranges w/ counts, category/priority/sort filters,
  unread dots + filter, readable pane (prev/next, grouped meta), density
  toggle, keyboard nav (`j/k`, `/`, `1–6`, `u`), filter persistence.
- **Quick wins implemented**: CSV/JSON/Markdown export of filtered view +
  Copy-link (shareable URL state: `?time=7d&category=AI&unread=1…`),
  star/bookmark signals + Starred filter, trending-keywords strip
  (24h vs prior 24h) + “new since last visit”, missing select options
  (`Education`, credibility 1 & 5, `edge_matches` rule), broken
  `border-[ACCENTH]/60` class from the token sweep.

## Roadmap — next, in order

Effort: S <1h · M 1–3h · L half-day+. All $0, no new paid anything.

### P0 — daily-driver upgrades (weekend-sized each)

| # | Item | Why / peers | Effort |
|---|---|---|---|
| 1 | **⌘K command palette** (views, actions, jump-to-signal/dossier) + toolbar search button; `?` shortcuts sheet; `g`+key view jumps | worldmonitor's signature nav; you already have j/k reading | M |
| 2 | **Sheet focus system** (`useSheet` hook): trap, autofocus, focus-return, scroll-lock, backdrop close, sticky footer in LogSignal; reuse for palette/help | current sheet leaks Tab/Esc focus; failed submit loses draft (P1-12: awaited submit + draft autosave) | S–M |
| 3 | **Shell badges**: unread/new-since-open count on sidebar Signals row + mobile tab bar, `aria-live` “N new signals”, pill in SignalDesk (never auto-scroll your reading) | SSE arrivals are currently silent outside SignalDesk | S–M |
| 4 | **Mobile master-detail reading**: tap → full-pane inspector with Back + 44px prev/next; hide Grade/Status/Time columns <md (meta line already carries them) | current mobile flow is a scroll-jump; table forces sideways scroll | S–M |
| 5 | **Source health analytics** in Network Nodes: worst-first (overdue >2× cadence, consecutive errors, items/day, verified ratio) + `lastPolledIso` relative times | Crucix Source Integrity; fields already stored, only labels shown today | S |
| 6 | **Digest preview + send-now + hour picker** in Stack Planner (reuse `buildDigestPayload`; env var → UI) | the daily brief is the core ritual in every peer; currently invisible | S |
| 7 | **Active-filter chips** + built-in presets (Triage, Critical now, Verified today, Orphans) + clear-search × | resetting 6 filters is currently manual archaeology | M |

### P1 — differentiators (2–5 days each, still $0)

| # | Item | Notes |
|---|---|---|
| 8 | **Flat Leaflet map** (OSM tiles, category markers, layer toggles) | biggest visual gap vs every peer; step 1 = region→centroid dict + stop dropping USGS lat/lon in `feedParser.ts`; step 2 = cached Nominatim (1 req/s). Leaflet suffices (world-intel-mcp ships Leaflet, not deck.gl) |
| 9 | **Saved searches + generalized alert rules** `{keywords,category,priority,status,dossier} → channels` replacing 6 fixed rules | worldmonitor Custom Monitors; your watch-keywords already half-implement it |
| 10 | **Auto-corroboration clusters** (Jaccard title similarity → “N outlets · first seen”) + evidence timeline | world-intel-mcp does this; manual corroboration alone never scales |
| 11 | **Timeline/volume bars** (pure divs, no chart lib) under metric strip: hourly@24h, daily@7–90d, weekly@1y, verified segment stacked | answers “what changed?” at a glance |
| 12 | **RSS-out endpoint + OPML export/import** (`GET /api/signals.rss`, regex OPML parse) | turns your firehose into glue for phones/readers; Worker-safe string templates |
| 13 | **Two-way Telegram bot** (`/brief /sweep /status /mute`, chat-ID allowlist) | Crucix's headline feature; Bot API free; local long-poll first |
| 14 | **PWA shell** (manifest + ~30-line service worker) | installed standalone window; Periodic Sync stays best-effort |
| 15 | **A11y semantics bundle**: skip link, radiogroups (not fake tablists), `sr-only` unread/grade text, `scope=col`, progressbar roles; per-view skeletons; remaining empty states; toast queue + mobile position; dossier selected-row visibility + mobile select scroll | mechanical, high value/effort |

### P2 — only if the above lands

Entity graph for dossiers (plain SVG radial, ~150 lines, no d3) ·
YouTube live-embed panel (3–5 channels you watch; budget curation) ·
cross-view context jumps (dossier → filtered Signal Desk via URL state —
plumbing now exists) · search `<mark>` highlighting · priority/credibility
sorts · collapsible `<details>` for webhook/dispatch bloat · swipe
prev/next in inspector (after P0-4, test on a real phone).

### Explicitly not $0 / not solo — skip

Hosted LLM briefs/chat (BYO-key = user pays; keep the template digest) ·
3D globe/WebGL layer stack (defer until Leaflet map proves the pivot) ·
hosted MCP with auth (local stdio MCP later, if ever) · vector search
(second datastore to operate) · RECON scanner backend (new SSRF surface) ·
accounts/teams/multi-device sync (permanent auth liability; read-only
share mode covers sharing) · X ingestion ($0.005/post — embeds only) ·
Shodan/ADS-B Exchange/RapidAPI-class paid keys · pull-to-refresh
(SSE already pushes) · new npm deps generally (no recharts/cmdk/router —
all are tens of lines hand-rolled here).

## Suggested sequence

1. **Now**: Worker batch/stagger/cache fixes (done) → deploy Worker, set
   Healthchecks + UptimeRobot, weekly `d1 export`.
2. **Weekend 1**: P0-5 health, P0-6 digest preview, P0-2 sheet hook.
3. **Weekend 2**: P0-1 palette, P0-3 badges, P0-4/7 mobile reading + chips.
4. **Then**: Leaflet map (P1-8) → saved searches/alerts (P1-9) →
   clusters (P1-10) → Telegram commands (P1-13).
