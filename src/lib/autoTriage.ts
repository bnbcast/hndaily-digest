import type { SignalItem, WorkspaceSnapshot } from '../types';

/**
 * 1.2m AutoTriage — automatic corroboration / verification / dispute
 * flagging for the Live Signal Desk.
 *
 * Manual actions always win: human-disputed signals are never
 * auto-verified, human-verified signals are never auto-disputed, and
 * every auto action is idempotent + reversible from the desk (Verify /
 * Dispute / Corroborate buttons remain as the manual backup).
 *
 * Pipeline per snapshot:
 *  1. CORROBORATE — near-duplicate clusters (same URL or >=75% title
 *     token overlap) from different sources link each other.
 *  2. VERIFY — corroborated by >=2 sources with sane grades, hot items
 *     with corroboration, or authoritative registries (CISA KEV, GitHub
 *     Advisories, SEC EDGAR) at critical severity.
 *  3. DISPUTE (flag) — low-trust source grades (E/F), stale unverified
 *     singletons (>30d), or cluster mates of a human-disputed signal.
 *  4. PRIORITY — edge/corroborated/hot routine items bump to High;
 *     mega-hot (>=800 pts) High items escalate to Critical.
 */

export type AutoTriageActionType =
  | 'verified'
  | 'corroborated'
  | 'disputed'
  | 'priority';

export interface AutoTriageAction {
  signalId: string;
  type: AutoTriageActionType;
  detail: string;
}

export interface AutoTriageResult {
  snapshot: WorkspaceSnapshot;
  actions: AutoTriageAction[];
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'are', 'was',
  'were', 'has', 'have', 'will', 'new', 'now', 'via', 'how', 'what',
  'why', 'all', 'our', 'you', 'your',
]);

function tokenSet(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w))
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

const AUTHORITATIVE_SOURCES = ['CISA KEV', 'GitHub Advisories', 'SEC EDGAR'];

function isAuthoritative(codename: string): boolean {
  return AUTHORITATIVE_SOURCES.some((name) => codename.includes(name));
}

