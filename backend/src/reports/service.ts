import { readPurchases } from "../analytics/reader";
import { attributePurchases } from "../attribution/matcher";
import type { AppConfig } from "../config";
import {
  createReportRun,
  failReportRun,
  finishReportRun,
  logAgentEvent,
  saveDailyReport,
  saveMetaMetrics,
  saveRuleEvaluations,
  trimReportMetrics
} from "../db/repository";
import { fetchDailyInsights } from "../meta/client";
import { summarizeBlendedMetrics } from "../metrics/calculator";
import { evaluateRules } from "../rules/evaluator";
import type { DailyReport, Env } from "../types";
import { getPreviousDate, nowIso } from "../utils/date";
import { renderMarkdownReport } from "./markdown";

export async function runDailyReport(
  env: Env,
  config: AppConfig,
  reportDate: string
): Promise<DailyReport> {
  if (config.mode !== "report_only") {
    throw new Error(`Mode ${config.mode} is reserved for future use. MVP supports report_only only.`);
  }

  const runId = await createReportRun(env, reportDate, config.metaAdAccountId);

  try {
    await logAgentEvent(
      env,
      "info",
      "Starting report run",
      { reportDate, account: config.account, accountId: config.metaAdAccountId },
      runId
    );

    const [insights, analytics] = await Promise.all([
      fetchDailyInsights(config, reportDate),
      readPurchases(env, config, reportDate)
    ]);
    const previousDate = getPreviousDate(reportDate);
    const [previousInsights, previousAnalytics] = await Promise.all([
      fetchDailyInsights(config, previousDate),
      readPurchases(env, config, previousDate)
    ]);

    await saveMetaMetrics(env, runId, reportDate, insights);

    const metrics = attributePurchases(insights, analytics.purchases, analytics.health);
    const sortedMetrics = trimReportMetrics(metrics, 100);
    const rules =
      analytics.health.mode === "blended_daily" ? [] : evaluateRules(sortedMetrics);
    const warnings = [
      analytics.health.warning,
      insights.length === 0 ? "Meta не вернула insights за эту дату." : undefined,
      analytics.summary.purchases === 0 ? "CPA недоступен: нет покупок." : undefined,
      summarizeBlendedMetrics(insights, analytics.summary, config.usdUahRate).roasMessage
    ].filter((value): value is string => Boolean(value));
    const summary = summarizeBlendedMetrics(insights, analytics.summary, config.usdUahRate);
    const previousSummary = summarizeBlendedMetrics(
      previousInsights,
      previousAnalytics.summary,
      config.usdUahRate
    );

    const reportBase: Omit<DailyReport, "markdown"> = {
      id: crypto.randomUUID(),
      runId,
      date: reportDate,
      generatedAt: nowIso(),
      mode: config.mode,
      account: config.account,
      accountId: config.metaAdAccountId,
      summary,
      executiveSummary: buildExecutiveSummary(summary, previousSummary, previousDate),
      diagnostics: {
        metaAccountTimezone: "Europe/Bucharest",
        reportTimezone: config.reportTimezone,
        metaSpendCurrency: config.metaSpendCurrency,
        analyticsRevenueCurrency: config.analyticsRevenueCurrency,
        usdUahRate: config.usdUahRate,
        attributionMode: analytics.health.mode,
        dateAlignment:
          "Meta time_range since/until использует timezone ad account Europe/Bucharest; analytics использует user_commercial_daily.date за тот же YYYY-MM-DD"
      },
      attribution: analytics.health,
      metrics: sortedMetrics,
      rules,
      warnings
    };

    const report: DailyReport = {
      ...reportBase,
      markdown: renderMarkdownReport(reportBase)
    };

    await saveRuleEvaluations(env, runId, reportDate, rules);
    await saveDailyReport(env, report);
    await finishReportRun(env, runId);
    await logAgentEvent(
      env,
      "info",
      "Finished report run",
      { reportDate, account: config.account, accountId: config.metaAdAccountId },
      runId
    );

    return report;
  } catch (error) {
    await failReportRun(env, runId, error);
    await logAgentEvent(env, "error", "Report run failed", { error: String(error) }, runId);
    throw error;
  }
}

