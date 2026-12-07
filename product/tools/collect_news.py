import argparse
import json
import re
import sys
import time
from datetime import UTC, date, datetime
from html.parser import HTMLParser
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.robotparser import RobotFileParser

SOURCES = {
    "Sostav": ("https://www.sostav.ru/news/creative", r"/publication/[\w-]+-\d+\.html"),
    "AdIndex": ("https://adindex.ru/news/creative/", r"/news/creative/\d{4}/\d{1,2}/\d{1,2}/\d+\.phtml"),
}
AGENT = "SpikeCampaignResearch"
MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()
DAY = rf"(?P<day>\d{{1,2}}) (?P<month>{'|'.join(MONTHS)})(?: (?P<year>\d{{4}})(?: г(?:ода|\.)?)?)?"
CAMPAIGN = r"(?:федеральная )?(?:(?:рекламная|имиджевая) )?кампания"
START = r"(?:стартовала|началась)"
START_PATTERNS = [
    re.compile(rf"^{CAMPAIGN} {START} (?:с )?{DAY}(?![\w\d])", re.I),
    re.compile(rf"^(?:с )?{DAY} {START} {CAMPAIGN}\b", re.I),
]
AD = re.compile(r"рекламн\w* кампани|(?:имиджев\w*|брендов\w*) кампани|тв-реклам|рекламн\w* ролик", re.I)


def article_url(base: str, link: str, pattern: str) -> str | None:
    try:
        parts = urlsplit(urljoin(base, link))
        if parts.scheme == "https" and parts.netloc == urlsplit(base).netloc and re.fullmatch(pattern, parts.path):
            return f"https://{parts.netloc}{parts.path}"
    except ValueError:
        pass
    return None


