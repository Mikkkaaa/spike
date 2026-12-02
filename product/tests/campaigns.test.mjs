import test from 'node:test';
import assert from 'node:assert/strict';
import { groupCampaigns, isCompleteWordstatRange } from '../src/campaigns.mjs';
import { OPEN_PLACEMENTS } from '../src/open-placements.mjs';
import { CAMPAIGN_DATA } from '../src/campaign-data.mjs';

test('groups launches with explicitly linked events and cache availability', () => {
  const launch = { brand: 'Т-Банк', kind: 'launch', campaignId: 'barsik', date: '2026-09-01', demand: { phrase: 'т банк барсик' } };
  const linked = { brand: 'Т-Банк', kind: 'airing', campaignId: 'barsik', date: '2026-10-01' };
  const unrelated = { brand: 'Т-Банк', kind: 'announcement', date: '2026-10-02' };
  const result = groupCampaigns([linked, launch, unrelated], { barsik: { rows: [] } });
  assert.equal(result.length, 1);
  assert.equal(result[0].launch, launch);
  assert.deepEqual(result[0].events, [linked]);
  assert.deepEqual(result[0].cached, { rows: [] });
});

test('does not make campaigns from standalone evidence or starts without IDs', () => {
  assert.deepEqual(groupCampaigns([
    { kind: 'launch', date: '2026-01-01' },
    { kind: 'airing', campaignId: 'orphan', date: '2026-01-02' },
  ]), []);
});

test('exposes cached availability per confirmed campaign and keeps standalone events separate', () => {
  const campaigns = groupCampaigns(OPEN_PLACEMENTS, CAMPAIGN_DATA);
  assert.equal(campaigns.length, 4);
  assert.equal(campaigns.find((item) => item.id === 'tbank-barsik-2026').cached.rows.length, 6);
  assert.equal(campaigns.find((item) => item.id === 'sber-185-2026').cached.rows.length, 5);
  assert.ok(campaigns.every((item) => item.cached?.rows?.length));
  assert.ok(!campaigns.some((item) => item.events.some((event) => event.kind === 'announcement')));
});

test('allows complete weekly and monthly Wordstat periods through the cutoff only', () => {
  assert.equal(isCompleteWordstatRange('2026-08-01', '2026-09-01', 'month'), true);
  assert.equal(isCompleteWordstatRange('2026-09-07', '2026-09-28', 'week'), true);
  assert.equal(isCompleteWordstatRange('2026-10-05', '2026-10-05', 'week'), false);
  assert.equal(isCompleteWordstatRange('2026-10-01', '2026-10-01', 'month'), false);
  assert.equal(isCompleteWordstatRange('2026-09-02', '2026-10-01', 'month'), false);
  assert.equal(isCompleteWordstatRange('2026-09-07', '2026-10-12', 'week'), false);
  assert.equal(isCompleteWordstatRange('2026-02-30', '2026-03-02', 'week'), false);
  assert.equal(isCompleteWordstatRange('2026-09-07', '2026-10-05', 'daily'), false);
});
