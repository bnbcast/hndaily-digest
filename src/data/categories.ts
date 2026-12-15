import {
  Briefcase,
  Cpu,
  Globe,
  GraduationCap,
  LayoutGrid,
  ShieldCheck,
  Sparkles,
  Tag,
  TrendingUp,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { SignalCategory, SignalItem } from '../types';

/** Display order used by feeds, the signal desk, and category pickers. */
export const CATEGORY_ORDER: SignalCategory[] = [
  'Deal',
  'Job',
  'AI',
  'Tools',
  'Hardware',
  'Security',
  'Money',
  'Education',
  'Industry',
];

export interface CategoryStyle {
  emoji: string;
  label: string;
  /** Short tab label. */
  short: string;
  /** One-line "subreddit" description shown in the feed hero. */
  blurb: string;
  icon: LucideIcon;
  /** Tailwind classes for chips/badges (token colors, dark-mode safe). */
  chipClass: string;
}

export const CATEGORY_STYLE: Record<SignalCategory, CategoryStyle> = {
  Deal: {
    emoji: '💰',
    label: 'Deal / Promo',
    short: 'Deals',
    blurb: 'Discounts, free credits, promos and student offers worth claiming fast — before they expire.',
    icon: Tag,
    chipClass: 'bg-sysgreen/15 text-sysgreen',
  },
  Job: {
    emoji: '🧰',
    label: 'Job / Career',
    short: 'Jobs',
    blurb: 'Remote roles, hiring signals, salaries and career moves in tech.',
    icon: Briefcase,
    chipClass: 'bg-accent/15 text-accent',
  },
  Security: {
    emoji: '🛡️',
    label: 'Security / Bounty',
    short: 'Security',
    blurb: 'CVEs, exploited vulnerabilities, breaches, spyware and bounty intel — patch before everyone else.',
    icon: ShieldCheck,
    chipClass: 'bg-sysred/15 text-sysred',
  },
  AI: {
    emoji: '🤖',
    label: 'AI / Tools',
    short: 'AI',
    blurb: 'New models, agents, tools and launches — the earliest signals, not the press releases.',
    icon: Sparkles,
    chipClass: 'bg-sysorange/15 text-sysorange',
  },
  Tools: {
    emoji: '🛠️',
    label: 'Tools & DevKit',
    short: 'Tools',
    blurb: 'Dev tools, libraries, frameworks, CLIs and utilities worth adopting early.',
    icon: Wrench,
    chipClass: 'bg-sysgreen/15 text-sysgreen',
  },
  Hardware: {
    emoji: '💻',
    label: 'Hardware & Devices',
    short: 'Hardware',
    blurb: 'Chips, boards, devices and gadgets — specs, launches and teardowns.',
    icon: Cpu,
    chipClass: 'bg-sysorange/15 text-sysorange',
  },
  Industry: {
    emoji: '🏭',
    label: 'Industry Pulse',
    short: 'Industry',
    blurb: 'Tech, science and world pulse — outages, launches and events as they break.',
    icon: Globe,
    chipClass: 'bg-fill text-secondary',
  },
  Money: {
    emoji: '📈',
    label: 'Money / Markets',
    short: 'Money',
    blurb: 'Funding rounds, earnings, markets and crypto moves with numbers attached.',
    icon: TrendingUp,
    chipClass: 'bg-sysyellow/25 text-sysorange',
  },
  Education: {
    emoji: '🎓',
    label: 'Scholarships & Grants',
    short: 'Education',
    blurb: 'Scholarships, grants, fellowships and free learning worth applying to.',
    icon: GraduationCap,
    chipClass: 'bg-sysgreen/15 text-sysgreen',
  },
};

/** The "everything" feed — all communities merged, newest first. */
export const ALL_FEED_STYLE: CategoryStyle = {
  emoji: '🏠',
  label: 'Home / All',
  short: 'All',
  blurb: 'Every signal from every community, merged newest-first. Your home timeline.',
  icon: LayoutGrid,
  chipClass: 'bg-fill text-label',
};

/**
 * Feed streams (tabs). Each category is its own subreddit-like feed; Edge is
 * the virtual cross-niche stream of watch-keyword hits. The 1.2m Router
 * (src/lib/classify.ts + cron classifier) auto-assigns every signal's
 * category — users never sort manually.
 */
export type FeedStream = 'All' | SignalCategory | 'Edge';

export const FEED_STREAMS: FeedStream[] = [
  'All',
  ...CATEGORY_ORDER,
  'Edge',
];

/** Style lookup for any stream id (All/Edge included). */
export function streamStyle(stream: FeedStream): CategoryStyle {
  if (stream === 'All') return ALL_FEED_STYLE;
  if (stream === 'Edge') {
    return {
      emoji: '★',
      label: 'Edge Hits by 1.2m Router',
      short: 'Edge',
      blurb: 'Signals matching your watch keywords — routed here automatically the moment they land.',
      icon: Sparkles,
      chipClass: 'bg-sysorange/15 text-sysorange',
    };
  }
  return CATEGORY_STYLE[stream];
}

export function isEdgeSignal(s: SignalItem): boolean {
  return Boolean(s.edgeMatch) || (s.autoMatchedKeywords?.length ?? 0) > 0;
}

/** Stream membership using the signal's effective (routed) category. */
export function matchesStream(
  s: SignalItem,
  stream: FeedStream,
  effectiveCategory: SignalCategory
): boolean {
  if (stream === 'All') return true;
  if (stream === 'Edge') return isEdgeSignal(s);
  return effectiveCategory === stream;
}

/** Ready-made `<option>` list for every category picker in the console. */
export const CATEGORY_OPTIONS: { value: SignalCategory; label: string }[] =
  CATEGORY_ORDER.map((value) => ({
    value,
    label: `${CATEGORY_STYLE[value].emoji} ${CATEGORY_STYLE[value].label}`,
  }));
