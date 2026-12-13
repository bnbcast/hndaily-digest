import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import {
  fetchInstagramOembed,
  fetchThreadsOembed,
  fetchXTimelineOembed,
} from '../lib/freeLiveFeeds';

type EmbedPlatform = 'x' | 'threads' | 'instagram' | 'facebook';

const PLATFORMS: { id: EmbedPlatform; label: string; hint: string }[] = [
  { id: 'x', label: 'X', hint: 'Account handle (e.g. BBCBreaking)' },
  { id: 'threads', label: 'Threads', hint: 'Profile or post URL' },
  { id: 'instagram', label: 'Instagram', hint: 'Post URL (a profile URL will error)' },
  { id: 'facebook', label: 'Facebook', hint: 'Page URL (renders the official Page Plugin)' },
];

const STORAGE_KEY = 'hao-grid-embed-targets';

const DEFAULT_TARGETS: Record<EmbedPlatform, string> = {
  x: 'BBCBreaking',
  threads: 'https://www.threads.com/@zuck',
  instagram: '',
  facebook: 'https://www.facebook.com/BBCNews',
};

function loadTargets(): Record<EmbedPlatform, string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULT_TARGETS, ...(JSON.parse(raw) as Partial<Record<EmbedPlatform, string>>) };
  } catch {
    // ignore
  }
  return DEFAULT_TARGETS;
}

function platformUrl(platform: EmbedPlatform, target: string): string {
  const t = target.trim();
  if (platform === 'x') return `https://x.com/${t.replace(/^@/, '').replace(/^https?:\/\/(www\.)?x\.com\//, '')}`;
  return t;
}

/**
 * Tokenless live embeds for X / Threads / Instagram / Facebook.
 * Display-only by platform licence: these render the live widget in a
 * sandboxed iframe; they do NOT harvest post text into the signal store
 * (that path is the RSSHub bridge in server/socialBridge.ts).
 */
export function SocialEmbeds() {
  const [platform, setPlatform] = useState<EmbedPlatform>('x');
  const [targets, setTargets] = useState<Record<EmbedPlatform, string>>(loadTargets);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const target = targets[platform];

  const load = useCallback(async () => {
    setError(null);
    setHtml(null);
    if (platform === 'facebook') return; // direct iframe, no fetch
    if (!target.trim()) {
      setError('Paste a target first.');
      return;
    }
    setLoading(true);
    try {
      const result =
        platform === 'x'
          ? await fetchXTimelineOembed(target.trim())
          : platform === 'threads'
            ? await fetchThreadsOembed(target.trim())
            : await fetchInstagramOembed(target.trim());
      setHtml(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Embed failed to load.');
    } finally {
      setLoading(false);
    }
  }, [platform, target]);

  useEffect(() => {
    void load();
    // only on platform switch; target edits load on button/blur demand
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform]);

  const updateTarget = (value: string) => {
    const next = { ...targets, [platform]: value };
    setTargets(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // in-memory only
    }
  };

  const facebookSrc = `https://www.facebook.com/plugins/page.php?href=${encodeURIComponent(
    platformUrl('facebook', target || DEFAULT_TARGETS.facebook)
  )}&tabs=timeline&width=500&height=650&small_header=true&adapt_container_width=true&hide_cover=false&show_facepile=false`;

  const srcDoc = html
    ? `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:transparent">${html}</body></html>`
    : null;

  const hint = PLATFORMS.find((p) => p.id === platform)?.hint ?? '';

  return (
    <details className="rounded-[16px] border border-separator bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 marker:hidden">
        <span className="text-[14px] font-semibold text-label">
          Live embeds
          <span className="ml-2 text-[12px] font-normal text-tertiary">
            X · Threads · Instagram · Facebook (tokenless, display-only)
          </span>
        </span>
        <span className="shrink-0 text-[12px] font-medium text-accent">Show</span>
      </summary>

      <div className="space-y-3 border-t border-separator px-4 py-4">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Embed platform">
          {PLATFORMS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={platform === p.id}
              onClick={() => setPlatform(p.id)}
              className={`rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                platform === p.id
                  ? 'bg-accent text-white'
                  : 'bg-fill text-secondary hover:text-label'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            aria-label={`${hint} for embed`}
            value={target}
            onChange={(e) => updateTarget(e.target.value)}
            placeholder={hint}
            className="min-w-0 flex-1 rounded-[10px] border border-separator bg-input px-3 py-2 text-[13px] text-label placeholder:text-tertiary focus:border-accent focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Load
          </button>
          {target.trim() && (
            <a
              href={platformUrl(platform, target)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open on platform"
              className="inline-flex shrink-0 items-center gap-1 rounded-[10px] bg-fill px-2.5 py-2 text-[12px] font-medium text-secondary transition-colors hover:bg-fill2 hover:text-label"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open
            </a>
          )}
        </form>

        {error && (
          <p role="alert" className="rounded-[10px] border border-sysred/40 bg-sysred/10 px-3 py-2 text-[12px] font-medium text-sysred">
            {error}
          </p>
        )}

        {platform === 'facebook' ? (
          <iframe
            title={`Facebook page plugin for ${target || 'page'}`}
            src={facebookSrc}
            className="h-[650px] w-full rounded-[10px] border border-separator bg-white"
            loading="lazy"
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          />
        ) : srcDoc ? (
          <iframe
            title={`${platform} embed`}
            srcDoc={srcDoc}
            className="w-full rounded-[10px] border border-separator bg-transparent"
            style={{ height: platform === 'x' ? 620 : 520 }}
            loading="lazy"
            sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          />
        ) : !error ? (
          <p className="py-6 text-center text-[13px] text-secondary">
            {loading ? 'Loading live embed…' : 'Press Load to fetch the live embed.'}
          </p>
        ) : null}

        <p className="text-[11px] leading-relaxed text-tertiary">
          Embeds render the platform&apos;s own live widget (display licence).
          To capture these posts as signals you can triage, run a self-hosted
          RSSHub bridge — see the Alerts page / server SOCIAL_* env config.
        </p>
      </div>
    </details>
  );
}
