#!/usr/bin/env node
/**
 * Hao Grid signal poller — zero-dependency (Node >=18 global fetch).
 *
 * Runs in GitHub Actions every 30 min (.github/workflows/poll.yml) — the
 * 24/7 freshness layer behind the GitHub Pages site — or manually:
 *
 *   node scripts/daily-update.mjs
 *
 * Writes public/daily.json. The 4096 Router (classifyText below, mirrored
 * in src/lib/classify.ts) auto-assigns every item's niche category: a
 * source-declared category wins unless it's the Industry catch-all, then
 * content decides. No manual sorting anywhere.
 *
 * No-op safety: if the signal fingerprint is unchanged vs the existing
 * file, nothing is written (no churn commits). If every source fails, the
 * script exits 1 WITHOUT overwriting the last good snapshot.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..');
const outFile = path.join(appRoot, 'public', 'daily.json');
const UA = 'HaoGrid-Daily/1.0 (+https://github.com/bnbcast/hndaily-digest)';
const GH_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

async function fetchJson(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json', ...extraHeaders },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

const stripHtml = (t) => String(t ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const iso = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

/* ---------------- 4096 Router classifier (mirror of src/lib/classify.ts) ---------------- */

const RULES = [
  ['Security', [
    [/spyware/i, 'spyware'], [/malware/i, 'malware'], [/ransomware/i, 'ransomware'],
    [/vulnerabilit\w*/i, 'vulnerability'], [/zero[- ]day/i, 'zero-day'],
    [/phishing/i, 'phishing'], [/backdoor/i, 'backdoor'],
    [/data breach|breached/i, 'data breach'], [/\bcve-\d{4}/i, 'CVE'],
    [/cyberattack/i, 'cyberattack'], [/credential stuffing/i, 'credential stuffing'],
    [/\bexploit(ed|s|ing)?\b/i, 'exploit'], [/bug bounty/i, 'bug bounty'],
    [/known exploited/i, 'KEV'],
  ]],
  ['AI', [
    [/\bllm\b/i, 'LLM'], [/\bgpt-\d/i, 'GPT'], [/\bchatgpt\b/i, 'ChatGPT'],
    [/\bclaude\b/i, 'Claude'], [/\bgemini\b/i, 'Gemini'], [/deepseek/i, 'DeepSeek'],
    [/\bllama\b/i, 'Llama'], [/mistral|qwen|mixtral/i, 'open model'],
    [/open[- ]weights?|open[- ]source model/i, 'open-weight'],
    [/post-training|fine-?tuning/i, 'post-training'],
    [/machine learning|deep learning|neural net/i, 'ML'],
    [/\bai agent/i, 'AI agent'], [/language model|foundation model/i, 'language model'],
    [/\bai\b/i, 'AI'],
  ]],
  ['Job', [
    [/we('re| are) hiring/i, 'hiring'], [/\bhiring\b/i, 'hiring'],
    [/\bjob (posting|listing|opening|board)\b/i, 'job posting'],
    [/\blayoffs?\b/i, 'layoffs'], [/internship/i, 'internship'],
    [/\bsalary\b|sign-on bonus/i, 'compensation'],
    [/open role|remote role|work remotely/i, 'remote role'],
    [/\bcareers?\b(?= at| page)/i, 'careers'],
  ]],
  ['Money', [
    [/funding round|series [a-e]\b|seed round/i, 'funding'],
    [/\braised \$|\$[\d.]+[bm] (raised|round|funding)/i, 'funding'],
    [/\bvaluation\b/i, 'valuation'], [/\bipo\b/i, 'IPO'], [/\brevenue\b/i, 'revenue'],
    [/\binflation\b|interest rates?\b/i, 'macro'], [/venture capital/i, 'venture capital'],
    [/\bbitcoin\b|\bcrypto\b|\betf\b/i, 'crypto'],
    [/earnings (beat|miss|report)/i, 'earnings'],
    [/\bstocks?\b.*\b(rally|plunge|surge|falls?|rises?|market)\b/i, 'stocks'],
  ]],
  ['Education', [
    [/scholarship/i, 'scholarship'], [/\bfellowship\b/i, 'fellowship'],
    [/tuition/i, 'tuition'], [/bootcamp/i, 'bootcamp'],
    [/\bgrant(s)?\b.*\b(students?|research|university|apply)\b/i, 'grant'],
    [/online course/i, 'online course'], [/free course/i, 'free course'],
  ]],
  ['Deal', [
    [/student discount/i, 'student discount'], [/free credits?/i, 'free credits'],
    [/\d+\s*%\s*off/i, '% off'], [/coupon|promo code/i, 'coupon'],
    [/\bdiscount\b/i, 'discount'], [/\bsale ends\b|limited-time offer/i, 'limited offer'],
  ]],
];

function classifyText(rawText) {
  const text = String(rawText).replace(/agent orange/gi, 'agent-orange');
  const devJobContext = /\b(queue|scheduler|runner|batch|cron|worker)\b/i.test(text);
  for (const [category, patterns] of RULES) {
    const tags = [];
    for (const [pattern, tag] of patterns) {
      if (category === 'Job' && devJobContext && /\bjob/i.test(tag)) continue;
      if (pattern.test(text) && !tags.includes(tag)) tags.push(tag);
    }
    if (tags.length) return { category, tags: tags.slice(0, 4) };
  }
  return { category: 'Industry', tags: [] };
}

/** Source category wins unless Industry; classifier tags always merge in. */
function routed(item, fallbackCategory) {
  const cls = classifyText(`${item.title} ${item.summary ?? ''}`);
  const category = fallbackCategory && fallbackCategory !== 'Industry'
    ? fallbackCategory
    : cls.category;
  const tags = [...new Set([...(item.tags ?? []), ...cls.tags])].slice(0, 5);
  return { ...item, category, tags };
}

function isActionableDeal(title, fullText) {
  const full = fullText ?? title;
  if (/(i am \d+|i got given|everything should|my first (computer|job|car)|when i was \d+)/i.test(full)) return false;
  const strong = /(\d+\s*%|coupon|promo code|free credits|student discount|code\s*:|bug bounty|zero-day|vulnerabilit|cve-\d{4})/i;
  return strong.test(title) || /(\d+\s*%|coupon|promo code)/i.test(full);
}

/* ---------------- collection plumbing ---------------- */

const signals = [];
const errors = [];
const sourceCounts = [];

async function collect(name, fn) {
  try {
    const items = await fn();
    signals.push(...items);
    sourceCounts.push({ name, count: items.length });
    console.log(`[daily] ${name}: ${items.length} items`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    errors.push({ source: name, error: msg });
    sourceCounts.push({ name, count: 0, failed: true });
    console.warn(`[daily] ${name}: FAILED ${msg}`);
  }
}

const ghHeaders = GH_TOKEN ? { Authorization: `Bearer ${GH_TOKEN}` } : {};

/* ---------------- sources ---------------- */

await collect('hacker-news-top', async () => {
  const ids = await fetchJson('https://hacker-news.firebaseio.com/v0/topstories.json');
  const items = await Promise.all(
    ids.slice(0, 15).map((id) => fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`))
  );
  return items
    .filter((it) => it && it.title)
    .map((it) => routed({
      id: `hn-${it.id}`,
      title: it.title,
      url: it.url || `https://news.ycombinator.com/item?id=${it.id}`,
      summary: stripHtml(it.text || '').slice(0, 300)
        || `${it.score ?? 0} points · ${it.descendants ?? 0} comments on Hacker News`,
      source: 'Hacker News (Firebase)',
      points: it.score ?? 0,
      comments: it.descendants ?? 0,
      publishedAt: iso(it.time * 1000),
    }, 'Industry'));
});

await collect('hacker-news-frontpage', async () => {
  const data = await fetchJson(
    'https://hn.algolia.com/api/v1/search_by_date?tags=front_page&hitsPerPage=10'
  );
  return (data.hits ?? [])
    .filter((h) => h.title)
    .map((h) => routed({
      id: `hn-${h.objectID}`,
      title: h.title,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      summary: stripHtml(h.story_text || '').slice(0, 300)
        || `${h.points ?? 0} points · ${h.num_comments ?? 0} comments`,
      source: 'Hacker News (Algolia)',
      points: h.points ?? 0,
      comments: h.num_comments ?? 0,
      publishedAt: iso(h.created_at),
    }, 'Industry'));
});

await collect('hn-funding', async () => {
  const data = await fetchJson(
    'https://hn.algolia.com/api/v1/search_by_date?query=funding&tags=story&hitsPerPage=8'
  );
  return (data.hits ?? [])
    .filter((h) => h.title)
    .map((h) => {
      const r = routed({
        id: `hn-${h.objectID}`,
        title: h.title,
        url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
        summary: stripHtml(h.story_text || '').slice(0, 300)
          || `${h.points ?? 0} points · ${h.num_comments ?? 0} comments`,
        source: 'HN Funding',
        points: h.points ?? 0,
        comments: h.num_comments ?? 0,
        publishedAt: iso(h.created_at),
      }, 'Money');
      const text = `${r.title} ${r.summary}`;
      if (!/(funding|raised|seed round|series [a-e]\b|valuation|venture|bootstrapped)/i.test(text)) {
        r.category = classifyText(text).category;
      }
      return r;
    });
});

await collect('hn-scholarships', async () => {
  const data = await fetchJson(
    'https://hn.algolia.com/api/v1/search_by_date?query=scholarship&tags=story&hitsPerPage=8'
  );
  return (data.hits ?? [])
    .filter((h) => h.title)
    .map((h) => {
      const r = routed({
        id: `hn-${h.objectID}`,
        title: h.title,
        url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
        summary: stripHtml(h.story_text || '').slice(0, 300)
          || `${h.points ?? 0} points · ${h.num_comments ?? 0} comments`,
        source: 'HN Scholarships',
        points: h.points ?? 0,
        comments: h.num_comments ?? 0,
        publishedAt: iso(h.created_at),
      }, 'Education');
      const text = `${r.title} ${r.summary}`;
      if (!/(scholarship|fellowship|tuition|bursary|\bgrants?\b)/i.test(text)) {
        r.category = classifyText(text).category;
      }
      return r;
    });
});

await collect('usgs-earthquakes', async () => {
  const data = await fetchJson(
    'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson'
  );
  return (data.features ?? []).slice(0, 10).map((f) => {
    const mag = typeof f.properties?.mag === 'number' ? f.properties.mag : 0;
    return {
      id: `usgs-${f.id}`,
      title: f.properties?.title ?? 'Seismic event',
      url: f.properties?.url ?? 'https://earthquake.usgs.gov/',
      summary: `Magnitude ${mag.toFixed(1)} near ${f.properties?.place ?? 'unknown'}`,
      source: 'USGS Earthquakes',
      category: 'Industry',
      tags: [`M${mag.toFixed(1)}`],
      points: Math.round(mag * 25),
      publishedAt: iso(f.properties?.time),
    };
  });
});

for (const { q, cat } of [
  { q: 'student discount', cat: 'Deal' },
  { q: 'free credits', cat: 'Deal' },
  { q: 'bug bounty', cat: 'Security' },
  { q: 'scholarship', cat: 'Education' },
]) {
  await collect(`bluesky-${q}`, async () => {
    const data = await fetchJson(
      `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&limit=8`
    );
    return (data.posts ?? [])
      .filter((p) => p?.record?.text)
      .map((p) => {
        const handle = p.author?.handle ?? '';
        const rkey = String(p.uri ?? '').split('/').pop() ?? '';
        return {
          id: String(p.uri ?? handle),
          title: p.record.text.split('\n')[0].slice(0, 180),
          url: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : 'https://bsky.app',
          summary: p.record.text.slice(0, 340),
          source: `Bluesky @${handle}`,
          category: cat,
          points: p.likeCount ?? 0,
          publishedAt: iso(p.record.createdAt),
        };
      })
      .filter((s) => {
        const full = `${s.title} ${s.summary}`;
        if (cat === 'Deal') return isActionableDeal(s.title, full);
        if (cat === 'Education') return /(\$\d|apply|deadline|tuition|fully funded|full-ride|university|students?\b)/i.test(full);
        return true;
      });
  });
}

await collect('cisa-kev', async () => {
  const data = await fetchJson(
    'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json'
  );
  return [...(data.vulnerabilities ?? [])]
    .sort((a, b) => String(b.dateAdded).localeCompare(String(a.dateAdded)))
    .slice(0, 12)
    .map((v) => ({
      id: `kev-${v.cveID}`,
      title: `${v.cveID} — ${v.vendorProject} ${v.product}`.slice(0, 180),
      url: v.notes || 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
      summary: `${String(v.shortDescription ?? '').slice(0, 220)} · Due ${v.dueDate ?? '?'}${v.knownRansomwareCampaignUse === 'Known' ? ' · Known ransomware use' : ''}`,
      source: 'CISA KEV',
      category: 'Security',
      tags: ['KEV', v.cveID],
      points: 300,
      publishedAt: iso(v.dateAdded),
    }));
});

await collect('github-advisories', async () => {
  const data = await fetchJson(
    'https://api.github.com/advisories?sort=published&direction=desc&per_page=12',
    ghHeaders
  );
  const sevPoints = { critical: 300, high: 200, moderate: 80 };
  return (data ?? []).map((a) => ({
    id: `ghsa-${a.ghsa_id}`,
    title: `${a.ghsa_id}${a.cve_id ? ` (${a.cve_id})` : ''} — ${a.summary ?? 'Advisory'}`.slice(0, 180),
    url: a.html_url ?? 'https://github.com/advisories',
    summary: String(a.description ?? a.summary ?? '').slice(0, 340),
    source: 'GitHub Advisories',
    category: 'Security',
    tags: [a.ghsa_id, a.cve_id, a.severity].filter(Boolean),
    points: sevPoints[a.severity] ?? 40,
    publishedAt: iso(a.published_at),
  }));
});

await collect('hf-models', async () => {
  const data = await fetchJson(
    'https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit=12'
  );
  return (data ?? []).map((m) => ({
    id: `hf-model-${m.id}`,
    title: m.id,
    url: `https://huggingface.co/${m.id}`,
    summary: [m.pipeline_tag, m.downloads ? `${Number(m.downloads).toLocaleString()} downloads` : null, m.likes ? `${Number(m.likes).toLocaleString()} likes` : null].filter(Boolean).join(' · '),
    source: 'HF Models',
    category: 'AI',
    tags: m.pipeline_tag ? [m.pipeline_tag] : [],
    points: m.likes ?? 0,
    publishedAt: iso(m.createdAt ?? m.lastModified),
  }));
});

await collect('hf-papers', async () => {
  const data = await fetchJson(
    'https://huggingface.co/api/papers?sort=publishedAt&direction=-1&limit=10'
  );
  return (data ?? []).map((p) => ({
    id: `hf-paper-${p.id}`,
    title: p.title ?? p.id,
    url: `https://huggingface.co/papers/${p.id}`,
    summary: stripHtml(p.summary ?? '').slice(0, 300),
    source: 'HF Papers',
    category: 'AI',
    tags: ['paper'],
    points: p.upvotes ?? 0,
    publishedAt: iso(p.publishedAt),
  }));
});

await collect('devto-latest', async () => {
  const data = await fetchJson('https://dev.to/api/articles/latest?per_page=15');
  return (data ?? []).map((a) => routed({
    id: `devto-${a.id}`,
    title: a.title,
    url: a.url,
    summary: String(a.description ?? '').slice(0, 280),
    source: 'DEV.to',
    tags: Array.isArray(a.tag_list) ? a.tag_list.slice(0, 4) : [],
    points: a.positive_reactions_count ?? 0,
    comments: a.comments_count ?? 0,
    publishedAt: iso(a.published_at),
  }, 'Industry'));
});

await collect('lobsters-hottest', async () => {
  const data = await fetchJson('https://lobste.rs/hottest.json');
  return (data ?? []).slice(0, 12).map((s) => routed({
    id: `lobsters-${s.short_id}`,
    title: s.title,
    url: s.url || s.comments_url,
    summary: `${s.score ?? 0} points · ${s.comment_count ?? 0} comments`,
    source: 'Lobsters',
    points: s.score ?? 0,
    comments: s.comment_count ?? 0,
    publishedAt: iso(s.created_at),
  }, 'Industry'));
});

await collect('github-trending-repos', async () => {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const q = encodeURIComponent(`created:>=${since} stars:>=30`);
  const data = await fetchJson(
    `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=15`,
    ghHeaders
  );
  return (data.items ?? []).map((r) => routed({
    id: `gh-${r.full_name}`,
    title: r.full_name,
    url: r.html_url,
    summary: String(r.description ?? '').slice(0, 300),
    source: 'GitHub Trending',
    tags: Array.isArray(r.topics) ? r.topics.slice(0, 4) : [],
    points: r.stargazers_count ?? 0,
    publishedAt: iso(r.created_at),
  }, 'Industry'));
});

await collect('npm-recent', async () => {
  const cutoff = Date.now() - 21 * 86_400_000;
  const seen = new Set();
  const all = [];
  for (const q of ['keywords:agent', 'keywords:ai']) {
    const data = await fetchJson(
      `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=20`
    );
    for (const hit of data.objects ?? []) {
      const pkg = hit.package ?? {};
      const at = new Date(pkg.date).getTime();
      if (!pkg.name || Number.isNaN(at) || at < cutoff || seen.has(pkg.name)) continue;
      seen.add(pkg.name);
      all.push(routed({
        id: `npm-${pkg.name}`,
        title: pkg.name,
        url: `https://www.npmjs.com/package/${pkg.name}`,
        summary: String(pkg.description ?? '').slice(0, 280),
        source: 'npm registry',
        tags: Array.isArray(pkg.keywords) ? pkg.keywords.slice(0, 3) : [],
        points: Math.round((hit.score?.detail?.popularity ?? 0) * 10_000),
        publishedAt: iso(pkg.date),
      }, 'Industry'));
    }
  }
  return all
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
    .slice(0, 12);
});

await collect('remoteok-jobs', async () => {
  const data = await fetchJson('https://remoteok.com/api');
  return (data ?? [])
    .filter((j) => j.position)
    .slice(0, 12)
    .map((j) => ({
      id: `remoteok-${j.id ?? j.url}`,
      title: `${j.position} @ ${j.company ?? ''}`.trim().slice(0, 180),
      url: j.url || j.apply_url || 'https://remoteok.com',
      summary: [j.location || 'Remote', ...(j.tags ?? []).slice(0, 3)].join(' · '),
      source: 'RemoteOK',
      category: 'Job',
      tags: (j.tags ?? []).slice(0, 4),
      publishedAt: iso(j.date),
    }));
});

await collect('arbeitnow-jobs', async () => {
  const data = await fetchJson('https://www.arbeitnow.com/api/job-board-api?page=1');
  return (data.data ?? []).slice(0, 12).map((j) => ({
    id: `arbeitnow-${j.slug ?? j.url}`,
    title: `${j.title ?? ''} @ ${j.company_name ?? ''}`.trim().slice(0, 180),
    url: j.url ?? 'https://www.arbeitnow.com',
    summary: [j.location || 'Remote', ...(j.tags ?? []).slice(0, 3)].join(' · '),
    source: 'Arbeitnow',
    category: 'Job',
    tags: (j.tags ?? []).slice(0, 4),
    publishedAt: iso(j.created_at),
  }));
});

await collect('jobicy-jobs', async () => {
  const data = await fetchJson('https://jobicy.com/api/jobs?count=15');
  return (data.jobs ?? []).map((j) => ({
    id: `jobicy-${j.jobId ?? j.jobSlug ?? j.jobTitle}`,
    title: `${j.jobTitle ?? ''} @ ${j.companyName ?? ''}`.trim().slice(0, 180),
    url: j.jobLink ?? j.url ?? 'https://jobicy.com',
    summary: [j.jobGeo || 'Remote', ...(Array.isArray(j.jobTags) ? j.jobTags.slice(0, 3) : [])].join(' · '),
    source: 'Jobicy',
    category: 'Job',
    tags: Array.isArray(j.jobTags) ? j.jobTags.slice(0, 4) : [],
    publishedAt: iso(j.pubDateISO ?? j.pubDate),
  }));
});

await collect('openrouter-new-models', async () => {
  const data = await fetchJson('https://openrouter.ai/api/v1/models');
  const cutoff = Date.now() - 14 * 86_400_000;
  return (data.data ?? [])
    .filter((m) => typeof m.created === 'number' && m.created * 1000 >= cutoff)
    .sort((a, b) => b.created - a.created)
    .slice(0, 8)
    .map((m) => ({
      id: `or-${m.id}`,
      title: m.name ?? m.id,
      url: 'https://openrouter.ai/models',
      summary: [
        m.context_length ? `${Number(m.context_length).toLocaleString()} context` : null,
        m.pricing?.prompt ? `$${(parseFloat(m.pricing.prompt) * 1_000_000).toFixed(2)}/1M input tokens` : null,
      ].filter(Boolean).join(' · '),
      source: 'OpenRouter',
      category: 'AI',
      publishedAt: iso(m.created * 1000),
    }));
});

function rssFields(block, tag) {
  const m = new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`).exec(block);
  return m ? m[1].trim() : '';
}

const decodeEntities = (t) =>
  t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");

function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, block]) => ({
    title: decodeEntities(rssFields(block, 'title')),
    link: decodeEntities(rssFields(block, 'link')),
    pubDate: rssFields(block, 'pubDate'),
    description: stripHtml(decodeEntities(rssFields(block, 'description'))),
  }));
}

await collect('pypi-recent', async () => {
  const xml = await fetchText('https://pypi.org/rss/updates.xml');
  const seen = new Set();
  const out = [];
  for (const item of parseRss(xml)) {
    const m = /^(.+?) (\d+\.\d+\.\d+)$/.exec(item.title);
    if (!m) continue;
    const name = m[1].trim();
    if (seen.has(name)) continue;
    seen.add(name);
    const aiHint = /(^|[-_])(ai|llm|ml|agent|gpt|transformer)/i.test(name);
    out.push({
      id: `pypi-${name}`,
      title: `${name} ${m[2]}`,
      url: item.link || `https://pypi.org/project/${name}/`,
      summary: 'Stable PyPI release',
      source: 'PyPI RSS',
      category: aiHint ? 'AI' : 'Industry',
      tags: aiHint ? ['PyPI'] : [],
      publishedAt: iso(item.pubDate),
    });
    if (out.length >= 10) break;
  }
  return out;
});

