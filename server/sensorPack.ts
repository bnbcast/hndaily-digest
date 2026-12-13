import type {
  DossierEntity,
  IntelligenceNode,
  ReliabilityGrade,
  SignalCategory,
} from '../src/types';

/**
 * Bump when the default sensor or dossier set changes. On startup, a saved
 * state file with an older pack version receives any defaults it is missing.
 */
export const PACK_VERSION = 4;

/** Google News search feeds are keyword radars: every hit is an edge match. */
export function isRadarFeedUrl(url?: string): boolean {
  return Boolean(url && url.includes('news.google.com/rss/search'));
}

const GOOGLE_NEWS_SEARCH = 'https://news.google.com/rss/search?q=';
const NEWS_EDITION = '&hl=en-US&gl=US&ceid=US:en';

function radarUrl(query: string): string {
  return GOOGLE_NEWS_SEARCH + encodeURIComponent(query) + NEWS_EDITION;
}

interface FeedSpec {
  id: string;
  codename: string;
  channel: string;
  feedUrl: string;
  category: SignalCategory;
  reliability: ReliabilityGrade;
  /** Minimum minutes between polls of this sensor. */
  pollMinutes: number;
  specialty: string;
  radar?: boolean;
}

const DIVE = 'https://www.';
const DIVE_FEED = '/feeds/news/';

/**
 * One sensor per line. Argument order:
 * id, codename, channel, feed URL, category, grade, poll minutes, specialty, radar?
 */
function f(
  id: string,
  codename: string,
  channel: string,
  feedUrl: string,
  category: SignalCategory,
  reliability: ReliabilityGrade,
  pollMinutes: number,
  specialty: string,
  radar = false
): FeedSpec {
  return {
    id,
    codename,
    channel,
    feedUrl,
    category,
    reliability,
    pollMinutes,
    specialty,
    radar,
  };
}

