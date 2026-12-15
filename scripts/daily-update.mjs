#!/usr/bin/env node
/**
 * Hao Grid signal poller — zero-dependency (Node >=18 global fetch).
 *
 * Runs in GitHub Actions every 30 min (.github/workflows/poll.yml) — the
 * 24/7 freshness layer behind the GitHub Pages site — or manually:
 *
 *   node scripts/daily-update.mjs
 *
 * Writes public/daily.json. The 1.2m Router below (weighted classifier +
 * region routing, mirrored in src/lib/classify.ts) auto-assigns every
 * item's niche AND region: Indonesia / Southeast Asia / Asia / Middle
 * East / Europe / Africa / Oceania / Americas / Worldwide. A source-
 * declared category wins unless it's the Industry catch-all, then
 * weighted content patterns decide. No manual sorting anywhere.
 *
 * Near-zero-error design:
 * - every fetch retries (3 attempts, exponential backoff, 429/5xx/network)
 * - a failed source restores its items from the previous snapshot
 *   (stale-fallback) instead of blanking its niche
 * - per-source health (meta.health) tracks consecutive failures
 * - if the signal fingerprint is unchanged, nothing is written
 * - if EVERYTHING fails and there is no previous snapshot, exit 1
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARXIV_CATS,
  BLUESKY_QUERIES,
  GITHUB_QUERIES,
  GOOGLE_NEWS_ID_QUERIES,
  GOOGLE_NEWS_QUERIES,
  HF_PIPELINES,
  HN_EXTRA_QUERIES,
  MASTODON_SENSORS,
  OPENALEX_TERMS,
  RSS_FEEDS,
} from './sensorCatalog.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..');
const outFile = path.join(appRoot, 'public', 'daily.json');
const UA = 'HaoGrid-Daily/1.0 (+https://github.com/bnbcast/hndaily-digest)';
const GH_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

/* ---------------- resilient fetch (retry + backoff) ---------------- */

async function fetchWithRetry(url, options = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url, { ...options, signal: options.signal ?? AbortSignal.timeout(20_000) });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status} for ${url}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return res;
    } catch (err) {
      lastErr = err;
      const status = /HTTP (\d+)/.exec(err instanceof Error ? err.message : '')?.[1];
      if (status && status !== '429' && Number(status) < 500) break; // non-retryable 4xx
      if (attempt < 3) {
        const base = status === '429' ? 5000 : 700;
        await new Promise((r) => setTimeout(r, base * 2 ** attempt + Math.random() * 300));
      }
    }
  }
  throw lastErr;
}

async function fetchJson(url, extraHeaders = {}) {
  const res = await fetchWithRetry(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json', ...extraHeaders },
  });
  return res.json();
}

async function fetchText(url) {
  const res = await fetchWithRetry(url, { headers: { 'User-Agent': UA } });
  return res.text();
}

