import { roundMetric } from "../metrics/calculator";
import type { DailyReport, EntityMetrics, RuleEvaluation } from "../types";

export function renderMarkdownReport(report: Omit<DailyReport, "markdown">): string {
  const lines: string[] = [];

  lines.push(`# Отчет NeiroKid Ads - ${report.date}`);
  lines.push("");
  lines.push(`Режим: ${report.mode}`);
  if (report.account || report.accountId) {
    lines.push(`Аккаунт: ${report.account ?? "unknown"} (${report.accountId ?? "unknown"})`);
  }
  lines.push(`Сгенерировано: ${report.generatedAt}`);
  lines.push("");
  if (report.executiveSummary) {
    lines.push("## 📊 Краткое резюме");
    lines.push("");
    lines.push("### Общие показатели");
    lines.push("");
    lines.push(`- Расход USD: ${formatNumber(report.executiveSummary.spendUsd)}`);
    lines.push(`- Первые покупки: ${formatNumber(report.executiveSummary.firstPurchases)}`);
    lines.push(`- CPA USD: ${formatNullable(report.executiveSummary.cpaUsd)}`);
    lines.push(`- Выручка UAH: ${formatNumber(report.executiveSummary.revenueUah)}`);
    lines.push(`- ROAS: ${formatNullable(report.executiveSummary.roas)}`);
    lines.push("");
    lines.push("### Meta account-side attribution");
    lines.push("");
    lines.push(`- Показы: ${formatNumber(report.summary.impressions)}`);
    lines.push(`- Клики: ${formatNumber(report.summary.clicks)}`);
    lines.push(`- CTR: ${formatNumber(report.summary.ctr)}`);
    lines.push(`- CPM USD: ${formatNumber(report.summary.cpmUsd)}`);
    lines.push(`- Meta attributed purchases: ${formatNullable(report.executiveSummary.metaPurchases)}`);
    lines.push(`- Meta CPA USD: ${formatNullable(report.executiveSummary.metaCpaUsd)}`);
    lines.push(`- Meta purchase value: ${formatNullable(report.summary.metaPurchaseValue)}`);
    lines.push(`- Meta ROAS: ${formatNullable(report.executiveSummary.metaRoas)}`);
    lines.push("");
    lines.push("### Тренд к предыдущему дню");
    lines.push("");
    if (report.executiveSummary.comparison) {
      const comparison = report.executiveSummary.comparison;
      lines.push(`- Расход: ${formatChange(comparison.spendChangePct)}`);
      lines.push(`- Покупки: ${formatChange(comparison.purchasesChangePct)}`);
      lines.push(`- CPA: ${formatChange(comparison.cpaChangePct)}`);
      lines.push(`- Выручка: ${formatChange(comparison.revenueChangePct)}`);
      lines.push("");
      lines.push(`Статус: ${comparison.statusIcon} ${comparison.statusLabel}`);
      lines.push(`Причина: ${comparison.reason}`);
    } else {
      lines.push(report.executiveSummary.comparisonMessage ?? "Нет данных для сравнения.");
    }
    lines.push("");
  }

  lines.push("## Сводка");
  lines.push("");
  lines.push("### Общие показатели");
  lines.push("");
  lines.push(`- Расход USD: ${formatNumber(report.summary.spendUsd)}`);
  lines.push(`- Расход UAH: ${formatNullable(report.summary.spendUah)}`);
  lines.push(`- Первые покупки: ${formatNumber(report.summary.purchases)}`);
  lines.push(`- Net revenue UAH: ${formatNumber(report.summary.netRevenue)}`);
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

  lines.push("### Meta account-side attribution");
  lines.push("");
  lines.push(`- Показы: ${formatNumber(report.summary.impressions)}`);
  lines.push(`- Клики: ${formatNumber(report.summary.clicks)}`);
  lines.push(`- CTR: ${formatNumber(report.summary.ctr)}`);
  lines.push(`- CPM USD: ${formatNumber(report.summary.cpmUsd)}`);
  lines.push(`- Meta attributed purchases: ${formatNullable(report.summary.metaPurchases)}`);
  lines.push(`- Meta CPA USD: ${formatNullable(report.summary.metaCpaUsd)}`);
  if (report.summary.metaCpaMessage) {
    lines.push(`- ${report.summary.metaCpaMessage}`);
  }
  lines.push(`- Meta purchase value: ${formatNullable(report.summary.metaPurchaseValue)}`);
  lines.push(`- Meta ROAS: ${formatNullable(report.summary.metaRoas)}`);
  if (report.summary.metaRoasMessage) {
    lines.push(`- ${report.summary.metaRoasMessage}`);
  }
  lines.push("");

  lines.push("## Операционные события за день");
  lines.push("");
  lines.push(`- Paid events: ${formatNumber(report.summary.paidEvents)}`);
  lines.push(`- Renewals: ${formatNumber(report.summary.renewals)}`);
  lines.push(`- Cancels: ${formatNumber(report.summary.cancels)}`);
  lines.push("");
  lines.push(
    "Renewals и cancels - дневные account-level события, не cohort-attributed. Они могут относиться к пользователям, привлеченным в прошлые даты."
  );
  lines.push("");

  lines.push("## Диагностика");
  lines.push("");
  lines.push(`- Timezone Meta account: ${report.diagnostics.metaAccountTimezone}`);
  lines.push(`- Timezone отчета: ${report.diagnostics.reportTimezone}`);
  lines.push(`- Валюта Meta spend: ${report.diagnostics.metaSpendCurrency}`);
  lines.push(`- Валюта analytics revenue: ${report.diagnostics.analyticsRevenueCurrency}`);
  lines.push(`- Использованный USD_UAH_RATE: ${formatNullable(report.diagnostics.usdUahRate)}`);
  lines.push(`- Режим атрибуции: ${report.diagnostics.attributionMode}`);
  lines.push(`- Сопоставление дат: ${report.diagnostics.dateAlignment}`);
  lines.push("");

  if (report.warnings.length > 0) {
    lines.push("## Предупреждения");
    lines.push("");
    for (const warning of report.warnings) {
      lines.push(`- ${warning}`);
    }
    lines.push("");
  }

  lines.push("## Атрибуция");
  lines.push("");
  lines.push(`- Режим: ${report.attribution.mode}`);
  lines.push(`- Доступные поля: ${formatList(report.attribution.availableFields)}`);
  lines.push(`- Недостающие поля: ${formatList(report.attribution.missingFields)}`);
  lines.push(`- Атрибуция campaign: ${yesNo(report.attribution.canAttributeByCampaign)}`);
  lines.push(`- Атрибуция adset: ${yesNo(report.attribution.canAttributeByAdset)}`);
  lines.push(`- Атрибуция ad: ${yesNo(report.attribution.canAttributeByAd)}`);
  lines.push("");

  lines.push("## Топ сущностей по spend");
  lines.push("");
  lines.push("| Уровень | Название | Расход | Показы | Клики | CTR | CPM | CPC |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const metric of report.metrics.slice(0, 20)) {
    lines.push(renderMetricRow(metric));
  }
  lines.push("");

  if (report.rules.length > 0) {
    lines.push("## Рекомендации правил");
    lines.push("");
    for (const rule of report.rules.slice(0, 20)) {
      lines.push(renderRule(rule));
    }
  } else {
    lines.push("## Рекомендации правил");
    lines.push("");
    lines.push("- Entity-level правила отключены в blended daily mode.");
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
  return rounded === null ? "н/д" : String(rounded);
}

function formatChange(value: number | null): string {
  const rounded = roundMetric(value);
  if (rounded === null) {
    return "н/д";
  }
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

function formatList(values: string[]): string {
  return values.length > 0 ? values.join(", ") : "нет";
}

function yesNo(value: boolean): string {
  return value ? "да" : "нет";
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, "\\|");
}
