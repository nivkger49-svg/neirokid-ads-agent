import { roundMetric } from "../metrics/calculator";
import type { DailyReport, EntityMetrics, RuleEvaluation } from "../types";

export function renderMarkdownReport(report: Omit<DailyReport, "markdown">): string {
  const lines: string[] = [];

  lines.push(`# NeiroKid Ads Report - ${report.date}`);
  lines.push("");
  lines.push(`Mode: ${report.mode}`);
  if (report.account || report.accountId) {
    lines.push(`Account: ${report.account ?? "unknown"} (${report.accountId ?? "unknown"})`);
  }
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push("");
  if (report.executiveSummary) {
    lines.push("## 📊 Executive Summary");
    lines.push("");
    lines.push(`- Spend USD: ${formatNumber(report.executiveSummary.spendUsd)}`);
    lines.push(`- First Purchases: ${formatNumber(report.executiveSummary.firstPurchases)}`);
    lines.push(`- CPA USD: ${formatNullable(report.executiveSummary.cpaUsd)}`);
    lines.push(`- Revenue UAH: ${formatNumber(report.executiveSummary.revenueUah)}`);
    lines.push(`- ROAS: ${formatNullable(report.executiveSummary.roas)}`);
    lines.push("");
    lines.push("### Trend vs Previous Day");
    lines.push("");
    if (report.executiveSummary.comparison) {
      const comparison = report.executiveSummary.comparison;
      lines.push(`- Spend: ${formatChange(comparison.spendChangePct)}`);
      lines.push(`- Purchases: ${formatChange(comparison.purchasesChangePct)}`);
      lines.push(`- CPA: ${formatChange(comparison.cpaChangePct)}`);
      lines.push(`- Revenue: ${formatChange(comparison.revenueChangePct)}`);
      lines.push("");
      lines.push(`Status: ${comparison.statusIcon} ${comparison.statusLabel}`);
      lines.push(`Reason: ${comparison.reason}`);
    } else {
      lines.push(report.executiveSummary.comparisonMessage ?? "No comparison available.");
    }
    lines.push("");
  }

  lines.push("## Summary");
  lines.push("");
  lines.push("### Meta");
  lines.push("");
  lines.push(`- Spend USD: ${formatNumber(report.summary.spendUsd)}`);
  lines.push(`- Spend UAH: ${formatNullable(report.summary.spendUah)}`);
  lines.push(`- Impressions: ${formatNumber(report.summary.impressions)}`);
  lines.push(`- Clicks: ${formatNumber(report.summary.clicks)}`);
  lines.push(`- CTR: ${formatNumber(report.summary.ctr)}`);
  lines.push(`- CPM USD: ${formatNumber(report.summary.cpmUsd)}`);
  lines.push("");
  lines.push("### Analytics");
  lines.push("");
  lines.push(`- First purchases: ${formatNumber(report.summary.purchases)}`);
  lines.push(`- Net revenue UAH: ${formatNumber(report.summary.netRevenue)}`);
  lines.push("");
  lines.push("### Blended");
  lines.push("");
  lines.push(`- Blended CPA USD: ${formatNullable(report.summary.blendedCpaUsd)}`);
  lines.push(`- Blended CPA UAH: ${formatNullable(report.summary.blendedCpaUah)}`);
  if (report.summary.cpaMessage) {
    lines.push(`- ${report.summary.cpaMessage}`);
  }
  lines.push(`- Blended ROAS: ${formatNullable(report.summary.blendedRoas)}`);
  if (report.summary.roasMessage) {
    lines.push(`- ${report.summary.roasMessage}`);
  }
  lines.push("");

  lines.push("## Operational Events Observed Today");
  lines.push("");
  lines.push(`- Paid events: ${formatNumber(report.summary.paidEvents)}`);
  lines.push(`- Renewals observed: ${formatNumber(report.summary.renewals)}`);
  lines.push(`- Cancels observed: ${formatNumber(report.summary.cancels)}`);
  lines.push("");
  lines.push(
    "Renewals and cancels are daily account-level events, not cohort-attributed. They may belong to users acquired on previous dates."
  );
  lines.push("");

  lines.push("## Diagnostics");
  lines.push("");
  lines.push(`- Meta account timezone: ${report.diagnostics.metaAccountTimezone}`);
  lines.push(`- Report timezone: ${report.diagnostics.reportTimezone}`);
  lines.push(`- Meta spend currency: ${report.diagnostics.metaSpendCurrency}`);
  lines.push(`- Analytics revenue currency: ${report.diagnostics.analyticsRevenueCurrency}`);
  lines.push(`- USD_UAH_RATE used: ${formatNullable(report.diagnostics.usdUahRate)}`);
  lines.push(`- Attribution mode: ${report.diagnostics.attributionMode}`);
  lines.push(`- Date alignment: ${report.diagnostics.dateAlignment}`);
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
  lines.push(`- Mode: ${report.attribution.mode}`);
  lines.push(`- Available fields: ${formatList(report.attribution.availableFields)}`);
  lines.push(`- Missing fields: ${formatList(report.attribution.missingFields)}`);
  lines.push(`- Campaign attribution: ${yesNo(report.attribution.canAttributeByCampaign)}`);
  lines.push(`- Adset attribution: ${yesNo(report.attribution.canAttributeByAdset)}`);
  lines.push(`- Ad attribution: ${yesNo(report.attribution.canAttributeByAd)}`);
  lines.push("");

  lines.push("## Top Entities By Spend");
  lines.push("");
  lines.push("| Level | Name | Spend | Impressions | Clicks | CTR | CPM | CPC |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const metric of report.metrics.slice(0, 20)) {
    lines.push(renderMetricRow(metric));
  }
  lines.push("");

  if (report.rules.length > 0) {
    lines.push("## Rule Recommendations");
    lines.push("");
    for (const rule of report.rules.slice(0, 20)) {
      lines.push(renderRule(rule));
    }
  } else {
    lines.push("## Rule Recommendations");
    lines.push("");
    lines.push("- Entity-level rules disabled in blended daily mode.");
  }

  return lines.join("\n");
}

function renderMetricRow(metric: EntityMetrics): string {
  return `| ${[
    metric.level,
    escapeCell(metric.ad_name ?? metric.adset_name ?? metric.campaign_name ?? "unknown"),
    formatNumber(metric.spend),
    formatNumber(metric.impressions),
    formatNumber(metric.clicks),
    formatNumber(metric.ctr),
    formatNumber(metric.cpm),
    formatNumber(metric.cpc)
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

function formatChange(value: number | null): string {
  const rounded = roundMetric(value);
  if (rounded === null) {
    return "n/a";
  }
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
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
