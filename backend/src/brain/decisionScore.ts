export type DecisionLabel =
  | "SCALE_CANDIDATE"
  | "WATCH"
  | "TEST_MORE"
  | "CUT_CANDIDATE"
  | "INSUFFICIENT_DATA";

export type HealthClass = "excellent" | "good" | "watch" | "poor" | "insufficient_data";
export type RiskLevel = "low" | "medium" | "high";

export interface DecisionScoreThresholds {
  targetMetaCpaUsd: number;
  minClicksForDecision: number;
  minPurchasesForCpaDecision: number;
  highSpendNoPurchaseUsd: number;
  lowCtrPercent: number;
  highCpcUsd: number;
}

export interface DecisionScoreInput {
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number | null;
  cpm: number;
  metaPurchases: number | null;
  metaCpa: number | null;
  metaRoas: number | null;
  activeDays: number;
}

export interface DecisionScoreResult {
  healthScore: number;
  healthClass: HealthClass;
  decisionLabel: DecisionLabel;
  riskScore: number;
  riskLevel: RiskLevel;
  reasons: string[];
  flags: string[];
}

export const defaultDecisionScoreThresholds: DecisionScoreThresholds = {
  targetMetaCpaUsd: 8,
  minClicksForDecision: 30,
  minPurchasesForCpaDecision: 1,
  highSpendNoPurchaseUsd: 10,
  lowCtrPercent: 1.0,
  highCpcUsd: 1.5
};

export function calculateDecisionScore(
  current: DecisionScoreInput,
  previous?: DecisionScoreInput,
  thresholds: DecisionScoreThresholds = defaultDecisionScoreThresholds
): DecisionScoreResult {
  const flags = detectAdEaterFlags(current, thresholds);
  const reasons: string[] = [];
  const hasPurchaseSignal =
    (current.metaPurchases ?? 0) >= thresholds.minPurchasesForCpaDecision &&
    current.metaCpa !== null;
  const dataConfidence = calculateDataConfidence(current, thresholds, hasPurchaseSignal);
  const trendScore = previous ? calculateTrendScore(current, previous) : 50;
  let score: number;

  if (hasPurchaseSignal) {
    const cpaScore = calculateCpaScore(current.metaCpa, thresholds.targetMetaCpaUsd);
    const roasScore = calculateRoasScore(current.metaRoas);
    const ctrScore = calculateCtrScore(current.ctr, thresholds.lowCtrPercent);
    const volumeScore = calculateVolumeScore(current, thresholds);
    score = weightedAverage([
      [cpaScore, 0.35],
      [roasScore, 0.25],
      [ctrScore, 0.15],
      [volumeScore, 0.1],
      [trendScore, 0.15]
    ]);
    reasons.push(
      `режим покупок: Meta purchases ${formatNumber(current.metaPurchases ?? 0)}, Meta CPA ${formatNullable(current.metaCpa)}`
    );
  } else {
    const trafficScore = weightedAverage([
      [calculateCtrScore(current.ctr, thresholds.lowCtrPercent), 0.45],
      [calculateCpcScore(current.cpc, thresholds.highCpcUsd), 0.25],
      [calculateVolumeScore(current, thresholds), 0.2],
      [trendScore, 0.1]
    ]);
    score = trafficScore * 0.82;
    reasons.push("insufficient_purchase_data: используется traffic-mode score по CTR, CPC, объему и тренду");
  }

  score = clampScore(score * dataConfidence + 50 * (1 - dataConfidence));
  const riskScore = calculateCreativeRiskScore(current, thresholds, flags, hasPurchaseSignal, dataConfidence);
  const riskLevel = classifyRisk(riskScore);
  const healthClass = classifyHealth(score, dataConfidence, hasPurchaseSignal, current.clicks, thresholds);
  const decisionLabel = chooseDecisionLabel({
    healthScore: score,
    riskScore,
    flags,
    hasPurchaseSignal,
    current,
    thresholds,
    dataConfidence
  });

  if (dataConfidence < 0.55) {
    reasons.push("низкая уверенность данных: решение считать только направляющим сигналом");
  }
  if (flags.length > 0) {
    reasons.push(...flags.map((flag) => explainFlag(flag)));
  }
  if (previous) {
    reasons.push(`trend score ${Math.round(trendScore)} из сравнения с предыдущим периодом`);
  }

  return {
    healthScore: score,
    healthClass,
    decisionLabel,
    riskScore,
    riskLevel,
    reasons: unique(reasons),
    flags
  };
}