for (const feed of ['ai', 'tech']) {
  await collect(`tldr-${feed}`, async () => {
    const xml = await fetchText(`https://tldr.tech/rss/${feed}`);
    return parseRss(xml).slice(0, 8).map((item, i) => routed({
      id: `tldr-${feed}-${item.link || i}`,
      title: item.title,
      url: item.link,
      summary: item.description.slice(0, 300),
      source: feed === 'ai' ? 'TLDR AI' : 'TLDR Tech',
      publishedAt: iso(item.pubDate),
    }, feed === 'ai' ? 'AI' : 'Industry'));
  });
}

await collect('crypto-movers', async () => {
  const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT'];
  const data = await fetchJson(
    `https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(symbols))}`
  );
  const rows = (Array.isArray(data) ? data : [])
    .map((r) => ({
      sym: String(r.symbol ?? ''),
      pct: parseFloat(r.priceChangePercent ?? '0'),
      last: parseFloat(r.lastPrice ?? '0'),
    }))
    .filter((r) => r.sym && !Number.isNaN(r.pct));
  const movers = rows.filter((r) => Math.abs(r.pct) >= 3);
  const chosen = movers.length
    ? movers
    : [...rows].sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, 2);
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  return chosen.map((r) => ({
    id: `crypto-${r.sym}-${dayStart.slice(0, 10)}`,
    title: `${r.sym.replace('USDT', '/USDT')} ${r.pct >= 0 ? '+' : ''}${r.pct.toFixed(1)}% in 24h ($${r.last.toLocaleString(undefined, { maximumFractionDigits: r.last < 10 ? 4 : 2 })})`,
    url: `https://www.binance.com/en/trade/${r.sym}`,
    summary: `Binance Vision 24h ticker · ${r.sym} momentum ${r.pct >= 0 ? 'up' : 'down'} ${Math.abs(r.pct).toFixed(1)}%`,
    source: 'Binance',
    category: 'Money',
    tags: ['crypto', r.sym],
    points: Math.round(Math.abs(r.pct) * 10),
    publishedAt: iso(dayStart),
  }));
});

