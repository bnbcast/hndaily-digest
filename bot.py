import json, urllib.request, datetime, pathlib

today = datetime.date.today()

def get(url):
    with urllib.request.urlopen(url, timeout=20) as r:
        return json.load(r)

base = "https://hacker-news.firebaseio.com/v0"
try:
    ids = get(f"{base}/topstories.json")[:5]
except Exception:
    ids = []

items = []
for i in ids:
    try:
        it = get(f"{base}/item/{i}.json")
    except Exception:
        continue
    if it and it.get("title"):
        items.append(it)

path = pathlib.Path(f"digest/{today:%Y/%m}/{today}.md")
path.parent.mkdir(parents=True, exist_ok=True)

lines = [f"# {today}", ""]
for it in items:
    link = it.get("url") or f"https://news.ycombinator.com/item?id={it['id']}"
    lines.append(f"- [{it['title']}]({link}) ({it.get('score', 0)} points)")
path.write_text("\n".join(lines) + "\n")

headline = items[0]["title"][:60] if items else "no top stories"
pathlib.Path("msg.txt").write_text(f"digest: {today} - {headline}")
