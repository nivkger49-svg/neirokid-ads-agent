import type { EntityMetrics } from "../types";

export function summarizeMetrics(metrics: EntityMetrics[]) {
  const campaignRows = metrics.filter((row) => row.level === "campaign");
  const base = campaignRows.length > 0 ? campaignRows : metrics;

  const spend = sum(base, "spend");
  const impressions = sum(base, "impressions");
  const clicks = sum(base, "clicks");
  const purchases = sum(base, "purchases");
  const revenue = sum(base, "revenue");

  return {
    spend,
    impressions,
    clicks,
    purchases,
    revenue,
    cpa: purchases > 0 ? spend / purchases : null,
    roas: spend > 0 ? revenue / spend : null
  };
}

function sum(rows: EntityMetrics[], key: keyof EntityMetrics): number {
  return rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
}

export function roundMetric(value: number | null, digits = 2): number | null {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
