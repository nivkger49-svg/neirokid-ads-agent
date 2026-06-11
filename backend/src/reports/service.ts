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
import { summarizeMetrics } from "../metrics/calculator";
import { evaluateRules } from "../rules/evaluator";
import type { DailyReport, Env } from "../types";
import { nowIso } from "../utils/date";
import { renderMarkdownReport } from "./markdown";

export async function runDailyReport(
  env: Env,
  config: AppConfig,
  reportDate: string
): Promise<DailyReport> {
  if (config.mode !== "report_only") {
    throw new Error(`Mode ${config.mode} is reserved for future use. MVP supports report_only only.`);
  }

  const runId = await createReportRun(env, reportDate);

  try {
    await logAgentEvent(env, "info", "Starting report run", { reportDate }, runId);

    const [insights, analytics] = await Promise.all([
      fetchDailyInsights(config, reportDate),
      readPurchases(env, config, reportDate)
    ]);

    await saveMetaMetrics(env, runId, reportDate, insights);

    const metrics = attributePurchases(insights, analytics.purchases, analytics.health);
    const sortedMetrics = trimReportMetrics(metrics, 100);
    const rules = evaluateRules(sortedMetrics);
    const warnings = [
      analytics.health.warning,
      insights.length === 0 ? "Meta returned no insights for this date." : undefined,
      analytics.purchases.length === 0 ? "Analytics returned no purchases for this date." : undefined
    ].filter((value): value is string => Boolean(value));

    const reportBase: Omit<DailyReport, "markdown"> = {
      id: crypto.randomUUID(),
      runId,
      date: reportDate,
      generatedAt: nowIso(),
      mode: config.mode,
      summary: summarizeMetrics(metrics),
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
    await logAgentEvent(env, "info", "Finished report run", { reportDate }, runId);

    return report;
  } catch (error) {
    await failReportRun(env, runId, error);
    await logAgentEvent(env, "error", "Report run failed", { error: String(error) }, runId);
    throw error;
  }
}
