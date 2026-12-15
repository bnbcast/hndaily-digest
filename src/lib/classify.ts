import type { SignalCategory } from '../types';

/**
 * Zero-dependency keyword classifier: title/summary -> category + tags.
 *
 * Mirrors the rules in scripts/daily-update.mjs (Node cron producer) — keep
 * the two in sync. First-match wins in specific-to-promiscuous order:
 * Security -> AI -> Job -> Money -> Education -> Deal -> Industry.
 * Guards against known false positives: "Agent Orange" (not an AI agent),
 * "deal with" (not a deal), dev "jobs" (queue/scheduler/cron), bare "model".
 */

interface Rule {
  category: Exclude<SignalCategory, 'Industry'>;
  /** [regex, human-readable tag] */
  patterns: [RegExp, string][];
}

const RULES: Rule[] = [
  {
    category: 'Security',
    patterns: [
      [/spyware/i, 'spyware'],
      [/malware/i, 'malware'],
      [/ransomware/i, 'ransomware'],
      [/vulnerabilit\w*/i, 'vulnerability'],
      [/zero[- ]day/i, 'zero-day'],
      [/phishing/i, 'phishing'],
      [/backdoor/i, 'backdoor'],
      [/data breach|breached/i, 'data breach'],
      [/\bcve-\d{4}/i, 'CVE'],
      [/cyberattack/i, 'cyberattack'],
      [/credential stuffing/i, 'credential stuffing'],
      [/\bexploit(ed|s|ing)?\b/i, 'exploit'],
      [/bug bounty/i, 'bug bounty'],
      [/known exploited/i, 'KEV'],
    ],
  },
  {
    category: 'AI',
    patterns: [
      [/\bllm\b/i, 'LLM'],
      [/\bgpt-\d/i, 'GPT'],
      [/\bchatgpt\b/i, 'ChatGPT'],
      [/\bclaude\b/i, 'Claude'],
      [/\bgemini\b/i, 'Gemini'],
      [/deepseek/i, 'DeepSeek'],
      [/\bllama\b/i, 'Llama'],
      [/mistral|qwen|mixtral/i, 'open model'],
      [/open[- ]weights?|open[- ]source model/i, 'open-weight'],
      [/post-training|fine-?tuning/i, 'post-training'],
      [/machine learning|deep learning|neural net/i, 'ML'],
      [/\bai agent/i, 'AI agent'],
      [/language model|foundation model/i, 'language model'],
      [/\bai\b/i, 'AI'],
    ],
  },
  {
    category: 'Job',
    patterns: [
      [/we('re| are) hiring/i, 'hiring'],
      [/\bhiring\b/i, 'hiring'],
      [/\bjob (posting|listing|opening|board)\b/i, 'job posting'],
      [/\blayoffs?\b/i, 'layoffs'],
      [/internship/i, 'internship'],
      [/\bsalary\b|sign-on bonus/i, 'compensation'],
      [/open role|remote role|work remotely/i, 'remote role'],
      [/\bcareers?\b(?= at| page)/i, 'careers'],
    ],
  },
  {
    category: 'Money',
    patterns: [
      [/funding round|series [a-e]\b|seed round/i, 'funding'],
      [/\braised \$|\$[\d.]+[bm] (raised|round|funding)/i, 'funding'],
      [/\bvaluation\b/i, 'valuation'],
      [/\bipo\b/i, 'IPO'],
      [/\brevenue\b/i, 'revenue'],
      [/\binflation\b|interest rates?\b/i, 'macro'],
      [/venture capital/i, 'venture capital'],
      [/\bbitcoin\b|\bcrypto\b|\betf\b/i, 'crypto'],
      [/earnings (beat|miss|report)/i, 'earnings'],
      [/\bstocks?\b.*\b(rally|plunge|surge|falls?|rises?|market)\b/i, 'stocks'],
    ],
  },
  {
    category: 'Education',
    patterns: [
      [/scholarship/i, 'scholarship'],
      [/\bfellowship\b/i, 'fellowship'],
      [/tuition/i, 'tuition'],
      [/bootcamp/i, 'bootcamp'],
      [/\bgrant(s)?\b.*\b(students?|research|university|apply)\b/i, 'grant'],
      [/online course/i, 'online course'],
      [/free course/i, 'free course'],
    ],
  },
  {
    category: 'Deal',
    patterns: [
      [/student discount/i, 'student discount'],
      [/free credits?/i, 'free credits'],
      [/\d+\s*%\s*off/i, '% off'],
      [/coupon|promo code/i, 'coupon'],
      [/\bdiscount\b/i, 'discount'],
      [/\bsale ends\b|limited-time offer/i, 'limited offer'],
    ],
  },
];

export interface Classification {
  category: SignalCategory;
  tags: string[];
}

export function classifyText(rawText: string): Classification {
  // "Agent Orange" is a chemical defoliant, never an AI agent.
  const text = rawText.replace(/agent orange/gi, 'agent-orange');
  const devJobContext = /\b(queue|scheduler|runner|batch|cron|worker)\b/i.test(text);

  for (const rule of RULES) {
    const tags: string[] = [];
    for (const [pattern, tag] of rule.patterns) {
      if (rule.category === 'Job' && devJobContext && /\bjob/i.test(tag)) continue;
      if (pattern.test(text) && !tags.includes(tag)) tags.push(tag);
    }
    if (tags.length > 0) {
      return { category: rule.category, tags: tags.slice(0, 4) };
    }
  }
  return { category: 'Industry', tags: [] };
}

/** True when every whitespace-separated term of the keyword appears in text. */
export function matchesKeyword(text: string, keyword: string): boolean {
  const haystack = text.toLowerCase();
  return keyword
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

/** All keywords (custom areas / watchlist) matched by the text. */
export function matchedKeywords(text: string, keywords: string[]): string[] {
  return keywords.filter((k) => k.trim() && matchesKeyword(text, k.trim()));
}
