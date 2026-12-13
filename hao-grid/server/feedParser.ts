import { sanitizeHttpUrl, sanitizePlainText } from './security';

export interface ParsedFeedItem {
  externalId: string;
  title: string;
  summary: string;
  link?: string;
  publishedAtIso: string;
  rawEvidence: string;
  suggestedPriority?: 'Critical' | 'High' | 'Routine';
  regionHint?: string;
}

function extractXmlTag(block: string, tagName: string): string {
  const regex = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    'i'
  );
  const match = block.match(regex);
  return match ? match[1].trim() : '';
}

function extractAtomLink(block: string): string {
  const hrefMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (hrefMatch) return hrefMatch[1].trim();
  return extractXmlTag(block, 'link');
}

function parseIsoOrNow(rawDate?: string | number): string {
  if (!rawDate) return new Date().toISOString();
  const d = new Date(rawDate);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export function parseFeedPayload(
  text: string,
  contentType: string,
  sourceUrl: string,
  maxItems = 10
): ParsedFeedItem[] {
  const trimmed = text.trim();
  const looksJson =
    contentType.includes('json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (looksJson) {
    try {
      const json = JSON.parse(trimmed);
      return parseJsonFeed(json, sourceUrl, maxItems);
    } catch {
      // Fall through to XML parser if JSON parse fails
    }
  }

  // Telegram public channel preview pages (t.me/s/<channel>) — no login/key
  if (
    trimmed.includes('tgme_widget_message') ||
    trimmed.includes('tgme_page')
  ) {
    try {
      const tg = parseTelegramPreview(trimmed, maxItems);
      if (tg.length > 0) return tg;
    } catch {
      // Fall through to XML parser
    }
  }

  return parseXmlFeed(trimmed, sourceUrl, maxItems);
}

/** Parse public Telegram preview HTML (t.me/s/<channel>): posts, dates, views. */
function parseTelegramPreview(html: string, maxItems: number): ParsedFeedItem[] {
  const results: ParsedFeedItem[] = [];
  const blocks = html.split('tgme_widget_message_wrap').slice(1);
  for (const block of blocks.slice(0, maxItems * 2)) {
    const postMatch = block.match(/data-post=["']([^"']+)["']/);
    const textMatch = block.match(
      /tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/i
    );
    const timeMatch = block.match(/<time[^>]*datetime=["']([^"']+)["']/i);
    const viewsMatch = block.match(/tgme_widget_message_views[^>]*>([\s\S]*?)<\/span>/i);
    const text = textMatch ? sanitizePlainText(textMatch[1], 1200) : '';
    if (!text && !postMatch) continue;
    const channelPost = postMatch ? postMatch[1] : '';
    const link = channelPost ? `https://t.me/${channelPost}` : undefined;
    const views = viewsMatch ? sanitizePlainText(viewsMatch[1], 20) : '';
    const title = sanitizePlainText(text.split('\n')[0] ?? text, 180) || 'Telegram post';
    results.push({
      externalId: channelPost || title,
      title,
      summary: sanitizePlainText(
        views ? `${text} \u00b7 ${views} views` : text,
        340
      ),
      link,
      publishedAtIso: parseIsoOrNow(timeMatch?.[1]),
      rawEvidence: `Telegram public preview \u00b7 ${link ?? 't.me'}`,
      regionHint: 'Global',
    });
    if (results.length >= maxItems) break;
  }
  return results;
}

function parseJsonFeed(
  json: unknown,
  sourceUrl: string,
  maxItems: number
): ParsedFeedItem[] {
  const results: ParsedFeedItem[] = [];

  if (typeof json !== 'object' || json === null) return results;
  const obj = json as Record<string, unknown>;

  // 1. USGS Earthquake GeoJSON
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    for (const feature of obj.features.slice(0, maxItems)) {
      const f = feature as Record<string, unknown>;
      const props = (f.properties ?? {}) as Record<string, unknown>;
      const mag = typeof props.mag === 'number' ? props.mag : 0;
      const place = sanitizePlainText(String(props.place ?? 'Global region'), 140);
      const title = sanitizePlainText(
        String(props.title ?? `M${mag.toFixed(1)} Seismic Event — ${place}`),
        180
      );
      const link = sanitizeHttpUrl(String(props.url ?? ''));
      const time = typeof props.time === 'number' ? props.time : Date.now();
      results.push({
        externalId: String(f.id ?? title),
        title,
        summary: `Magnitude ${mag.toFixed(1)} seismic event detected near ${place}. Alert level: ${String(
          props.alert ?? 'standard'
        )}.`,
        link,
        publishedAtIso: parseIsoOrNow(time),
        rawEvidence: `USGS GeoJSON Feed · mag=${mag.toFixed(1)} · ${link ?? sourceUrl}`,
        suggestedPriority: mag >= 6.0 ? 'Critical' : mag >= 5.2 ? 'High' : 'Routine',
        regionHint: place,
      });
    }
    return results;
  }

  // 1b. Bluesky author feed (public.api.bsky.app getAuthorFeed — no key)
  if (Array.isArray(obj.feed) && obj.feed.length > 0) {
    const firstPost = (obj.feed[0] as Record<string, unknown>)?.post as
      | Record<string, unknown>
      | undefined;
    const firstRecord = firstPost?.record as Record<string, unknown> | undefined;
    if (firstRecord && typeof firstRecord.text === 'string') {
      for (const entry of obj.feed.slice(0, maxItems)) {
        const post = (entry as Record<string, unknown>)?.post as
          | Record<string, unknown>
          | undefined;
        const record = post?.record as Record<string, unknown> | undefined;
        const author = post?.author as Record<string, unknown> | undefined;
        const text = sanitizePlainText(String(record?.text ?? ''), 1200);
        if (!text) continue;
        const handle = String(author?.handle ?? '');
        const uri = String(post?.uri ?? '');
        const rkey = uri.split('/').pop() ?? '';
        const link = handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : undefined;
        const likes = typeof post?.likeCount === 'number' ? post.likeCount : 0;
        const reposts = typeof post?.repostCount === 'number' ? post.repostCount : 0;
        results.push({
          externalId: uri || text.slice(0, 80),
          title: sanitizePlainText(text.split('\n')[0] ?? text, 180),
          summary: sanitizePlainText(
            `${text} \u00b7 ${likes} likes \u00b7 ${reposts} reposts`,
            340
          ),
          link,
          publishedAtIso: parseIsoOrNow(String(record?.createdAt ?? '')),
          rawEvidence: `Bluesky public API \u00b7 @${handle} \u00b7 ${link ?? sourceUrl}`,
          suggestedPriority: likes >= 1000 ? 'High' : undefined,
          regionHint: 'Global',
        });
      }
      return results;
    }
  }

  // 1c. Bluesky keyword search (api.bsky.app searchPosts — no key; public host 403s search)
  if (Array.isArray(obj.posts) && obj.posts.length > 0) {
    const firstRec = ((obj.posts[0] as Record<string, unknown>)?.record ?? {}) as Record<string, unknown>;
    if (typeof firstRec.text === 'string') {
      for (const raw of obj.posts.slice(0, maxItems)) {
        const post = raw as Record<string, unknown>;
        const record = (post.record ?? {}) as Record<string, unknown>;
        const author = (post.author ?? {}) as Record<string, unknown>;
        const text = sanitizePlainText(String(record.text ?? ''), 1200);
        if (!text) continue;
        const handle = String(author.handle ?? '');
        const uri = String(post.uri ?? '');
        const rkey = uri.split('/').pop() ?? '';
        const link = handle && rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : undefined;
        const likes = typeof post.likeCount === 'number' ? post.likeCount : 0;
        results.push({
          externalId: uri || text.slice(0, 80),
          title: sanitizePlainText(text.split('\n')[0] ?? text, 180),
          summary: sanitizePlainText(`${text} \u00b7 ${likes} likes`, 340),
          link,
          publishedAtIso: parseIsoOrNow(String(record.createdAt ?? '')),
          rawEvidence: `Bluesky search (api.bsky.app) \u00b7 @${handle} \u00b7 ${link ?? sourceUrl}`,
          suggestedPriority: likes >= 1000 ? 'High' : undefined,
          regionHint: 'Global',
        });
      }
      return results;
    }
  }

  // 2. Hacker News Algolia API
  if (Array.isArray(obj.hits)) {
    for (const hit of obj.hits.slice(0, maxItems)) {
      const h = hit as Record<string, unknown>;
      const title = sanitizePlainText(String(h.title ?? h.story_title ?? ''), 180);
      if (!title) continue;
      const points = typeof h.points === 'number' ? h.points : 0;
      const comments = typeof h.num_comments === 'number' ? h.num_comments : 0;
      const link =
        sanitizeHttpUrl(String(h.url ?? '')) ??
        `https://news.ycombinator.com/item?id=${String(h.objectID ?? '')}`;
      results.push({
        externalId: String(h.objectID ?? title),
        title,
        summary: `Trending technology & industry signal (${points} points, ${comments} comments on Hacker News).`,
        link,
        publishedAtIso: parseIsoOrNow(String(h.created_at ?? '')),
        rawEvidence: `HN Algolia Live API · ${link}`,
        suggestedPriority: points >= 300 ? 'High' : 'Routine',
        regionHint: 'Global Tech',
      });
    }
    return results;
  }

  // 3. Statuspage / GitHub Status JSON
  if (Array.isArray(obj.incidents)) {
    for (const inc of obj.incidents.slice(0, maxItems)) {
      const item = inc as Record<string, unknown>;
      const name = sanitizePlainText(String(item.name ?? ''), 180);
      if (!name) continue;
      const impact = String(item.impact ?? 'none');
      const status = String(item.status ?? 'investigating');
      const updates = Array.isArray(item.incident_updates)
        ? (item.incident_updates as Record<string, unknown>[])
        : [];
      const latestBody = updates[0]
        ? sanitizePlainText(String(updates[0].body ?? ''), 320)
        : `Incident status: ${status} (impact: ${impact}).`;
      const link = sanitizeHttpUrl(String(item.shortlink ?? ''));
      results.push({
        externalId: String(item.id ?? name),
        title: `${name} (${status})`,
        summary: latestBody,
        link,
        publishedAtIso: parseIsoOrNow(
          String(item.updated_at ?? item.created_at ?? '')
        ),
        rawEvidence: `Statuspage Incident API · impact=${impact} · ${link ?? sourceUrl}`,
        suggestedPriority:
          impact === 'critical' || impact === 'major'
            ? 'Critical'
            : impact === 'minor'
            ? 'High'
            : 'Routine',
        regionHint: 'Global Cloud',
      });
    }
    return results;
  }

  // 3b. Mastodon hashtag timeline (api/v1/timelines/tag/<tag> — no key)
  if (Array.isArray(json) && json.length > 0) {
    const first = json[0] as Record<string, unknown>;
    if (first && typeof first === 'object' && 'account' in first && 'created_at' in first) {
      for (const raw of json.slice(0, maxItems)) {
        if (typeof raw !== 'object' || raw === null) continue;
        const status = raw as Record<string, unknown>;
        const account = (status.account ?? {}) as Record<string, unknown>;
        const acct = sanitizePlainText(String(account.acct ?? 'mastodon'), 80);
        const content = sanitizePlainText(String(status.content ?? ''), 1200);
        if (!content) continue;
        const favs = typeof status.favourites_count === 'number' ? status.favourites_count : 0;
        const boosts = typeof status.reblogs_count === 'number' ? status.reblogs_count : 0;
        results.push({
          externalId: String(status.id ?? status.url ?? content.slice(0, 80)),
          title: sanitizePlainText(content.split('\n')[0] ?? content, 180),
          summary: sanitizePlainText(
            `${content} \u00b7 ${favs} favourites \u00b7 ${boosts} reblogs`,
            340
          ),
          link: sanitizeHttpUrl(String(status.url ?? '')),
          publishedAtIso: parseIsoOrNow(String(status.created_at ?? '')),
          rawEvidence: `Mastodon public hashtag timeline \u00b7 @${acct} \u00b7 ${String(status.url ?? sourceUrl)}`,
          suggestedPriority: favs >= 100 ? 'High' : undefined,
          regionHint: 'Global',
        });
      }
      return results;
    }
  }

  // 4. RemoteOK job listings API (top-level array with 'position' fields)
  if (Array.isArray(json)) {
    const first = json.find(
      (e) =>
        typeof e === 'object' &&
        e !== null &&
        'position' in (e as Record<string, unknown>)
    );
    if (first) {
      for (const raw of json.slice(0, maxItems)) {
        if (typeof raw !== 'object' || raw === null) continue;
        const job = raw as Record<string, unknown>;
        const position = sanitizePlainText(String(job.position ?? ''), 180);
        if (!position) continue;
        const company = sanitizePlainText(String(job.company ?? ''), 80);
        const location = sanitizePlainText(String(job.location ?? ''), 80);
        const tags = Array.isArray(job.tags)
          ? (job.tags as unknown[]).slice(0, 4).map(String)
          : [];
        const salaryMin = typeof job.salary_min === 'number' ? job.salary_min : 0;
        const salaryMax = typeof job.salary_max === 'number' ? job.salary_max : 0;
        const salary =
          salaryMax > 0
            ? ` · $${Math.round(salaryMin / 1000)}k–${Math.round(salaryMax / 1000)}k`
            : '';
        const link = sanitizeHttpUrl(String(job.url ?? job.apply_url ?? ''));
        results.push({
          externalId: String(job.id ?? job.slug ?? position),
          title: position,
          summary: `${company || 'Remote'} · ${location || 'Remote'}${salary}${
            tags.length ? ` · ${tags.join(', ')}` : ''
          }`,
          link,
          publishedAtIso: parseIsoOrNow(String(job.date ?? '')),
          rawEvidence: `RemoteOK Live API · ${link ?? sourceUrl}`,
          suggestedPriority: salaryMax >= 180000 ? 'High' : 'Routine',
          regionHint: location || 'Remote',
        });
      }
      return results;
    }
  }

  // 5. Generic JSON Feed / Array of items
  const list = Array.isArray(json)
    ? json
    : Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj.articles)
    ? obj.articles
    : Array.isArray(obj.data)
    ? obj.data
    : [];

  for (const raw of list.slice(0, maxItems)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    const title = sanitizePlainText(
      String(item.title ?? item.headline ?? item.name ?? ''),
      180
    );
    if (!title) continue;
    const summary = sanitizePlainText(
      String(
        item.summary ??
          item.description ??
          item.content_text ??
          item.body ??
          title
      ),
      320
    );
    const link = sanitizeHttpUrl(
      String(item.url ?? item.link ?? item.external_url ?? '')
    );
    results.push({
      externalId: String(item.id ?? link ?? title),
      title,
      summary,
      link,
      publishedAtIso: parseIsoOrNow(
        String(
          item.date_published ??
            item.publishedAt ??
            item.published ??
            item.created_at ??
            ''
        )
      ),
      rawEvidence: `JSON Feed · ${link ?? sourceUrl}`,
    });
  }

  return results;
}