function detectAdEaterFlags(input: DecisionScoreInput, thresholds: DecisionScoreThresholds): string[] {
  const flags: string[] = [];
  const purchases = input.metaPurchases ?? 0;

  if (input.spend >= thresholds.highSpendNoPurchaseUsd && purchases === 0) {
    flags.push("spend_with_zero_purchases");
  }
  if (input.spend >= thresholds.highSpendNoPurchaseUsd * 2 && purchases < thresholds.minPurchasesForCpaDecision) {
    flags.push("high_spend_low_purchases");
  }
  if (input.metaCpa !== null && input.metaCpa > thresholds.targetMetaCpaUsd * 1.5) {
    flags.push("cpa_above_target");
  }
  if (input.clicks >= thresholds.minClicksForDecision && purchases === 0) {
    flags.push("high_clicks_no_purchase");
  }
  if (input.spend >= thresholds.highSpendNoPurchaseUsd && input.ctr < thresholds.lowCtrPercent) {
    flags.push("low_ctr_high_spend");
  }

  return flags;
}

function calculateCreativeRiskScore(
  input: DecisionScoreInput,
  thresholds: DecisionScoreThresholds,
  flags: string[],
  hasPurchaseSignal: boolean,
  dataConfidence: number
): number {
  let risk = 35;

  if (input.metaCpa !== null) {
    const ratio = input.metaCpa / thresholds.targetMetaCpaUsd;
    if (ratio > 3) {
      risk += 35;
    } else if (ratio > 2) {
      risk += 25;
    } else if (ratio > 1.5) {
      risk += 15;
    } else if (ratio <= 0.75) {
      risk -= 15;
    }
  }

  if (input.ctr < thresholds.lowCtrPercent) {
    risk += 14;
  }
  if (input.cpc !== null && input.cpc > thresholds.highCpcUsd) {
    risk += 12;
  }
  if (input.spend >= thresholds.highSpendNoPurchaseUsd && (input.metaPurchases ?? 0) === 0) {
    risk += 25;
  }
  if (!hasPurchaseSignal) {
    risk += 8;
  }
  if (dataConfidence < 0.55) {
    risk += 10;
  }
  risk += flags.length * 4;

  return clampScore(risk);
}

function calculateCpaScore(cpa: number | null, target: number): number {
  if (cpa === null || cpa <= 0) {
    return 45;
  }
  const ratio = cpa / target;
  if (ratio <= 0.6) {
    return 100;
  }
  if (ratio <= 0.85) {
    return 85;
  }
  if (ratio <= 1.1) {
    return 70;
  }
  if (ratio <= 1.5) {
    return 45;
  }
  if (ratio <= 2) {
    return 25;
  }
  return 10;
}

function calculateRoasScore(roas: number | null): number {
  if (roas === null) {
    return 50;
  }
  if (roas >= 3) {
    return 100;
  }
  if (roas >= 2) {
    return 80;
  }
  if (roas >= 1.2) {
    return 60;
  }
  if (roas >= 0.8) {
    return 40;
  }
  return 20;
}

function calculateCtrScore(ctr: number, lowCtrPercent: number): number {
  if (ctr >= lowCtrPercent * 3) {
    return 100;
  }
  if (ctr >= lowCtrPercent * 2) {
    return 82;
  }
  if (ctr >= lowCtrPercent) {
    return 62;
  }
  if (ctr >= lowCtrPercent * 0.5) {
    return 35;
  }
  return 15;
}

function calculateCpcScore(cpc: number | null, highCpcUsd: number): number {
  if (cpc === null) {
    return 40;
  }
  if (cpc <= highCpcUsd * 0.35) {
    return 100;
  }
  if (cpc <= highCpcUsd * 0.65) {
    return 78;
  }
  if (cpc <= highCpcUsd) {
    return 58;
  }
  if (cpc <= highCpcUsd * 1.5) {
    return 35;
  }
  return 15;
}

