// Local parser test: node cloudflare/worker.test.mjs
import worker from './worker.js';

let pass = 0, fail = 0;
const check = (name, cond) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`); cond ? pass++ : fail++; };

const rss = `<?xml version="1.0"?><rss><channel>
<item><title>Student discount spotted</title><link>https://example.com/a</link>
<description>50% off software</description><guid>g1</guid>
<pubDate>Mon, 01 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title>Second story - Example News</title><link>https://example.com/b</link>
<description>desc2</description><guid>g2</guid></item>
</channel></rss>`;
const items = worker.parseFeedItems(rss, 'https://news.google.com/rss/search?q=x');
check('RSS parses 2 items', items.length === 2);
check('Google News publisher stripped', items[1]?.title === 'Second story');
check('RSS link+guid kept', items[0]?.link === 'https://example.com/a' && items[0]?.externalId === 'g1');

const hn = JSON.stringify({ hits: [{ objectID: '42', title: 'HN story', url: 'https://example.com/hn', points: 500, num_comments: 12, created_at: '2026-12-01T00:00:00Z' }] });
const hj = worker.parseFeedItems(hn, 'https://hn.algolia.com/api/v1/search_by_date');
check('Algolia JSON parses', hj.length === 1 && hj[0].externalId === '42' && hj[0].link === 'https://example.com/hn');

const jobs = JSON.stringify([{ id: 'j1', position: 'Staff Engineer', company: 'Acme', location: 'Remote', url: 'https://example.com/j', date: '2026-12-01T00:00:00Z' }]);
const jj = worker.parseFeedItems(jobs, 'https://remoteok.com/api');
check('RemoteOK JSON parses', jj.length === 1 && jj[0].title === 'Staff Engineer');

// Staggered cadence: over any 10 consecutive minute buckets the 10-min HN
// feed is due exactly once, and no single run exceeds the 12-feed cap.
const base = Math.floor(Date.now() / 60000) * 60000;
let hnDueRuns = 0;
let maxDue = 0;
for (let i = 0; i < 10; i++) {
  const due = worker.dueFeeds(new Date(base + i * 60000));
  maxDue = Math.max(maxDue, due.length);
  if (due.some((f) => f.name === 'HN-Frontpage')) hnDueRuns += 1;
}
check('stagger: HN due exactly once per 10 buckets', hnDueRuns === 1);
check('stagger: per-run due <= 12', maxDue <= 12);
check('dueFeeds exported for local tests', typeof worker.dueFeeds === 'function');

const bsky = JSON.stringify({ feed: [{ post: { uri: 'at://did:plc:x/app.bsky.feed.post/abc', author: { handle: 'nytimes.com' }, record: { text: 'Breaking headline here', createdAt: '2026-12-13T00:00:00Z' }, likeCount: 42, repostCount: 3 } }] });
const bi = worker.parseFeedItems(bsky, 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=nytimes.com');
check('Worker Bluesky parses', bi.length === 1 && bi[0].link === 'https://bsky.app/profile/nytimes.com/post/abc');

const masto = JSON.stringify([{ id: '1', url: 'https://mastodon.social/@a/1', content: '<p>AI news today</p>', created_at: '2026-12-13T01:00:00Z', favourites_count: 7, reblogs_count: 2, account: { acct: 'a' } }]);
const mi = worker.parseFeedItems(masto, 'https://mastodon.social/api/v1/timelines/tag/AI');
check('Worker Mastodon parses', mi.length === 1 && mi[0].title.includes('AI news'));

const tg = `<div class="tgme_widget_message_wrap"><div data-post="APNews/99"><div class="tgme_widget_message_text">Hello from AP</div><time datetime="2026-12-13T02:00:00Z"></time></div></div>`;
const ti = worker.parseFeedItems(tg, 'https://t.me/s/APNews');
check('Worker Telegram parses', ti.length === 1 && ti[0].link === 'https://t.me/APNews/99');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