const FEEDS: FeedSpec[] = [
  // --- Keyword radars (Google News search; every hit is an edge match) ---
  f(
    'radar-student-discount',
    'Radar-Student-Discount',
    'Google News radar: "student discount"',
    radarUrl('"student discount"'),
    'Deal',
    'C',
    15,
    'Any news about student discounts, worldwide (US/English edition)',
    true
  ),
  f(
    'radar-promo-code',
    'Radar-Promo-Codes',
    'Google News radar: "promo code" OR "coupon code"',
    radarUrl('"promo code" OR "coupon code"'),
    'Deal',
    'C',
    15,
    'New promo and coupon code announcements',
    true
  ),
  f(
    'radar-free-credits',
    'Radar-Free-AI-Credits',
    'Google News radar: "free credits" OR "free tier" AI',
    radarUrl('"free credits" OR "free tier" AI'),
    'AI',
    'C',
    15,
    'Free AI credits, free-tier changes and startup credit programs',
    true
  ),
  f(
    'radar-bug-bounty',
    'Radar-Bug-Bounty',
    'Google News radar: "bug bounty"',
    radarUrl('"bug bounty"'),
    'Security',
    'C',
    15,
    'Bug bounty program launches, payouts and policy changes',
    true
  ),
  f(
    'radar-scholarship',
    'Radar-Scholarships',
    'Google News radar: "fully funded" scholarship',
    radarUrl('"fully funded" scholarship'),
    'Education',
    'C',
    15,
    'Fully funded scholarships and fellowship announcements',
    true
  ),
  f(
    'radar-hiring-bonus',
    'Radar-Hiring-Bonus',
    'Google News radar: "hiring bonus" OR "sign-on bonus"',
    radarUrl('"hiring bonus" OR "sign-on bonus"'),
    'Job',
    'C',
    15,
    'Employers advertising hiring or sign-on bonuses',
    true
  ),

  // --- Deals & freebies ---
  f(
    'deal-savethestudent',
    'Deal-SaveTheStudent',
    'Save the Student RSS',
    'https://www.savethestudent.org/feed/',
    'Deal',
    'B',
    30,
    'Student discounts, deals and money-saving guides'
  ),
  f(
    'deal-heyitsfree',
    'Deal-HeyItsFree',
    'Hey, It\'s Free RSS',
    'https://www.heyitsfree.net/feed/',
    'Deal',
    'B',
    30,
    'Freebies, free samples and giveaways'
  ),
  f(
    'deal-techbargains',
    'Deal-TechBargains',
    'TechBargains RSS',
    'https://www.techbargains.com/rss.xml',
    'Deal',
    'B',
    60,
    'Tech coupons, price drops and promo codes'
  ),

  // --- Jobs & career ---
  f(
    'jobs-wwr',
    'Jobs-WWR-Remote',
    'WeWorkRemotely Programming RSS',
    'https://weworkremotely.com/categories/remote-programming-jobs.rss',
    'Job',
    'A',
    10,
    'Fresh remote programming & tech job openings'
  ),
  f(
    'jobs-remoteok',
    'Jobs-RemoteOK-Stream',
    'RemoteOK Live JSON API',
    'https://remoteok.com/api',
    'Job',
    'A',
    15,
    'Global remote jobs with salary ranges, updated hourly'
  ),
  f(
    'jobs-hnrss',
    'Jobs-HN-Feed',
    'HN Jobs RSS',
    'https://hnrss.org/jobs',
    'Job',
    'B',
    10,
    'Startup & tech job posts surfacing on Hacker News'
  ),
  f(
    'jobs-hrdive',
    'Jobs-HRDive',
    'HR Dive RSS',
    'https://www.hrdive.com/feeds/news/',
    'Job',
    'A',
    60,
    'Hiring, layoffs and labor-market shifts by sector'
  ),

  // --- AI, tools & free tiers ---
  f(
    'ai-google',
    'AI-Google-Blog',
    'The Keyword (Google) RSS',
    'https://blog.google/rss/',
    'AI',
    'A',
    30,
    'Official Google product & Gemini announcements'
  ),
  f(
    'ai-aws',
    'AI-AWS-WhatsNew',
    'AWS What\'s New RSS',
    'https://aws.amazon.com/about-aws/whats-new/recent/feed/',
    'AI',
    'A',
    30,
    'AWS launches, free-tier and credit program changes'
  ),
  f(
    'ai-openai',
    'AI-OpenAI-News',
    'OpenAI News RSS',
    'https://openai.com/news/rss.xml',
    'AI',
    'A',
    60,
    'Official OpenAI model, pricing and free-tier announcements'
  ),
  f(
    'ai-github',
    'AI-GitHub-Blog',
    'The GitHub Blog RSS',
    'https://github.blog/feed/',
    'AI',
    'A',
    30,
    'GitHub features, education programs and free-tier changes'
  ),
  f(
    'ai-producthunt',
    'AI-ProductHunt-Launches',
    'Product Hunt RSS',
    'https://www.producthunt.com/feed',
    'AI',
    'B',
    15,
    'New tool & AI product launches — early free-tier and credit signals'
  ),
  f(
    'ai-verge',
    'AI-Verge-Desk',
    'The Verge AI RSS',
    'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    'AI',
    'B',
    15,
    'AI model releases, policy shifts and industry moves'
  ),
  f(
    'ai-tc',
    'AI-TechCrunch-AI',
    'TechCrunch AI RSS',
    'https://techcrunch.com/category/artificial-intelligence/feed/',
    'AI',
    'B',
    15,
    'AI startup funding, launches and competition'
  ),
  f(
    'ai-showhn',
    'AI-Show-HN-Launches',
    'Show HN RSS',
    'https://hnrss.org/show',
    'AI',
    'B',
    15,
    'New tools and products launched on Hacker News'
  ),
  f(
    'ai-mittr',
    'AI-MITTechReview',
    'MIT Technology Review AI RSS',
    'https://www.technologyreview.com/topic/artificial-intelligence/feed',
    'AI',
    'B',
    30,
    'AI research breakthroughs and analysis'
  ),
  f(
    'ai-hf',
    'AI-HuggingFace-Blog',
    'Hugging Face Blog RSS',
    'https://huggingface.co/blog/feed.xml',
    'AI',
    'A',
    60,
    'Open-source model releases and free hosted tools'
  ),

  // --- Security & bounties ---
  f(
    'sec-thn',
    'Sec-HackerNews-Wire',
    'The Hacker News RSS',
    'https://feeds.feedburner.com/TheHackersNews',
    'Security',
    'A',
    15,
    'CVEs, breaches, bug bounty programs & security research economy'
  ),
  f(
    'sec-bc',
    'Sec-BleepingComputer',
    'BleepingComputer RSS',
    'https://www.bleepingcomputer.com/feed/',
    'Security',
    'A',
    15,
    'Live breach reporting, patches and disclosure timelines'
  ),
  f(
    'sec-csdive',
    'Sec-CybersecurityDive',
    'Cybersecurity Dive RSS',
    'https://www.cybersecuritydive.com/feeds/news/',
    'Security',
    'A',
    30,
    'Security industry: vendors, policy, breach disclosure rules'
  ),
  f(
    'sec-krebs',
    'Sec-KrebsOnSecurity',
    'Krebs on Security RSS',
    'https://www.krebsonsecurity.com/feed/',
    'Security',
    'A',
    60,
    'Deep-dive breach investigations & cybercrime economy reporting'
  ),
  f(
    'sec-schneier',
    'Sec-Schneier',
    'Schneier on Security RSS',
    'https://www.schneier.com/feed/',
    'Security',
    'A',
    60,
    'Security analysis, vulnerabilities and policy'
  ),
  f(
    'sec-securityweek',
    'Sec-SecurityWeek',
    'SecurityWeek RSS',
    'https://www.securityweek.com/feed/',
    'Security',
    'B',
    30,
    'Threat intelligence, vulnerabilities and research'
  ),
  f(
    'sec-darkreading',
    'Sec-DarkReading',
    'Dark Reading RSS',
    'https://www.darkreading.com/rss.xml',
    'Security',
    'B',
    30,
    'Enterprise security news and breach coverage'
  ),
  f(
    'sec-wordfence',
    'Sec-Wordfence',
    'Wordfence Blog RSS',
    'https://www.wordfence.com/blog/feed/',
    'Security',
    'B',
    60,
    'WordPress plugin & theme vulnerability disclosures'
  ),

  // --- Education, grants & scholarships ---
  f(
    'edu-highereddive',
    'Edu-HigherEdDive',
    'Higher Ed Dive RSS',
    'https://www.highereddive.com/feeds/news/',
    'Education',
    'A',
    60,
    'Universities, funding, enrollment and education policy'
  ),
  f(
    'edu-scholars4dev',
    'Edu-Scholars4Dev',
    'Scholars4Dev RSS',
    'https://www.scholars4dev.com/feed/',
    'Education',
    'B',
    60,
    'International scholarships for developing-country students'
  ),

  // --- Money & markets ---
  f(
    'money-cnbc',
    'Money-CNBC-TopNews',
    'CNBC Top News RSS',
    'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114',
    'Money',
    'A',
    15,
    'Macro market moves, earnings and economic policy'
  ),
  f(
    'money-tc',
    'Money-TechCrunch-Wire',
    'TechCrunch RSS',
    'https://techcrunch.com/feed/',
    'Money',
    'B',
    15,
    'Funding rounds, acquisitions and startup economy shifts'
  ),
  f(
    'money-hn',
    'HN-Frontpage-Pulse',
    'Hacker News Live JSON API',
    'https://hn.algolia.com/api/v1/search_by_date?tags=front_page&hitsPerPage=6',
    'Money',
    'B',
    10,
    'Front-page tech & business signals trending right now'
  ),
  f(
    'money-coindesk',
    'Money-CoinDesk',
    'CoinDesk RSS',
    'https://www.coindesk.com/arc/outboundfeeds/rss/',
    'Money',
    'B',
    30,
    'Crypto markets, token launches and airdrop news'
  ),

  // --- Industry pulse (trade press by sector) ---
  f('ind-food', 'Ind-FoodDive', 'Food Dive RSS', `${DIVE}fooddive.com${DIVE_FEED}`, 'Industry', 'A', 30, 'F&B sector: food producers, ingredients, menu economics'),
  f('ind-restaurant', 'Ind-RestaurantDive', 'Restaurant Dive RSS', `${DIVE}restaurantdive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Restaurants, chains, franchising and QSR trends'),
  f('ind-grocery', 'Ind-GroceryDive', 'Grocery Dive RSS', `${DIVE}grocerydive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Grocery, supermarket and private-label dynamics'),
  f('ind-mfg', 'Ind-ManufacturingDive', 'Manufacturing Dive RSS', `${DIVE}manufacturingdive.com${DIVE_FEED}`, 'Industry', 'A', 30, 'Manufacturing trends, factory economics and industrial policy'),
  f('ind-retail', 'Ind-RetailDive', 'Retail Dive RSS', `${DIVE}retaildive.com${DIVE_FEED}`, 'Industry', 'A', 30, 'Retail strategy, pricing wars and consumer shifts'),
  f('ind-supply', 'Ind-SupplyChainDive', 'Supply Chain Dive RSS', `${DIVE}supplychaindive.com${DIVE_FEED}`, 'Industry', 'A', 30, 'Logistics, freight and supply-chain disruption economics'),
  f('ind-transport', 'Ind-TransportDive', 'Transport Dive RSS', `${DIVE}transportdive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Trucking, rail and freight transport'),
  f('ind-packaging', 'Ind-PackagingDive', 'Packaging Dive RSS', `${DIVE}packagingdive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Packaging industry, materials and regulation'),
  f('ind-construction', 'Ind-ConstructionDive', 'Construction Dive RSS', `${DIVE}constructiondive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Construction sector, contractors and building materials'),
  f('ind-utility', 'Ind-UtilityDive', 'Utility Dive RSS', `${DIVE}utilitydive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Utilities, energy transition and grid investment'),
  f('ind-waste', 'Ind-WasteDive', 'Waste Dive RSS', `${DIVE}wastedive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Waste, recycling and circular economy'),
  f('ind-cio', 'Ind-CIODive', 'CIO Dive RSS', `${DIVE}ciodive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Enterprise IT budgets and tech strategy'),
  f('ind-cfo', 'Ind-CFODive', 'CFO Dive RSS', `${DIVE}cfodive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Corporate finance, rates and capital allocation'),
  f('ind-banking', 'Ind-BankingDive', 'Banking Dive RSS', `${DIVE}bankingdive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Banks, lending and financial regulation'),
  f('ind-payments', 'Ind-PaymentsDive', 'Payments Dive RSS', `${DIVE}paymentsdive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Payments, fintech and card networks'),
  f('ind-healthcare', 'Ind-HealthcareDive', 'Healthcare Dive RSS', `${DIVE}healthcaredive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Healthcare providers, payers and policy'),
  f('ind-medtech', 'Ind-MedTechDive', 'MedTech Dive RSS', `${DIVE}medtechdive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Medical devices and diagnostics'),
  f('ind-biopharma', 'Ind-BioPharmaDive', 'BioPharma Dive RSS', `${DIVE}biopharmadive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Drug development, trials and pharma economics'),
  f('ind-fashion', 'Ind-FashionDive', 'Fashion Dive RSS', `${DIVE}fashiondive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'Apparel, footwear and fashion retail'),
  f('ind-smartcities', 'Ind-SmartCitiesDive', 'Smart Cities Dive RSS', `${DIVE}smartcitiesdive.com${DIVE_FEED}`, 'Industry', 'A', 60, 'City tech, mobility and infrastructure'),
  // --- Social media (real platforms, free/no-key paths verified Dec 2026) ---
  // Bluesky: public.api.bsky.app author feeds (no key). searchPosts needs auth.
  f('social-bsky-nytimes', 'Social-Bluesky-NYT', 'Bluesky author feed: nytimes.com', 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=nytimes.com&limit=15', 'Industry', 'B', 30, 'NYT posts on Bluesky (free public API)'),
  f('social-bsky-guardian', 'Social-Bluesky-Guardian', 'Bluesky author feed: theguardian.com', 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=theguardian.com&limit=15', 'Industry', 'B', 30, 'The Guardian posts on Bluesky'),
  f('social-bsky-wapo', 'Social-Bluesky-WaPo', 'Bluesky author feed: washingtonpost.com', 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=washingtonpost.com&limit=15', 'Industry', 'B', 30, 'Washington Post posts on Bluesky'),
  f('social-bsky-techcrunch', 'Social-Bluesky-TechCrunch', 'Bluesky author feed: techcrunch.com', 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=techcrunch.com&limit=15', 'Money', 'B', 30, 'TechCrunch posts on Bluesky'),
  f('social-bsky-verge', 'Social-Bluesky-Verge', 'Bluesky author feed: theverge.com', 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=theverge.com&limit=15', 'AI', 'B', 30, 'The Verge posts on Bluesky'),
  // Mastodon: public hashtag timelines (no key, fresh to the minute)
  f('social-masto-ai', 'Social-Mastodon-AI', 'Mastodon #AI timeline', 'https://mastodon.social/api/v1/timelines/tag/AI?limit=15', 'AI', 'C', 15, 'Live #AI posts across Mastodon'),
  f('social-masto-security', 'Social-Mastodon-Security', 'Mastodon #security timeline', 'https://mastodon.social/api/v1/timelines/tag/security?limit=15', 'Security', 'C', 15, 'Live #security posts across Mastodon'),
  f('social-masto-opensource', 'Social-Mastodon-OpenSource', 'Mastodon #opensource timeline', 'https://mastodon.social/api/v1/timelines/tag/opensource?limit=15', 'Industry', 'C', 30, 'Live #opensource posts across Mastodon'),
  // Reddit: Atom RSS (server-side; shared IPs may rate-limit to 429 sometimes)
  f('social-reddit-tech', 'Social-Reddit-Tech', 'Reddit r/technology RSS', 'https://rss.reddit.com/r/technology/.rss?limit=15', 'Industry', 'C', 30, 'Reddit r/technology front page (RSS)'),
  f('social-reddit-worldnews', 'Social-Reddit-WorldNews', 'Reddit r/worldnews RSS', 'https://rss.reddit.com/r/worldnews/.rss?limit=15', 'Money', 'C', 30, 'Reddit r/worldnews front page (RSS)'),
  f('social-reddit-programming', 'Social-Reddit-Programming', 'Reddit r/programming RSS', 'https://rss.reddit.com/r/programming/.rss?limit=15', 'Job', 'C', 30, 'Reddit r/programming front page (RSS)'),
  // Bluesky keyword search via api.bsky.app (no key) — edge radars, social edition
  f('social-bsky-search-discount', 'Social-Bluesky-Discounts', 'Bluesky search: student discount', 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=%22student%20discount%22&limit=15', 'Deal', 'C', 30, 'Bluesky posts matching "student discount"', true),
  f('social-bsky-search-credits', 'Social-Bluesky-FreeCredits', 'Bluesky search: free credits', 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=%22free%20credits%22&limit=15', 'AI', 'C', 30, 'Bluesky posts matching "free credits"', true),
  f('social-bsky-search-bounty', 'Social-Bluesky-BugBounty', 'Bluesky search: bug bounty', 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=%22bug%20bounty%22&limit=15', 'Security', 'C', 30, 'Bluesky posts matching "bug bounty"', true),
  // Mastodon general firehose via preview-enabled instance (fosstodon.org)
  f('social-masto-public', 'Social-Mastodon-Public', 'Fosstodon public timeline', 'https://fosstodon.org/api/v1/timelines/public?limit=15', 'Industry', 'C', 15, 'General Mastodon firehose (fosstodon.org public preview)'),
  // Telegram: public channel previews via t.me/s (no login; server-side scrape)
  f('social-telegram-ap', 'Social-Telegram-AP', 'Telegram @APNews preview', 'https://t.me/s/APNews', 'Industry', 'B', 15, 'Associated Press posts via public Telegram preview'),
  f('social-telegram-durov', 'Social-Telegram-Durov', 'Telegram @durov preview', 'https://t.me/s/durov', 'AI', 'B', 60, 'Pavel Durov posts via public Telegram preview'),
  f('social-telegram-guardian', 'Social-Telegram-Guardian', 'Telegram @guardian preview', 'https://t.me/s/guardian', 'Industry', 'C', 30, 'Guardian via public Telegram preview (vet channel officialness)'),
  f('social-telegram-bloomberg', 'Social-Telegram-Bloomberg', 'Telegram @Bloomberg preview', 'https://t.me/s/Bloomberg', 'Money', 'C', 30, 'Bloomberg via public Telegram preview (vet channel officialness)'),
  // YouTube official RSS per channel (channel IDs verified live Dec 2026; 15-min cache floor)
  f('social-youtube-bbc', 'Social-YouTube-BBC', 'BBC News YouTube RSS', 'https://www.youtube.com/feeds/videos.xml?channel_id=UC16niRr50-MSBwiO3YDb3RA', 'Industry', 'A', 30, 'BBC News latest videos (official RSS)'),
  f('social-youtube-reuters', 'Social-YouTube-Reuters', 'Reuters YouTube RSS', 'https://www.youtube.com/feeds/videos.xml?channel_id=UChqUTb7kYRX8-EiaN3XFrSQ', 'Money', 'A', 30, 'Reuters latest videos (official RSS)'),
  f('social-youtube-dw', 'Social-YouTube-DW', 'DW News YouTube RSS', 'https://www.youtube.com/feeds/videos.xml?channel_id=UCknLrEdhRCp1aegoMqRaCZg', 'Industry', 'A', 30, 'DW News latest videos (official RSS)'),
  f('social-youtube-aj', 'Social-YouTube-AlJazeera', 'Al Jazeera English YouTube RSS', 'https://www.youtube.com/feeds/videos.xml?channel_id=UCNye-wNBqNL5ZzHSJj3l8Bg', 'Industry', 'A', 30, 'Al Jazeera English latest videos (official RSS)'),
  f('social-youtube-yc', 'Social-YouTube-YC', 'Y Combinator YouTube RSS', 'https://www.youtube.com/feeds/videos.xml?channel_id=UCcefcZRL2oaA_uBNeo5UOWg', 'Money', 'A', 60, 'Y Combinator latest videos (official RSS)'),
];



function feedSensor(spec: FeedSpec): IntelligenceNode {
  return {
    id: `node-${spec.id}`,
    codename: spec.codename,
    kind: spec.radar ? 'Automated Sensor' : 'Open Registry',
    region: 'Always-On Bot',
    channel: spec.channel,
    feedUrl: spec.feedUrl,
    defaultCategory: spec.category,
    reliability: spec.reliability,
    verifiedCount: 0,
    falseCount: 0,
    status: 'Active',
    health: 'Healthy',
    shiftStartUtc: 0,
    shiftEndUtc: 24,
    specialty: spec.specialty,
    lastReportIso: new Date().toISOString(),
    itemsIngested: 0,
    pollMinutes: spec.pollMinutes,
    edgeRadar: spec.radar,
  };
}

const FIELD_DESK: IntelligenceNode = {
  id: 'node-field-desk',
  codename: 'Field-Desk',
  kind: 'Field Informant',
  region: 'Always-On Bot',
  channel: 'POST /api/ingest Webhook',
  defaultCategory: 'Deal',
  reliability: 'B',
  verifiedCount: 0,
  falseCount: 0,
  status: 'Active',
  health: 'Manual',
  shiftStartUtc: 0,
  shiftEndUtc: 24,
  specialty: 'Manual & bot-submitted tips: deals, promos, student discounts, edges',
  lastReportIso: new Date().toISOString(),
  itemsIngested: 0,
};

/** Fresh copies on every call so no two store instances share node objects. */
export function buildDefaultNodes(): IntelligenceNode[] {
  return [...FEEDS.map(feedSensor), structuredClone(FIELD_DESK)];
}

/** Terms that mark a signal as a genuine edge or fortune hit. */
export const DEFAULT_WATCH_KEYWORDS: string[] = [
  'student discount',
  'free credits',
  'free tier',
  'free plan',
  'coupon',
  'cashback',
  'promo code',
  'discount code',
  'sign-on bonus',
  'hiring bonus',
  'referral bonus',
  'welcome bonus',
  'scholarship',
  'fellowship',
  'grant',
  'internship',
  'apprenticeship',
  'bug bounty',
  'bounty program',
  'responsible disclosure',
  'airdrop',
  'startup credits',
  'free course',
  'hackathon',
  'sweepstakes',
  'beta access',
  'early access',
  'flash sale',
  'layoff',
  'hiring',
];

export const DEFAULT_DOSSIERS: DossierEntity[] = [
  {
    id: 'dos-deals-credits',
    name: 'Deals, Discounts & Free Credits',
    type: 'Topic',
    region: 'Global',
    summary:
      'Tracks flash deals, student discounts, promo codes, cashback offers and startup free-credit programs across every sector.',
    aliases: [
      'discount',
      'coupon',
      'promo',
      'cashback',
      'free tier',
      'free credits',
      'student',
      'sale',
      'voucher',
      'deal',
      'giveaway',
    ],
    relatedEntityIds: ['dos-ai-tools'],
    riskLevel: 'Priority',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-jobs-career',
    name: 'Jobs & Career Moves',
    type: 'Topic',
    region: 'Global',
    summary:
      'Auto-tracks remote job openings, high-salary listings, hiring surges, layoffs and career-edge programs.',
    aliases: [
      'hiring',
      'remote job',
      'internship',
      'salary',
      'layoff',
      'job opening',
      'recruiter',
      'resume',
      'sign-on bonus',
    ],
    relatedEntityIds: ['dos-money-markets'],
    riskLevel: 'Priority',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-ai-tools',
    name: 'AI Models, Tools & Free Tiers',
    type: 'Organization',
    region: 'Global Tech',
    summary:
      'Tracks AI model releases, new developer tools, API price drops and free-tier openings that give an early-adopter edge.',
    aliases: [
      'AI',
      'LLM',
      'OpenAI',
      'Google',
      'Gemini',
      'Anthropic',
      'Claude',
      'NVIDIA',
      'model',
      'API',
      'free credits',
      'free plan',
    ],
    relatedEntityIds: ['dos-security-bounties'],
    riskLevel: 'Elevated',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-security-bounties',
    name: 'Security, CVEs & Bug Bounties',
    type: 'Topic',
    region: 'Global',
    summary:
      'Monitors CVE disclosures, breach reporting and bug-bounty program news — the legitimate security economy.',
    aliases: [
      'CVE',
      'vulnerability',
      'zero-day',
      'bounty',
      'breach',
      'ransomware',
      'patch',
      'disclosure',
    ],
    relatedEntityIds: ['dos-ai-tools'],
    riskLevel: 'Elevated',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-education-grants',
    name: 'Scholarships, Grants & Free Learning',
    type: 'Topic',
    region: 'Global',
    summary:
      'Scholarships, fellowships, grants, internships, hackathons and free courses — funded routes to skills and credentials.',
    aliases: [
      'scholarship',
      'fellowship',
      'grant',
      'internship',
      'apprenticeship',
      'MOOC',
      'free course',
      'hackathon',
      'tuition',
      'funded',
    ],
    relatedEntityIds: ['dos-jobs-career'],
    riskLevel: 'Priority',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-money-markets',
    name: 'Money & Market Moves',
    type: 'Topic',
    region: 'Global',
    summary:
      'Macro economics, funding rounds, acquisitions and market shifts that change where wealth is flowing.',
    aliases: [
      'funding',
      'acquisition',
      'IPO',
      'earnings',
      'market',
      'stocks',
      'tariff',
      'inflation',
    ],
    relatedEntityIds: ['dos-jobs-career'],
    riskLevel: 'Elevated',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-fnb-retail',
    name: 'F&B & Retail Industry',
    type: 'Facility',
    region: 'Global',
    summary:
      'Food & beverage and retail sector pulse: chains, franchises, pricing moves and consumer trends that signal deal ecosystems.',
    aliases: [
      'restaurant',
      'food',
      'QSR',
      'retail',
      'franchise',
      'grocery',
      'menu',
      'coffee',
    ],
    relatedEntityIds: ['dos-mfg-supply'],
    riskLevel: 'Watch',
    updatedAtIso: new Date().toISOString(),
  },
  {
    id: 'dos-mfg-supply',
    name: 'Manufacturing & Supply Chain',
    type: 'Topic',
    region: 'Global',
    summary:
      'Factory economics, industrial policy, logistics and supply-chain disruption news across manufacturing sectors.',
    aliases: [
      'factory',
      'manufacturing',
      'semiconductor',
      'logistics',
      'shipping',
      'supply chain',
      'warehouse',
    ],
    relatedEntityIds: ['dos-money-markets'],
    riskLevel: 'Watch',
    updatedAtIso: new Date().toISOString(),
  },
];
