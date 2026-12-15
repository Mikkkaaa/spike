import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {answerCampaignQuestion, campaignQuestions} from "../src/campaign-agent.mjs";
import {groupCampaigns} from "../src/campaigns.mjs";
import {CAMPAIGN_DATA} from "../src/campaign-data.mjs";
import {getDemoReport} from "../src/demo-report.mjs";
import {compareWeeklyRows, measuredReport} from "../src/measured.mjs";
import {OPEN_PLACEMENTS} from "../src/open-placements.mjs";
import {searchCampaigns} from "../src/search.mjs";

const readExample = async file => JSON.parse(await readFile(new URL("../examples/" + file, import.meta.url), "utf8"));
const archive = await readExample("campaign-archive.json");
const snapshot = await readExample("wordstat-three.json");
const campaigns = searchCampaigns(groupCampaigns(OPEN_PLACEMENTS, CAMPAIGN_DATA), archive.campaigns, "");

for (const [phrase, trend, insight] of [
  ["х5 клуб", /выросло на 18,14%/, /ТВ-реклама/],
  ["буквоед", /снизилось на 13,26%/, /ещё до запуска/],
  ["читай город", /выросло на 34,65%/, /годом ранее/],
]) {
  test("weekly snapshot answers for " + phrase, () => {
    const campaign = campaigns.find(c => measuredReport(snapshot, c)?.phrase === phrase);
    const m = measuredReport(snapshot, campaign);
    const ctx = {campaign, cadence: "week", result: compareWeeklyRows(m.rows, m.start, m.end, m.excludedWeek),
      meta: {campaignId: campaign.id, title: m.phrase, excludedWeek: m.excludedWeek, sourceUrl: m.sourceUrl, note: m.insight}};
    const change = answerCampaignQuestion("trend", ctx).text;
    assert.match(change, trend);
    assert.match(change, /Неделя запуска пропущена/);
    assert.match(answerCampaignQuestion("effect", ctx).text, insight);
    const evidence = answerCampaignQuestion("sources", ctx);
    assert.deepEqual(evidence.links.map(l => l.href), [campaign.launch.url, m.sourceUrl, "./examples/wordstat-three.json"]);
    assert.ok(evidence.text.includes(campaign.launch.source));
  });
}

test("each archive example without a Wordstat series declines to infer demand from synthetic numbers", () => {
  const demos = campaigns.filter(c => !c.cached?.rows && !measuredReport(snapshot, c));
  assert.ok(demos.length > 40);
  for (const campaign of demos) {
    const d = getDemoReport(campaign);
    const ctx = {campaign, cadence: d.cadence, result: compareWeeklyRows(d.rows, d.start, d.end),
      meta: {campaignId: campaign.id, title: campaign.launch.title, demo: true}};
    assert.match(answerCampaignQuestion("trend", ctx).text, /изменение спроса неизвестно/);
    assert.match(answerCampaignQuestion("effect", ctx).text, /пока нет измерений/);
    assert.deepEqual(answerCampaignQuestion("sources", ctx).links.map(l => l.href), [campaign.launch.url]);
    for (const {id} of campaignQuestions) assert.doesNotMatch(answerCampaignQuestion(id, ctx).text, /\d[,.]?\d*%/);
  }
});

test("monthly cached report with zero baseline names the unit and never fabricates a percentage", () => {
  const campaign = campaigns.find(c => c.id === "tbank-barsik-2026");
  const {cached, demand} = campaign;
  const ctx = {campaign, cadence: demand.cadence, result: compareWeeklyRows(cached.rows, demand.start, cached.rows.at(-1).date),
    meta: {campaignId: campaign.id, title: demand.phrase, sourceUrl: cached.sourceUrl}};
  const trend = answerCampaignQuestion("trend", ctx).text;
  assert.match(trend, /за месяц/);
  assert.match(trend, /база была нулевой/);
  assert.doesNotMatch(trend, /неделю|%|NaN|Infinity/);
  assert.deepEqual(answerCampaignQuestion("sources", ctx).links.map(l => l.href), [campaign.launch.url, cached.sourceUrl]);
});

test("only explicit questions for the active campaign have an answer", () => {
  const campaign = campaigns[0];
  const ctx = {campaign, meta: {campaignId: campaign.id, demo: true}, result: {}};
  assert.equal(answerCampaignQuestion("unknown", ctx), null);
  assert.equal(answerCampaignQuestion("trend", {...ctx, campaign: null}), null);
  assert.equal(answerCampaignQuestion("trend", {...ctx, meta: {campaignId: "previous"}}), null);
  assert.equal(answerCampaignQuestion("trend", {...ctx, result: null}), null);
  const unsafe = {...campaign, launch: {...campaign.launch, url: "javascript:alert(1)"}};
  assert.deepEqual(answerCampaignQuestion("sources", {...ctx, campaign: unsafe}).links, []);
});
