import unittest

from collect_news import SOURCES, NewsHTML, article_url, extract_record


def parse(html: str) -> NewsHTML:
    page = NewsHTML()
    page.feed(html)
    page.close()
    return page


def record(body: str, *, published: str = "2026-09-07") -> dict:
    html = (
        '<meta property="og:title" content="Бренд запустил рекламную кампанию">'
        f'<script type="application/ld+json">{{"@type":"NewsArticle","datePublished":"{published}"}}</script>'
        f'<div id="article_content" class="article-content"><p>{body}</p></div>'
        '<div class="comments"><p>Кампания стартовала 4 сентября.</p></div>'
    )
    return extract_record(parse(html), "Sostav", "https://www.sostav.ru/publication/test-1.html")


class NewsTests(unittest.TestCase):
    def test_federal_campaign_starts_before_tv_rollout(self):
        result = record("Федеральная рекламная кампания стартовала 5 марта в приложении, а с 10 марта — на ТВ.",
                        published="2025-03-10")
        self.assertEqual(result["reported_start_on"], "2025-03-05")

    def test_explicit_and_inferred_year(self):
        explicit = record("С 1 сентября 2025 г. стартовала рекламная кампания.")
        self.assertEqual(explicit["reported_start_on"], "2025-09-01")
        self.assertFalse(explicit["year_from_publication"])
        inferred = record("Ролик в эфире. Кампания стартовала 1&nbsp;<b>сентября</b> на ТВ.")
        self.assertEqual(inferred["published_on"], "2026-09-07")
        self.assertEqual(inferred["reported_start_on"], "2026-09-01")
        self.assertTrue(inferred["year_from_publication"])
        self.assertEqual(inferred["evidence"], "Кампания стартовала 1 сентября")

    def test_no_invented_start(self):
        for body in (
            "Кампания стартует 10 сентября.", "Продажи стартовали 1 сентября.",
            "Кампания не стартовала 1 сентября.", "Кампания началась в сентябре.",
            "Кампания началась 31 февраля.", "Кампания началась 8 сентября.",
            "Кампания началась 1 сентября прошлого года.", "Кампания началась 31 декабря.",
            "Кампания началась 1 сентября. Кампания стартовала 2 сентября.",
        ):
            with self.subTest(body=body):
                result = record(body)
                self.assertIsNone(result["reported_start_on"])
                self.assertIsNone(result["evidence"])

    def test_visible_date_and_editorial_filter(self):
        template = (
            '<meta property="og:title" content="Новость"><div class="news-date">07 Сентября 2026 | 14:04</div>'
            '<div class="news-text"><p>{}</p></div>'
        )
        self.assertIsNone(extract_record(parse(template.format("Отчёт за год.")), "AdIndex", "url"))
        row = extract_record(parse(template.format("Бренд показал рекламный ролик.")), "AdIndex", "url")
        self.assertEqual(row["published_on"], "2026-09-07")
        self.assertIsNone(row["reported_start_on"])

    def test_discovery_ignores_navigation_and_external_urls(self):
        page = parse('<a href="/nav">Меню</a><a href="/one" class="title">Текст</a>'
                     '<h2 class="newsfeed__list-item-title"><a href="/two">Текст</a></h2>')
        self.assertEqual(page.links, ["/one", "/two"])
        base, pattern = SOURCES["AdIndex"]
        path = "/news/creative/2025/03/7/331502.phtml"
        self.assertEqual(article_url(base, path + "?ref=x#part", pattern), "https://adindex.ru" + path)
        for link in ("//other.example" + path, "file:///data", "/news/other/123.phtml"):
            self.assertIsNone(article_url(base, link, pattern))


if __name__ == "__main__":
    unittest.main()
