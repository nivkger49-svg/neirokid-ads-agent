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
        reason: `Spend is ${formatMoney(metric.spend)} with zero attributed purchases. Report-only recommendation.`
      };
    }

    if (metric.cpa !== null && metric.cpa >= highCpaThreshold) {
      return {
        entityLevel: metric.level,
        entityId,
        recommendation: "reduce_candidate",
        reason: `CPA is ${formatMoney(metric.cpa)}, above the initial ${formatMoney(highCpaThreshold)} threshold.`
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
        reason: `CPA is ${formatMoney(metric.cpa)} with ${metric.purchases} attributed purchases.`
      };
    }

    if (metric.spend > 0 && metric.purchases === 0) {
      return {
        entityLevel: metric.level,
        entityId,
        recommendation: "watch",
        reason: "Spend exists but purchase volume is not enough for action."
      };
    }

    return {
      entityLevel: metric.level,
      entityId,
      recommendation: "keep",
      reason: "No report-only rule flagged this entity."
    };
  });
}

function formatMoney(value: number): string {
  return `${Math.round(value * 100) / 100}`;
}
