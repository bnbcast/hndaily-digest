import { FormEvent, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useSheet } from './ui/useSheet';

const DRAFT_STORAGE_KEY = 'hao-grid-log-signal-draft';

interface LogDraft {
  title?: string;
  summary?: string;
  rawEvidence?: string;
  category?: string;
  priority?: string;
  credibility?: number;
  region?: string;
  sourceNodeId?: string;
  linkedDossierId?: string;
}
import {
  CredibilityScore,
  DossierEntity,
  IntelligenceNode,
  SignalItem,
  SignalPriority,
} from '../types';

interface LogSignalModalProps {
  open: boolean;
  nodes: IntelligenceNode[];
  dossiers: DossierEntity[];
  onClose: () => void;
  onSubmit: (
    payload: Omit<
      SignalItem,
      | 'id'
      | 'contentHash'
      | 'createdAtIso'
      | 'corroboratingNodeIds'
      | 'status'
      | 'reliability'
    >
  ) => Promise<boolean>;
}

export function LogSignalModal({
  open,
  nodes,
  dossiers,
  onClose,
  onSubmit,
}: LogSignalModalProps) {
  const activeNodes = nodes.filter((n) => n.status !== 'Quarantined');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [rawEvidence, setRawEvidence] = useState('');
  const [sourceNodeId, setSourceNodeId] = useState(activeNodes[0]?.id ?? '');
  const [category, setCategory] =
    useState<SignalItem['category']>('Deal');
  const [priority, setPriority] = useState<SignalPriority>('High');
  const [credibility, setCredibility] = useState<CredibilityScore>(3);
  const [linkedDossierId, setLinkedDossierId] = useState<string>('');
  const [region, setRegion] = useState('APAC');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const sheetRef = useSheet<HTMLDivElement>(open, onClose);

  // Restore an autosaved draft when the sheet opens (once per open)
  useEffect(() => {
    if (!open) return;
    try {
      const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw) as LogDraft;
      if (!draft.title && !draft.summary) return;
      if (draft.title) setTitle(draft.title);
      if (draft.summary) setSummary(draft.summary);
      if (draft.rawEvidence) setRawEvidence(draft.rawEvidence);
      if (draft.category) setCategory(draft.category as SignalItem['category']);
      if (draft.priority) setPriority(draft.priority as SignalPriority);
      if (draft.credibility) setCredibility(draft.credibility as CredibilityScore);
      if (draft.region) setRegion(draft.region);
      if (draft.sourceNodeId) setSourceNodeId(draft.sourceNodeId);
      if (draft.linkedDossierId) setLinkedDossierId(draft.linkedDossierId);
      setDraftRestored(true);
    } catch {
      // Corrupt draft: start clean
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Autosave draft (debounced) while the sheet is open
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      try {
        if (!title && !summary && !rawEvidence) {
          window.localStorage.removeItem(DRAFT_STORAGE_KEY);
          return;
        }
        window.localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            title,
            summary,
            rawEvidence,
            category,
            priority,
            credibility,
            region,
            sourceNodeId,
            linkedDossierId,
          })
        );
      } catch {
        // Storage unavailable: draft kept in memory only
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [open, title, summary, rawEvidence, category, priority, credibility, region, sourceNodeId, linkedDossierId]);

  const discardDraft = () => {
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    setTitle('');
    setSummary('');
    setRawEvidence('');
    setLinkedDossierId('');
    setDraftRestored(false);
    setSubmitError(null);
  };

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !summary.trim() || submitting) return;
    const chosenNodeId = sourceNodeId || activeNodes[0]?.id || nodes[0]?.id;
    if (!chosenNodeId) return;

    setSubmitting(true);
    setSubmitError(null);
    let ok = false;
    try {
      ok = await onSubmit({
        title: title.trim(),
        summary: summary.trim(),
        rawEvidence:
          rawEvidence.trim() || 'Direct intake entry logged via operator desk.',
        category,
        priority,
        sourceNodeId: chosenNodeId,
        credibility,
        linkedDossierId: linkedDossierId || null,
        region: region.trim() || 'Global',
      });
    } catch {
      ok = false;
    }
    setSubmitting(false);
    if (!ok) {
      setSubmitError(
        'Could not log this signal (server error). Your draft is saved — try again.'
      );
      return;
    }
    discardDraft();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30 backdrop-blur-[3px] animate-fade-in sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="log-signal-title"
      aria-describedby="log-signal-subtitle"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="material-sheet animate-sheet-in w-full max-w-xl max-h-[92dvh] overflow-y-auto border border-separator rounded-t-[16px] sm:rounded-[16px] shadow-[0_24px_70px_rgba(0,0,0,0.35)] focus:outline-none">
        <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-4">
          <div>
            <h2
              id="log-signal-title"
              className="text-[17px] leading-6 font-semibold text-label"
            >
              Log Field Signal
            </h2>
            <p id="log-signal-subtitle" className="text-[13px] leading-5 text-secondary mt-0.5">
              Ingest a raw observation into the relay queue for Admiralty scoring and triangulation.
              {draftRestored && (
                <span className="mt-1 flex items-center gap-2">
                  <span className="text-accent">Draft restored.</span>
                  <button
                    type="button"
                    onClick={discardDraft}
                    className="font-medium text-sysred cursor-pointer"
                  >
                    Discard draft
                  </button>
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-fill text-secondary hover:text-label transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="space-y-1.5">
            <label htmlFor="sig-title" className="block text-secondary">
              Claim Headline
            </label>
            <input
              data-autofocus
              id="sig-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Feeder terminal berth 3 closed for unscheduled crane repair"
              className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="sig-node" className="block text-secondary">
                Originating Source Node
              </label>
              <select
                id="sig-node"
                value={sourceNodeId || activeNodes[0]?.id || ''}
                onChange={(e) => setSourceNodeId(e.target.value)}
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                {activeNodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.codename} (Grade {n.reliability})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sig-dossier" className="block text-secondary">
                Link to Dossier (Optional)
              </label>
              <select
                id="sig-dossier"
                value={linkedDossierId}
                onChange={(e) => setLinkedDossierId(e.target.value)}
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="">None (triage later)</option>
                {dossiers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sig-cat" className="block text-secondary">
                Category
              </label>
              <select
                id="sig-cat"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as SignalItem['category'])
                }
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="Deal">Deal / Promo</option>
                <option value="Job">Job / Career</option>
                <option value="Security">Security / Bounty</option>
                <option value="AI">AI / Models</option>
                <option value="Tools">Tools &amp; DevKit</option>
                <option value="Hardware">Hardware &amp; Devices</option>
                <option value="Industry">Industry Pulse</option>
                <option value="Money">Money / Markets</option>
                <option value="Education">Education / Grants</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sig-priority" className="block text-secondary">
                Severity / Routing
              </label>
              <select
                id="sig-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as SignalPriority)}
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="Critical">Critical (immediate triage)</option>
                <option value="High">High (hourly desk review)</option>
                <option value="Routine">Routine (daily digest)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sig-cred" className="block text-secondary">
                Initial Credibility (1–6)
              </label>
              <select
                id="sig-cred"
                value={credibility}
                onChange={(e) =>
                  setCredibility(Number(e.target.value) as CredibilityScore)
                }
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value={1}>1 — Confirmed</option>
                <option value={2}>2 — Probably true</option>
                <option value={3}>3 — Possibly true</option>
                <option value={4}>4 — Doubtful / single rumor</option>
                <option value={5}>5 — Improbable</option>
                <option value={6}>6 — Cannot be judged</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sig-region" className="block text-secondary">
                Region
              </label>
              <input
                id="sig-region"
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="APAC / EMEA / Americas"
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sig-summary" className="block text-secondary">
              Observation Summary
            </label>
            <textarea
              id="sig-summary"
              rows={2}
              required
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What happened, who is affected, and what requires secondary corroboration?"
              className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sig-evidence" className="block text-secondary">
              Raw Evidence Pointer (URL, filing ID, photo hash, or transcript note)
            </label>
            <input
              id="sig-evidence"
              type="text"
              value={rawEvidence}
              onChange={(e) => setRawEvidence(e.target.value)}
              placeholder="e.g., Telegram voice note #441 + timestamped gate photo"
              className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
            />
          </div>

          {submitError && (
            <p
              role="alert"
              className="rounded-[10px] border border-sysred/40 bg-sysred/10 px-3 py-2 text-[12px] font-medium text-sysred"
            >
              {submitError}
            </p>
          )}
          <div className="sticky bottom-0 -mx-5 flex justify-end gap-2 border-t border-separator bg-surface/85 px-5 py-3 backdrop-blur-xl">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-[13px] font-medium text-accent bg-fill hover:bg-fill2 rounded-[10px] transition-colors disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-[13px] font-semibold text-white bg-accent hover:bg-accent-hover rounded-[10px] transition-colors disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Submitting…' : 'Submit Signal'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
