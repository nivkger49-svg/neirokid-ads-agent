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
  const metaPurchases = sumNullable(base, "meta_purchases");
  const metaPurchaseValue = sumNullable(base, "meta_purchase_value");
  const metaCpaUsd = metaPurchases > 0 ? spend / metaPurchases : null;
  const metaRoas = spend > 0 && metaPurchaseValue > 0 ? metaPurchaseValue / spend : null;

  return {
    spend,
    spendUsd: spend,
    spendUah,
    impressions,
    clicks,
    ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
    cpm: impressions > 0 ? (spend / impressions) * 1000 : 0,
    cpmUsd: impressions > 0 ? (spend / impressions) * 1000 : 0,
    metaPurchases: metaPurchases > 0 ? metaPurchases : null,
    metaPurchaseValue: metaPurchaseValue > 0 ? metaPurchaseValue : null,
    metaCpaUsd,
    metaRoas,
    metaCpaMessage:
      metaPurchases > 0 ? undefined : "Meta CPA недоступен: Meta account не вернул attributed purchases.",
    metaRoasMessage:
      spend <= 0
        ? "Meta ROAS недоступен: нет spend."
        : metaPurchaseValue <= 0
          ? "Meta ROAS недоступен: Meta account не вернул purchase value."
          : undefined,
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
    cpaMessage: analytics.purchases > 0 ? undefined : "CPA недоступен: нет покупок.",
    roasMessage:
      spend <= 0
        ? "ROAS недоступен: нет spend."
        : spendUah === null
          ? "ROAS недоступен: USD_UAH_RATE не настроен."
          : undefined
  };
}

function sum(rows: Array<EntityMetrics | MetaInsight>, key: keyof MetaInsight): number {
  return rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
}

function sumNullable(rows: Array<EntityMetrics | MetaInsight>, key: keyof MetaInsight): number {
  return rows.reduce((total, row) => {
    const value = row[key];
    if (typeof value === "number") {
      return total + value;
    }
    return total;
  }, 0);
}

export function roundMetric(value: number | null, digits = 2): number | null {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