class NewsHTML(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[str] = []
        self.feed_heading = False
        self.title = ""
        self.published = ""
        self.visible_date = ""
        self.in_date = False
        self.paragraphs: list[str] = []
        self.depth = 0
        self.in_paragraph = False
        self.schema: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        fields = {key: value or "" for key, value in attrs}
        classes = set(fields.get("class", "").split())
        if tag == "div" and "news-date" in classes:
            self.in_date = True
        if tag == "h2":
            self.feed_heading = "newsfeed__list-item-title" in classes
        if tag == "a" and "href" in fields and (self.feed_heading or "title" in classes):
            self.links.append(fields["href"])
        if tag == "meta" and fields.get("property") == "og:title":
            self.title = " ".join(fields.get("content", "").split())
        if tag == "script" and fields.get("type") == "application/ld+json":
            self.schema = []
        if tag == "div" and (self.depth or {"article-content", "news-text"} & set(fields.get("class", "").split())):
            self.depth += 1
        if tag == "p" and self.depth:
            self.paragraphs.append("")
            self.in_paragraph = True
        if tag == "br" and self.in_paragraph:
            self.paragraphs[-1] += " "

    def handle_endtag(self, tag: str) -> None:
        if tag == "h2":
            self.feed_heading = False
        if tag == "div":
            self.in_date = False
        if tag == "div" and self.depth:
            self.depth -= 1
        if tag == "p" or not self.depth:
            self.in_paragraph = False
        if tag == "script" and self.schema is not None:
            try:
                root = json.loads("".join(self.schema))
                nodes = root if isinstance(root, list) else [root]
                for node in nodes:
                    if isinstance(node, dict) and node.get("@type") in ("Article", "NewsArticle", "BlogPosting"):
                        self.published = str(node.get("datePublished", ""))[:10]
            except ValueError:
                pass
            self.schema = None

    def handle_data(self, data: str) -> None:
        if self.schema is not None:
            self.schema.append(data)
        elif self.in_date:
            self.visible_date += data
        elif self.in_paragraph:
            self.paragraphs[-1] += data


def extract_record(page: NewsHTML, source: str, url: str) -> dict | None:
    if page.published:
        published = date.fromisoformat(page.published)
    else:
        visible = re.fullmatch(rf"\s*{DAY}\s*\|\s*\d{{1,2}}:\d{{2}}\s*", page.visible_date, re.I)
        if not visible or not visible["year"]:
            raise ValueError("не распознана дата публикации")
        published = date(int(visible["year"]), MONTHS.index(visible["month"].lower()) + 1, int(visible["day"]))
    if not page.title or not page.paragraphs:
        raise ValueError("не распознаны заголовок или текст статьи")
    paragraphs = [" ".join(p.split()) for p in page.paragraphs]
    if not AD.search(" ".join([page.title, *paragraphs[:3]])):
        return None
    found = {}
    for paragraph in paragraphs:
        for sentence in re.split(r"(?<=[.!?])\s+(?=[А-ЯЁ«\d])", paragraph):
            for pattern in START_PATTERNS:
                match = pattern.match(sentence)
                if not match:
                    continue
                month = MONTHS.index(match["month"].lower()) + 1
                try:
                    start = date(int(match["year"] or published.year), month, int(match["day"]))
                except ValueError:
                    continue
                qualified = re.match(r"\s+(?:прошлого|минувшего|следующего|прошедшего|прошлой|\d{4})", sentence[match.end():], re.I)
                if start <= published and (match["year"] or ((published - start).days <= 60 and not qualified)):
                    found[start.isoformat()] = (match.group(), not bool(match["year"]))
    start = next(iter(found)) if len(found) == 1 and "подборка" not in page.title.lower() else None
    evidence, inferred = found[start] if start else (None, None)
    return dict(source=source, url=url, title=page.title, published_on=published.isoformat(),
                reported_start_on=start, evidence=evidence, year_from_publication=inferred)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class NewsClient:
    def __init__(self, base: str) -> None:
        self.opener = build_opener(NoRedirect())
        self.robots = RobotFileParser()
        self.last_request = 0.0
        robots_url = urljoin(base, "/robots.txt")
        try:
            self.robots.parse(self.read(robots_url).splitlines())
        except HTTPError as error:
            if error.code != 404:
                raise
            self.robots.parse([])

    def read(self, url: str) -> str:
        delay = max(1, self.robots.crawl_delay(AGENT) or 0)
        time.sleep(max(0, self.last_request + delay - time.monotonic()))
        self.last_request = time.monotonic()
        request = Request(url, headers={"User-Agent": AGENT})
        with self.opener.open(request, timeout=15) as response:
            raw = response.read(4_000_001)
            if len(raw) > 4_000_000:
                raise ValueError("ответ превышает лимит 4 МБ")
            return raw.decode(response.headers.get_content_charset() or "utf-8")

    def page(self, url: str) -> NewsHTML:
        if not self.robots.can_fetch(AGENT, url):
            raise ValueError(f"robots.txt запрещает {url}")
        parser = NewsHTML()
        parser.feed(self.read(url))
        parser.close()
        return parser


def main() -> int:
    parser = argparse.ArgumentParser(description="Собрать публичные новости Sostav и AdIndex.")
    parser.add_argument("--limit", type=int, default=12, help="сколько ссылок из каждой рубрики проверить")
    parser.add_argument("--article", action="append", default=[], help="дополнительная статья Sostav или AdIndex")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "examples/news.json")
    args = parser.parse_args()
    if not 0 <= args.limit <= 80 or (not args.limit and not args.article):
        parser.error("укажите --limit от 1 до 80 или --limit 0 вместе с --article")
    seeds = {name: [] for name in SOURCES}
    for url in args.article:
        for name, (base, pattern) in SOURCES.items():
            if url.startswith("https://") and (canonical := article_url(base, url, pattern)):
                seeds[name].append(canonical)
                break
        else:
            parser.error(f"неподдерживаемая ссылка: {url}")
    records = []
    stats = {}
    errors = (OSError, URLError, ValueError)
    for name, (base, pattern) in SOURCES.items():
        if not args.limit and not seeds[name]:
            continue
        try:
            client = NewsClient(base)
            urls = []
            if args.limit:
                for link in client.page(base).links:
                    canonical = article_url(base, link, pattern)
                    if canonical and canonical not in urls:
                        urls.append(canonical)
                if not urls:
                    raise ValueError("в рубрике не найдены ссылки на статьи")
            urls = list(dict.fromkeys(seeds[name] + urls[:args.limit]))
            count = 0
            failed = 0
            for url in urls:
                try:
                    record = extract_record(client.page(url), name, url)
                except errors as error:
                    failed += 1
                    print(f"{url}: {error}", file=sys.stderr)
                    if isinstance(error, HTTPError) and error.code in (403, 429):
                        raise
                    continue
                if record:
                    records.append(record)
                    count += 1
            if failed == len(urls):
                raise ValueError("не удалось разобрать ни одной статьи")
            stats[name] = dict(attempted=len(urls), failed=failed, matched=count)
        except errors as error:
            print(f"{name}: {error}. Снимок оставлен без изменений.", file=sys.stderr)
            return 1
    records.sort(key=lambda row: (row["published_on"], row["url"]), reverse=True)
    snapshot = dict(collected_at=datetime.now(UTC).isoformat(timespec="seconds"), sources=stats, articles=records)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=args.output.parent, delete=False) as temp:
        json.dump(snapshot, temp, ensure_ascii=False, indent=2)
        temp.write("\n")
    Path(temp.name).replace(args.output)
    print(json.dumps(stats, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
