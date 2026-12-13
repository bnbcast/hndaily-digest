import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, Plus, Search, X } from 'lucide-react';
import { DossierEntity, EntityType, SignalItem } from '../types';

interface DossierVaultViewProps {
  dossiers: DossierEntity[];
  signals: SignalItem[];
  onCreateDossier: (
    dossier: Omit<DossierEntity, 'id' | 'updatedAtIso' | 'relatedEntityIds'>
  ) => void;
  onJumpToSignals: () => void;
  /**
   * 'embed' renders as a section inside the Planner page (no page header,
   * section-level headings); 'page' is the legacy standalone layout.
   */
  variant?: 'page' | 'embed';
}

const ENTITY_TYPES: ('All' | EntityType)[] = [
  'All',
  'Organization',
  'Key Figure',
  'Facility',
  'Topic',
];

function riskColor(risk: DossierEntity['riskLevel']): string {
  if (risk === 'Priority') return 'text-sysred';
  if (risk === 'Elevated') return 'text-sysorange';
  return 'text-secondary';
}

export function DossierVaultView({
  dossiers,
  signals,
  onCreateDossier,
  onJumpToSignals,
  variant = 'page',
}: DossierVaultViewProps) {
  const embed = variant === 'embed';
  const detailRef = useRef<HTMLDivElement>(null);
  const DetailHeading = embed ? 'h3' : 'h2';


  // Deep-link focus: ?dossier=<id> (palette / SignalDesk dossier chip)
  useEffect(() => {
    const focusFromUrl = () => {
      try {
        const id = new URLSearchParams(window.location.search).get('dossier');
        if (id && dossiers.some((d) => d.id === id)) {
          setSelectedId(id);
          requestAnimationFrame(() => {
            document
              .getElementById('dossier-vault')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        }
      } catch {
        // ignore malformed URL
      }
    };
    focusFromUrl();
    window.addEventListener('hao:dossier-focus', focusFromUrl);
    return () => window.removeEventListener('hao:dossier-focus', focusFromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dossiers]);
  const [typeFilter, setTypeFilter] = useState<'All' | EntityType>('All');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(
    dossiers[0]?.id ?? null
  );
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [mobileReading, setMobileReading] = useState(false);

  const selectDossier = (id: string) => {
    setSelectedId(id);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileReading(true);
    }
  };

  const closeMobileReading = () => {
    setMobileReading(false);
    requestAnimationFrame(() => {
      const row = document.getElementById(`dossier-row-${selectedId}`);
      row?.scrollIntoView({ block: 'nearest' });
      row?.focus({ preventScroll: true });
    });
  };

  useEffect(() => {
    if (!mobileReading) return;
    detailRef.current?.scrollIntoView({ block: 'start' });
    detailRef.current?.focus({ preventScroll: true });
  }, [mobileReading, selectedId]);

  const [name, setName] = useState('');
  const [type, setType] = useState<EntityType>('Organization');
  const [region, setRegion] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');
  const [summary, setSummary] = useState('');
  const [riskLevel, setRiskLevel] =
    useState<DossierEntity['riskLevel']>('Watch');

  const filteredDossiers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return dossiers.filter((d) => {
      if (typeFilter !== 'All' && d.type !== typeFilter) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.summary.toLowerCase().includes(q) ||
        d.region.toLowerCase().includes(q) ||
        d.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [dossiers, typeFilter, query]);

  const selectedDossier =
    dossiers.find((d) => d.id === selectedId) ?? filteredDossiers[0] ?? null;

  const linkedSignals = useMemo(() => {
    if (!selectedDossier) return [];
    return signals.filter((s) => s.linkedDossierId === selectedDossier.id);
  }, [signals, selectedDossier]);

  const relatedDossiers = useMemo(() => {
    if (!selectedDossier) return [];
    return dossiers.filter((d) =>
      selectedDossier.relatedEntityIds.includes(d.id)
    );
  }, [dossiers, selectedDossier]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !summary.trim()) return;
    const aliases = aliasesInput
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);

    onCreateDossier({
      name: name.trim(),
      type,
      region: region.trim() || 'Global',
      aliases,
      summary: summary.trim(),
      riskLevel,
    });

    setName('');
    setRegion('');
    setAliasesInput('');
    setSummary('');
    setShowCreateForm(false);
  };

  const createButton = (
    <button
      type="button"
      aria-expanded={showCreateForm}
      aria-controls="dos-create-form"
      onClick={() => setShowCreateForm((v) => !v)}
      className="inline-flex items-center gap-2 rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover whitespace-nowrap shrink-0 cursor-pointer"
    >
      {showCreateForm ? (
        <X className="w-3.5 h-3.5" />
      ) : (
        <Plus className="w-3.5 h-3.5" />
      )}
      {showCreateForm ? 'Close Form' : 'Create Dossier'}
    </button>
  );

  return (
    <div
      id="dossier-vault"
      className={
        embed ? 'space-y-5 scroll-mt-[68px]' : 'space-y-6 pb-12 scroll-mt-[68px]'
      }
    >
      {embed ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] text-secondary">
            {dossiers.length} dossiers · {signals.filter((s) => s.linkedDossierId).length} linked signals
          </p>
          {createButton}
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-1">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-[26px] leading-8 font-bold text-label">
              Entity Dossier Vault
            </h1>
            <p className="text-sm text-secondary max-w-2xl">
              Every alert resolves into a persistent dossier with aliases,
              relationship links, and strict evidence provenance pointing back
              to source signals.
            </p>
          </div>
          {createButton}
        </div>
      )}

      {/* Create Dossier Form */}
      {showCreateForm && (
        <form
          id="dos-create-form"
          onSubmit={handleSubmit}
          className="border border-separator rounded-[10px] bg-surface p-5 space-y-4 text-xs"
        >
          <div className="text-sm font-semibold text-label">
            Open New Entity Dossier
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor="dos-name" className="block text-secondary">
                Entity Name
              </label>
              <input
                id="dos-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Pacific Rail Freight Corp"
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="min-w-0 space-y-1.5">
              <label htmlFor="dos-type" className="block text-secondary">
                Entity Type
              </label>
              <select
                id="dos-type"
                value={type}
                onChange={(e) => setType(e.target.value as EntityType)}
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="Organization">Organization</option>
                <option value="Key Figure">Key Figure</option>
                <option value="Facility">Facility</option>
                <option value="Topic">Topic</option>
              </select>
            </div>

            <div className="min-w-0 space-y-1.5">
              <label htmlFor="dos-risk" className="block text-secondary">
                Watch Priority
              </label>
              <select
                id="dos-risk"
                value={riskLevel}
                onChange={(e) =>
                  setRiskLevel(e.target.value as DossierEntity['riskLevel'])
                }
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label focus:border-accent focus:outline-none"
              >
                <option value="Watch">Watch</option>
                <option value="Elevated">Elevated</option>
                <option value="Priority">Priority</option>
              </select>
            </div>

            <div className="min-w-0 space-y-1.5">
              <label htmlFor="dos-region" className="block text-secondary">
                Region / Jurisdiction
              </label>
              <input
                id="dos-region"
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="e.g., Americas / APAC"
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label htmlFor="dos-aliases" className="block text-secondary">
                Known Aliases / Tickers (comma-separated for entity resolution)
              </label>
              <input
                id="dos-aliases"
                type="text"
                value={aliasesInput}
                onChange={(e) => setAliasesInput(e.target.value)}
                placeholder="e.g., PRFC, Pacific-Rail, PacFreight"
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
              />
            </div>

            <div className="md:col-span-3 space-y-1.5">
              <label htmlFor="dos-summary" className="block text-secondary">
                Baseline Assessment
              </label>
              <textarea
                id="dos-summary"
                rows={2}
                required
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Concise operational summary of why this entity is tracked..."
                className="w-full px-3 py-2 bg-input border border-separator rounded-md text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3.5 py-2 text-xs text-secondary hover:text-label cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-accent hover:bg-accent-hover rounded-md transition-colors cursor-pointer"
            >
              Save Dossier
            </button>
          </div>
        </form>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div role="group" aria-label="Filter dossiers by entity type" className="inline-flex items-center gap-0.5 p-0.5 bg-fill rounded-[10px] overflow-x-auto">
          {ENTITY_TYPES.map((t) => {
            const active = typeFilter === t;
            return (
              <button
                key={t}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setTypeFilter(t);
                  setMobileReading(false);
                }}
                className={`px-3 py-1.5 text-[13px] font-medium rounded-[8px] transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-surface text-label shadow-[0_1px_3px_rgba(0,0,0,0.14)]'
                    : 'text-secondary hover:text-label'
                }`}
              >
                {t}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-tertiary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Filter dossiers"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMobileReading(false);
            }}
            placeholder="Filter entities or aliases..."
            className="w-full pl-9 pr-3 py-2 text-[13px] bg-fill2 border border-transparent rounded-[10px] text-label placeholder:text-tertiary focus:border-accent focus:bg-input focus:outline-none"
          />
        </div>
      </div>

      {/* Split Directory & Full Dossier View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div
          className={`min-w-0 lg:col-span-5 border border-separator rounded-[10px] bg-surface divide-y divide-separator ${
            mobileReading ? 'hidden lg:block' : ''
          }`}
        >
          {filteredDossiers.length === 0 ? (
            <div className="space-y-3 p-8 text-center">
              <p className="text-[13px] text-secondary">
                {dossiers.length === 0
                  ? 'No dossiers yet. Create your first one to start linking signals to persistent entities.'
                  : 'No dossiers match this filter.'}
              </p>
              {dossiers.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="rounded-[10px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover cursor-pointer"
                >
                  Create Dossier
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setTypeFilter('All');
                  }}
                  className="rounded-[10px] bg-fill px-3.5 py-2 text-[13px] font-medium text-label transition-colors hover:bg-fill2 cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            filteredDossiers.map((dossier) => {
              const linkedCount = signals.filter(
                (s) => s.linkedDossierId === dossier.id
              ).length;
              const isSelected = selectedDossier?.id === dossier.id;
              return (
                <button
                  key={dossier.id}
                  id={`dossier-row-${dossier.id}`}
                  type="button"
                  onClick={() => selectDossier(dossier.id)}
                  aria-current={isSelected || undefined}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    isSelected ? 'bg-selected' : 'hover:bg-fill'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-secondary">
                      {dossier.type} · {dossier.region}
                    </span>
                    <span className={`font-medium ${riskColor(dossier.riskLevel)}`}>
                      {dossier.riskLevel}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-label mt-1">
                    {dossier.name}
                  </div>
                  <div className="text-xs text-tertiary mt-1.5 font-mono tabular-nums">
                    {linkedCount} linked {linkedCount === 1 ? 'signal' : 'signals'}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div
          ref={detailRef}
          tabIndex={-1}
          className={`min-w-0 lg:col-span-7 border border-separator rounded-[10px] bg-surface p-6 space-y-6 scroll-mt-[68px] focus:outline-none ${
            mobileReading
              ? 'max-h-[calc(100dvh-52px-60px)] overflow-y-auto lg:max-h-none lg:overflow-visible'
              : ''
          }`}
        >
          {selectedDossier ? (
            <>
              {mobileReading && (
                <button
                  type="button"
                  onClick={closeMobileReading}
                  className="inline-flex items-center gap-1 text-[15px] font-medium text-accent lg:hidden cursor-pointer"
                >
                  <ChevronLeft className="h-5 w-5" />
                  Dossiers
                </button>
              )}
              <div className="space-y-2 pb-5 border-b border-separator">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
                  <span>
                    {selectedDossier.type} · {selectedDossier.region}
                  </span>
                  <span
                    className={`font-medium ${riskColor(selectedDossier.riskLevel)}`}
                  >
                    Watch Level: {selectedDossier.riskLevel}
                  </span>
                </div>
                <DetailHeading
                  className={`font-semibold text-label ${
                    embed ? 'text-[17px]' : 'text-xl'
                  }`}
                >
                  {selectedDossier.name}
                </DetailHeading>
                <p className="text-sm text-secondary leading-relaxed">
                  {selectedDossier.summary}
                </p>
                {selectedDossier.aliases.length > 0 && (
                  <div className="pt-1 text-xs text-tertiary">
                    Aliases:{' '}
                    <span className="font-mono text-secondary">
                      {selectedDossier.aliases.join(' / ')}
                    </span>
                  </div>
                )}
              </div>

              {/* Related Entities */}
              {relatedDossiers.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-secondary">
                    Graph Relationships
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {relatedDossiers.map((rel) => (
                      <button
                        key={rel.id}
                        type="button"
                        onClick={() => selectDossier(rel.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface hover:bg-fill border border-separator rounded-md text-label transition-colors cursor-pointer"
                      >
                        <span>{rel.name}</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-tertiary" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Provenance Signals Log */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-medium text-secondary">
                    Linked Evidence Provenance ({linkedSignals.length})
                  </div>
                  <button
                    type="button"
                    onClick={onJumpToSignals}
                    className="text-xs text-accent hover:text-accent transition-colors cursor-pointer"
                  >
                    Open Signal Desk
                  </button>
                </div>

                {linkedSignals.length === 0 ? (
                  <div className="p-5 border border-separator rounded-md bg-inset text-xs text-secondary">
                    No signals linked to this dossier yet. Link an observation from the
                    Signal Desk to build an auditable timeline.
                  </div>
                ) : (
                  <div className="border border-separator rounded-md divide-y divide-separator bg-inset">
                    {linkedSignals.map((sig) => (
                      <div key={sig.id} className="p-3.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-secondary">
                            {sig.id} · Grade {sig.reliability}
                            {sig.credibility}
                          </span>
                          <span
                            className={
                              sig.status === 'Verified'
                                ? 'text-sysgreen'
                                : sig.status === 'Disputed'
                                ? 'text-sysred'
                                : 'text-sysorange'
                            }
                          >
                            {sig.status}
                          </span>
                        </div>
                        <div className="text-xs font-medium text-label">
                          {sig.title}
                        </div>
                        <p className="text-xs text-secondary leading-relaxed">
                          {sig.rawEvidence}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-[13px] leading-relaxed text-secondary">
              {dossiers.length === 0
                ? 'Create a dossier to start tracking an entity across signals.'
                : 'Select a dossier to review entity details and linked evidence.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