function parseXmlFeed(
  xml: string,
  sourceUrl: string,
  maxItems: number
): ParsedFeedItem[] {
  const results: ParsedFeedItem[] = [];

  // Match RSS <item> or Atom <entry>
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi);
  const entryMatches = xml.match(/<entry\b[\s\S]*?<\/entry>/gi);
  const blocks = itemMatches ?? entryMatches ?? [];

  // Google News appends " - Publisher" to every headline; strip it so the same
  // story from a radar and a direct feed dedupes and corroborates cleanly.
  const stripPublisher = sourceUrl.includes('news.google.com');

  for (const block of blocks.slice(0, maxItems)) {
    const rawTitle = extractXmlTag(block, 'title');
    const title = sanitizePlainText(
      stripPublisher ? rawTitle.replace(/\s+-\s+[^-]{2,80}$/, '') : rawTitle,
      180
    );
    if (!title) continue;

    const rawDesc =
      extractXmlTag(block, 'description') ||
      extractXmlTag(block, 'media:description') ||
      extractXmlTag(block, 'summary') ||
      extractXmlTag(block, 'content') ||
      title;
    const summary = sanitizePlainText(rawDesc, 340);

    const rawLink = itemMatches
      ? extractXmlTag(block, 'link')
      : extractAtomLink(block);
    const link = sanitizeHttpUrl(sanitizePlainText(rawLink, 500));

    const guid =
      sanitizePlainText(extractXmlTag(block, 'guid'), 200) ||
      sanitizePlainText(extractXmlTag(block, 'id'), 200) ||
      link ||
      title;

    const rawDate =
      extractXmlTag(block, 'pubDate') ||
      extractXmlTag(block, 'updated') ||
      extractXmlTag(block, 'published') ||
      extractXmlTag(block, 'dc:date');

    results.push({
      externalId: guid,
      title,
      summary: summary || title,
      link,
      publishedAtIso: parseIsoOrNow(sanitizePlainText(rawDate, 80)),
      rawEvidence: `Live XML Feed · ${link ?? sourceUrl}`,
    });
  }

  return results;
}