const stripHtml = (t) => String(t ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const iso = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

/* ---------------- previous snapshot (fallback + health) ---------------- */

let prevPayload = null;
try {
  prevPayload = JSON.parse(await readFile(outFile, 'utf8'));
} catch {
  prevPayload = null;
}
const prevHealth = prevPayload?.meta?.health ?? {};

/* ---------------- 1.2m Router classifier (mirror of src/lib/classify.ts) ---------------- */

const RULES = [
  ['Security', [
    [/spyware/i, 'spyware', 3], [/malware/i, 'malware', 3], [/ransomware/i, 'ransomware', 3],
    [/vulnerabilit\w*/i, 'vulnerability', 3], [/zero[- ]day/i, 'zero-day', 3],
    [/phishing/i, 'phishing', 3], [/backdoor/i, 'backdoor', 3],
    [/data breach|breached/i, 'data breach', 3], [/\bcve-\d{4}/i, 'CVE', 3],
    [/cyberattack/i, 'cyberattack', 3], [/credential stuffing/i, 'credential stuffing', 3],
    [/\bexploit(ed|s|ing)?\b/i, 'exploit', 2], [/bug bounty/i, 'bug bounty', 2],
    [/known exploited/i, 'KEV', 3], [/data leak/i, 'data leak', 2],
    [/peretas\w*|dibobol|kebocoran data/i, 'peretasan', 2],
    [/hacked\b/i, 'hacked', 1], [/emergency patch|out-of-band patch/i, 'emergency patch', 2],
    [/remote code execution|\brce\b/i, 'RCE', 3],
    [/sql injection|\bxss\b|\bcsrf\b|\bssrf\b|\bidor\b/i, 'web vuln', 2],
    [/account takeover/i, 'account takeover', 2],
    [/supply chain attack/i, 'supply chain', 3],
    [/botnet|\bddos\b/i, 'botnet/ddos', 2],
    [/pencurian data|penipuan online/i, 'kejahatan siber', 2],
  ]],
  ['AI', [
    [/\bllm\b/i, 'LLM', 3], [/\bgpt-\d/i, 'GPT', 3], [/\bchatgpt\b/i, 'ChatGPT', 3],
    [/\bclaude\b/i, 'Claude', 2], [/\bgemini\b/i, 'Gemini', 3], [/deepseek/i, 'DeepSeek', 3],
    [/\bllama\b/i, 'Llama', 3], [/mistral|qwen|mixtral/i, 'open model', 3],
    [/open[- ]weights?|open[- ]source model/i, 'open-weight', 3],
    [/post-training|fine-?tuning/i, 'post-training', 2],
    [/machine learning|deep learning|neural net/i, 'ML', 2],
    [/\bai agent/i, 'AI agent', 3], [/language model|foundation model/i, 'language model', 3],
    [/openai|anthropic/i, 'AI lab', 2], [/chatbot|ai assistant/i, 'chatbot', 2],
    [/stable diffusion|midjourney|text-to-image/i, 'generative AI', 2],
    [/rag\b|retrieval-augmented/i, 'RAG', 2], [/artificial intelligence/i, 'AI', 2],
    [/kecerdasan buatan/i, 'AI (ID)', 3], [/\bai\b/i, 'AI', 1],
    [/model (release|launch|dropped)|released (the|a new) model/i, 'model release', 2],
    [/vector database|embeddings?\b/i, 'embeddings/vector', 2],
    [/model bahasa/i, 'model bahasa', 2],
    [/fine-tuned|fine tuned/i, 'fine-tuned', 2],
  ]],
  ['Job', [
    [/we('re| are) hiring/i, 'hiring', 3], [/\bhiring\b/i, 'hiring', 2],
    [/\bjob (posting|listing|opening|board)\b/i, 'job posting', 3],
    [/\blayoffs?\b/i, 'layoffs', 3], [/internship/i, 'internship', 2],
    [/\bsalary\b|sign-on bonus/i, 'compensation', 2],
    [/open role|remote role|work remotely/i, 'remote role', 2],
    [/\bcareers?\b(?= at| page)/i, 'careers', 1],
    [/lowongan kerja|lowongan\b/i, 'lowongan', 3],
    [/\bgaji\b|\bkarir\b/i, 'gaji/karir', 2],
    [/referral bonus/i, 'referral bonus', 2],
    [/work from home|\bwfh\b/i, 'WFH', 1], [/career fair/i, 'career fair', 2],
    [/now hiring|open position|we are looking for/i, 'hiring', 2],
    [/dibutuhkan|kesempatan karir/i, 'lowongan', 2],
    [/magang\b/i, 'magang', 2],
    [/kerja remote/i, 'kerja remote', 2],
  ]],
  ['Money', [
    [/funding round|series [a-e]\b|seed round/i, 'funding', 3],
    [/\braised \$|\$[\d.]+[bm] (raised|round|funding)/i, 'funding', 3],
    [/\bvaluation\b/i, 'valuation', 2], [/\bipo\b/i, 'IPO', 3],
    [/\brevenue\b/i, 'revenue', 2], [/\binflation\b|interest rates?\b/i, 'macro', 2],
    [/venture capital/i, 'venture capital', 3],
    [/\bbitcoin\b|\bcrypto\b|\betf\b/i, 'crypto', 2],
    [/earnings (beat|miss|report)/i, 'earnings', 3],
    [/\bstocks?\b.*\b(rally|plunge|surge|falls?|rises?|market)\b/i, 'stocks', 2],
    [/saham|ihsg|indeks harga saham/i, 'IDX', 3],
    [/obligasi|reksadana/i, 'obligasi', 2], [/rupiah|\bidr\b/i, 'rupiah', 1],
    [/stock market|share price/i, 'stocks', 2],
    [/central bank|bank sentral/i, 'central bank', 2],
    [/rate (cut|hike)|gold price|harga emas/i, 'rates/gold', 2],
    [/pre-seed|acquisition|acquired by/i, 'funding/acquisition', 2],
    [/unicorn|decacorn/i, 'unicorn', 2],
    [/market cap/i, 'market cap', 2],
    [/emiten|bursa efek/i, 'emiten', 2],
  ]],
  ['Education', [
    [/scholarship/i, 'scholarship', 3], [/\bfellowship\b/i, 'fellowship', 3],
    [/beasiswa/i, 'beasiswa', 3], [/tuition/i, 'tuition', 2],
    [/bootcamp/i, 'bootcamp', 2],
    [/\bgrant(s)?\b.*\b(students?|research|university|apply)\b/i, 'grant', 2],
    [/online course/i, 'online course', 2], [/free course/i, 'free course', 2],
    [/student loan/i, 'student loan', 2], [/universitas|kuliah gratis/i, 'kuliah', 2],
    [/lpdp|bidikmisi|kip kuliah/i, 'LPDP', 3],
    [/mext|chevening|erasmus|daad|fulbright|australia awards/i, 'prestigious scholarship', 3],
    [/fully funded/i, 'fully funded', 3],
    [/kursus online|pelatihan gratis/i, 'free training', 2],
  ]],
  ['Deal', [
    [/student discount/i, 'student discount', 3], [/free credits?/i, 'free credits', 3],
    [/\d+\s*%\s*off/i, '% off', 3], [/coupon|promo code|kode promo/i, 'coupon', 3],
    [/\bdiscount\b|diskon/i, 'discount', 2],
    [/\bsale ends\b|limited-time offer/i, 'limited offer', 2],
    [/voucher belanja/i, 'voucher', 2], [/cashback/i, 'cashback', 2],
    [/flash sale/i, 'flash sale', 2], [/gratis ongkir|free shipping/i, 'free shipping', 1],
    [/\bpromo\b/i, 'promo', 1],
    [/buy one get one|\bbogo\b|giveaway/i, 'giveaway/bogo', 2],
    [/potongan harga/i, 'potongan harga', 2],
    [/\bvoucher\b/i, 'voucher', 1],
  ]],
  ['Tools', [
    [/developer tools?|dev\s?tools?/i, 'developer tool', 3],
    [/open[- ]source (library|tool|framework|toolkit)/i, 'open-source tool', 3],
    [/command[- ]line|\bcli tool\b/i, 'CLI tool', 2],
    [/\btoolkit\b|\bsdk\b/i, 'SDK/tool kit', 2],
    [/vscode extension|ide plugin|browser extension/i, 'extension', 2],
    [/\blibrary\b.*\b(release|version|v\d)/i, 'library release', 2],
    [/\bcli\b/i, 'CLI', 1],
  ]],
  ['Hardware', [
    [/microcontroller|raspberry pi|arduino|esp32|single-board/i, 'SBC/embedded', 3],
    [/motherboard|graphics card/i, 'board/GPU', 3],
    [/\b(gpu|cpu|tpu|npu)\b/i, 'chip', 2],
    [/semiconductor|wafer|chiplet/i, 'semiconductor', 2],
    [/\d+\s?nm (process|chip|node)/i, 'process node', 3],
    [/smartphone|smartwatch|wearable|earbuds|headphones/i, 'device', 2],
    [/teardown|disassembl\w+/i, 'teardown', 2],
    [/keyboard|mechanical keyboard|monitor|oled|micro-?led/i, 'peripheral/display', 1],
  ]],
];

const TIE_BREAK = ['Security', 'AI', 'Tools', 'Hardware', 'Job', 'Money', 'Education', 'Deal'];

const globalRegexCache = new Map();
function countOccurrences(pattern, text) {
  if (!text) return 0;
  let global = globalRegexCache.get(pattern);
  if (!global) {
    global = new RegExp(pattern.source, 'gi');
    globalRegexCache.set(pattern, global);
  }
  let count = 0;
  for (const _m of text.matchAll(global)) {
    count += 1;
    if (count >= 3) break;
  }
  return count;
}

const BONUS_RULES = [
  ['Security', /zero[- ]day/i, /actively exploited|in the wild|mass exploitation/i, 'exploited in the wild', 5],
  ['Security', /\bcve-\d{4}/i, /\bexploit/i, 'CVE+exploit', 4],
  ['AI', /\bllm\b|\bgpt-\d|claude|gemini|deepseek/i, /open[- ]weights?|open[- ]source/i, 'open model release', 4],
  ['Money', /funding|raised/i, /\bseed\b|series [a-e]\b|\$[\d.]+[mb]\b/i, 'funding round', 4],
  ['Education', /scholarship|beasiswa|fellowship/i, /deadline|apply|ditutup|pendaftaran/i, 'application open', 4],
  ['Deal', /\d+\s*%\s*off|diskon/i, /ends|expires|berakhir|hari ini/i, 'expiring deal', 3],
  ['Job', /hiring|lowongan/i, /remote|work from home|\bwfh\b/i, 'remote hiring', 3],
  ['Tools', /open[- ]source/i, /library|framework|toolkit|\bsdk\b|cli/i, 'open-source library', 3],
  ['Hardware', /chip|semiconductor|wafer|gpu|cpu/i, /announced|launched|unveiled|teardown/i, 'chip launch', 3],
];

function classifyText(titleText, bodyText = '') {
  const clean = (t) => String(t).replace(/agent orange/gi, 'agent-orange').toLowerCase();
  const title = clean(titleText);
  const body = clean(bodyText);
  const combined = title ? `${title} ${body}` : body;
  const devJobContext = /\b(queue|scheduler|runner|batch|cron|worker)\b/i.test(combined);
  const scores = new Map();
  const tagWeights = new Map();
  for (const [category, patterns] of RULES) {
    let score = 0;
    for (const [pattern, tag, weight] of patterns) {
      if (category === 'Job' && devJobContext && /\bjob/i.test(tag)) continue;
      const occTitle = countOccurrences(pattern, title);
      const occBody = occTitle >= 3 ? 0 : countOccurrences(pattern, body);
      const occ = occTitle + occBody;
      if (occ === 0) continue;
      const titleBoost = occTitle > 0 ? 1.6 : 1;
      const occFactor = 1 + 0.25 * (Math.min(3, occ) - 1);
      const effective = weight * titleBoost * occFactor;
      score += effective;
      tagWeights.set(tag, Math.max(tagWeights.get(tag) ?? 0, effective));
    }
    if (score > 0) scores.set(category, score);
  }
  for (const [category, reA, reB, tag, weight] of BONUS_RULES) {
    if (reA.test(combined) && (!reB || reB.test(combined))) {
      scores.set(category, (scores.get(category) ?? 0) + weight);
      tagWeights.set(tag, Math.max(tagWeights.get(tag) ?? 0, weight));
    }
  }
  if (scores.size === 0) return { category: 'Industry', tags: [], confidence: 0 };
  let winner = 'Industry';
  let winnerScore = 0;
  for (const cat of TIE_BREAK) {
    const s = scores.get(cat) ?? 0;
    if (s > winnerScore) { winner = cat; winnerScore = s; }
  }
  const total = [...scores.values()].reduce((a, b) => a + b, 0);
  const tags = [...tagWeights.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag)
    .slice(0, 6);
  let confidence =
    total > 0 ? Math.round((winnerScore / total) * 100) / 100 : 0;
  if (/unconfirmed|rumou?red|allegedly|hoax|fake news/.test(combined)) {
    confidence = Math.round(confidence * 0.7 * 100) / 100;
  }
  return { category: winner, tags, confidence };
}

/* ---------------- region routing (mirror of src/lib/classify.ts) ---------------- */

const REGIONS = ['Worldwide', 'Indonesia', 'Southeast Asia', 'Asia', 'Europe', 'Americas', 'Africa', 'Oceania', 'Middle East'];

const REGION_RULES = [
  ['Indonesia', [
    [/\bindonesia\b/i, 3], [/\bindonesian\b/i, 3],
    [/jakarta|surabaya|bandung|medan|semarang|yogyakarta|makassar|palembang|batam/i, 2],
    [/\bbali\b/i, 1], [/\brupiah\b|\bidr\b/i, 2],
    [/kominfo|pemerintah indonesia/i, 3],
    [/tokopedia|bukalapak|telkom|traveloka|gojek|grab indonesia/i, 2],
    [/\bbeasiswa\b|\blowongan\b|\bdiskon\b/i, 3],
    [/\.id\b(?=[:/\s]|$)/i, 2],
    [/\bojk\b|umkm|bpjs/i, 2],
    [/pertamina|telkomsel|indihome|\bbumn\b/i, 2],
    [/kabupaten|kecamatan/i, 1],
    [/\blpdp\b/i, 3],
  ]],
  ['Southeast Asia', [
    [/southeast asia|asean/i, 3], [/singapore|singapura/i, 3],
    [/malaysia|kuala lumpur|penang/i, 3], [/thailand|bangkok/i, 3],
    [/vietnam|hanoi|ho chi minh/i, 3], [/philippines|manila/i, 3],
    [/myanmar|yangon/i, 3], [/cambodia|phnom penh/i, 3],
    [/\blaos\b|vientiane/i, 3], [/brunei/i, 3], [/timor-leste|east timor/i, 2],
  ]],
  ['Middle East', [
    [/middle east/i, 3], [/israel|tel aviv|jerusalem/i, 3],
    [/palestin\w*|gaza|west bank/i, 3], [/lebanon|beirut/i, 3],
    [/\biran\b|tehran/i, 3], [/iraq|baghdad/i, 3], [/saudi|riyadh/i, 3],
    [/emirates|dubai|abu dhabi|sharjah/i, 3], [/qatar|doha/i, 3],
    [/turkey|turkiye|ankara|istanbul/i, 2],
    [/yemen|jordan|amman|syria|damascus/i, 3], [/kuwait|oman|muscat|bahrain/i, 3],
  ]],
  ['Asia', [
    [/china|chinese|beijing|shanghai|shenzhen/i, 3],
    [/japan|japanese|tokyo|osaka/i, 3],
    [/south korea|\bkorea\b|seoul|samsung|hyundai/i, 3],
    [/taiwan|taipei|tsmc/i, 3], [/hong kong/i, 3],
    [/india|indian|new delhi|mumbai|bengaluru|bangalore/i, 3],
    [/pakistan|karachi|lahore/i, 3], [/bangladesh|dhaka/i, 3],
    [/sri lanka|colombo/i, 3], [/nepal|kathmandu/i, 3],
    [/asia-pacific|\bapac\b/i, 2], [/\basia\b/i, 1],
    [/mext|kgsp|global korea scholarship/i, 2],
  ]],
  ['Europe', [
    [/\beurope\b|european union|\beu\b/i, 2], [/brussels|strasbourg/i, 3],
    [/london|britain|england|scotland|wales|\buk\b/i, 2],
    [/germany|german|berlin|munich/i, 3], [/france|french|paris/i, 3],
    [/spain|spanish|madrid|barcelona/i, 3], [/italy|italian|rome|milan/i, 3],
    [/netherlands|dutch|amsterdam|rotterdam/i, 3],
    [/sweden|swedish|stockholm/i, 3], [/norway|norwegian|oslo/i, 3],
    [/finland|finnish|helsinki/i, 3], [/denmark|danish|copenhagen/i, 3],
    [/poland|polish|warsaw/i, 3], [/ukraine|kyiv|kiev/i, 3],
    [/russia|russian|moscow/i, 2], [/portugal|lisbon/i, 3],
    [/greece|athens/i, 3], [/ireland|dublin/i, 3],
    [/switzerland|zurich|geneva/i, 3], [/austria|vienna/i, 3],
    [/belgium/i, 3], [/czech|prague/i, 3], [/hungary|budapest/i, 3],
    [/romania|bulgaria|croatia|serbia|iceland|baltics/i, 3], [/\bnato\b/i, 1],
    [/chevening|erasmus|daad/i, 3],
  ]],
  ['Africa', [
    [/\bafrica\b|african/i, 2], [/nigeria|lagos|abuja/i, 3],
    [/kenya|nairobi/i, 3], [/south africa|johannesburg|cape town|pretoria/i, 3],
    [/egypt|cairo|alexandria/i, 3], [/ghana|accra/i, 3],
    [/ethiopia|addis ababa/i, 3], [/morocco|casablanca|rabat/i, 3],
    [/algeria|tunisia|tripoli|libya/i, 3], [/sudan|khartoum/i, 3],
    [/angola|luanda/i, 3], [/mozambique|maputo/i, 3],
    [/zimbabwe|harare/i, 3], [/uganda|kampala/i, 3],
    [/tanzania|dar es salaam/i, 3], [/rwanda|kigali/i, 3],
    [/senegal|dakar/i, 3], [/ivory coast|cote d'ivoire|abidjan/i, 3],
    [/cameroon|yaounde/i, 3],
  ]],
  ['Oceania', [
    [/oceania|pacific islands/i, 2],
    [/australia|australian|sydney|melbourne|brisbane|canberra|adelaide/i, 3],
    [/new zealand|wellington|auckland|christchurch/i, 3],
    [/papua new guinea|port moresby/i, 3], [/fiji|suva/i, 3],
    [/solomon islands|vanuatu|samoa|tonga|kiribati/i, 3],
    [/mariana|guam|saipan/i, 3], [/micronesia|marshall islands|palau/i, 3],
    [/australia awards/i, 3],
  ]],
  ['Americas', [
    [/\bamericas\b|latin america/i, 2], [/\busa\b|united states|u\.s\./i, 2],
    [/new york|los angeles|chicago|houston|dallas|san francisco|seattle|austin|denver|boston|miami|atlanta|phoenix|washington/i, 2],
    [/california|texas|florida|silicon valley/i, 2],
    [/canada|canadian|toronto|vancouver|montreal|ottawa|calgary/i, 3],
    [/mexico|mexican|mexico city|guadalajara|monterrey/i, 3],
    [/brazil|brazilian|sao paulo|rio de janeiro|brasilia/i, 3],
    [/argentina|buenos aires/i, 3], [/chile|santiago/i, 3],
    [/colombia|bogota|medellin/i, 3], [/peru|venezuela|caracas/i, 3],
    [/cuba|havana/i, 3],
    [/uruguay|paraguay|ecuador|bolivia|panama|jamaica/i, 3],
    [/fulbright/i, 3],
  ]],
];

const REGION_TIE_BREAK = ['Indonesia', 'Southeast Asia', 'Middle East', 'Asia', 'Europe', 'Africa', 'Oceania', 'Americas'];

const INDONESIAN_STOPWORDS = new Set([
  'dan', 'yang', 'untuk', 'dengan', 'adalah', 'tidak', 'ini', 'itu',
  'sebagai', 'karena', 'juga', 'dari', 'dalam', 'akan', 'pada', 'oleh',
  'bisa', 'lebih', 'baru', 'sudah',
]);

const TLD_SIGNALS = [
  ['.co.id', 'Indonesia', 4], ['.id/', 'Indonesia', 3], ['.id?', 'Indonesia', 3],
  ['.sg/', 'Southeast Asia', 2], ['.my/', 'Southeast Asia', 2],
  ['.co.th', 'Southeast Asia', 3], ['.vn/', 'Southeast Asia', 2], ['.ph/', 'Southeast Asia', 2],
  ['.jp/', 'Asia', 2], ['.kr/', 'Asia', 2], ['.cn/', 'Asia', 2], ['.in/', 'Asia', 1],
  ['.au/', 'Oceania', 3], ['.nz/', 'Oceania', 3],
  ['.uk/', 'Europe', 2], ['.de/', 'Europe', 2], ['.fr/', 'Europe', 2],
  ['.ca/', 'Americas', 2], ['.br/', 'Americas', 2], ['.mx/', 'Americas', 2],
  ['.za/', 'Africa', 2], ['.ae/', 'Middle East', 3], ['.il/', 'Middle East', 3],
];

function classifyRegion(rawText, url = '') {
  const text = String(rawText).toLowerCase();
  const scores = new Map();
  for (const [region, patterns] of REGION_RULES) {
    let score = 0;
    for (const [pattern, weight] of patterns) {
      if (pattern.test(text)) score += weight;
    }
    if (score > 0) scores.set(region, score);
  }
  if (/[\u3040-\u30ff]/.test(text)) scores.set('Asia', (scores.get('Asia') ?? 0) + 3);
  if (/[\uac00-\ud7af]/.test(text)) scores.set('Asia', (scores.get('Asia') ?? 0) + 3);
  if (/[\u4e00-\u9fff]/.test(text)) scores.set('Asia', (scores.get('Asia') ?? 0) + 2);
  if (/[\u0e00-\u0e7f]/.test(text)) scores.set('Southeast Asia', (scores.get('Southeast Asia') ?? 0) + 3);
  if (/[\u0900-\u097f]/.test(text)) scores.set('Asia', (scores.get('Asia') ?? 0) + 2);
  const tokens = text.split(/[^a-z]+/).filter(Boolean);
  let idHits = 0;
  for (const tok of tokens) if (INDONESIAN_STOPWORDS.has(tok)) idHits += 1;
  if (idHits >= 4) scores.set('Indonesia', (scores.get('Indonesia') ?? 0) + 3);
  const urlLower = String(url ?? '').toLowerCase();
  if (urlLower) {
    for (const [needle, region, weight] of TLD_SIGNALS) {
      if (urlLower.includes(needle)) {
        scores.set(region, (scores.get(region) ?? 0) + weight);
      }
    }
  }
  if (scores.size === 0) return 'Worldwide';
  let winner = 'Worldwide';
  let best = 0;
  for (const region of REGION_TIE_BREAK) {
    const s = scores.get(region) ?? 0;
    if (s > best) { winner = region; best = s; }
  }
  return winner;
}

function routeRegion(text, declared, url) {
  const classified = classifyRegion(text, url ?? '');
  if (classified !== 'Worldwide') return classified;
  if (declared === 'Global') return 'Worldwide';
  return declared && REGIONS.includes(declared) ? declared : 'Worldwide';
}

/** Source category wins unless Industry; tags + region + confidence merge in. */
function routed(item, fallbackCategory) {
  const text = `${item.title} ${item.summary ?? ''} ${item.source ?? ''}`;
  const cls = classifyText(item.title, `${item.summary ?? ''} ${item.source ?? ''}`);
  const category =
    fallbackCategory && fallbackCategory !== 'Industry' ? fallbackCategory : cls.category;
  const tags = [...new Set([...(item.tags ?? []), ...cls.tags])].slice(0, 6);
  return { ...item, category, tags, region: routeRegion(text, item.region, item.url), confidence: cls.confidence };
}

function isActionableDeal(title, fullText) {
  const full = fullText ?? title;
  if (/(i am \d+|i got given|everything should|my first (computer|job|car)|when i was \d+)/i.test(full)) return false;
  const strong = /(\d+\s*%|coupon|promo code|kode promo|free credits|student discount|code\s*:|bug bounty|zero-day|vulnerabilit|cve-\d{4}|diskon|gratis|voucher)/i;
  return strong.test(title) || /(\d+\s*%|coupon|promo code|diskon)/i.test(full);
}

/* ---------------- collection plumbing ---------------- */

const signals = [];
const errors = [];
const sourceCounts = [];

const TASKS = [];
function collect(name, fn) {
  TASKS.push({ name, fn });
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
      if (!/(scholarship|fellowship|tuition|bursary|\bgrants?\b|beasiswa)/i.test(text)) {
        r.category = classifyText(text).category;
      }
      return r;
    });
});

await collect('hn-indonesia', async () => {
  const data = await fetchJson(
    'https://hn.algolia.com/api/v1/search_by_date?query=indonesia&tags=story&hitsPerPage=8'
  );
  return (data.hits ?? [])
    .filter((h) => h.title)
    .map((h) => routed({
      id: `hn-${h.objectID}`,
      title: h.title,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      summary: stripHtml(h.story_text || '').slice(0, 300)
        || `${h.points ?? 0} points · ${h.num_comments ?? 0} comments`,
      source: 'HN Indonesia',
      points: h.points ?? 0,
      comments: h.num_comments ?? 0,
      publishedAt: iso(h.created_at),
    }, 'Industry'));
});

await collect('usgs-earthquakes', async () => {
  const data = await fetchJson(
    'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson'
  );
  return (data.features ?? []).slice(0, 10).map((f) => {
    const mag = typeof f.properties?.mag === 'number' ? f.properties.mag : 0;
    const title = f.properties?.title ?? 'Seismic event';
    return {
      id: `usgs-${f.id}`,
      title,
      url: f.properties?.url ?? 'https://earthquake.usgs.gov/',
      summary: `Magnitude ${mag.toFixed(1)} near ${f.properties?.place ?? 'unknown'}`,
      source: 'USGS Earthquakes',
      category: 'Industry',
      region: routeRegion(title, undefined, f.properties?.url),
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
  { q: 'beasiswa', cat: 'Education' },
  { q: 'lowongan kerja', cat: 'Job' },
  { q: 'diskon', cat: 'Deal' },
  { q: 'IHSG', cat: 'Money' },
  { q: 'gempa bumi', cat: 'Industry' },
  { q: 'startup indonesia', cat: 'Industry' },
  { q: 'LPDP', cat: 'Education' },
  { q: 'kuliah gratis', cat: 'Education' },
  { q: 'fully funded scholarship', cat: 'Education' },
  { q: 'scholarship deadline', cat: 'Education' },
  { q: 'LLM release', cat: 'AI' },
  { q: 'CVE', cat: 'Security' },
  { q: 'zero-day', cat: 'Security' },
  { q: 'data breach', cat: 'Security' },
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
        return routed({
          id: String(p.uri ?? handle),
          title: p.record.text.split('\n')[0].slice(0, 180),
          url: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : 'https://bsky.app',
          summary: p.record.text.slice(0, 340),
          source: `Bluesky @${handle}`,
          points: p.likeCount ?? 0,
          publishedAt: iso(p.record.createdAt),
        }, cat);
      })
      .filter((s) => {
        const full = `${s.title} ${s.summary}`;
        if (cat === 'Deal') return isActionableDeal(s.title, full);
        if (cat === 'Education') return /(\$\d|apply|deadline|tuition|fully funded|full-ride|university|students?\b|beasiswa|universitas|gratis|lpdp)/i.test(full);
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
    .map((v) => {
      const title = `${v.cveID} — ${v.vendorProject} ${v.product}`.slice(0, 180);
      const summary = `${String(v.shortDescription ?? '').slice(0, 220)} · Due ${v.dueDate ?? '?'}${v.knownRansomwareCampaignUse === 'Known' ? ' · Known ransomware use' : ''}`;
      return {
        id: `kev-${v.cveID}`,
        title,
        url: v.notes || 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
        summary,
        source: 'CISA KEV',
        category: 'Security',
        region: routeRegion(`${title} ${summary}`),
        confidence: 1,
        tags: ['KEV', v.cveID],
        points: 300,
        publishedAt: iso(v.dateAdded),
      };
    });
});

await collect('github-advisories', async () => {
  const data = await fetchJson(
    'https://api.github.com/advisories?sort=published&direction=desc&per_page=12',
    ghHeaders
  );
  const sevPoints = { critical: 300, high: 200, moderate: 80 };
  return (data ?? []).map((a) => {
    const title = `${a.ghsa_id}${a.cve_id ? ` (${a.cve_id})` : ''} — ${a.summary ?? 'Advisory'}`.slice(0, 180);
    const summary = String(a.description ?? a.summary ?? '').slice(0, 340);
    return {
      id: `ghsa-${a.ghsa_id}`,
      title,
      url: a.html_url ?? 'https://github.com/advisories',
      summary,
      source: 'GitHub Advisories',
      category: 'Security',
      region: routeRegion(`${title} ${summary}`),
      tags: [a.ghsa_id, a.cve_id, a.severity].filter(Boolean),
      points: sevPoints[a.severity] ?? 40,
      publishedAt: iso(a.published_at),
    };
  });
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
    region: routeRegion(String(m.id ?? '')),
    tags: m.pipeline_tag ? [m.pipeline_tag] : [],
    points: m.likes ?? 0,
    publishedAt: iso(m.createdAt ?? m.lastModified),
  }));
});

await collect('hf-papers', async () => {
  const data = await fetchJson(
    'https://huggingface.co/api/papers?sort=publishedAt&direction=-1&limit=10'
  );
  return (data ?? []).map((p) => routed({
    id: `hf-paper-${p.id}`,
    title: p.title ?? p.id,
    url: `https://huggingface.co/papers/${p.id}`,
    summary: stripHtml(p.summary ?? '').slice(0, 300),
    source: 'HF Papers',
    tags: ['paper'],
    points: p.upvotes ?? 0,
    publishedAt: iso(p.publishedAt),
  }, 'AI'));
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

await collect('github-indonesia-repos', async () => {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const q = encodeURIComponent(`created:>=${since} stars:>=20 indonesia`);
  const data = await fetchJson(
    `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=12`,
    ghHeaders
  );
  return (data.items ?? []).map((r) => routed({
    id: `gh-${r.full_name}`,
    title: r.full_name,
    url: r.html_url,
    summary: String(r.description ?? '').slice(0, 300),
    source: 'GitHub Indonesia',
    region: 'Indonesia',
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
  const out = [];
  for (const j of (data ?? []).filter((x) => x.position).slice(0, 12)) {
    const item = {
      id: `remoteok-${j.id ?? j.url}`,
      title: `${j.position} @ ${j.company ?? ''}`.trim().slice(0, 180),
      url: j.url || j.apply_url || 'https://remoteok.com',
      summary: [j.location || 'Remote', ...(j.tags ?? []).slice(0, 3)].join(' · '),
      source: 'RemoteOK',
      tags: (j.tags ?? []).slice(0, 4),
      publishedAt: iso(j.date),
    };
    out.push(routed(item, 'Job'));
  }
  return out;
});

await collect('arbeitnow-jobs', async () => {
  const data = await fetchJson('https://www.arbeitnow.com/api/job-board-api?page=1');
  return (data.data ?? []).slice(0, 12).map((j) => routed({
    id: `arbeitnow-${j.slug ?? j.url}`,
    title: `${j.title ?? ''} @ ${j.company_name ?? ''}`.trim().slice(0, 180),
    url: j.url ?? 'https://www.arbeitnow.com',
    summary: [j.location || 'Remote', ...(j.tags ?? []).slice(0, 3)].join(' · '),
    source: 'Arbeitnow',
    tags: (j.tags ?? []).slice(0, 4),
    publishedAt: iso(j.created_at),
  }, 'Job'));
});

await collect('jobicy-jobs', async () => {
  const data = await fetchJson('https://jobicy.com/api/jobs?count=15');
  return (data.jobs ?? []).map((j) => routed({
    id: `jobicy-${j.jobId ?? j.jobSlug ?? j.jobTitle}`,
    title: `${j.jobTitle ?? ''} @ ${j.companyName ?? ''}`.trim().slice(0, 180),
    url: j.jobLink ?? j.url ?? 'https://jobicy.com',
    summary: [j.jobGeo || 'Remote', ...(Array.isArray(j.jobTags) ? j.jobTags.slice(0, 3) : [])].join(' · '),
    source: 'Jobicy',
    tags: Array.isArray(j.jobTags) ? j.jobTags.slice(0, 4) : [],
    publishedAt: iso(j.pubDateISO ?? j.pubDate),
  }, 'Job'));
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
      region: routeRegion(String(m.name ?? m.id ?? '')),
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
    out.push(routed({
      id: `pypi-${name}`,
      title: `${name} ${m[2]}`,
      url: item.link || `https://pypi.org/project/${name}/`,
      summary: 'Stable PyPI release',
      source: 'PyPI RSS',
      tags: aiHint ? ['PyPI'] : [],
      publishedAt: iso(item.pubDate),
    }, aiHint ? 'AI' : 'Industry'));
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
    region: 'Worldwide',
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
        region: t === 'ARM' ? 'Europe' : 'Americas',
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

/* ---------------- 1.2m source expansion ---------------- */

await collect('hn-bugbounty', async () => {
  const data = await fetchJson(
    'https://hn.algolia.com/api/v1/search_by_date?query=bug%20bounty&tags=story&hitsPerPage=8'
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
        source: 'HN Bug Bounty',
        points: h.points ?? 0,
        comments: h.num_comments ?? 0,
        publishedAt: iso(h.created_at),
      }, 'Security');
      const text = `${r.title} ${r.summary}`;
      if (!/(bug bounty|vulnerabilit|exploit|disclos)/i.test(text)) {
        r.category = classifyText(r.title, r.summary).category;
      }
      return r;
    });
});

await collect('hn-showhn', async () => {
  const data = await fetchJson(
    'https://hn.algolia.com/api/v1/search_by_date?tags=show_hn&hitsPerPage=10'
  );
  return (data.hits ?? [])
    .filter((h) => h.title)
    .map((h) => routed({
      id: `hn-${h.objectID}`,
      title: h.title,
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      summary: stripHtml(h.story_text || '').slice(0, 300)
        || `${h.points ?? 0} points · ${h.num_comments ?? 0} comments`,
      source: 'Show HN',
      points: h.points ?? 0,
      comments: h.num_comments ?? 0,
      publishedAt: iso(h.created_at),
    }, 'Industry'));
});

// NOTE: GDELT doc API removed 2026-12-16 — hard-throttled (429/fetch-failed
// across 3 runs even at 5s→20s backoff) from residential + datacenter IPs.
// Re-add fetchGdelt + a paced collect if a stable IP path appears.

function parseAtom(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, block]) => {
    const field = (tag) => {
      const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(block);
      return m ? decodeEntities(stripHtml(m[1].trim())) : '';
    };
    const links = [...block.matchAll(/<link[^>]*href="([^"]+)"/g)].map((m) => m[1]);
    return {
      title: field('title'),
      link: links.find((l) => l.includes('/abs/')) || links[0] || field('id'),
      pubDate: field('published') || field('updated'),
      description: field('summary'),
    };
  }).filter((i) => i.title);
}

await collect('arxiv-ai', async () => {
  const out = [];
  for (const [idx, cat] of ARXIV_CATS.entries()) {
    // arXiv politeness: >=3s between calls, one dead category != dead batch
    if (idx > 0) await new Promise((r) => setTimeout(r, 3000));
    try {
      const xml = await fetchText(
        `https://export.arxiv.org/api/query?search_query=cat:${cat}&sortBy=submittedDate&sortOrder=descending&maxResults=6`
      );
      out.push(...parseAtom(xml).map((item, i) => routed({
        id: `arxiv-${cat}-${item.link || i}`,
        title: item.title.slice(0, 180),
        url: item.link,
        summary: item.description.slice(0, 300),
        source: 'arXiv',
        tags: ['paper'],
        publishedAt: iso(item.pubDate),
      }, 'AI')));
    } catch {
      // skip category on failure
    }
  }
  return out;
});

for (const { name, url, source, fallback } of [
  { name: 'bbc-world', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', source: 'BBC World', fallback: 'Industry' },
  { name: 'bbc-tech', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', source: 'BBC Tech', fallback: 'Industry' },
  { name: 'ars-technica', url: 'https://feeds.arstechnica.com/arstechnica/index', source: 'Ars Technica', fallback: 'Industry' },
  { name: 'wired-ai', url: 'https://www.wired.com/feed/tag/ai/latest/rss', source: 'WIRED AI', fallback: 'AI' },
  { name: 'techcrunch', url: 'https://techcrunch.com/feed/', source: 'TechCrunch', fallback: 'Industry' },
]) {
  await collect(name, async () => {
    const xml = await fetchText(url);
    return parseRss(xml).slice(0, 8).map((item, i) => routed({
      id: `${name}-${item.link || i}`,
      title: item.title.slice(0, 180),
      url: item.link,
      summary: item.description.slice(0, 280),
      source,
      publishedAt: iso(item.pubDate),
    }, fallback));
  });
}

await collect('openalex-recent', async () => {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const data = await fetchJson(
    `https://api.openalex.org/works?filter=from_publication_date:${since},type:article&sort=publication_date:desc&per-page=10`
  );
  return (data.results ?? [])
    .map((w) => routed({
      id: `openalex-${w.id}`,
      title: String(w.title ?? w.display_name ?? '').slice(0, 180),
      url: w.doi
        ? (String(w.doi).startsWith('http') ? String(w.doi) : `https://doi.org/${w.doi}`)
        : String(w.id ?? ''),
      summary: '',
      source: 'OpenAlex',
      tags: Array.isArray(w.concepts)
        ? w.concepts.slice(0, 3).map((c) => c.display_name).filter(Boolean)
        : [],
      points: w.cited_by_count ?? 0,
      publishedAt: iso(w.publication_date),
    }, 'Industry'))
    .filter((s) => s.title);
});

await collect('remotive-jobs', async () => {
  const data = await fetchJson('https://remotive.com/api/remote-jobs?limit=15');
  return (data.jobs ?? []).map((j) => routed({
    id: `remotive-${j.id ?? j.url}`,
    title: `${j.title ?? ''} @ ${j.company_name ?? ''}`.trim().slice(0, 180),
    url: j.url ?? 'https://remotive.com',
    summary: [j.category, j.candidate_required_location, j.job_type].filter(Boolean).join(' · '),
    source: 'Remotive',
    tags: Array.isArray(j.tags) ? j.tags.slice(0, 4) : [],
    publishedAt: iso(j.publication_date),
  }, 'Job'));
});

for (const { name, kind, label, linkBase } of [
  { name: 'hf-spaces', kind: 'spaces', label: 'HF Spaces', linkBase: 'https://huggingface.co/spaces/' },
  { name: 'hf-datasets', kind: 'datasets', label: 'HF Datasets', linkBase: 'https://huggingface.co/datasets/' },
]) {
  await collect(name, async () => {
    const data = await fetchJson(
      `https://huggingface.co/api/${kind}?sort=trendingScore&direction=-1&limit=10`
    );
    return (data ?? []).map((m) => ({
      id: `${name}-${m.id}`,
      title: m.id,
      url: `${linkBase}${m.id}`,
      summary: [m.pipeline_tag, m.downloads ? `${Number(m.downloads).toLocaleString()} downloads` : null, m.likes ? `${Number(m.likes).toLocaleString()} likes` : null].filter(Boolean).join(' · '),
      source: label,
      category: 'AI',
      region: routeRegion(String(m.id ?? ''), undefined, `${linkBase}${m.id}`),
      tags: m.pipeline_tag ? [m.pipeline_tag] : [],
      points: m.likes ?? m.downloads ?? 0,
      publishedAt: iso(m.createdAt ?? m.lastModified),
    }));
  });
}

await collect('usgs-significant', async () => {
  const data = await fetchJson(
    'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson'
  );
  return (data.features ?? []).slice(0, 6).map((f) => {
    const mag = typeof f.properties?.mag === 'number' ? f.properties.mag : 0;
    const title = f.properties?.title ?? 'Significant seismic event';
    return {
      id: `usgs-sig-${f.id}`,
      title,
      url: f.properties?.url ?? 'https://earthquake.usgs.gov/',
      summary: `Magnitude ${mag.toFixed(1)} near ${f.properties?.place ?? 'unknown'}`,
      source: 'USGS Significant',
      category: 'Industry',
      region: routeRegion(title, undefined, f.properties?.url),
      tags: [`M${mag.toFixed(1)}`, 'significant'],
      points: Math.round(mag * 25),
      publishedAt: iso(f.properties?.time),
    };
  });
});

/* ---------------- 1.2m education/AI/security expansion ---------------- */

for (const { name, query, source, fallback, keepRe } of [
  { name: 'hn-fully-funded', query: 'fully funded scholarship', source: 'HN Fully Funded', fallback: 'Education', keepRe: /fully funded|scholarship|fellowship/i },
  { name: 'hn-llm', query: 'LLM', source: 'HN LLM', fallback: 'AI', keepRe: /\bllm\b|gpt|claude|gemini|language model|\bai\b/i },
  { name: 'hn-vuln', query: 'vulnerability', source: 'HN Vulnerability', fallback: 'Security', keepRe: /vulnerabilit|exploit|\bcve-\d{4}/i },
]) {
  await collect(name, async () => {
    const data = await fetchJson(
      `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=8`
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
          source,
          points: h.points ?? 0,
          comments: h.num_comments ?? 0,
          publishedAt: iso(h.created_at),
        }, fallback);
        if (!keepRe.test(`${r.title} ${r.summary}`)) {
          r.category = classifyText(r.title, r.summary).category;
        }
        return r;
      });
  });
}

await collect('hf-daily-papers', async () => {
  const data = await fetchJson('https://huggingface.co/api/daily_papers?limit=10');
  return (data ?? []).map((p) => routed({
    id: `hf-daily-${p.id}`,
    title: p.title ?? p.id,
    url: `https://huggingface.co/papers/${p.id}`,
    summary: stripHtml(p.summary ?? '').slice(0, 300),
    source: 'HF Daily Papers',
    tags: ['paper'],
    points: p.upvotes ?? 0,
    publishedAt: iso(p.publishedAt),
  }, 'AI'));
});

await collect('osv-recent', async () => {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const res = await fetchWithRetry('https://api.osv.dev/v1/query', {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json' },
    body: JSON.stringify({ modified: since }),
    signal: AbortSignal.timeout(12_000),
  });
  const data = await res.json();
  return (data.vulns ?? []).slice(0, 12).map((v) => {
    const aliases = Array.isArray(v.aliases)
      ? v.aliases.filter((a) => /^CVE-/.test(a))
      : [];
    return routed({
      id: `osv-${v.id}`,
      title: `${v.id}${aliases[0] ? ` (${aliases[0]})` : ''} — ${String(v.summary ?? 'Vulnerability')}`.slice(0, 180),
      url: `https://osv.dev/vulnerability/${v.id}`,
      summary: String(v.details ?? v.summary ?? '').replace(/\s+/g, ' ').slice(0, 300),
      source: 'OSV',
      tags: [v.id, ...aliases].slice(0, 4),
      points: 180,
      publishedAt: iso(v.modified),
    }, 'Security');
  });
});

await collect('tool-releases', async () => {
  const repos = ['astral-sh/uv', 'BurntSushi/ripgrep', 'jqlang/jq', 'oven-sh/bun', 'astral-sh/ruff', 'sharkdp/fd'];
  const out = [];
  for (const repo of repos) {
    try {
      const rel = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`, ghHeaders);
      if (!rel?.tag_name) continue;
      out.push(routed({
        id: `rel-${repo}-${rel.tag_name}`,
        title: `${repo} ${rel.tag_name} released`,
        url: rel.html_url || `https://github.com/${repo}/releases`,
        summary: stripHtml(rel.name || '').slice(0, 200),
        source: 'GitHub Releases',
        tags: ['release'],
        points: Array.isArray(rel.assets) ? rel.assets.length * 5 : 10,
        publishedAt: iso(rel.published_at),
      }, 'Tools'));
    } catch {
      // one dead repo shouldn't kill the batch
    }
  }
  return out;
});