type ReportSummary = DailyReport["summary"];

function buildExecutiveSummary(
  summary: ReportSummary,
  previousSummary: ReportSummary,
  previousDate: string
): DailyReport["executiveSummary"] {
  if (!hasComparisonBaseline(previousSummary)) {
    return {
      spendUsd: summary.spendUsd,
      firstPurchases: summary.purchases,
      cpaUsd: summary.blendedCpaUsd,
      revenueUah: summary.netRevenue,
      roas: summary.blendedRoas,
      metaPurchases: summary.metaPurchases,
      metaCpaUsd: summary.metaCpaUsd,
      metaRoas: summary.metaRoas,
      comparisonMessage: "Нет доступного сравнения с предыдущим периодом."
    };
  }

  const spendChangePct = percentageChange(summary.spendUsd, previousSummary.spendUsd);
  const purchasesChangePct = percentageChange(summary.purchases, previousSummary.purchases);
  const revenueChangePct = percentageChange(summary.netRevenue, previousSummary.netRevenue);
  const cpaChangePct = percentageChange(summary.blendedCpaUsd, previousSummary.blendedCpaUsd);
  const status = comparePerformance(purchasesChangePct, revenueChangePct, cpaChangePct);

  return {
    spendUsd: summary.spendUsd,
    firstPurchases: summary.purchases,
    cpaUsd: summary.blendedCpaUsd,
    revenueUah: summary.netRevenue,
    roas: summary.blendedRoas,
    metaPurchases: summary.metaPurchases,
    metaCpaUsd: summary.metaCpaUsd,
    metaRoas: summary.metaRoas,
    comparison: {
      previousDate,
      spendChangePct,
      purchasesChangePct,
      revenueChangePct,
      cpaChangePct,
      statusIcon: status.icon,
      statusLabel: status.label,
      reason: status.reason
    }
  };
}

function hasComparisonBaseline(summary: ReportSummary): boolean {
  return summary.spendUsd > 0 || summary.purchases > 0 || summary.netRevenue > 0;
}

function percentageChange(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) {
    return null;
  }
  return ((current - previous) / previous) * 100;
}

function comparePerformance(
  purchasesChangePct: number | null,
  revenueChangePct: number | null,
  cpaChangePct: number | null
): { icon: "🟢" | "🟡" | "🔴"; label: string; reason: string } {
  const deadband = 5;
  const purchasesDown = purchasesChangePct !== null && purchasesChangePct <= -deadband;
  const purchasesUp = purchasesChangePct !== null && purchasesChangePct >= deadband;
  const cpaUp = cpaChangePct !== null && cpaChangePct >= deadband;
  const cpaDown = cpaChangePct !== null && cpaChangePct <= -deadband;
  const revenueDown = revenueChangePct !== null && revenueChangePct <= -deadband;
  const revenueUp = revenueChangePct !== null && revenueChangePct >= deadband;
  const revenueStable =
    revenueChangePct !== null && Math.abs(revenueChangePct) < deadband;

  if (purchasesDown && cpaUp && revenueDown) {
    return {
      icon: "🔴",
      label: "Хуже предыдущего дня",
      reason: "покупки снизились, CPA вырос, выручка снизилась."
    };
  }

  if (purchasesUp && cpaDown && revenueUp) {
    return {
      icon: "🟢",
      label: "Лучше предыдущего дня",
      reason: "покупки выросли, CPA снизился, выручка выросла."
    };
  }

  if (purchasesDown && cpaUp && (revenueStable || revenueUp)) {
    return {
      icon: "🟡",
      label: "Смешанная динамика",
      reason: "покупки снизились и CPA вырос, но выручка стабильна."
    };
  }

  return {
    icon: "🟡",
    label: "Смешанная динамика",
    reason: "сигналы расходятся."
  };
}
