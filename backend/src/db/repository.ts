import type {
  DailyReport,
  EntityLevel,
  EntityMetrics,
  Env,
  MetaInsight,
  MetaTopEntity,
  MetaTopReport,
  MetaTopSort,
  RuleEvaluation
} from "../types";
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

export async function getMetaTopReport(
  env: Env,
  options: {
    days: number;
    level: EntityLevel;
    sort: MetaTopSort;
    limit: number;
  }
): Promise<MetaTopReport> {
  const rows = await env.ADS_AGENT_DB.prepare(
    `WITH ranked_runs AS (
       SELECT
         id,
         report_date,
         ROW_NUMBER() OVER (
           PARTITION BY report_date
           ORDER BY COALESCE(finished_at, started_at) DESC, started_at DESC
         ) AS rn
       FROM report_runs
       WHERE status = 'finished'
         AND report_date >= date('now', ?)
     ),
     latest_runs AS (
       SELECT id, report_date
       FROM ranked_runs
       WHERE rn = 1
     ),
     aggregated AS (
       SELECT
         m.level,
         m.campaign_id,
         m.campaign_name,
         m.adset_id,
         m.adset_name,
         m.ad_id,
         m.ad_name,
         SUM(m.spend) AS spend,
         SUM(m.impressions) AS impressions,
         SUM(m.clicks) AS clicks,
         COUNT(DISTINCT m.report_date) AS active_days
       FROM meta_daily_metrics m
       INNER JOIN latest_runs lr
         ON lr.id = m.report_run_id
        AND lr.report_date = m.report_date
       WHERE m.level = ?
       GROUP BY
         m.level,
         m.campaign_id,
         m.campaign_name,
         m.adset_id,
         m.adset_name,
         m.ad_id,
         m.ad_name
     )
     SELECT
       level,
       campaign_id,
       campaign_name,
       adset_id,
       adset_name,
       ad_id,
       ad_name,
       spend,
       impressions,
       clicks,
       active_days
     FROM aggregated`
  )
    .bind(`-${Math.max(options.days - 1, 0)} days`, options.level)
    .all<MetaTopRow>();

  const normalizedRows = (rows.results ?? [])
    .map((row) => normalizeMetaTopRow(row, options.level))
    .sort((a, b) => compareMetaTopRows(a, b, options.sort))
    .slice(0, options.limit);

  return {
    ok: true,
    days: options.days,
    level: options.level,
    sort: options.sort,
    limit: options.limit,
    generatedAt: nowIso(),
    note: "Meta-side performance only. No purchase attribution.",
    rows: normalizedRows
  };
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

interface MetaTopRow {
  level: EntityLevel;
  campaign_id: string | null;
  campaign_name: string | null;
  adset_id: string | null;
  adset_name: string | null;
  ad_id: string | null;
  ad_name: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  active_days: number;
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

function normalizeMetaTopRow(row: MetaTopRow, level: EntityLevel): MetaTopEntity {
  const spend = toNumber(row.spend);
  const impressions = toInteger(row.impressions);
  const clicks = toInteger(row.clicks);
  const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
  const cpm = impressions > 0 ? (spend / impressions) * 1000 : 0;
  const cpc = clicks > 0 ? spend / clicks : null;

  return {
    level,
    entityId: getMetaEntityId(row, level),
    entityName: getMetaEntityName(row, level),
    campaignId: row.campaign_id,
    campaignName: row.campaign_name,
    adsetId: row.adset_id,
    adsetName: row.adset_name,
    adId: row.ad_id,
    adName: row.ad_name,
    spend,
    impressions,
    clicks,
    ctr,
    cpm,
    cpc,
    activeDays: toInteger(row.active_days)
  };
}

function compareMetaTopRows(a: MetaTopEntity, b: MetaTopEntity, sort: MetaTopSort): number {
  if (sort === "top_ctr") {
    return b.ctr - a.ctr || b.clicks - a.clicks || b.spend - a.spend;
  }

  if (sort === "lowest_cpc") {
    if (a.cpc === null && b.cpc === null) {
      return b.clicks - a.clicks;
    }
    if (a.cpc === null) {
      return 1;
    }
    if (b.cpc === null) {
      return -1;
    }
    return a.cpc - b.cpc || b.clicks - a.clicks;
  }

  if (sort === "highest_clicks") {
    return b.clicks - a.clicks || b.spend - a.spend;
  }

  return b.spend - a.spend || b.clicks - a.clicks;
}

function getMetaEntityId(row: MetaTopRow, level: EntityLevel): string {
  if (level === "ad") {
    return row.ad_id ?? "unknown";
  }
  if (level === "adset") {
    return row.adset_id ?? "unknown";
  }
  return row.campaign_id ?? "unknown";
}

function getMetaEntityName(row: MetaTopRow, level: EntityLevel): string | null {
  if (level === "ad") {
    return row.ad_name;
  }
  if (level === "adset") {
    return row.adset_name;
  }
  return row.campaign_name;
}

function toNumber(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toInteger(value: unknown): number {
  return Math.trunc(toNumber(value));
}