await collect('verge-tech', async () => {
  const xml = await fetchText('https://www.theverge.com/rss/index.xml');
  return parseRss(xml).slice(0, 8).map((item, i) => routed({
    id: `verge-${item.link || i}`,
    title: item.title.slice(0, 180),
    url: item.link,
    summary: item.description.slice(0, 280),
    source: 'The Verge',
    publishedAt: iso(item.pubDate),
  }, 'Industry'));
});

/* ---------------- 1.2m sensor matrices + RSS bundle ---------------- */

const BASE_BSKY = new Set([
  'student discount', 'free credits', 'bug bounty', 'scholarship', 'beasiswa',
  'lowongan kerja', 'diskon', 'IHSG', 'gempa bumi', 'startup indonesia',
  'LPDP', 'kuliah gratis', 'fully funded scholarship', 'scholarship deadline',
  'LLM release', 'CVE', 'zero-day', 'data breach',
]);
// Bluesky matrix as ONE paced sequential task (burst-parallel queries hit
// api.bsky.app rate limits): 250ms spacing, per-query failures skipped.
await collect('bluesky-matrix', async () => {
  const out = [];
  for (const { q, cat } of BLUESKY_QUERIES) {
    if (BASE_BSKY.has(q)) continue;
    await new Promise((r) => setTimeout(r, 250));
    try {
      const data = await fetchJson(
        `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&limit=5`
      );
      for (const p of (data.posts ?? []).filter((x) => x?.record?.text)) {
        const handle = p.author?.handle ?? '';
        const rkey = String(p.uri ?? '').split('/').pop() ?? '';
        const item = routed({
          id: String(p.uri ?? handle),
          title: p.record.text.split('\n')[0].slice(0, 180),
          url: handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : 'https://bsky.app',
          summary: p.record.text.slice(0, 340),
          source: `Bluesky @${handle}`,
          points: p.likeCount ?? 0,
          publishedAt: iso(p.record.createdAt),
        }, cat);
        if (cat === 'Deal' && !isActionableDeal(item.title, `${item.title} ${item.summary}`)) continue;
        if (cat === 'Education' && !/(\$\d|apply|deadline|tuition|fully funded|full-ride|university|students?\b|beasiswa|universitas|gratis|lpdp)/i.test(`${item.title} ${item.summary}`)) continue;
        out.push(item);
      }
    } catch {
      // per-query failure skipped (matrix redundancy covers)
    }
  }
  return out;
});

