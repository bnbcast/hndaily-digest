import { CATEGORY_ORDER, CATEGORY_STYLE } from '../src/data/categories';
import type { SignalCategory, SignalItem, SignalPriority } from '../src/types';

/** Discord's hard per-message limit; Slack and Telegram allow more. */
const MAX_POST_CHARS = 2000;
/** X shortens links and caps posts at 280 characters; keep a margin. */
const MAX_SHORT_POST_CHARS = 277;
const DIGEST_MAX_ITEMS = 18;

const PRIORITY_RANK: Record<SignalPriority, number> = {
  Critical: 0,
  High: 1,
  Routine: 2,
};

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function styleOf(category: SignalCategory) {
  return CATEGORY_STYLE[category] ?? CATEGORY_STYLE.Money;
}

/**
 * Text for a public-facing post (Discord, Slack, Telegram, social copy).
 * Deliberately says "source grade" instead of the app's "Verified" label:
 * here that label only means the feed is trusted, not that anyone fact-checked
 * the item, and a public channel must not imply otherwise.
 */
export function composePostText(
  signal: SignalItem,
  sourceCodename: string,
  edge = false
): string {
  const style = styleOf(signal.category);
  const parts: string[] = [];
  const banner =
    signal.priority === 'Critical' ? '🚨 CRITICAL' : edge ? '⭐ EDGE HIT' : '';
  parts.push(`${style.emoji} ${banner ? `${banner} · ` : ''}${style.label}`);
  parts.push(truncate(signal.title, 240));
  if (signal.summary && signal.summary !== signal.title) {
    parts.push(truncate(signal.summary, 600));
  }
  if (signal.sourceUrl) {
    parts.push(`🔗 ${signal.sourceUrl}`);
  }
  parts.push(`via ${sourceCodename || 'Field-Desk'} · source grade ${signal.reliability}`);
  return truncate(parts.join('\n'), MAX_POST_CHARS);
}

/** Headline plus link, sized for X. */
export function composeShortPost(signal: SignalItem): string {
  const style = styleOf(signal.category);
  const link = signal.sourceUrl ? ` ${signal.sourceUrl}` : '';
  const roomForTitle = MAX_SHORT_POST_CHARS - (style.emoji.length + 1) - link.length;
  const title = truncate(
    signal.title,
    roomForTitle > 40 ? Math.min(240, roomForTitle) : 240
  );
  return truncate(`${style.emoji} ${title}${link}`, MAX_SHORT_POST_CHARS);
}

function digestLine(
  signal: SignalItem,
  codenameOf: (nodeId: string) => string
): string {
  const link = signal.sourceUrl ? ` ${signal.sourceUrl}` : '';
  return `• ${truncate(signal.title, 150)}${link} (${codenameOf(signal.sourceNodeId)})`;
}

