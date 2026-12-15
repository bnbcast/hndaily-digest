import type { IntelligenceNode, SignalItem } from '../src/types';

/**
 * 1.2m AutoTriage (server sweep) — persisted mirror of the client rules in
 * src/lib/autoTriage.ts. Server ingest already handles hash-dedupe
 * corroboration and verifies at >=2 corroborators; this sweep adds the
 * remaining automations on every poll cycle and persists them:
 * verify (corroborated trust / authoritative registry / mega-hot),
 * dispute-flag (grade E/F sources, stale unverified singletons,
 * human-disputed cluster mates), and priority escalation.
 * Human Verify/Dispute actions always win and are never overridden.
 */

const AUTO_PREFIXES = [
  '1.2m AutoTriage',
  '128k AutoTriage',
  '16234 AutoTriage',
  '8192 AutoTriage',
  '4096 AutoTriage',
];

function isHumanDispute(s: SignalItem): boolean {
  return Boolean(
    s.disputeNote && !AUTO_PREFIXES.some((p) => s.disputeNote?.startsWith(p))
  );
}

const AUTHORITATIVE = ['CISA', 'KEV', 'GitHub Advisory', 'GitHub Advisories', 'SEC EDGAR', 'OSV'];

function isAuthoritative(codename: string): boolean {
  return AUTHORITATIVE.some((name) => codename.includes(name));
}

/** Mutates signals in place; returns human-readable action details. */
export function sweepAutoTriage(
  signals: SignalItem[],
  nodes: IntelligenceNode[]
): string[] {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const actions: string[] = [];
  const now = Date.now();

  for (const s of signals) {
    const node = nodeById.get(s.sourceNodeId);
    const codename = node?.codename ?? '';
    const totalSources = 1 + s.corroboratingNodeIds.length;
    const ageH = Math.max(
      0,
      (now - new Date(s.createdAtIso).getTime()) / 3_600_000
    );
    const mateDisputed = signals.some(
      (x) =>
        x.id !== s.id &&
        x.status === 'Disputed' &&
        isHumanDispute(x) &&
        (s.corroboratingNodeIds.includes(x.sourceNodeId) ||
          x.corroboratingNodeIds.includes(s.sourceNodeId))
    );

    // Auto-verify (persisted)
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
      const megaHot = (s.points ?? 0) >= 800;
      if (authoritativeCritical || corroboratedTrust || megaHot) {
        s.status = 'Verified';
        s.autoNote = `1.2m AutoTriage · auto-verified (${totalSources} source${totalSources === 1 ? '' : 's'} agreement)`;
        actions.push(`${s.id} auto-verified`);
      }
    }

    // Auto-dispute flag (persisted; never overrides human verification)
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
        actions.push(`${s.id} auto-flagged disputed`);
      }
    }

    // Priority escalation (persisted)
    if (s.status !== 'Disputed') {
      if (
        s.priority === 'Routine' &&
        (s.edgeMatch || totalSources >= 3 || (s.points ?? 0) >= 150)
      ) {
        s.priority = 'High';
        actions.push(`${s.id} escalated Routine → High`);
      } else if (s.priority === 'High' && (s.points ?? 0) >= 800) {
        s.priority = 'Critical';
        actions.push(`${s.id} escalated High → Critical`);
      }
    }
  }

  return actions;
}