// Mastodon matrix as ONE paced sequential task; auth-gated instances skip.
await collect('mastodon-matrix', async () => {
  const out = [];
  for (const s of MASTODON_SENSORS) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      const data = await fetchJson(
        `https://${s.instance}/api/v1/timelines/tag/${encodeURIComponent(s.tag)}?limit=5`
      );
      for (const st of (data ?? [])) {
        const item = routed({
          id: `mastodon-${s.instance}-${st.id ?? st.url}`,
          title: stripHtml(st.content ?? '').slice(0, 180),
          url: st.url ?? `https://${s.instance}/@${st.account?.acct ?? ''}`,
          summary: stripHtml(st.content ?? '').slice(0, 300),
          source: `Mastodon @${st.account?.acct ?? s.instance}`,
          points: st.favourites_count ?? 0,
          publishedAt: iso(st.created_at),
        }, 'Industry');
        if (item.title) out.push(item);
      }
    } catch {
      // instance unreachable/auth-gated — skip sensor
    }
  }
  return out;
});

// GitHub search matrix as ONE sequential task (search API budget:
// 10/min unauth, 30/min with token — paced per query).
await collect('github-search', async () => {
  const out = [];
  for (const q of GITHUB_QUERIES) {
    await new Promise((r) => setTimeout(r, 600));
    try {
      const since = new Date(Date.now() - q.days * 86_400_000).toISOString().slice(0, 10);
      const query = encodeURIComponent(`topic:${q.topic} created:>=${since} stars:>=${q.minStars}`);
      const data = await fetchJson(
        `https://api.github.com/search/repositories?q=${query}&sort=stars&order=desc&per_page=8`,
        ghHeaders
      );
      out.push(...(data.items ?? []).map((r) => routed({
        id: `ghq-${r.full_name}`,
        title: r.full_name,
        url: r.html_url,
        summary: String(r.description ?? '').slice(0, 280),
        source: 'GitHub Search',
        tags: Array.isArray(r.topics) ? r.topics.slice(0, 4) : [],
        points: r.stargazers_count ?? 0,
        publishedAt: iso(r.created_at),
      }, 'Industry')));
    } catch {
      // rate-limited/failed query skipped; matrix redundancy covers
    }
  }
  return out;
});

