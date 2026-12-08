import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {getCampaignNote, getDemoReport} from "../src/demo-report.mjs";
import {OPEN_PLACEMENTS} from "../src/open-placements.mjs";
import {groupCampaigns} from "../src/campaigns.mjs";

const archive = JSON.parse(await readFile(new URL("../examples/campaign-archive.json", import.meta.url))).campaigns;
const legacy = groupCampaigns(OPEN_PLACEMENTS);
const mean = rows => rows.reduce((a, r) => a + r.value, 0) / rows.length;

test("each archive and legacy campaign has a prepared note about the campaign", () => {
  const fallback = getCampaignNote({id:"unlisted"});
  for (const campaign of [...archive, ...legacy]) {
    const note = getCampaignNote(campaign);
    assert.notEqual(note, fallback, campaign.id);
    assert.ok(getDemoReport(campaign).answer.includes(note), campaign.id);
  }
  assert.equal(new Set(archive.map(getCampaignNote)).size, archive.length);
});

test("demo values, time axis and written comparison agree for every campaign", () => {
  for (const campaign of [...archive, ...legacy]) {
    const report = getDemoReport(campaign);
    const {rows, start, end, label, unit, answer} = report;
    assert.deepEqual(getDemoReport(campaign), report);
    assert.equal(rows.length, 8);
    assert.equal(start, rows[4].date);
    assert.equal(end, rows[7].date);
    assert.equal(mean(rows.slice(0, 4)), 100);
    assert.match(label, /Демонстрацион/);
    assert.match(unit, /условные/);
    assert.match(answer, /учебном примере/);
    const change = mean(rows.slice(4)) - 100;
    assert.ok(answer.includes(change === 0 ? "на уровне базы" : (change > 0 ? "выше" : "ниже") + " базы на "
      + new Intl.NumberFormat("ru-RU").format(Math.abs(change)) + "%"));
    rows.forEach((row, i) => {
      assert.equal(new Date(row.date).getUTCDay(), 1);
      if (i) assert.equal(Date.parse(row.date) - Date.parse(rows[i - 1].date), 7 * 86400000);
    });
  }
});

test("rows returned to the caller do not mutate subsequent reports", () => {
  const first = getDemoReport(archive[0]);
  const value = first.rows[0].value;
  first.rows[0].value = -1;
  assert.equal(getDemoReport(archive[0]).rows[0].value, value);
  assert.throws(() => getDemoReport({id:"x", start_on:"2025-02-31"}), /дат/);
});
