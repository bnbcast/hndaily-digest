import { useCallback, useEffect, useState } from 'react';
import { Newspaper, RefreshCw } from 'lucide-react';
import { freshnessBadgeClass, getFreshnessInfo } from '../lib/freshness';

/**
 * Daily Digest newspaper view — merged from the original hndaily-digest
 * root app (App.jsx). Fetches digest/YYYY/MM/*.md committed daily by
 * bot.py via .github/workflows/daily.yml, through the GitHub contents API.
 * The bot and digest publishing are unchanged by this merge.
 */
const REPO_OWNER = 'bnbcast';
const REPO_NAME = 'hndaily-digest';
const BRANCH = 'main';
const GITHUB_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/digest`;

interface DigestItem {
  title: string;
  url: string;
  points: number;
}

interface DigestDay {
  date: string;
  items: DigestItem[];
}

function parseMarkdown(markdown: string): DigestDay {
  const lines = markdown.split('\n');
  const dateMatch = lines[0]?.match(/^# (\d{4}-\d{2}-\d{2})/);
  const date = dateMatch ? dateMatch[1] : '';
  const items = lines
    .slice(1)
    .filter((line) => line.trim().startsWith('- ['))
    .map((line) => {
      const match = line.match(/^- \[(.*?)\]\((.*?)\)\s*\((\d+)\s*points?\)/);
      return match
        ? { title: match[1], url: match[2], points: parseInt(match[3], 10) }
        : null;
    })
    .filter((x): x is DigestItem => x !== null);
  return { date, items };
}

function formatDate(dateStr: string): string {
  const date = new Date(`${dateStr}T00:00:00`);
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'link';
  }
}

export function DigestView() {
  const [days, setDays] = useState<DigestDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDigests = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const yearResponse = await fetch(`${GITHUB_API}?ref=${BRANCH}`);
      if (!yearResponse.ok) throw new Error(`Failed to fetch years: ${yearResponse.status}`);
      const years = (await yearResponse.json()) as Array<{ name: string; type: string }>;
      const yearDirs = years
        .filter((item) => item.type === 'dir')
        .sort((a, b) => b.name.localeCompare(a.name))
        .slice(0, 2);

      const allDays: DigestDay[] = [];
      for (const yearDir of yearDirs) {
        const monthResponse = await fetch(`${GITHUB_API}/${yearDir.name}?ref=${BRANCH}`);
        if (!monthResponse.ok) continue;
        const months = (await monthResponse.json()) as Array<{ name: string; type: string }>;
        const monthDirs = months
          .filter((item) => item.type === 'dir')
          .sort((a, b) => b.name.localeCompare(a.name));

        for (const monthDir of monthDirs) {
          const dayResponse = await fetch(`${GITHUB_API}/${yearDir.name}/${monthDir.name}?ref=${BRANCH}`);
          if (!dayResponse.ok) continue;
          const daysFiles = (await dayResponse.json()) as Array<{
            name: string;
            type: string;
            download_url?: string;
          }>;
          const mdFiles = daysFiles
            .filter((item) => item.type === 'file' && item.name.endsWith('.md'))
            .sort((a, b) => b.name.localeCompare(a.name))
            .slice(0, 7);
          for (const file of mdFiles) {
            if (!file.download_url) continue;
            const contentResponse = await fetch(file.download_url);
            if (!contentResponse.ok) continue;
            const parsed = parseMarkdown(await contentResponse.text());
            if (parsed.date && parsed.items.length > 0) allDays.push(parsed);
          }
        }
      }
      allDays.sort((a, b) => b.date.localeCompare(a.date));
      setDays(allDays.slice(0, 14));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load digests.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchDigests();
  }, [fetchDigests]);

  if (loading) {
    return (
      <div className="space-y-4" aria-label="Loading digest">
        <div className="h-9 w-72 animate-pulse rounded-md bg-fill" />
        <div className="h-40 w-full animate-pulse rounded-[10px] bg-fill" />
        <div className="h-40 w-full animate-pulse rounded-[10px] bg-fill" />
      </div>
    );
  }

  if (error || days.length === 0) {
    return (
      <div className="rounded-[10px] border border-separator bg-surface p-10 text-center">
        <Newspaper className="mx-auto h-8 w-8 text-tertiary" />
        <p className="mt-3 text-[15px] font-semibold text-label">
          Couldn&apos;t load the newspaper
        </p>
        <p className="mx-auto mt-1 max-w-md text-[13px] leading-relaxed text-secondary">
          {error ?? 'No digests found yet.'} The daily bot commits a new digest
          every day at 03:00 UTC — check back tomorrow, or retry now.
        </p>
        <button
          type="button"
          onClick={() => void fetchDigests()}
          className="mt-4 inline-flex items-center gap-1.5 rounded-[10px] bg-accent px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-12">
      <div className="space-y-1.5">
        <h1 className="text-[26px] font-bold leading-8 text-label">Daily Digest</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-secondary">
          Top Hacker News stories, generated daily at 03:00 UTC by{' '}
          <code className="font-mono text-[12px]">bot.py</code> and committed to{' '}
          <code className="font-mono text-[12px]">digest/</code>. Newest first.
        </p>
      </div>

      {days.map((day) => {
        const fresh = getFreshnessInfo(`${day.date}T00:00:00Z`);
        return (
          <section key={day.date} aria-labelledby={`day-${day.date}`} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={`day-${day.date}`} className="text-[17px] font-semibold text-label">
                {formatDate(day.date)}
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${freshnessBadgeClass(fresh.tier)}`}
              >
                {fresh.label}
              </span>
              <span className="text-[12px] tabular-nums text-tertiary">
                {day.items.length} stories
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {day.items.map((item, index) => (
                <article
                  key={`${item.url}-${index}`}
                  className={`rounded-[10px] border border-separator bg-surface p-4 transition-colors hover:bg-fill/50 ${
                    index === 0 ? 'sm:col-span-2 border-l-4 border-l-accent' : ''
                  }`}
                >
                  <h3 className="text-[15px] font-semibold leading-snug text-label">
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="transition-colors hover:text-accent"
                    >
                      {item.title}
                    </a>
                  </h3>
                  <div className="mt-1.5 text-[12px] text-tertiary">
                    <span className="font-medium text-secondary">{item.points} points</span>
                    {' · '}
                    {hostOf(item.url)}
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      })}

      <p className="text-[12px] text-tertiary">
        Generated daily by hndaily-digest · data from the Hacker News API · not
        affiliated with Hacker News or Y Combinator.
      </p>
    </div>
  );
}