function normalizeUrl(url?: string): string {
  return (url ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

export function autoTriageSnapshot(input: WorkspaceSnapshot): AutoTriageResult {
  const signals: SignalItem[] = input.signals.map((s) => ({
    ...s,
    corroboratingNodeIds: [...s.corroboratingNodeIds],
  }));
  const nodeById = new Map(input.nodes.map((n) => [n.id, n]));
  const actions: AutoTriageAction[] = [];

  // ---- 1) Corroboration clusters -------------------------------------
  const tokenCache = new Map(signals.map((s) => [s.id, tokenSet(s.title)]));
  for (let i = 0; i < signals.length; i += 1) {
    const a = signals[i];
    for (let j = i + 1; j < signals.length; j += 1) {
      const b = signals[j];
      if (a.sourceNodeId === b.sourceNodeId) continue;
      const sameUrl =
        a.sourceUrl &&
        b.sourceUrl &&
        normalizeUrl(a.sourceUrl) === normalizeUrl(b.sourceUrl);
      const sim = sameUrl
        ? 1
        : jaccard(tokenCache.get(a.id) as Set<string>, tokenCache.get(b.id) as Set<string>);
      if (sim < 0.75) continue;
      let changed = false;
      if (!a.corroboratingNodeIds.includes(b.sourceNodeId)) {
        a.corroboratingNodeIds.push(b.sourceNodeId);
        changed = true;
      }
      if (!b.corroboratingNodeIds.includes(a.sourceNodeId)) {
        b.corroboratingNodeIds.push(a.sourceNodeId);
        changed = true;
      }
      if (changed) {
        actions.push({
          signalId: a.id,
          type: 'corroborated',
          detail: `${a.id} ⇄ ${b.id} (${Math.round(sim * 100)}% title match)`,
        });
      }
    }
  }

  const now = Date.now();
  const isHumanDispute = (s: SignalItem) =>
    Boolean(
      s.disputeNote &&
        !s.disputeNote.startsWith('1.2m AutoTriage') &&
        !s.disputeNote.startsWith('128k AutoTriage') &&
        !s.disputeNote.startsWith('16234 AutoTriage') &&
        !s.disputeNote.startsWith('8192 AutoTriage') &&
        !s.disputeNote.startsWith('4096 AutoTriage')
    );

  // ---- 2–4) Verify / dispute-flag / priority per signal ---------------
  for (const s of signals) {
    const node = nodeById.get(s.sourceNodeId);
    const codename = node?.codename ?? '';
    const totalSources = 1 + s.corroboratingNodeIds.length;
    const ageH = Math.max(
      0,
      (now - new Date(s.createdAtIso).getTime()) / 3_600_000
    );

    // Cluster mate human-disputed? Computed FIRST: it blocks auto-verify
    // below and drives propagation in the dispute step.
    const mateDisputed = signals.some(
      (x) =>
        x.id !== s.id &&
        x.status === 'Disputed' &&
        isHumanDispute(x) &&
        (s.corroboratingNodeIds.includes(x.sourceNodeId) ||
          x.corroboratingNodeIds.includes(s.sourceNodeId))
    );

    // Auto-verify (never overrides a human dispute or a disputed cluster)
    if (
      !mateDisputed &&
      !isHumanDispute(s) &&
      s.status !== 'Verified' &&
      s.status !== 'Disputed'
    ) {
      const gradesOk = s.corroboratingNodeIds.every((id) => {
        const n = nodeById.get(id);
        return !n || n.reliability === 'A' || n.reliability === 'B' || n.reliability === 'C';
      });
      const authoritativeCritical =
        isAuthoritative(codename) &&
        ((s.tags ?? []).includes('KEV') || s.priority === 'Critical');
      const corroboratedTrust =
        totalSources >= 2 && gradesOk && s.credibility >= 3;
      const hotCorroborated = (s.points ?? 0) >= 300 && totalSources >= 2;
      const megaHot = (s.points ?? 0) >= 800;
      if (authoritativeCritical || corroboratedTrust || hotCorroborated || megaHot) {
        s.status = 'Verified';
        s.autoNote = `1.2m AutoTriage · auto-verified (${totalSources} source${totalSources === 1 ? '' : 's'} agreement)`;
        actions.push({
          signalId: s.id,
          type: 'verified',
          detail: `${s.id} auto-verified · ${totalSources} source${totalSources === 1 ? '' : 's'}`,
        });
      }
    }

    // Auto-dispute flag (never overrides a human verification)
    if (s.status !== 'Verified' && s.status !== 'Disputed') {
      const lowTrust = node?.reliability === 'E' || node?.reliability === 'F';
      const staleUnverified =
        (s.status === 'Unverified' || s.status === 'Corroborating') &&
        ageH > 24 * 30 &&
        totalSources === 1 &&
        s.priority === 'Routine';
      if (lowTrust || staleUnverified || mateDisputed) {
        s.status = 'Disputed';
        s.disputeNote = `1.2m AutoTriage · ${
          mateDisputed
            ? 'cluster mate disputed by analyst'
            : lowTrust
              ? `source grade ${node?.reliability} low trust`
              : 'unverified & stale >30d, single source'
        }`;
        actions.push({
          signalId: s.id,
          type: 'disputed',
          detail: `${s.id} auto-flagged disputed`,
        });
      }
    }

    // Priority bumps
    if (s.status !== 'Disputed') {
      if (s.priority === 'Routine' && (s.edgeMatch || totalSources >= 3 || (s.points ?? 0) >= 150)) {
        s.priority = 'High';
        actions.push({
          signalId: s.id,
          type: 'priority',
          detail: `${s.id} escalated Routine → High`,
        });
      } else if (s.priority === 'High' && (s.points ?? 0) >= 800) {
        s.priority = 'Critical';
        actions.push({
          signalId: s.id,
          type: 'priority',
          detail: `${s.id} escalated High → Critical`,
        });
      }
    }
  }

  if (actions.length === 0) return { snapshot: input, actions };
  return { snapshot: { ...input, signals }, actions };
}