function calculateVolumeScore(input: DecisionScoreInput, thresholds: DecisionScoreThresholds): number {
  const clickRatio = Math.min(input.clicks / thresholds.minClicksForDecision, 1);
  const impressionRatio = Math.min(input.impressions / 1000, 1);
  const dayRatio = Math.min(input.activeDays / 3, 1);
  return (clickRatio * 0.45 + impressionRatio * 0.35 + dayRatio * 0.2) * 100;
}

function calculateDataConfidence(
  input: DecisionScoreInput,
  thresholds: DecisionScoreThresholds,
  hasPurchaseSignal: boolean
): number {
  const clickConfidence = Math.min(input.clicks / thresholds.minClicksForDecision, 1);
  const impressionConfidence = Math.min(input.impressions / 1000, 1);
  const dayConfidence = Math.min(input.activeDays / 3, 1);
  const purchaseConfidence = hasPurchaseSignal ? 1 : 0.45;
  return Math.max(
    0.25,
    Math.min(1, clickConfidence * 0.3 + impressionConfidence * 0.25 + dayConfidence * 0.2 + purchaseConfidence * 0.25)
  );
}

function calculateTrendScore(current: DecisionScoreInput, previous: DecisionScoreInput): number {
  if (current.metaCpa !== null && previous.metaCpa !== null && previous.metaCpa > 0) {
    const change = (previous.metaCpa - current.metaCpa) / previous.metaCpa;
    return clampScore(50 + change * 100);
  }
  if (previous.ctr > 0) {
    const ctrChange = (current.ctr - previous.ctr) / previous.ctr;
    return clampScore(50 + ctrChange * 80);
  }
  return 50;
}

function chooseDecisionLabel(input: {
  healthScore: number;
  riskScore: number;
  flags: string[];
  hasPurchaseSignal: boolean;
  current: DecisionScoreInput;
  thresholds: DecisionScoreThresholds;
  dataConfidence: number;
}): DecisionLabel {
  if (
    input.dataConfidence < 0.45 ||
    (input.current.clicks < input.thresholds.minClicksForDecision && !input.hasPurchaseSignal)
  ) {
    return "INSUFFICIENT_DATA";
  }
  if (
    input.flags.includes("cpa_above_target") ||
    input.flags.includes("spend_with_zero_purchases") ||
    input.flags.includes("high_clicks_no_purchase") ||
    input.riskScore >= 75
  ) {
    return "CUT_CANDIDATE";
  }
  if (!input.hasPurchaseSignal) {
    return "TEST_MORE";
  }
  if (input.healthScore >= 72 && input.riskScore < 45) {
    return "SCALE_CANDIDATE";
  }
  return "WATCH";
}

function classifyHealth(
  score: number,
  dataConfidence: number,
  hasPurchaseSignal: boolean,
  clicks: number,
  thresholds: DecisionScoreThresholds
): HealthClass {
  if (dataConfidence < 0.45 || (!hasPurchaseSignal && clicks < thresholds.minClicksForDecision)) {
    return "insufficient_data";
  }
  if (score >= 78) {
    return "excellent";
  }
  if (score >= 62) {
    return "good";
  }
  if (score >= 42) {
    return "watch";
  }
  return "poor";
}

function classifyRisk(score: number): RiskLevel {
  if (score >= 70) {
    return "high";
  }
  if (score >= 40) {
    return "medium";
  }
  return "low";
}

function weightedAverage(items: Array<[number, number]>): number {
  const totalWeight = items.reduce((sum, [, weight]) => sum + weight, 0);
  return items.reduce((sum, [value, weight]) => sum + value * weight, 0) / totalWeight;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatNullable(value: number | null): string {
  return value === null ? "недостаточно данных" : formatNumber(value);
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function explainFlag(flag: string): string {
  const explanations: Record<string, string> = {
    spend_with_zero_purchases: "есть spend без Meta purchases",
    high_spend_low_purchases: "высокий spend при низком объеме Meta purchases",
    cpa_above_target: "Meta CPA выше целевого уровня",
    high_clicks_no_purchase: "много кликов без Meta purchases",
    low_ctr_high_spend: "низкий CTR при значимом spend"
  };
  return explanations[flag] ?? flag;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}
