import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {archiveReport, searchArchive} from "../src/archive.mjs";
import {isCompleteWordstatRange} from "../src/campaigns.mjs";

const {campaigns} = JSON.parse(await readFile(new URL("../examples/campaign-archive.json", import.meta.url), "utf8"));
const validDay = value => new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;

test("archive campaigns have distinct IDs, plausible dates and attributable dated evidence", () => {
  assert.equal(new Set(campaigns.map(c => c.id)).size, campaigns.length);
  for (const c of campaigns) {
    assert.ok(c.sources.length && c.brand && c.title && validDay(c.start_on));
    if (c.end_on) assert.ok(validDay(c.end_on) && c.end_on >= c.start_on && ["actual", "announced"].includes(c.end_status));
    else assert.equal(c.end_status, null);
    for (const s of c.sources) {
      assert.ok(validDay(s.published_on) && c.start_on <= s.published_on && s.evidence);
      assert.ok(["context_year", "publication_day", "explicit_year"].includes(s.date_basis));
      const url = new URL(s.url);
      assert.equal(url.protocol, "https:");
      assert.equal(url.host, {Sostav:"www.sostav.ru", AdIndex:"adindex.ru"}[s.publisher]);
    }
    const report = archiveReport(c);
    assert.ok(report.demand.start <= c.start_on);
    assert.equal(new Date(report.demand.start).getUTCDay(), 1);
    assert.ok(Date.parse(c.start_on) - Date.parse(report.demand.start) < 7 * 86400000);
  }
});

test("two publishers and the TV rollout are attached to a single X5 campaign", () => {
  const rows = searchArchive(campaigns, "X5 Клуб");
  assert.equal(rows.length, 1);
  const report = archiveReport(rows[0]);
  assert.equal(report.launch.date, "2025-03-05");
  assert.equal(report.demand.start, "2025-03-03");
  assert.equal(report.events.filter(e => e.kind === "Публикация").length, 2);
  assert.ok(report.events.some(e => e.kind === "Анонс этапа" && e.date === "2025-03-10"));
});

test("archive supports repeated brands, an actual end across years, and the Wordstat cutoff", () => {
  assert.ok(searchArchive(campaigns, "Пятерочка").length >= 2);
  const lada = searchArchive(campaigns, "лада веста")[0] ?? searchArchive(campaigns, "LADA Vesta")[0];
  assert.deepEqual([lada.end_status, lada.end_on], ["actual", "2020-01-09"]);
  const {start, end, cadence} = archiveReport(searchArchive(campaigns, "Vitek")[0]).demand;
  assert.equal(isCompleteWordstatRange(start, end, cadence), false);
  assert.deepEqual(searchArchive(campaigns, "несуществующийбренд"), []);
});
