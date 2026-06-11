import { roundMetric } from "../metrics/calculator";
import type { DailyReport, EntityMetrics, RuleEvaluation } from "../types";

export function renderMarkdownReport(report: Omit<DailyReport, "markdown">): string {
  const lines: string[] = [];

  lines.push(`# NeiroKid Ads Report - ${report.date}`);
  lines.push("");
  lines.push(`Mode: ${report.mode}`);
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`- Spend: ${formatNumber(report.summary.spend)}`);
  lines.push(`- Impressions: ${formatNumber(report.summary.impressions)}`);
  lines.push(`- Clicks: ${formatNumber(report.summary.clicks)}`);
  lines.push(`- Purchases: ${formatNumber(report.summary.purchases)}`);
  lines.push(`- Revenue: ${formatNumber(report.summary.revenue)}`);
  lines.push(`- CPA: ${formatNullable(report.summary.cpa)}`);
  lines.push(`- ROAS: ${formatNullable(report.summary.roas)}`);
  lines.push("");

  if (report.warnings.length > 0) {
    lines.push("## Warnings");
    lines.push("");
    for (const warning of report.warnings) {
      lines.push(`- ${warning}`);
    }
    lines.push("");
  }

  lines.push("## Attribution");
  lines.push("");
  lines.push(`- Available fields: ${formatList(report.attribution.availableFields)}`);
  lines.push(`- Missing fields: ${formatList(report.attribution.missingFields)}`);
  lines.push(`- Campaign attribution: ${yesNo(report.attribution.canAttributeByCampaign)}`);
  lines.push(`- Adset attribution: ${yesNo(report.attribution.canAttributeByAdset)}`);
  lines.push(`- Ad attribution: ${yesNo(report.attribution.canAttributeByAd)}`);
  lines.push("");

  lines.push("## Top Entities By Spend");
  lines.push("");
  lines.push("| Level | Name | Spend | Purchases | CPA | CTR | CPM | CPC | Revenue | ROAS |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const metric of report.metrics.slice(0, 20)) {
    lines.push(renderMetricRow(metric));
  }
  lines.push("");

  lines.push("## Rule Recommendations");
  lines.push("");
  for (const rule of report.rules.slice(0, 20)) {
    lines.push(renderRule(rule));
  }

  return lines.join("\n");
}

function renderMetricRow(metric: EntityMetrics): string {
  return `| ${[
    metric.level,
    escapeCell(metric.ad_name ?? metric.adset_name ?? metric.campaign_name ?? "unknown"),
    formatNumber(metric.spend),
    formatNumber(metric.purchases),
    formatNullable(metric.cpa),
    formatNumber(metric.ctr),
    formatNumber(metric.cpm),
    formatNumber(metric.cpc),
    formatNumber(metric.revenue),
    formatNullable(metric.roas)
  ].join(" | ")} |`;
}

function renderRule(rule: RuleEvaluation): string {
  return `- ${rule.entityLevel} ${rule.entityId}: ${rule.recommendation} - ${rule.reason}`;
}

function formatNumber(value: number): string {
  return String(roundMetric(value) ?? 0);
}

function formatNullable(value: number | null): string {
  const rounded = roundMetric(value);
  return rounded === null ? "n/a" : String(rounded);
}

function formatList(values: string[]): string {
  return values.length > 0 ? values.join(", ") : "none";
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, "\\|");
}