await collect('sec-filings', async () => {
  // Hardcoded CIKs — www.sec.gov's company_tickers.json 403s many IPs;
  // per-company failures are tolerated so one bad CIK can't kill the source.
  const WATCHLIST = [
    ['NVDA', '0001045810'], ['MSFT', '0000789019'], ['AAPL', '0000320193'],
    ['AMZN', '0001018724'], ['META', '0001326801'], ['GOOGL', '0001652044'],
    ['TSLA', '0001318605'], ['PLTR', '0001321655'], ['ARM', '0001972013'],
    ['AVGO', '0001730168'], ['AMD', '0000002488'], ['SMCI', '0001375365'],
  ];
  const secUA = 'HaoGrid-Daily/1.0 (contact: bnbcast@users.noreply.github.com)';
  const cutoff = new Date(Date.now() - 3 * 86_400_000);
  const out = [];
  let secOk = 0;
  for (const [t, cik] of WATCHLIST) {
    let sub;
    try {
      await new Promise((r) => setTimeout(r, 150));
      sub = await fetchJson(`https://data.sec.gov/submissions/CIK${cik}.json`, { 'User-Agent': secUA });
      secOk += 1;
    } catch {
      continue;
    }
    const rec = sub.filings?.recent ?? {};
    const forms = rec.form ?? [];
    let taken = 0;
    for (let i = 0; i < forms.length && taken < 2; i += 1) {
      const form = forms[i];
      if (!['8-K', '10-K', '10-Q', '4', 'S-1'].includes(form)) continue;
      const dateStr = rec.filingDate?.[i];
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime()) || d < cutoff) continue;
      const acc = String(rec.accessionNumber?.[i] ?? '');
      const doc = String(rec.primaryDocument?.[i] ?? '');
      out.push({
        id: `sec-${cik}-${acc}`,
        title: `${t} ${form} — ${sub.name ?? t}`.slice(0, 180),
        url: acc && doc
          ? `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${acc.replace(/-/g, '')}/${doc}`
          : 'https://www.sec.gov/edgar/search/#/dateRange=all',
        summary: `SEC ${form} filed ${dateStr}${rec.reportDate?.[i] ? ` · period ${rec.reportDate[i]}` : ''}`,
        source: 'SEC EDGAR',
        category: 'Money',
        tags: [form, t],
        points: 120,
        publishedAt: iso(dateStr),
      });
      taken += 1;
    }
  }
  if (secOk === 0) throw new Error('SEC blocked all submission requests (HTTP 403)');
  return out;
});

