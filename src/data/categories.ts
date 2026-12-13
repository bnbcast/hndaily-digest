import type { SignalCategory } from '../types';

/** Display order used by the signal desk, the briefing and the post composer. */
export const CATEGORY_ORDER: SignalCategory[] = [
  'Deal',
  'Job',
  'AI',
  'Security',
  'Money',
  'Education',
  'Industry',
];

export const CATEGORY_STYLE: Record<
  SignalCategory,
  { emoji: string; label: string }
> = {
  Deal: { emoji: '💰', label: 'Deal / Promo' },
  Job: { emoji: '🧰', label: 'Job / Career' },
  Security: { emoji: '🛡️', label: 'Security / Bounty' },
  AI: { emoji: '🤖', label: 'AI / Tools' },
  Industry: { emoji: '🏭', label: 'Industry Pulse' },
  Money: { emoji: '📈', label: 'Money / Markets' },
  Education: { emoji: '🎓', label: 'Scholarships & Grants' },
};

/** Ready-made `<option>` list for every category picker in the console. */
export const CATEGORY_OPTIONS: { value: SignalCategory; label: string }[] =
  CATEGORY_ORDER.map((value) => ({
    value,
    label: `${CATEGORY_STYLE[value].emoji} ${CATEGORY_STYLE[value].label}`,
  }));
