import type { AnalyticsDailySummary, EntityMetrics, MetaInsight } from "../types";

export function summarizeBlendedMetrics(
  insights: MetaInsight[],
  analytics: AnalyticsDailySummary,
  usdUahRate: number | null
) {
  const campaignRows = insights.filter((row) => row.level === "campaign");
  const base = campaignRows.length > 0 ? campaignRows : insights;

  const spend = sum(base, "spend");
  const spendUah = usdUahRate !== null ? spend * usdUahRate : null;
  const impressions = sum(base, "impressions");
  const clicks = sum(base, "clicks");

  return {
    spend,
    spendUsd: spend,
    spendUah,
    impressions,
    clicks,
    ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
    cpm: impressions > 0 ? (spend / impressions) * 1000 : 0,
    cpmUsd: impressions > 0 ? (spend / impressions) * 1000 : 0,
    purchases: analytics.purchases,
    paidEvents: analytics.paidEvents,
    renewals: analytics.renewals,
    cancels: analytics.cancels,
    netRevenue: analytics.netRevenue,
    grossRevenue: analytics.grossRevenue,
    blendedCpa: analytics.purchases > 0 ? spend / analytics.purchases : null,
    blendedCpaUsd: analytics.purchases > 0 ? spend / analytics.purchases : null,
    blendedCpaUah:
      analytics.purchases > 0 && spendUah !== null ? spendUah / analytics.purchases : null,
    blendedRoas: spend > 0 && spendUah !== null ? analytics.netRevenue / spendUah : null,
    cpaMessage: analytics.purchases > 0 ? undefined : "CPA unavailable: no purchases.",
    roasMessage:
      spend <= 0
        ? "ROAS unavailable: no spend."
        : spendUah === null
          ? "ROAS unavailable: USD_UAH_RATE is not configured."
          : undefined
  };
}

function sum(rows: Array<EntityMetrics | MetaInsight>, key: keyof MetaInsight): number {
  return rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
}

export function roundMetric(value: number | null, digits = 2): number | null {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