/** Plain-text daily briefing (Discord / Slack / Telegram), edge hits first. */
export function composeDigestText(
  signals: SignalItem[],
  codenameOf: (nodeId: string) => string,
  isEdge: (signal: SignalItem) => boolean,
  dateLabel: string
): string {
  const header = `📰 Hao Grid Daily Briefing — ${dateLabel}`;
  if (signals.length === 0) {
    return `${header}\n\nNo qualifying signals in the last 24h.`;
  }

  const parts: string[] = [
    header,
    `${signals.length} signal${signals.length === 1 ? '' : 's'} from the last 24h · edge hits first`,
    '',
  ];

  const edgeHits = signals.filter((s) => isEdge(s));
  if (edgeHits.length > 0) {
    parts.push('⭐ EDGE HITS');
    for (const signal of edgeHits) parts.push(digestLine(signal, codenameOf));
    parts.push('');
  }

  for (const section of groupByCategory(signals)) {
    const style = styleOf(section.category);
    parts.push(`${style.emoji} ${style.label}`);
    for (const signal of section.items) parts.push(digestLine(signal, codenameOf));
    parts.push('');
  }

  parts.push('— Hao Grid · third-party sources, check before acting —');
  return parts.join('\n').trimEnd();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** HTML email digest (Resend), edge hits first. */
export function composeDigestEmailHtml(
  signals: SignalItem[],
  codenameOf: (nodeId: string) => string,
  isEdge: (signal: SignalItem) => boolean,
  dateLabel: string
): string {
  if (signals.length === 0) {
    return '<p>No qualifying signals in the last 24h.</p>';
  }

  const row = (signal: SignalItem) => {
    const link = signal.sourceUrl
      ? ` <a href="${escapeHtml(signal.sourceUrl)}" style="color:#C83E2B">source</a>`
      : '';
    return `<li style="margin:6px 0">${escapeHtml(signal.title)}${link} <span style="color:#888;font-size:12px">· ${escapeHtml(
      codenameOf(signal.sourceNodeId)
    )}</span></li>`;
  };
  const block = (emoji: string, title: string, items: SignalItem[]) =>
    `<h3 style="margin:16px 0 6px">${emoji} ${escapeHtml(title)}</h3><ul style="padding-left:18px;font-size:14px">${items
      .map(row)
      .join('')}</ul>`;

  const edgeHits = signals.filter((s) => isEdge(s));
  const sections = groupByCategory(signals).map((section) => {
    const style = styleOf(section.category);
    return block(style.emoji, style.label, section.items);
  });

  return `
  <div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:0 auto;color:#111">
    <h2 style="margin:0 0 4px">📰 Hao Grid Daily Briefing — ${escapeHtml(dateLabel)}</h2>
    <p style="color:#555;font-size:13px;margin:0 0 12px">${signals.length} signal${
      signals.length === 1 ? '' : 's'
    } from the last 24 hours, edge hits first.</p>
    ${edgeHits.length > 0 ? block('⭐', 'Edge Hits', edgeHits) : ''}
    ${sections.join('')}
    <hr style="border:none;border-top:1px solid #ddd;margin:20px 0" />
    <p style="color:#888;font-size:12px">Composed by Hao Grid from third-party sources — sanity-check before acting.</p>
  </div>`;
}

function groupByCategory(signals: SignalItem[]): { category: SignalCategory; items: SignalItem[] }[] {
  return CATEGORY_ORDER.map((category) => ({
    category,
    items: signals.filter((s) => s.category === category),
  })).filter((section) => section.items.length > 0);
}

/**
 * Choose the briefing's items: every edge hit first, then two per category so
 * no single sector drowns the rest, then fill by priority and credibility.
 */
export function selectDigestSignals(
  signals: SignalItem[],
  isEdge: (signal: SignalItem) => boolean,
  maxItems = DIGEST_MAX_ITEMS
): SignalItem[] {
  const sorted = [...signals].sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      a.credibility - b.credibility ||
      Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso)
  );
  const chosen: SignalItem[] = [];
  const pick = (pool: SignalItem[], limit: number) => {
    let remaining = limit;
    for (const signal of pool) {
      if (remaining <= 0 || chosen.length >= maxItems) return;
      if (!chosen.includes(signal)) {
        chosen.push(signal);
        remaining -= 1;
      }
    }
  };

  pick(sorted.filter((s) => isEdge(s)), maxItems);
  for (let round = 0; round < 2; round += 1) {
    for (const category of CATEGORY_ORDER) {
      pick(sorted.filter((s) => s.category === category), 1);
    }
  }
  pick(sorted, maxItems);
  return chosen;
}

/** Split a briefing into platform-sized messages on line boundaries. */
export function splitIntoChunks(text: string, maxChars: number): string[] {
  const chunks: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) chunks.push(current.trimEnd());
    current = '';
  };
  for (const paragraph of text.split('\n')) {
    const line = paragraph.length > maxChars ? `${paragraph.slice(0, maxChars - 1)}…` : paragraph;
    if (current.length + line.length + 1 > maxChars) flush();
    current += `${line}\n`;
  }
  flush();
  return chunks;
}

export interface DigestItem {
  id: string;
  title: string;
  summary: string;
  url?: string;
  source: string;
  priority: SignalPriority;
  status: SignalItem['status'];
  edge: boolean;
  edgeMatch?: string;
  /** Full post text for Discord / Telegram / LinkedIn / Facebook. */
  post: string;
  /** Headline + link sized for X. */
  postShort: string;
}

export interface DigestSection {
  category: SignalCategory;
  label: string;
  emoji: string;
  items: DigestItem[];
}

export interface DigestPayload {
  date: string;
  generatedAtIso: string;
  itemCount: number;
  text: string;
  sections: DigestSection[];
  edgeHits: DigestItem[];
}

/** Everything the digest page needs to show and copy today's briefing. */
export function buildDigestPayload(
  signals: SignalItem[],
  dateLabel: string,
  codenameOf: (nodeId: string) => string,
  isEdge: (signal: SignalItem) => boolean
): DigestPayload {
  const toItem = (signal: SignalItem): DigestItem => ({
    id: signal.id,
    title: signal.title,
    summary: signal.summary,
    url: signal.sourceUrl,
    source: codenameOf(signal.sourceNodeId),
    priority: signal.priority,
    status: signal.status,
    edge: isEdge(signal),
    edgeMatch: signal.edgeMatch,
    post: composePostText(signal, codenameOf(signal.sourceNodeId), isEdge(signal)),
    postShort: composeShortPost(signal),
  });
  const sections = groupByCategory(signals).map((section) => {
    const style = styleOf(section.category);
    return {
      category: section.category,
      label: style.label,
      emoji: style.emoji,
      items: section.items.map(toItem),
    };
  });
  const items = sections.flatMap((section) => section.items);

  return {
    date: dateLabel,
    generatedAtIso: new Date().toISOString(),
    itemCount: items.length,
    text: composeDigestText(signals, codenameOf, isEdge, dateLabel),
    sections,
    edgeHits: items.filter((item) => item.edge),
  };
}