for (const { name, query, source, fallback, keepRe } of HN_EXTRA_QUERIES) {
  await collect(name, async () => {
    const data = await fetchJson(
      `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=8`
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
          source,
          points: h.points ?? 0,
          comments: h.num_comments ?? 0,
          publishedAt: iso(h.created_at),
        }, fallback);
        if (!keepRe.test(`${r.title} ${r.summary}`)) {
          r.category = classifyText(r.title, r.summary).category;
        }
        return r;
      });
  });
}

await collect('google-news', async () => {
  const out = [];
  for (const [idx, query] of GOOGLE_NEWS_QUERIES.entries()) {
    if (idx > 0) await new Promise((r) => setTimeout(r, 800));
    try {
      const xml = await fetchText(
        `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en&gl=US&ceid=US:en`
      );
      out.push(...parseRss(xml).slice(0, 5).map((item, i) => routed({
        id: `gnews-${idx}-${item.link || i}`,
        title: item.title.slice(0, 180),
        url: item.link,
        summary: item.description.slice(0, 240),
        source: 'Google News',
        publishedAt: iso(item.pubDate),
      }, 'Industry')));
    } catch {
      // skip query on failure
    }
  }
  return out.filter((s) => s.title);
});

for (const p of HF_PIPELINES) {
  await collect(`hf-pipe-${p}`, async () => {
    const data = await fetchJson(
      `https://huggingface.co/api/models?pipeline_tag=${encodeURIComponent(p)}&sort=trendingScore&direction=-1&limit=8`
    );
    return (data ?? []).map((m) => ({
      id: `hf-pipe-${p}-${m.id}`,
      title: m.id,
      url: `https://huggingface.co/${m.id}`,
      summary: [m.pipeline_tag, m.downloads ? `${Number(m.downloads).toLocaleString()} downloads` : null, m.likes ? `${Number(m.likes).toLocaleString()} likes` : null].filter(Boolean).join(' · '),
      source: 'HF Models',
      category: 'AI',
      region: routeRegion(String(m.id ?? ''), undefined, `https://huggingface.co/${m.id}`),
      tags: [p],
      points: m.likes ?? 0,
      publishedAt: iso(m.createdAt ?? m.lastModified),
    }));
  });
}

