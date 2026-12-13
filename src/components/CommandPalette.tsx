import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type {
  DossierEntity,
  IntelligenceNode,
  SignalItem,
  ViewId,
} from '../types';
import { useSheet } from './ui/useSheet';

interface PaletteView {
  id: ViewId;
  label: string;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  pollerRunning: boolean;
  views: PaletteView[];
  signals: SignalItem[];
  dossiers: DossierEntity[];
  nodes: IntelligenceNode[];
  onNavigate: (view: ViewId) => void;
  onOpenLogSignal: () => void;
  onPollNow: () => void;
  onTogglePoller: () => void;
  onExportSpec: () => void;
  onJumpToSignal: (signalId: string) => void;
}

interface PaletteItem {
  key: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

/**
 * ⌘K command palette: jump to views, quick actions, and search signals /
 * dossiers / nodes. Keyboard: ↑/↓ + Enter, Esc closes (via useSheet trap).
 */
export function CommandPalette({
  open,
  onClose,
  pollerRunning,
  views,
  signals,
  dossiers,
  nodes,
  onNavigate,
  onOpenLogSignal,
  onPollNow,
  onTogglePoller,
  onExportSpec,
  onJumpToSignal,
}: CommandPaletteProps) {
  const sheetRef = useSheet<HTMLDivElement>(open, onClose);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return [];
    const q = query.trim().toLowerCase();
    const matches = (text: string) => !q || text.toLowerCase().includes(q);
    const list: PaletteItem[] = [];

    const viewItems = views
      .filter((v) => matches(v.label))
      .map<PaletteItem>((v) => ({
        key: `view-${v.id}`,
        group: 'Go to',
        label: v.label,
        run: () => onNavigate(v.id),
      }));

    const actions: PaletteItem[] = [
      {
        key: 'act-poll',
        group: 'Actions',
        label: 'Poll live feeds now',
        run: onPollNow,
      },
      {
        key: 'act-poller',
        group: 'Actions',
        label: pollerRunning ? 'Pause 24/7 poller loop' : 'Resume 24/7 poller loop',
        run: onTogglePoller,
      },
      {
        key: 'act-log',
        group: 'Actions',
        label: 'Log field signal',
        run: onOpenLogSignal,
      },
      {
        key: 'act-export',
        group: 'Actions',
        label: 'Download stack spec (Markdown)',
        run: onExportSpec,
      },
    ].filter((a) => matches(a.label));

    const signalItems = (q
      ? signals.filter(
          (s) =>
            s.id.toLowerCase().includes(q) ||
            s.title.toLowerCase().includes(q)
        )
      : signals.slice(0, 5)
    )
      .slice(0, 6)
      .map<PaletteItem>((s) => ({
        key: `signal-${s.id}`,
        group: q ? 'Signals' : 'Recent signals',
        label: s.title,
        hint: s.id,
        run: () => onJumpToSignal(s.id),
      }));

    const dossierItems = (q
      ? dossiers.filter((d) => matches(`${d.name} ${d.aliases.join(' ')}`))
      : []
    )
      .slice(0, 5)
      .map<PaletteItem>((d) => ({
        key: `dossier-${d.id}`,
        group: 'Dossiers',
        label: d.name,
        hint: d.type,
        run: () => {
          onNavigate('planner');
          try {
            const params = new URLSearchParams(window.location.search);
            params.set('dossier', d.id);
            window.history.replaceState(
              null,
              '',
              `${window.location.pathname}?${params.toString()}${window.location.hash}`
            );
          } catch {
            // ignore non-http contexts
          }
          window.dispatchEvent(new Event('hao:dossier-focus'));
          requestAnimationFrame(() => {
            document
              .getElementById('dossier-vault')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        },
      }));

    const nodeItems = (q
      ? nodes.filter((n) => matches(`${n.codename} ${n.specialty}`))
      : []
    )
      .slice(0, 5)
      .map<PaletteItem>((n) => ({
        key: `node-${n.id}`,
        group: 'Sensors',
        label: n.codename,
        hint: n.health,
        run: () => {
          onNavigate('planner');
          try {
            const params = new URLSearchParams(window.location.search);
            params.set('sensor', n.id);
            window.history.replaceState(
              null,
              '',
              `${window.location.pathname}?${params.toString()}${window.location.hash}`
            );
          } catch {
            // ignore non-http contexts
          }
          window.dispatchEvent(new Event('hao:sensor-focus'));
          requestAnimationFrame(() => {
            document
              .getElementById('sensors')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        },
      }));

    const groups = [viewItems, actions, signalItems, dossierItems, nodeItems];
    for (const g of groups) list.push(...g);
    return list;
    // run callbacks are parent-stable enough for a palette session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, pollerRunning, views, signals, dossiers, nodes]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const activate = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length === 0) return;
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      const next =
        (selectedIndex + delta + items.length) % items.length;
      setSelectedIndex(next);
      requestAnimationFrame(() => {
        document
          .querySelector(`[data-palette-index="${next}"]`)
          ?.scrollIntoView({ block: 'nearest' });
      });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      activate(items[selectedIndex]);
    }
  };

  let lastGroup = '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 backdrop-blur-[3px] animate-fade-in px-4 pt-[10dvh] sm:pt-[16dvh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="material-sheet animate-sheet-in w-full max-w-xl overflow-hidden rounded-[16px] border border-separator shadow-[0_24px_70px_rgba(0,0,0,0.35)] focus:outline-none"
      >
        <div className="flex items-center gap-2.5 border-b border-separator px-4">
          <Search className="h-4 w-4 shrink-0 text-tertiary" />
          <input
            data-autofocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search signals, dossiers, sensors — or jump to a view…"
            aria-label="Search commands and content"
            className="w-full bg-transparent py-3.5 text-[15px] text-label placeholder:text-tertiary focus:outline-none"
          />
          <kbd className="shrink-0 rounded bg-fill px-1.5 py-0.5 font-mono text-[10px] text-tertiary">
            esc
          </kbd>
        </div>
        <div className="max-h-[50dvh] overflow-y-auto p-2" role="listbox">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-[13px] text-secondary">
              No matches for “{query}”.
            </p>
          ) : (
            items.map((item, index) => {
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              const selected = index === selectedIndex;
              return (
                <div key={item.key}>
                  {showGroup && (
                    <div className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-tertiary">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-palette-index={index}
                    onMouseEnter={() => setSelectedIndex(index)}
                    onClick={() => activate(item)}
                    className={`flex w-full items-center justify-between gap-3 rounded-[10px] px-2.5 py-2.5 text-left text-[14px] transition-colors cursor-pointer ${
                      selected
                        ? 'bg-accent text-white'
                        : 'text-label hover:bg-fill'
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.hint && (
                      <span
                        className={`shrink-0 font-mono text-[11px] ${
                          selected ? 'text-white/75' : 'text-tertiary'
                        }`}
                      >
                        {item.hint}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="border-t border-separator px-4 py-2 text-[11px] text-tertiary">
          ↑↓ navigate · Enter select · Esc close
        </div>
      </div>
    </div>
  );
}
