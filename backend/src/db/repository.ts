import type { DailyReport, EntityMetrics, Env, MetaInsight, RuleEvaluation } from "../types";
import { nowIso } from "../utils/date";

export async function createReportRun(env: Env, reportDate: string): Promise<string> {
  const id = crypto.randomUUID();
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO report_runs (id, report_date, status, started_at)
     VALUES (?, ?, 'running', ?)`
  )
    .bind(id, reportDate, nowIso())
    .run();
  return id;
}

export async function finishReportRun(env: Env, runId: string): Promise<void> {
  await env.ADS_AGENT_DB.prepare(
    `UPDATE report_runs
     SET status = 'finished', finished_at = ?
     WHERE id = ?`
  )
    .bind(nowIso(), runId)
    .run();
}

export async function failReportRun(env: Env, runId: string, error: unknown): Promise<void> {
  await env.ADS_AGENT_DB.prepare(
    `UPDATE report_runs
     SET status = 'failed', finished_at = ?, error_message = ?
     WHERE id = ?`
  )
    .bind(nowIso(), error instanceof Error ? error.message : String(error), runId)
    .run();
}

export async function saveMetaMetrics(
  env: Env,
  runId: string,
  reportDate: string,
  insights: MetaInsight[]
): Promise<void> {
  for (const insight of insights) {
    await env.ADS_AGENT_DB.prepare(
      `INSERT INTO meta_daily_metrics (
        id, report_run_id, report_date, level,
        campaign_id, campaign_name, adset_id, adset_name, ad_id, ad_name,
        spend, impressions, clicks, ctr, cpm, cpc, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        runId,
        reportDate,
        insight.level,
        insight.campaign_id ?? null,
        insight.campaign_name ?? null,
        insight.adset_id ?? null,
        insight.adset_name ?? null,
        insight.ad_id ?? null,
        insight.ad_name ?? null,
        insight.spend,
        insight.impressions,
        insight.clicks,
        insight.ctr,
        insight.cpm,
        insight.cpc,
        nowIso()
      )
      .run();
  }
}

export async function saveRuleEvaluations(
  env: Env,
  runId: string,
  reportDate: string,
  rules: RuleEvaluation[]
): Promise<void> {
  for (const rule of rules) {
    const id = crypto.randomUUID();
    await env.ADS_AGENT_DB.prepare(
      `INSERT INTO rule_evaluations (
        id, report_run_id, report_date, entity_level, entity_id,
        recommendation, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        runId,
        reportDate,
        rule.entityLevel,
        rule.entityId,
        rule.recommendation,
        rule.reason,
        nowIso()
      )
      .run();

    await env.ADS_AGENT_DB.prepare(
      `INSERT INTO recommendations (
        id, report_run_id, report_date, entity_level, entity_id,
        recommendation, reason, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'report_only', ?)`
    )
      .bind(
        crypto.randomUUID(),
        runId,
        reportDate,
        rule.entityLevel,
        rule.entityId,
        rule.recommendation,
        rule.reason,
        nowIso()
      )
      .run();
  }
}

export async function saveDailyReport(env: Env, report: DailyReport): Promise<void> {
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO daily_reports (
      id, report_run_id, report_date, json_payload, markdown, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      report.id,
      report.runId,
      report.date,
      JSON.stringify(report),
      report.markdown,
      nowIso()
    )
    .run();
}

export async function getLatestReport(env: Env): Promise<StoredReport | null> {
  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT id, report_run_id, report_date, json_payload, markdown, created_at
     FROM daily_reports
     ORDER BY created_at DESC
     LIMIT 1`
  ).first<StoredReportRow>();

  return row ? normalizeStoredReport(row) : null;
}

export async function getReportByDate(env: Env, date: string): Promise<StoredReport | null> {
  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT id, report_run_id, report_date, json_payload, markdown, created_at
     FROM daily_reports
     WHERE report_date = ?
     ORDER BY created_at DESC
     LIMIT 1`
  )
    .bind(date)
    .first<StoredReportRow>();

  return row ? normalizeStoredReport(row) : null;
}

export async function logAgentEvent(
  env: Env,
  level: "info" | "warn" | "error",
  message: string,
  context?: unknown,
  runId?: string
): Promise<void> {
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO agent_logs (id, report_run_id, level, message, context_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      runId ?? null,
      level,
      message,
      context ? JSON.stringify(context) : null,
      nowIso()
    )
    .run();
}

interface StoredReportRow {
  id: string;
  report_run_id: string;
  report_date: string;
  json_payload: string;
  markdown: string;
  created_at: string;
}

export interface StoredReport {
  id: string;
  runId: string;
  date: string;
  payload: DailyReport;
  markdown: string;
  createdAt: string;
}

function normalizeStoredReport(row: StoredReportRow): StoredReport {
  return {
    id: row.id,
    runId: row.report_run_id,
    date: row.report_date,
    payload: JSON.parse(row.json_payload) as DailyReport,
    markdown: row.markdown,
    createdAt: row.created_at
  };
}

export function trimReportMetrics(metrics: EntityMetrics[], limit = 50): EntityMetrics[] {
  return [...metrics].sort((a, b) => b.spend - a.spend).slice(0, limit);
}