await collect('openalex-topics', async () => {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const out = [];
  for (const term of OPENALEX_TERMS) {
    try {
      const data = await fetchJson(
        `https://api.openalex.org/works?search=${encodeURIComponent(term)}&filter=from_publication_date:${since},type:article&sort=cited_by_count:desc&per-page=5`
      );
      out.push(...(data.results ?? []).map((w) => routed({
        id: `openalex-${w.id}`,
        title: String(w.title ?? w.display_name ?? '').slice(0, 180),
        url: w.doi
          ? (String(w.doi).startsWith('http') ? String(w.doi) : `https://doi.org/${w.doi}`)
          : String(w.id ?? ''),
        summary: '',
        source: 'OpenAlex',
        tags: Array.isArray(w.concepts) ? w.concepts.slice(0, 3).map((c) => c.display_name).filter(Boolean) : [],
        points: w.cited_by_count ?? 0,
        publishedAt: iso(w.publication_date),
      }, 'Industry')));
    } catch {
      // skip term on failure
    }
  }
  return out.filter((s) => s.title);
});

// RSS bundle: core feeds every run + rotating quarter of the long tail,
// 8-way internal concurrency, single-attempt 8s timeouts (dead feeds cost
// seconds, never minutes), 7-day recency window.
const RSS_NAMES = new Set(RSS_FEEDS.map((f) => f.name));
const rssRunIndex = Math.floor(Date.now() / 1_800_000) % 4;
let rssRotateCounter = 0;
const rssSlice = RSS_FEEDS.filter(
  (f) => f.tier === 'core' || rssRotateCounter++ % 4 === rssRunIndex
);
await collect('rss-bundle', async () => {
  const out = [];
  let ok = 0;
  let fail = 0;
  let cursor = 0;
  async function feedWorker() {
    while (cursor < rssSlice.length) {
      const feed = rssSlice[cursor++];
      try {
        const res = await fetch(feed.url, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const xml = await res.text();
        const items = parseRss(xml)
          .filter((it) => Date.now() - new Date(it.pubDate).getTime() < 7 * 86_400_000)
          .slice(0, 5);
        ok += 1;
        for (const [i, it] of items.entries()) {
          out.push(routed({
            id: `rss-${feed.name}-${it.link || i}`,
            title: it.title.slice(0, 160),
            url: it.link,
            summary: it.description.slice(0, 240),
            source: feed.name,
            publishedAt: iso(it.pubDate),
          }, 'Industry'));
        }
      } catch {
        fail += 1;
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, () => feedWorker()));
  console.log(`[rss-bundle] slice=${rssSlice.length} ok=${ok} fail=${fail} items=${out.length}`);
  return out;
});

await collect('google-news-id', async () => {
  const out = [];
  for (const [idx, query] of GOOGLE_NEWS_ID_QUERIES.entries()) {
    if (idx > 0) await new Promise((r) => setTimeout(r, 800));
    try {
      const xml = await fetchText(
        `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=id&gl=ID&ceid=ID:id`
      );
      out.push(...parseRss(xml).slice(0, 5).map((item, i) => routed({
        id: `gnews-id-${idx}-${item.link || i}`,
        title: item.title.slice(0, 180),
        url: item.link,
        summary: item.description.slice(0, 240),
        source: 'Google News',
        publishedAt: iso(item.pubDate),
      }, 'Industry')));
    } catch {
      // skip query on failure
    }
  }
  return out.filter((s) => s.title);
});

/* ---------------- stale-fallback for failed sources ---------------- */

const FALLBACK_SOURCES = {
  'hacker-news-top': (s) => s === 'Hacker News (Firebase)',
  'hacker-news-frontpage': (s) => s === 'Hacker News (Algolia)',
  'hn-funding': (s) => s === 'HN Funding',
  'hn-scholarships': (s) => s === 'HN Scholarships',
  'hn-indonesia': (s) => s === 'HN Indonesia',
  'usgs-earthquakes': (s) => s === 'USGS Earthquakes',
  'cisa-kev': (s) => s === 'CISA KEV',
  'github-advisories': (s) => s === 'GitHub Advisories',
  'hf-models': (s) => s === 'HF Models',
  'hf-papers': (s) => s === 'HF Papers',
  'devto-latest': (s) => s === 'DEV.to',
  'lobsters-hottest': (s) => s === 'Lobsters',
  'github-trending-repos': (s) => s === 'GitHub Trending',
  'github-indonesia-repos': (s) => s === 'GitHub Indonesia',
  'npm-recent': (s) => s === 'npm registry',
  'remoteok-jobs': (s) => s === 'RemoteOK',
  'arbeitnow-jobs': (s) => s === 'Arbeitnow',
  'jobicy-jobs': (s) => s === 'Jobicy',
  'openrouter-new-models': (s) => s === 'OpenRouter',
  'pypi-recent': (s) => s === 'PyPI RSS',
  'tldr-ai': (s) => s === 'TLDR AI',
  'tldr-tech': (s) => s === 'TLDR Tech',
  'crypto-movers': (s) => s === 'Binance',
  'sec-filings': (s) => s === 'SEC EDGAR',
  'hn-bugbounty': (s) => s === 'HN Bug Bounty',
  'hn-showhn': (s) => s === 'Show HN',
  'arxiv-ai': (s) => s === 'arXiv',
  'bbc-world': (s) => s === 'BBC World',
  'bbc-tech': (s) => s === 'BBC Tech',
  'ars-technica': (s) => s === 'Ars Technica',
  'wired-ai': (s) => s === 'WIRED AI',
  'techcrunch': (s) => s === 'TechCrunch',
  'openalex-recent': (s) => s === 'OpenAlex',
  'remotive-jobs': (s) => s === 'Remotive',
  'hf-spaces': (s) => s === 'HF Spaces',
  'hf-datasets': (s) => s === 'HF Datasets',
  'usgs-significant': (s) => s === 'USGS Significant',
  'hn-fully-funded': (s) => s === 'HN Fully Funded',
  'hn-llm': (s) => s === 'HN LLM',
  'hn-vuln': (s) => s === 'HN Vulnerability',
  'hf-daily-papers': (s) => s === 'HF Daily Papers',
  'osv-recent': (s) => s === 'OSV',
  'tool-releases': (s) => s === 'GitHub Releases',
  'verge-tech': (s) => s === 'The Verge',
};
for (const q of ['student discount', 'free credits', 'bug bounty', 'scholarship', 'beasiswa', 'lowongan kerja', 'diskon', 'IHSG', 'gempa bumi', 'startup indonesia', 'LPDP', 'kuliah gratis', 'fully funded scholarship', 'scholarship deadline', 'LLM release', 'CVE', 'zero-day', 'data breach']) {
  FALLBACK_SOURCES[`bluesky-${q}`] = (s) => s.startsWith('Bluesky @');
}
FALLBACK_SOURCES['bluesky-matrix'] = (s) => s.startsWith('Bluesky @');
FALLBACK_SOURCES['mastodon-matrix'] = (src) => src.startsWith('Mastodon @');
FALLBACK_SOURCES['github-search'] = (src) => src === 'GitHub Search';
for (const q of HN_EXTRA_QUERIES) {
  FALLBACK_SOURCES[q.name] = (src) => src === q.source;
}
for (const p of HF_PIPELINES) {
  FALLBACK_SOURCES[`hf-pipe-${p}`] = (src) => src === 'HF Models';
}
FALLBACK_SOURCES['rss-bundle'] = (src) => RSS_NAMES.has(src);
FALLBACK_SOURCES['google-news'] = (src) => src === 'Google News';
FALLBACK_SOURCES['google-news-id'] = (src) => src === 'Google News';
FALLBACK_SOURCES['openalex-topics'] = (src) => src === 'OpenAlex';

// Parallel poll pool: 6 concurrent workers instead of ~40 sequential waits.
// Empty-but-successful responses with a stale fallback available are routed
// through the same stale-restore path as hard failures (near-zero gaps).
const CONCURRENCY = 6;
let taskCursor = 0;
async function pollWorker() {
  while (taskCursor < TASKS.length) {
    const { name, fn } = TASKS[taskCursor++];
    try {
      const items = await fn();
      if (items.length === 0 && FALLBACK_SOURCES[name] && prevPayload) {
        const hasStale = (prevPayload.signals ?? []).some((s) =>
          FALLBACK_SOURCES[name](s.source ?? '')
        );
        if (hasStale) {
          errors.push({ source: name, error: 'empty response (stale fallback applies)' });
          sourceCounts.push({ name, count: 0, failed: true });
        } else {
          sourceCounts.push({ name, count: 0 });
        }
        console.log(`[daily] ${name}: 0 items`);
        continue;
      }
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
}
await Promise.all(Array.from({ length: CONCURRENCY }, () => pollWorker()));
console.log(`[daily] polled ${TASKS.length} sources (concurrency ${CONCURRENCY})`);

if (prevPayload) {
  const prevSignals = prevPayload.signals ?? [];
  for (const { source: name } of errors) {
    const pred = FALLBACK_SOURCES[name];
    if (!pred) continue;
    const stale = prevSignals.filter((s) => pred(s.source ?? '')).slice(0, 12);
    if (stale.length) {
      signals.push(...stale);
      console.log(`[daily] ${name}: FAILED — restored ${stale.length} stale item(s) from previous snapshot`);
    }
  }
}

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
const CAP = 150;
const perSource = new Map();
const picked = [];
const pickedSet = new Set();
// Guaranteed picks (important / region / category passes) survive the
// final cap slice — tracked separately from ordinary quota picks.
const guaranteed = new Set();
// Pass 0: guarantee slots for proven-important items (hot, KEV/CVE)
// regardless of age or source — advantage intel must survive the cap.
const importantPool = dedupedAll
  .filter(
    (s) =>
      (s.points ?? 0) >= 150 ||
      (s.tags ?? []).includes('KEV') ||
      (s.tags ?? []).includes('CVE')
  )
  .sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
for (const s of importantPool) {
  if (picked.length >= 15) break;
  picked.push(s);
  pickedSet.add(s);
  guaranteed.add(s);
  perSource.set(s.source, (perSource.get(s.source) ?? 0) + 1);
}
for (const s of dedupedAll) {
  if (picked.length >= 130) break;
  const c = perSource.get(s.source) ?? 0;
  if (c < 2) {
    picked.push(s);
    pickedSet.add(s);
    perSource.set(s.source, c + 1);
  }
}
// Fill pass with a per-source soft cap (8) so one platform's burst can't
// crowd minority sources out of the snapshot; final pass fills any rest.
// Region guarantee: every represented region keeps up to 2 slots so
// minority regions (Oceania, Africa, SEA…) survive the snapshot cap.
for (const region of REGIONS) {
  if (region === 'Worldwide') continue;
  const inRegion = dedupedAll
    .filter((s) => s.region === region && !pickedSet.has(s))
    .slice(0, 2);
  for (const s of inRegion) {
    picked.push(s);
    pickedSet.add(s);
    guaranteed.add(s);
    perSource.set(s.source, (perSource.get(s.source) ?? 0) + 1);
  }
}
// Category guarantee: every niche keeps up to 6 slots regardless of how
// many sensors exist — prevents majority-niche flooding at 1000-sensor scale.
for (const category of ['Deal', 'Job', 'AI', 'Tools', 'Hardware', 'Security', 'Money', 'Education', 'Industry']) {
  const inCategory = dedupedAll
    .filter((s) => s.category === category && !pickedSet.has(s))
    .slice(0, 6);
  for (const s of inCategory) {
    picked.push(s);
    pickedSet.add(s);
    guaranteed.add(s);
    perSource.set(s.source, (perSource.get(s.source) ?? 0) + 1);
  }
}
const perSourceFill = new Map(perSource);
for (const s of dedupedAll) {
  if (picked.length >= CAP) break;
  if (pickedSet.has(s)) continue;
  const c = perSourceFill.get(s.source) ?? 0;
  if (c >= 8) continue;
  picked.push(s);
  pickedSet.add(s);
  perSourceFill.set(s.source, c + 1);
}
for (const s of dedupedAll) {
  if (picked.length >= CAP) break;
  if (!pickedSet.has(s)) {
    picked.push(s);
    pickedSet.add(s);
  }
}
const deduped = (() => {
  const sorted = [...picked].sort(
    (a, b) => new Date(b.publishedAt) - new Date(a.publishedAt)
  );
  if (sorted.length <= CAP) return sorted;
  const guaranteedItems = sorted.filter((s) => guaranteed.has(s));
  const rest = sorted.filter((s) => !guaranteed.has(s));
  return [...guaranteedItems, ...rest]
    .slice(0, CAP)
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
})();

// Region + confidence backfill for source-authoritative items
for (const s of deduped) {
  const text = `${s.title} ${s.summary ?? ''} ${s.source ?? ''}`;
  if (!s.region) s.region = routeRegion(text, undefined, s.url);
  if (typeof s.confidence !== 'number') s.confidence = classifyText(s.title, `${s.summary ?? ''} ${s.source ?? ''}`).confidence;
}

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

// Per-source health: consecutive failures persist across runs in meta.health
const nowIso = new Date().toISOString();
const health = {};
for (const sc of sourceCounts) {
  const failed = errors.some((e) => e.source === sc.name);
  health[sc.name] = {
    ok: !failed,
    count: sc.count,
    lastOkIso: failed ? (prevHealth[sc.name]?.lastOkIso ?? null) : nowIso,
    consecutiveFailures: failed ? (prevHealth[sc.name]?.consecutiveFailures ?? 0) + 1 : 0,
  };
}

const matrixTaskCount =
  3 + HN_EXTRA_QUERIES.length + HF_PIPELINES.length + 4; // bluesky/mastodon/github matrices + hn extras + hf pipes + rss-bundle + 2×gnews + openalex-topics
const baseTaskCount = TASKS.length - matrixTaskCount;
const sensorRegistry = {
  registered:
    RSS_FEEDS.length + BLUESKY_QUERIES.length + MASTODON_SENSORS.length +
    GITHUB_QUERIES.length + HN_EXTRA_QUERIES.length + HF_PIPELINES.length +
    ARXIV_CATS.length + OPENALEX_TERMS.length + GOOGLE_NEWS_QUERIES.length +
    GOOGLE_NEWS_ID_QUERIES.length + baseTaskCount,
  polledThisRun:
    rssSlice.length + BLUESKY_QUERIES.length + MASTODON_SENSORS.length +
    GITHUB_QUERIES.length + HN_EXTRA_QUERIES.length + HF_PIPELINES.length +
    ARXIV_CATS.length + OPENALEX_TERMS.length + GOOGLE_NEWS_QUERIES.length +
    GOOGLE_NEWS_ID_QUERIES.length + baseTaskCount,
  rssFeeds: RSS_FEEDS.length,
  rssInSlice: rssSlice.length,
  blueskyQueries: BLUESKY_QUERIES.length,
  mastodonSensors: MASTODON_SENSORS.length,
  githubQueries: GITHUB_QUERIES.length,
  hnExtraQueries: HN_EXTRA_QUERIES.length,
  googleNewsQueries: GOOGLE_NEWS_QUERIES.length,
  arxivCategories: ARXIV_CATS.length,
  hfPipelines: HF_PIPELINES.length,
  openalexTerms: OPENALEX_TERMS.length,
  baseTasks: baseTaskCount,
};

const fp = fingerprint(deduped);

if (prevPayload?.meta?.fingerprint === fp) {
  console.log(`[daily] signals unchanged (${deduped.length}) — skipping write, no commit needed`);
} else {
  const payload = {
    generatedAt: nowIso,
    count: deduped.length,
    signals: deduped,
    meta: { errors, sources: sourceCounts, health, sensorRegistry, fingerprint: fp },
  };
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, JSON.stringify(payload, null, 2) + '\n');
  console.log(`[daily] wrote ${deduped.length} signals -> ${outFile}`);
}
if (errors.length) console.log(`[daily] ${errors.length} source(s) failed (see meta.errors / meta.health)`);