/* ---------------- dedupe (canonical HN id + normalized url|title) ---------------- */

function normalizeUrl(u) {
  return String(u ?? '')
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
}

const seen = new Set();
const dedupedAll = signals
  .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
  .filter((s) => {
    const hn = /^hn-(\d+)$/.exec(s.id ?? '');
    const keys = [
      hn ? `hn:${hn[1]}` : `${normalizeUrl(s.url)}|${String(s.title).toLowerCase()}`,
      `title|${String(s.title).toLowerCase()}`,
    ];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });

// Diversity-first selection: guarantee every source representation (KEV,
// HF, jobs…) before filling by recency — a plain newest-first cap starves
// slower-cadence high-value sources.
const CAP = 120;
const perSource = new Map();
const picked = [];
const pickedSet = new Set();
for (const s of dedupedAll) {
  const c = perSource.get(s.source) ?? 0;
  if (c < 3) {
    picked.push(s);
    pickedSet.add(s);
    perSource.set(s.source, c + 1);
  }
}
for (const s of dedupedAll) {
  if (picked.length >= CAP) break;
  if (!pickedSet.has(s)) {
    picked.push(s);
    pickedSet.add(s);
  }
}
const deduped = picked
  .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
  .slice(0, CAP);

if (deduped.length === 0) {
  console.error('[daily] FATAL: zero signals collected — refusing to overwrite last good snapshot');
  process.exit(1);
}

function fingerprint(list) {
  let h = 5381;
  const str = list.map((s) => `${s.id}|${s.publishedAt}`).sort().join('\n');
  for (let i = 0; i < str.length; i += 1) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

const fp = fingerprint(deduped);
let existing = null;
try {
  existing = JSON.parse(await readFile(outFile, 'utf8'));
} catch {
  existing = null;
}

if (existing?.meta?.fingerprint === fp) {
  console.log(`[daily] signals unchanged (${deduped.length}) — skipping write, no commit needed`);
} else {
  const payload = {
    generatedAt: new Date().toISOString(),
    count: deduped.length,
    signals: deduped,
    meta: { errors, sources: sourceCounts, fingerprint: fp },
  };
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, JSON.stringify(payload, null, 2) + '\n');
  console.log(`[daily] wrote ${deduped.length} signals -> ${outFile}`);
}
if (errors.length) console.log(`[daily] ${errors.length} source(s) failed (see meta.errors)`);
