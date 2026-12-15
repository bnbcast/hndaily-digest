import type { ReliabilityGrade, SignalCategory, SignalItem } from '../types';

/**
 * 1.2m Router — weighted keyword classifier (zero-dependency).
 *
 * Every pattern carries a weight (strong=3, medium=2, weak=1). Category
 * score = sum of matched pattern weights; winner takes the niche, ties
 * break by specificity (Security > AI > Job > Money > Education > Deal).
 * Tags are collected across ALL categories (multi-label), confidence =
 * winner score / total score. Mirrors scripts/daily-update.mjs — keep in sync.
 *
 * Region routing runs the same way: weighted country/city/language signals
 * compete, most specific bucket wins (Indonesia > Southeast Asia >
 * Middle East > Asia > Europe > Africa > Oceania > Americas > Worldwide).
 */

type WeightedPattern = [RegExp, string, number];

interface Rule {
  category: Exclude<SignalCategory, 'Industry'>;
  patterns: WeightedPattern[];
}

const RULES: Rule[] = [
  {
    category: 'Security',
    patterns: [
      [/spyware/i, 'spyware', 3],
      [/malware/i, 'malware', 3],
      [/ransomware/i, 'ransomware', 3],
      [/vulnerabilit\w*/i, 'vulnerability', 3],
      [/zero[- ]day/i, 'zero-day', 3],
      [/phishing/i, 'phishing', 3],
      [/backdoor/i, 'backdoor', 3],
      [/data breach|breached/i, 'data breach', 3],
      [/\bcve-\d{4}/i, 'CVE', 3],
      [/cyberattack/i, 'cyberattack', 3],
      [/credential stuffing/i, 'credential stuffing', 3],
      [/\bexploit(ed|s|ing)?\b/i, 'exploit', 2],
      [/bug bounty/i, 'bug bounty', 2],
      [/known exploited/i, 'KEV', 3],
      [/data leak/i, 'data leak', 2],
      [/peretas\w*|dibobol|kebocoran data/i, 'peretasan', 2],
      [/hacked\b/i, 'hacked', 1],
      [/emergency patch|out-of-band patch/i, 'emergency patch', 2],
      [/remote code execution|\brce\b/i, 'RCE', 3],
      [/sql injection|\bxss\b|\bcsrf\b|\bssrf\b|\bidor\b/i, 'web vuln', 2],
      [/account takeover/i, 'account takeover', 2],
      [/supply chain attack/i, 'supply chain', 3],
      [/botnet|\bddos\b/i, 'botnet/ddos', 2],
      [/pencurian data|penipuan online/i, 'kejahatan siber', 2],
    ],
  },
  {
    category: 'AI',
    patterns: [
      [/\bllm\b/i, 'LLM', 3],
      [/\bgpt-\d/i, 'GPT', 3],
      [/\bchatgpt\b/i, 'ChatGPT', 3],
      [/\bclaude\b/i, 'Claude', 2],
      [/\bgemini\b/i, 'Gemini', 3],
      [/deepseek/i, 'DeepSeek', 3],
      [/\bllama\b/i, 'Llama', 3],
      [/mistral|qwen|mixtral/i, 'open model', 3],
      [/open[- ]weights?|open[- ]source model/i, 'open-weight', 3],
      [/post-training|fine-?tuning/i, 'post-training', 2],
      [/machine learning|deep learning|neural net/i, 'ML', 2],
      [/\bai agent/i, 'AI agent', 3],
      [/language model|foundation model/i, 'language model', 3],
      [/openai|anthropic/i, 'AI lab', 2],
      [/chatbot|ai assistant/i, 'chatbot', 2],
      [/stable diffusion|midjourney|text-to-image/i, 'generative AI', 2],
      [/rag\b|retrieval-augmented/i, 'RAG', 2],
      [/artificial intelligence/i, 'AI', 2],
      [/kecerdasan buatan/i, 'AI (ID)', 3],
      [/\bai\b/i, 'AI', 1],
      [/model (release|launch|dropped)|released (the|a new) model/i, 'model release', 2],
      [/vector database|embeddings?\b/i, 'embeddings/vector', 2],
      [/model bahasa/i, 'model bahasa', 2],
      [/fine-tuned|fine tuned/i, 'fine-tuned', 2],
    ],
  },
  {
    category: 'Job',
    patterns: [
      [/we('re| are) hiring/i, 'hiring', 3],
      [/\bhiring\b/i, 'hiring', 2],
      [/\bjob (posting|listing|opening|board)\b/i, 'job posting', 3],
      [/\blayoffs?\b/i, 'layoffs', 3],
      [/internship/i, 'internship', 2],
      [/\bsalary\b|sign-on bonus/i, 'compensation', 2],
      [/open role|remote role|work remotely/i, 'remote role', 2],
      [/\bcareers?\b(?= at| page)/i, 'careers', 1],
      [/lowongan kerja|lowongan\b/i, 'lowongan', 3],
      [/\bgaji\b|\bkarir\b/i, 'gaji/karir', 2],
      [/referral bonus/i, 'referral bonus', 2],
      [/work from home|\bwfh\b/i, 'WFH', 1],
      [/career fair/i, 'career fair', 2],
      [/now hiring|open position|we are looking for/i, 'hiring', 2],
      [/dibutuhkan|kesempatan karir/i, 'lowongan', 2],
      [/magang\b/i, 'magang', 2],
      [/kerja remote/i, 'kerja remote', 2],
    ],
  },
  {
    category: 'Money',
    patterns: [
      [/funding round|series [a-e]\b|seed round/i, 'funding', 3],
      [/\braised \$|\$[\d.]+[bm] (raised|round|funding)/i, 'funding', 3],
      [/\bvaluation\b/i, 'valuation', 2],
      [/\bipo\b/i, 'IPO', 3],
      [/\brevenue\b/i, 'revenue', 2],
      [/\binflation\b|interest rates?\b/i, 'macro', 2],
      [/venture capital/i, 'venture capital', 3],
      [/\bbitcoin\b|\bcrypto\b|\betf\b/i, 'crypto', 2],
      [/earnings (beat|miss|report)/i, 'earnings', 3],
      [/\bstocks?\b.*\b(rally|plunge|surge|falls?|rises?|market)\b/i, 'stocks', 2],
      [/saham|ihsg|indeks harga saham/i, 'IDX', 3],
      [/obligasi|reksadana/i, 'obligasi', 2],
      [/rupiah|\bidr\b/i, 'rupiah', 1],
      [/stock market|share price/i, 'stocks', 2],
      [/central bank|bank sentral/i, 'central bank', 2],
      [/rate (cut|hike)|gold price|harga emas/i, 'rates/gold', 2],
      [/pre-seed|acquisition|acquired by/i, 'funding/acquisition', 2],
      [/unicorn|decacorn/i, 'unicorn', 2],
      [/market cap/i, 'market cap', 2],
      [/emiten|bursa efek/i, 'emiten', 2],
    ],
  },
  {
    category: 'Education',
    patterns: [
      [/scholarship/i, 'scholarship', 3],
      [/\bfellowship\b/i, 'fellowship', 3],
      [/beasiswa/i, 'beasiswa', 3],
      [/tuition/i, 'tuition', 2],
      [/bootcamp/i, 'bootcamp', 2],
      [/\bgrant(s)?\b.*\b(students?|research|university|apply)\b/i, 'grant', 2],
      [/online course/i, 'online course', 2],
      [/free course/i, 'free course', 2],
      [/student loan/i, 'student loan', 2],
      [/universitas|kuliah gratis/i, 'kuliah', 2],
      [/lpdp|bidikmisi|kip kuliah/i, 'LPDP', 3],
      [/mext|chevening|erasmus|daad|fulbright|australia awards/i, 'prestigious scholarship', 3],
      [/fully funded/i, 'fully funded', 3],
      [/kursus online|pelatihan gratis/i, 'free training', 2],
    ],
  },
  {
    category: 'Deal',
    patterns: [
      [/student discount/i, 'student discount', 3],
      [/free credits?/i, 'free credits', 3],
      [/\d+\s*%\s*off/i, '% off', 3],
      [/coupon|promo code|kode promo/i, 'coupon', 3],
      [/\bdiscount\b|diskon/i, 'discount', 2],
      [/\bsale ends\b|limited-time offer/i, 'limited offer', 2],
      [/voucher belanja/i, 'voucher', 2],
      [/cashback/i, 'cashback', 2],
      [/flash sale/i, 'flash sale', 2],
      [/gratis ongkir|free shipping/i, 'free shipping', 1],
      [/\bpromo\b/i, 'promo', 1],
      [/buy one get one|\bbogo\b|giveaway/i, 'giveaway/bogo', 2],
      [/potongan harga/i, 'potongan harga', 2],
      [/\bvoucher\b/i, 'voucher', 1],
    ],
  },
  {
    category: 'Tools',
    patterns: [
      [/developer tools?|dev\s?tools?/i, 'developer tool', 3],
      [/open[- ]source (library|tool|framework|toolkit)/i, 'open-source tool', 3],
      [/command[- ]line|\bcli tool\b/i, 'CLI tool', 2],
      [/\btoolkit\b|\bsdk\b/i, 'SDK/tool kit', 2],
      [/vscode extension|ide plugin|browser extension/i, 'extension', 2],
      [/\blibrary\b.*\b(release|version|v\d)/i, 'library release', 2],
      [/\bcli\b/i, 'CLI', 1],
    ],
  },
  {
    category: 'Hardware',
    patterns: [
      [/microcontroller|raspberry pi|arduino|esp32|single-board/i, 'SBC/embedded', 3],
      [/motherboard|graphics card/i, 'board/GPU', 3],
      [/\b(gpu|cpu|tpu|npu)\b/i, 'chip', 2],
      [/semiconductor|wafer|chiplet/i, 'semiconductor', 2],
      [/\d+\s?nm (process|chip|node)/i, 'process node', 3],
      [/smartphone|smartwatch|wearable|earbuds|headphones/i, 'device', 2],
      [/teardown|disassembl\w+/i, 'teardown', 2],
      [/keyboard|mechanical keyboard|monitor|oled|micro-?led/i, 'peripheral/display', 1],
    ],
  },
];

/** Tie-break order: most specific niche wins equal scores. */
const TIE_BREAK: SignalCategory[] = [
  'Security',
  'AI',
  'Tools',
  'Hardware',
  'Job',
  'Money',
  'Education',
  'Deal',
];

export interface Classification {
  category: SignalCategory;
  tags: string[];
  /** Winner share of total matched weight, 0..1 (0 = Industry fallback). */
  confidence: number;
}

const globalRegexCache = new WeakMap<RegExp, RegExp>();
function countOccurrences(pattern: RegExp, text: string): number {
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

/** Phrase-pair bonuses: co-occurring strong signals compound. */
const BONUS_RULES: [SignalCategory, RegExp, RegExp | null, string, number][] = [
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

/**
 * 1.2m scoring: patterns score by weight × title-boost (×1.6 when the term
 * is in the title) × occurrence saturation (repeat mentions compound
 * sublinearly, capped at 3). Phrase-pair bonuses compound further.
 */
const classifyCache = new Map<string, Classification>();

/** Cached entry point — identical title/body pairs classify once per session. */
export function classifyText(titleText: string, bodyText = ''): Classification {
  const key = `${titleText} ${bodyText}`;
  const cached = classifyCache.get(key);
  if (cached) return cached;
  const result = computeClassification(titleText, bodyText);
  if (classifyCache.size >= 800) classifyCache.clear();
  classifyCache.set(key, result);
  return result;
}

function computeClassification(titleText: string, bodyText = ''): Classification {
  // "Agent Orange" is a chemical defoliant, never an AI agent.
  const clean = (t: string) => t.replace(/agent orange/gi, 'agent-orange').toLowerCase();
  const title = clean(titleText);
  const body = clean(bodyText);
  const combined = title ? `${title} ${body}` : body;
  const devJobContext = /\b(queue|scheduler|runner|batch|cron|worker)\b/i.test(combined);

  const scores = new Map<SignalCategory, number>();
  const tagWeights = new Map<string, number>();
  for (const rule of RULES) {
    let score = 0;
    for (const [pattern, tag, weight] of rule.patterns) {
      if (rule.category === 'Job' && devJobContext && /\bjob/i.test(tag)) continue;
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
    if (score > 0) scores.set(rule.category, score);
  }
  for (const [category, reA, reB, tag, weight] of BONUS_RULES) {
    if (reA.test(combined) && (!reB || reB.test(combined))) {
      scores.set(category, (scores.get(category) ?? 0) + weight);
      tagWeights.set(tag, Math.max(tagWeights.get(tag) ?? 0, weight));
    }
  }

  if (scores.size === 0) return { category: 'Industry', tags: [], confidence: 0 };

  let winner: SignalCategory = 'Industry';
  let winnerScore = 0;
  for (const cat of TIE_BREAK) {
    const s = scores.get(cat) ?? 0;
    if (s > winnerScore) {
      winner = cat;
      winnerScore = s;
    }
  }
  const total = [...scores.values()].reduce((a, b) => a + b, 0);
  const tags = [...tagWeights.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag)
    .slice(0, 6);
  let confidence =
    total > 0 ? Math.round((winnerScore / total) * 100) / 100 : 0;
  // Uncertainty markers cap confidence — rumored claims route, but softly.
  if (/unconfirmed|rumou?red|allegedly|hoax|fake news/.test(combined)) {
    confidence = Math.round(confidence * 0.7 * 100) / 100;
  }
  return { category: winner, tags, confidence };
}

/** 1.2m keyword engine: stem + synonym aware watchlist matching. */
const SYNONYMS: Record<string, string[]> = {
  discount: ['diskon', 'promo', 'sale', 'voucher'],
  scholarship: ['beasiswa', 'fellowship', 'grant'],
  fellowship: ['beasiswa', 'scholarship'],
  job: ['lowongan', 'loker', 'kerja', 'karir', 'position'],
  hiring: ['lowongan', 'recruitment', 'rekrutmen'],
  vulnerability: ['kerentanan', 'celah', 'kelemahan'],
  exploit: ['eksploitasi', 'celah'],
  earthquake: ['gempa', 'seismic', 'quake'],
  free: ['gratis', 'bebas'],
  salary: ['gaji', 'upah'],
  internship: ['magang', 'intern'],
  funding: ['pendanaan', 'investasi'],
  startup: ['rintisan'],
  security: ['keamanan', 'siber'],
  remote: ['wfh', 'jarak'],
  release: ['rilis', 'peluncuran'],
  launch: ['peluncuran', 'rilis', 'meluncurkan'],
  chip: ['silikon', 'semikonduktor'],
  gadget: ['gawai', 'perangkat'],
  device: ['perangkat', 'gawai'],
  tool: ['alat', 'utilitas'],
  course: ['kursus', 'kelas', 'pelatihan'],
  grant: ['hibah', 'beasiswa'],
  deadline: ['tenggat', 'batas'],
};

function stemWord(w: string): string {
  if (w.length <= 4) return w;
  return w.replace(/(ing|edly|ed|es|s)$/, '');
}

function tokenStems(text: string): Set<string> {
  const stems = new Set<string>();
  for (const tok of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (tok.length > 2) stems.add(stemWord(tok));
  }
  return stems;
}

/** True when the keyword matches the text (exact, stemmed, or synonym). */
export function matchesKeyword(text: string, keyword: string): boolean {
  return matchedKeywords(text, [keyword]).length > 0;
}

/** All watchlist keywords matched by the text (stem + synonym aware). */
export function matchedKeywords(text: string, keywords: string[]): string[] {
  const raw = text.toLowerCase();
  const stems = tokenStems(text);
  return keywords.filter((kw) => {
    const k = kw.trim().toLowerCase();
    if (!k) return false;
    if (raw.includes(k)) return true;
    const terms = k.split(/\s+/).filter(Boolean);
    return terms.every((term) => {
      if (stems.has(stemWord(term))) return true;
      const syns = SYNONYMS[term] ?? [];
      return syns.some((s) => stems.has(stemWord(s)));
    });
  });
}

/* ---------------- Region routing (1.2m) ---------------- */

export const REGIONS = [
  'Worldwide',
  'Indonesia',
  'Southeast Asia',
  'Asia',
  'Europe',
  'Americas',
  'Africa',
  'Oceania',
  'Middle East',
] as const;

export type RegionLabel = (typeof REGIONS)[number];

interface RegionRule {
  region: Exclude<RegionLabel, 'Worldwide'>;
  patterns: WeightedPattern[];
}

const REGION_RULES: RegionRule[] = [
  {
    region: 'Indonesia',
    patterns: [
      [/\bindonesia\b/i, 'Indonesia', 3],
      [/\bindonesian\b/i, 'Indonesia', 3],
      [/jakarta|surabaya|bandung|medan|semarang|yogyakarta|makassar|palembang|batam/i, 'ID city', 2],
      [/\bbali\b/i, 'Bali', 1],
      [/\brupiah\b|\bidr\b/i, 'rupiah', 2],
      [/kominfo|pemerintah indonesia/i, 'pemerintah', 3],
      [/tokopedia|bukalapak|telkom|traveloka|gojek|grab indonesia/i, 'ID company', 2],
      [/\bbeasiswa\b|\blowongan\b|\bdiskon\b/i, 'Bahasa term', 3],
      [/\.id\b(?=[:/\s]|$)/i, '.id domain', 2],
      [/\bojk\b|umkm|bpjs/i, 'ID institution', 2],
      [/pertamina|telkomsel|indihome|\bbumn\b/i, 'BUMN', 2],
      [/kabupaten|kecamatan/i, 'ID admin', 1],
      [/\blpdp\b/i, 'LPDP', 3],
    ],
  },
  {
    region: 'Southeast Asia',
    patterns: [
      [/southeast asia|asean/i, 'ASEAN', 3],
      [/singapore|singapura/i, 'Singapore', 3],
      [/malaysia|kuala lumpur|penang/i, 'Malaysia', 3],
      [/thailand|bangkok/i, 'Thailand', 3],
      [/vietnam|hanoi|ho chi minh/i, 'Vietnam', 3],
      [/philippines|manila/i, 'Philippines', 3],
      [/myanmar|yangon/i, 'Myanmar', 3],
      [/cambodia|phnom penh/i, 'Cambodia', 3],
      [/\blaos\b|vientiane/i, 'Laos', 3],
      [/brunei/i, 'Brunei', 3],
      [/timor-leste|east timor/i, 'Timor-Leste', 2],
    ],
  },
  {
    region: 'Middle East',
    patterns: [
      [/middle east/i, 'Middle East', 3],
      [/israel|tel aviv|jerusalem/i, 'Israel', 3],
      [/palestin\w*|gaza|west bank/i, 'Palestine', 3],
      [/lebanon|beirut/i, 'Lebanon', 3],
      [/\biran\b|tehran/i, 'Iran', 3],
      [/iraq|baghdad/i, 'Iraq', 3],
      [/saudi|riyadh/i, 'Saudi', 3],
      [/emirates|dubai|abu dhabi|sharjah/i, 'UAE', 3],
      [/qatar|doha/i, 'Qatar', 3],
      [/turkey|turkiye|ankara|istanbul/i, 'Türkiye', 2],
      [/yemen|jordan|amman|syria|damascus/i, 'Levant/Yemen', 3],
      [/kuwait|oman|muscat|bahrain/i, 'Gulf', 3],
    ],
  },
  {
    region: 'Asia',
    patterns: [
      [/china|chinese|beijing|shanghai|shenzhen/i, 'China', 3],
      [/japan|japanese|tokyo|osaka/i, 'Japan', 3],
      [/south korea|\bkorea\b|seoul|samsung|hyundai/i, 'Korea', 3],
      [/taiwan|taipei|tsmc/i, 'Taiwan', 3],
      [/hong kong/i, 'Hong Kong', 3],
      [/india|indian|new delhi|mumbai|bengaluru|bangalore/i, 'India', 3],
      [/pakistan|karachi|lahore/i, 'Pakistan', 3],
      [/bangladesh|dhaka/i, 'Bangladesh', 3],
      [/sri lanka|colombo/i, 'Sri Lanka', 3],
      [/nepal|kathmandu/i, 'Nepal', 3],
      [/asia-pacific|\bapac\b/i, 'APAC', 2],
      [/\basia\b/i, 'Asia', 1],
      [/mext|kgsp|global korea scholarship/i, 'East Asia scholarship', 2],
    ],
  },
  {
    region: 'Europe',
    patterns: [
      [/\beurope\b|european union|\beu\b/i, 'Europe', 2],
      [/brussels|strasbourg/i, 'EU institutions', 3],
      [/london|britain|england|scotland|wales|\buk\b/i, 'UK', 2],
      [/germany|german|berlin|munich/i, 'Germany', 3],
      [/france|french|paris/i, 'France', 3],
      [/spain|spanish|madrid|barcelona/i, 'Spain', 3],
      [/italy|italian|rome|milan/i, 'Italy', 3],
      [/netherlands|dutch|amsterdam|rotterdam/i, 'Netherlands', 3],
      [/sweden|swedish|stockholm/i, 'Sweden', 3],
      [/norway|norwegian|oslo/i, 'Norway', 3],
      [/finland|finnish|helsinki/i, 'Finland', 3],
      [/denmark|danish|copenhagen/i, 'Denmark', 3],
      [/poland|polish|warsaw/i, 'Poland', 3],
      [/ukraine|kyiv|kiev/i, 'Ukraine', 3],
      [/russia|russian|moscow/i, 'Russia', 2],
      [/portugal|lisbon/i, 'Portugal', 3],
      [/greece|athens/i, 'Greece', 3],
      [/ireland|dublin/i, 'Ireland', 3],
      [/switzerland|zurich|geneva/i, 'Switzerland', 3],
      [/austria|vienna/i, 'Austria', 3],
      [/belgium/i, 'Belgium', 3],
      [/czech|prague/i, 'Czechia', 3],
      [/hungary|budapest/i, 'Hungary', 3],
      [/romania|bulgaria|croatia|serbia|iceland|baltics/i, 'Europe', 3],
      [/\bnato\b/i, 'NATO', 1],
      [/chevening|erasmus|daad/i, 'Europe scholarship', 3],
    ],
  },
  {
    region: 'Africa',
    patterns: [
      [/\bafrica\b|african/i, 'Africa', 2],
      [/nigeria|lagos|abuja/i, 'Nigeria', 3],
      [/kenya|nairobi/i, 'Kenya', 3],
      [/south africa|johannesburg|cape town|pretoria/i, 'South Africa', 3],
      [/egypt|cairo|alexandria/i, 'Egypt', 3],
      [/ghana|accra/i, 'Ghana', 3],
      [/ethiopia|addis ababa/i, 'Ethiopia', 3],
      [/morocco|casablanca|rabat/i, 'Morocco', 3],
      [/algeria|tunisia|tripoli|libya/i, 'N. Africa', 3],
      [/sudan|khartoum/i, 'Sudan', 3],
      [/angola|luanda/i, 'Angola', 3],
      [/mozambique|maputo/i, 'Mozambique', 3],
      [/zimbabwe|harare/i, 'Zimbabwe', 3],
      [/uganda|kampala/i, 'Uganda', 3],
      [/tanzania|dar es salaam/i, 'Tanzania', 3],
      [/rwanda|kigali/i, 'Rwanda', 3],
      [/senegal|dakar/i, 'Senegal', 3],
      [/ivory coast|cote d'ivoire|abidjan/i, 'Côte d’Ivoire', 3],
      [/cameroon|yaounde/i, 'Cameroon', 3],
    ],
  },
  {
    region: 'Oceania',
    patterns: [
      [/oceania|pacific islands/i, 'Oceania', 2],
      [/australia|australian|sydney|melbourne|brisbane|canberra|adelaide/i, 'Australia', 3],
      [/new zealand|wellington|auckland|christchurch/i, 'New Zealand', 3],
      [/papua new guinea|port moresby/i, 'PNG', 3],
      [/fiji|suva/i, 'Fiji', 3],
      [/solomon islands|vanuatu|samoa|tonga|kiribati/i, 'Pacific', 3],
      [/mariana|guam|saipan/i, 'Mariana', 3],
      [/micronesia|marshall islands|palau/i, 'Micronesia', 3],
      [/australia awards/i, 'Australia Awards', 3],
    ],
  },
  {
    region: 'Americas',
    patterns: [
      [/\bamericas\b|latin america/i, 'Americas', 2],
      [/\busa\b|united states|u\.s\./i, 'USA', 2],
      [/new york|los angeles|chicago|houston|dallas|san francisco|seattle|austin|denver|boston|miami|atlanta|phoenix|washington/i, 'US city', 2],
      [/california|texas|florida|silicon valley/i, 'US state', 2],
      [/canada|canadian|toronto|vancouver|montreal|ottawa|calgary/i, 'Canada', 3],
      [/mexico|mexican|mexico city|guadalajara|monterrey/i, 'Mexico', 3],
      [/brazil|brazilian|sao paulo|rio de janeiro|brasilia/i, 'Brazil', 3],
      [/argentina|buenos aires/i, 'Argentina', 3],
      [/chile|santiago/i, 'Chile', 3],
      [/colombia|bogota|medellin/i, 'Colombia', 3],
      [/peru|venezuela|caracas/i, 'Andean', 3],
      [/cuba|havana/i, 'Cuba', 3],
      [/uruguay|paraguay|ecuador|bolivia|panama|jamaica/i, 'LatAm', 3],
      [/fulbright/i, 'Fulbright', 3],
    ],
  },
];

const REGION_TIE_BREAK: RegionLabel[] = [
  'Indonesia',
  'Southeast Asia',
  'Middle East',
  'Asia',
  'Europe',
  'Africa',
  'Oceania',
  'Americas',
];

const INDONESIAN_STOPWORDS = new Set([
  'dan', 'yang', 'untuk', 'dengan', 'adalah', 'tidak', 'ini', 'itu',
  'sebagai', 'karena', 'juga', 'dari', 'dalam', 'akan', 'pada', 'oleh',
  'bisa', 'lebih', 'baru', 'sudah',
]);

/**
 * Weighted region classification. Returns 'Worldwide' when nothing matches.
 * Indonesian-language density (>=4 stopwords) is a strong Indonesia signal.
 */
const TLD_SIGNALS: [string, RegionLabel, number][] = [
  ['.co.id', 'Indonesia', 4], ['.id/', 'Indonesia', 3], ['.id?', 'Indonesia', 3],
  ['.sg/', 'Southeast Asia', 2], ['.my/', 'Southeast Asia', 2],
  ['.co.th', 'Southeast Asia', 3], ['.vn/', 'Southeast Asia', 2], ['.ph/', 'Southeast Asia', 2],
  ['.jp/', 'Asia', 2], ['.kr/', 'Asia', 2], ['.cn/', 'Asia', 2], ['.in/', 'Asia', 1],
  ['.au/', 'Oceania', 3], ['.nz/', 'Oceania', 3],
  ['.uk/', 'Europe', 2], ['.de/', 'Europe', 2], ['.fr/', 'Europe', 2],
  ['.ca/', 'Americas', 2], ['.br/', 'Americas', 2], ['.mx/', 'Americas', 2],
  ['.za/', 'Africa', 2], ['.ae/', 'Middle East', 3], ['.il/', 'Middle East', 3],
];

export function classifyRegion(rawText: string, url = ''): RegionLabel {
  const text = rawText.toLowerCase();
  const scores = new Map<RegionLabel, number>();

  for (const rule of REGION_RULES) {
    let score = 0;
    for (const [pattern, , weight] of rule.patterns) {
      if (pattern.test(text)) score += weight;
    }
    if (score > 0) scores.set(rule.region, score);
  }

  // Script-range geography: writing system itself is strong region evidence.
  if (/[\u3040-\u30ff]/.test(text)) scores.set('Asia', (scores.get('Asia') ?? 0) + 3);
  if (/[\uac00-\ud7af]/.test(text)) scores.set('Asia', (scores.get('Asia') ?? 0) + 3);
  if (/[\u4e00-\u9fff]/.test(text)) scores.set('Asia', (scores.get('Asia') ?? 0) + 2);
  if (/[\u0e00-\u0e7f]/.test(text)) scores.set('Southeast Asia', (scores.get('Southeast Asia') ?? 0) + 3);
  if (/[\u0900-\u097f]/.test(text)) scores.set('Asia', (scores.get('Asia') ?? 0) + 2);

  // Bahasa Indonesia language sniff (cheap token scan)
  const tokens = text.split(/[^a-z]+/).filter(Boolean);
  let idHits = 0;
  for (const tok of tokens) if (INDONESIAN_STOPWORDS.has(tok)) idHits += 1;
  if (idHits >= 4) scores.set('Indonesia', (scores.get('Indonesia') ?? 0) + 3);

  // URL TLD signals (.co.id, .sg, .au…) — publisher geography is strong evidence
  const urlLower = url.toLowerCase();
  if (urlLower) {
    for (const [needle, region, weight] of TLD_SIGNALS) {
      if (urlLower.includes(needle)) {
        scores.set(region, (scores.get(region) ?? 0) + weight);
      }
    }
  }

  if (scores.size === 0) return 'Worldwide';
  let winner: RegionLabel = 'Worldwide';
  let best = 0;
  for (const region of REGION_TIE_BREAK) {
    const s = scores.get(region) ?? 0;
    if (s > best) {
      winner = region;
      best = s;
    }
  }
  return winner;
}

function normalizeRegion(raw?: string | null): RegionLabel | null {
  if (!raw) return null;
  if (raw === 'Global') return 'Worldwide';
  return (REGIONS as readonly string[]).includes(raw) ? (raw as RegionLabel) : null;
}

/**
 * Effective region for display/filtering: content classification wins;
 * a valid declared region is the fallback; default Worldwide.
 */
export function routeRegion(
  text: string,
  declared?: string | null,
  url?: string
): RegionLabel {
  const classified = classifyRegion(text, url ?? '');
  if (classified !== 'Worldwide') return classified;
  return normalizeRegion(declared) ?? 'Worldwide';
}

/* ---------------- Feed diversification (1.2m) ---------------- */

/** Platform family of a source codename (many handles ≈ one platform). */
export function platformOf(codename: string): string {
  const lower = codename.toLowerCase();
  if (lower.includes('bluesky')) return 'Bluesky';
  if (lower.includes('hacker news') || lower.startsWith('hn ')) return 'Hacker News';
  if (lower.includes('github')) return 'GitHub';
  if (lower.startsWith('hf ') || lower.includes('hugging')) return 'Hugging Face';
  if (lower.includes('sec edgar')) return 'SEC';
  return codename;
}

/**
 * 1.2m Advantage Score — how much edge an item carries right now:
 * priority, trust status, watch-keyword (edge) hits, high-value tags
 * (KEV/CVE/zero-day/funding/beasiswa…), heat (points/comments),
 * corroboration count, route confidence — decayed by age so stale
 * content can't masquerade as fresh advantage. Higher = see it sooner.
 */
export function advantageScore(s: SignalItem, reliability?: ReliabilityGrade): number {
  const ageH = Math.max(
    0,
    (Date.now() - new Date(s.createdAtIso).getTime()) / 3_600_000
  );
  let score = 0;
  score += s.priority === 'Critical' ? 45 : s.priority === 'High' ? 22 : 0;
  score += s.status === 'Verified' ? 26 : s.status === 'Corroborating' ? 12 : 0;
  if (s.edgeMatch) score += 30;
  score += Math.min(24, (s.autoMatchedKeywords?.length ?? 0) * 8);
  const tags = s.tags ?? [];
  if (tags.includes('KEV')) score += 35;
  if (tags.includes('CVE')) score += 18;
  if (tags.includes('zero-day')) score += 22;
  if (tags.includes('exploit')) score += 16;
  if (tags.includes('spyware') || tags.includes('ransomware') || tags.includes('malware')) score += 16;
  if (tags.includes('funding') || tags.includes('IPO')) score += 14;
  if (tags.includes('scholarship') || tags.includes('beasiswa')) score += 14;
  if (tags.includes('LPDP')) score += 18;
  if (tags.includes('prestigious scholarship')) score += 12;
  if (tags.includes('exploited in the wild')) score += 12;
  if (tags.includes('open model release')) score += 8;
  if (tags.includes('developer tool') || tags.includes('CLI tool')) score += 8;
  if (tags.includes('chip launch') || tags.includes('teardown')) score += 8;
  if (tags.includes('bug bounty')) score += 12;
  if (tags.includes('% off') || tags.includes('discount') || tags.includes('student discount')) score += 10;
  score += Math.min(30, (s.points ?? 0) / 12);
  score += Math.min(15, (s.comments ?? 0) / 25);
  score += Math.min(21, s.corroboratingNodeIds.length * 7);
  score += (s.routeConfidence ?? 0) * 10;
  // Source-grade prior: A-grades get a trust tailwind, E/F a headwind.
  const gradeBonus: Record<ReliabilityGrade, number> = {
    A: 12, B: 6, C: 2, D: -6, E: -12, F: -18,
  };
  if (reliability) score += gradeBonus[reliability] ?? 0;
  // Engagement heat: heavily discussed items break through echo chambers.
  const pts = s.points ?? 0;
  const com = s.comments ?? 0;
  if (pts >= 50 && com / Math.max(1, pts) > 0.3) score += 8;
  if (com >= 300) score += 6;
  // Uncertainty dampener + confirmation bonus (probability hygiene:
  // rumored/unconfirmed claims sink, officially-confirmed ones float).
  const haystack = `${s.title} ${s.summary}`.toLowerCase();
  if (/unconfirmed|rumou?red|allegedly|hoax|fake news/.test(haystack)) score *= 0.6;
  else if (/confirmed|officially|verified by/.test(haystack)) score += 8;
  // Discussion velocity: comments arriving fast right now = breaking signal.
  score += Math.min(10, com / Math.max(1, ageH));
  score *= 1 / (1 + ageH / 36);
  if (ageH > 24 * 30) score *= 0.25;
  else if (ageH > 24 * 7) score *= 0.6;
  return Math.round(score);
}

/** Items that must surface early: high priority, verified, edge, KEV, hot. */
export function isImportantSignal(s: SignalItem): boolean {
  return (
    s.priority !== 'Routine' ||
    s.status === 'Verified' ||
    Boolean(s.edgeMatch) ||
    (s.autoMatchedKeywords?.length ?? 0) > 0 ||
    (s.points ?? 0) >= 150 ||
    (s.tags?.includes('KEV') ?? false)
  );
}

/**
 * Greedy diversity re-rank: keeps the base score ordering but penalizes
 * same-platform clustering in the recent window and forbids 3-in-a-row
 * from one platform (when alternatives exist). Important items get a
 * visibility boost so they surface early instead of drowning in a flood
 * of same-source posts. Deterministic; O(n^2) worst case, n <= ~500 here.
 */
export function diversifyFeed<T>(
  items: T[],
  scoreOf: (item: T) => number,
  platformOfItem: (item: T) => string,
  isImportant: (item: T) => boolean,
  isTopTier?: (item: T) => boolean
): T[] {
  if (items.length <= 3) return items;
  const pool = items
    .map((item) => ({
      item,
      score: Math.max(0, scoreOf(item)),
      platform: platformOfItem(item),
      important: isImportant(item),
    }))
    .sort((a, b) => b.score - a.score);
  const remaining = [...pool];
  const selected: typeof pool = [];
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    const window = selected.slice(-12);
    const lastTwo = selected.slice(-2);
    for (let i = 0; i < remaining.length; i += 1) {
      const cand = remaining[i];
      const samePlatformInWindow = window.reduce(
        (acc, x) => (x.platform === cand.platform ? acc + 1 : acc),
        0
      );
      let multiplier = Math.pow(0.55, samePlatformInWindow);
      if (
        lastTwo.length === 2 &&
        lastTwo.every((x) => x.platform === cand.platform)
      ) {
        multiplier *= 0.05; // hard anti-flood: no 3rd consecutive same platform
      }
      if (cand.important) multiplier *= 1.6;
      const value = cand.score * multiplier;
      if (value > bestVal) {
        bestVal = value;
        bestIdx = i;
      }
    }
    selected.push(remaining.splice(bestIdx, 1)[0]);
  }
  // S-tier guarantee: the very highest-advantage items (top tier) are
  // forced into the first 5 slots so the best intel is seen immediately,
  // not whenever its timestamp happens to surface.
  if (isTopTier) {
    const tierHead = Math.min(5, selected.length);
    const tierTarget = Math.min(3, pool.filter((x) => isTopTier(x.item)).length);
    let tierInHead = selected
      .slice(0, tierHead)
      .filter((x) => isTopTier(x.item)).length;
    if (tierInHead < tierTarget) {
      const missingTier = selected.filter(
        (x, idx) => idx >= tierHead && isTopTier(x.item)
      );
      for (const cand of missingTier) {
        if (tierInHead >= tierTarget) break;
        for (let idx = tierHead - 1; idx >= 0; idx -= 1) {
          if (isTopTier(selected[idx].item)) continue;
          const prevP = selected[idx - 1]?.platform;
          const nextP = selected[idx + 1]?.platform;
          const next2P = selected[idx + 2]?.platform;
          if (prevP === cand.platform && nextP === cand.platform) continue;
          if (nextP === cand.platform && next2P === cand.platform) continue;
          const candPos = selected.indexOf(cand);
          selected[candPos] = selected[idx];
          selected[idx] = cand;
          tierInHead += 1;
          break;
        }
      }
    }
  }

  // Head guarantee: the first page carries its share of important items
  // (target 40% of the head, bounded by what's available) — swap the
  // best missing important items in for the weakest non-important slots,
  // without creating a same-platform triple at the insertion point.
  const headSize = Math.min(10, selected.length);
  const totalImportant = pool.filter((x) => x.important).length;
  const target = Math.min(totalImportant, Math.ceil(headSize * 0.4));
  let inHead = selected.slice(0, headSize).filter((x) => x.important).length;
  if (inHead < target) {
    const missing = selected.filter((x, idx) => idx >= headSize && x.important);
    for (const cand of missing) {
      if (inHead >= target) break;
      for (let idx = headSize - 1; idx >= 0; idx -= 1) {
        if (selected[idx].important) continue;
        const prevP = selected[idx - 1]?.platform;
        const nextP = selected[idx + 1]?.platform;
        const next2P = selected[idx + 2]?.platform;
        if (prevP === cand.platform && nextP === cand.platform) continue;
        if (nextP === cand.platform && next2P === cand.platform) continue;
        const candPos = selected.indexOf(cand);
        selected[candPos] = selected[idx];
        selected[idx] = cand;
        inHead += 1;
        break;
      }
    }
  }
  return selected.map((x) => x.item);
}
