/** Group confirmed campaign starts with evidence explicitly linked by campaignId. */
export function groupCampaigns(placements = [], campaignData = {}) {
  const starts = placements.filter((item) => item.kind === "launch" && item.campaignId);
  const grouped = new Map();
  for (const launch of starts) {
    const item = grouped.get(launch.campaignId) || {
      id: launch.campaignId,
      launch,
      events: [],
    };
    // Keep the first confirmed launch as the campaign anchor.
    if (!item.launch) item.launch = launch;
    grouped.set(launch.campaignId, item);
  }
  for (const campaign of grouped.values()) {
    campaign.events = placements.filter((item) => item.campaignId === campaign.id && item !== campaign.launch)
      .sort((a, b) => a.date.localeCompare(b.date));
    campaign.demand = campaign.launch.demand || null;
    campaign.cached = campaignData[campaign.id] || null;
  }
  return [...grouped.values()].sort((a, b) => b.launch.date.localeCompare(a.launch.date));
}

export function isCompleteWordstatRange(start, end, cadence, cutoff = "2026-10-07") {
  const validDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!validDate(start) || !validDate(end) || (cadence !== "week" && cadence !== "month")) return false;
  const first = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  if (first > last) return false;
  if (cadence === "week" && (first.getUTCDay() !== 1 || last.getUTCDay() !== 1)) return false;
  if (cadence === "month" && (first.getUTCDate() !== 1 || last.getUTCDate() !== 1)) return false;
  const periodEnd = new Date(last);
  if (cadence === "week") periodEnd.setUTCDate(periodEnd.getUTCDate() + 6);
  else periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1, 0);
  return periodEnd.toISOString().slice(0, 10) <= cutoff;
}
