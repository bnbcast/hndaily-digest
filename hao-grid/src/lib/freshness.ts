/**
 * Freshness labeling — every signal/post is labeled by age so old content
 * can never masquerade as new:
 *   <1h      Fresh
 *   <24h     Today
 *   <48h     Yesterday
 *   <7d      Xd old        (this week)
 *   <30d     Xd old · week+ (stale — amber)
 *   >=30d    Xmo old       (old — red)
 */

export type FreshnessTier = 'fresh' | 'today' | 'recent' | 'week' | 'stale' | 'old';

export interface FreshnessInfo {
  tier: FreshnessTier;
  /** e.g. "Fresh", "Today", "3d old", "12d old", "2mo old" */
  label: string;
  /** compact form for meta lines, e.g. "12m", "3h", "12d" */
  short: string;
  ageMs: number;
  isStale: boolean; // >= 7d
  isOld: boolean; // >= 30d
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function getFreshnessInfo(
  iso: string | null | undefined,
  nowMs: number = Date.now()
): FreshnessInfo {
  const then = iso ? new Date(iso).getTime() : Number.NaN;
  if (Number.isNaN(then)) {
    return { tier: 'old', label: 'Unknown age', short: '?', ageMs: 0, isStale: true, isOld: true };
  }
  const ageMs = Math.max(0, nowMs - then);
  const mins = Math.floor(ageMs / MIN);
  const hours = Math.floor(ageMs / HOUR);
  const days = Math.floor(ageMs / DAY);

  if (ageMs < HOUR) {
    return { tier: 'fresh', label: 'Fresh', short: mins < 1 ? 'now' : `${mins}m`, ageMs, isStale: false, isOld: false };
  }
  if (ageMs < DAY) {
    return { tier: 'today', label: 'Today', short: `${hours}h`, ageMs, isStale: false, isOld: false };
  }
  if (ageMs < 2 * DAY) {
    return { tier: 'recent', label: 'Yesterday', short: '1d', ageMs, isStale: false, isOld: false };
  }
  if (ageMs < 7 * DAY) {
    return { tier: 'recent', label: `${days}d old`, short: `${days}d`, ageMs, isStale: false, isOld: false };
  }
  if (ageMs < 30 * DAY) {
    return { tier: 'stale', label: `${days}d old`, short: `${days}d`, ageMs, isStale: true, isOld: false };
  }
  const months = Math.floor(days / 30);
  return {
    tier: 'old',
    label: months >= 12 ? `${Math.floor(months / 12)}y old` : `${months}mo old`,
    short: months >= 12 ? `${Math.floor(months / 12)}y` : `${months}mo`,
    ageMs,
    isStale: true,
    isOld: true,
  };
}

export function freshnessBadgeClass(tier: FreshnessTier): string {
  switch (tier) {
    case 'fresh':
      return 'bg-sysgreen/15 text-sysgreen';
    case 'today':
      return 'bg-accent/15 text-accent';
    case 'recent':
      return 'bg-fill text-secondary';
    case 'stale':
      return 'bg-sysorange/15 text-sysorange';
    case 'old':
    default:
      return 'bg-sysred/15 text-sysred';
  }
}

export function formatAbsoluteUtc(iso: string | null | undefined): string {
  if (!iso) return 'Unknown date';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown date';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }) + ' UTC';
}
