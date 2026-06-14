import type { EntityMetrics, RuleEvaluation } from "../types";

const minimumSpendForPauseCandidate = 300;
const highCpaThreshold = 250;
const goodCpaThreshold = 100;
const minimumPurchasesForScale = 3;

export function evaluateRules(metrics: EntityMetrics[]): RuleEvaluation[] {
  return metrics.map((metric) => {
    const entityId = metric.ad_id ?? metric.adset_id ?? metric.campaign_id ?? "unknown";

    if (metric.spend >= minimumSpendForPauseCandidate && metric.purchases === 0) {
      return {
        entityLevel: metric.level,
        entityId,
        recommendation: "pause_candidate",
        reason: `Spend ${formatMoney(metric.spend)} при нуле атрибутированных покупок. Только report-only рекомендация.`
      };
    }

    if (metric.cpa !== null && metric.cpa >= highCpaThreshold) {
      return {
        entityLevel: metric.level,
        entityId,
        recommendation: "reduce_candidate",
        reason: `CPA ${formatMoney(metric.cpa)} выше стартового порога ${formatMoney(highCpaThreshold)}.`
      };
    }

    if (
      metric.cpa !== null &&
      metric.cpa <= goodCpaThreshold &&
      metric.purchases >= minimumPurchasesForScale
    ) {
      return {
        entityLevel: metric.level,
        entityId,
        recommendation: "scale_candidate",
        reason: `CPA ${formatMoney(metric.cpa)} при ${metric.purchases} атрибутированных покупках.`
      };
    }

    if (metric.spend > 0 && metric.purchases === 0) {
      return {
        entityLevel: metric.level,
        entityId,
        recommendation: "watch",
        reason: "Spend есть, но объема покупок недостаточно для решения."
      };
    }

    return {
      entityLevel: metric.level,
      entityId,
      recommendation: "keep",
      reason: "Report-only правила не нашли проблем по этой сущности."
    };
  });
}

function formatMoney(value: number): string {
  return `${Math.round(value * 100) / 100}`;
}
