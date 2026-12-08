import assert from "node:assert/strict";
import test from "node:test";
import { searchCampaigns } from "../src/search.mjs";

const url = "https://example.org/campaign";
const campaign = {id: "legacy", launch: {date: "2025-03-05", brand: "Х5 Клуб", title: "Холодильник", url}};
const archive = {id: "archive", start_on: "2025-03-05", brand: "Х5 Клуб", title: "Выгода", channels: ["ТВ"],
  sources: [{publisher: "Sostav", published_on: "2025-03-10", url, evidence: "Старт 5 марта", date_basis: "context_year"}],
  milestones: []};

test("one result per campaign with either spelling or title, and stable legacy data", () => {
  for (const query of ["X5", "х5 клуб", "выгода", "холодильник", ""]) {
    assert.deepEqual(searchCampaigns([campaign], [archive], query), [campaign]);
  }
  const other = {...archive, id: "another", sources: [{...archive.sources[0], url: url + "-two"}]};
  assert.equal(searchCampaigns([campaign], [archive, other], "X5").length, 2);
  assert.equal(searchCampaigns([], [archive], "тв")[0].id, "archive");
  assert.deepEqual(searchCampaigns([], [archive], "?!"), []);
});
