import type {
  DailyReport,
  CreativeLaunchAction,
  CreativeLaunchActionInput,
  CreativeLaunchDetails,
  CreativeLaunchPreview,
  CreativeLaunchRequest,
  CreativeLaunchStatus,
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

export async function createReportRun(
  env: Env,
  reportDate: string,
  accountId: string
): Promise<string> {
  const id = crypto.randomUUID();
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO report_runs (id, report_date, account_id, status, started_at)
     VALUES (?, ?, ?, 'running', ?)`
  )
    .bind(id, reportDate, accountId, nowIso())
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
        id, report_run_id, report_date, account_id, level,
        campaign_id, campaign_name, adset_id, adset_name, ad_id, ad_name,
        spend, impressions, clicks, ctr, cpm, cpc, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        runId,
        reportDate,
        insight.account_id,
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
      id, report_run_id, report_date, account_id, json_payload, markdown, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      report.id,
      report.runId,
      report.date,
      report.accountId ?? null,
      JSON.stringify(report),
      report.markdown,
      nowIso()
    )
    .run();
}

export async function getLatestReport(
  env: Env,
  accountId: string,
  defaultAccountId: string
): Promise<StoredReport | null> {
  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT id, report_run_id, report_date, json_payload, markdown, created_at
     FROM daily_reports
     WHERE COALESCE(account_id, ?) = ?
     ORDER BY created_at DESC
     LIMIT 1`
  )
    .bind(defaultAccountId, accountId)
    .first<StoredReportRow>();

  return row ? normalizeStoredReport(row) : null;
}

export async function getReportByDate(
  env: Env,
  date: string,
  accountId: string,
  defaultAccountId: string
): Promise<StoredReport | null> {
  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT id, report_run_id, report_date, json_payload, markdown, created_at
     FROM daily_reports
     WHERE report_date = ?
       AND COALESCE(account_id, ?) = ?
     ORDER BY created_at DESC
     LIMIT 1`
  )
    .bind(date, defaultAccountId, accountId)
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
    account: "main" | "test";
    accountId: string;
    defaultAccountId: string;
  }
): Promise<MetaTopReport> {
  const rows = await env.ADS_AGENT_DB.prepare(
    `WITH run_accounts AS (
       SELECT
         r.id,
         r.report_date,
         COALESCE(m.account_id, ?) AS account_id,
         ROW_NUMBER() OVER (
           PARTITION BY r.report_date, COALESCE(m.account_id, ?)
           ORDER BY COALESCE(r.finished_at, r.started_at) DESC, r.started_at DESC
         ) AS rn
       FROM report_runs r
       INNER JOIN meta_daily_metrics m
         ON m.report_run_id = r.id
        AND m.report_date = r.report_date
       WHERE r.status = 'finished'
         AND r.report_date >= date('now', ?)
         AND COALESCE(m.account_id, ?) = ?
     ),
     latest_runs AS (
       SELECT id, report_date, account_id
       FROM run_accounts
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
        AND lr.account_id = COALESCE(m.account_id, ?)
       WHERE m.level = ?
         AND COALESCE(m.account_id, ?) = ?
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
    .bind(
      options.defaultAccountId,
      options.defaultAccountId,
      `-${Math.max(options.days - 1, 0)} days`,
      options.defaultAccountId,
      options.accountId,
      options.defaultAccountId,
      options.level,
      options.defaultAccountId,
      options.accountId
    )
    .all<MetaTopRow>();

  const normalizedRows = (rows.results ?? [])
    .map((row) => normalizeMetaTopRow(row, options.level))
    .sort((a, b) => compareMetaTopRows(a, b, options.sort))
    .slice(0, options.limit);

  return {
    ok: true,
    days: options.days,
    account: options.account,
    accountId: options.accountId,
    level: options.level,
    sort: options.sort,
    limit: options.limit,
    generatedAt: nowIso(),
    note: "Meta-side performance only. No purchase attribution.",
    rows: normalizedRows
  };
}

export async function createCreativeLaunch(
  env: Env,
  plan: CreativeLaunchRequest,
  preview: CreativeLaunchPreview,
  account: { key: string; accountId: string }
): Promise<string> {
  const id = crypto.randomUUID();
  const createdAt = nowIso();
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO creative_launches (
      id, created_at, updated_at, status, account_key, account_id, campaign_name, destination_url,
      daily_budget_usd, bid_caps_json, creatives_json, primary_text, headline, cta,
      preview_json
    ) VALUES (?, ?, ?, 'PREVIEWED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      createdAt,
      createdAt,
      account.key,
      account.accountId,
      plan.campaignName,
      plan.destinationUrl,
      plan.dailyBudgetUsd,
      JSON.stringify(plan.bidCapsUsd),
      JSON.stringify(plan.creatives),
      plan.primaryText,
      plan.headline,
      plan.cta,
      JSON.stringify(preview)
    )
    .run();
  return id;
}

export async function getCreativeLaunchDetails(
  env: Env,
  launchId: string
): Promise<CreativeLaunchDetails | null> {
  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT
       id, created_at, updated_at, status, account_key, account_id, campaign_name, destination_url,
       daily_budget_usd, bid_caps_json, creatives_json, primary_text, headline, cta,
       preview_json, meta_campaign_id, error_message
     FROM creative_launches
     WHERE id = ?`
  )
    .bind(launchId)
    .first<CreativeLaunchRow>();

  if (!row) {
    return null;
  }

  const actions = await env.ADS_AGENT_DB.prepare(
    `SELECT
       id, launch_id, created_at, action_type, entity_type, entity_name,
       meta_entity_id, status, request_json, response_json, error_message
     FROM creative_launch_actions
     WHERE launch_id = ?
     ORDER BY created_at ASC`
  )
    .bind(launchId)
    .all<CreativeLaunchActionRow>();

  return {
    ...normalizeCreativeLaunch(row),
    actions: (actions.results ?? []).map(normalizeCreativeLaunchAction)
  };
}

export async function addCreativeLaunchAction(
  env: Env,
  launchId: string,
  action: CreativeLaunchActionInput
): Promise<string> {
  const id = crypto.randomUUID();
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO creative_launch_actions (
      id, launch_id, created_at, action_type, entity_type, entity_name,
      meta_entity_id, status, request_json, response_json, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      launchId,
      nowIso(),
      action.actionType,
      action.entityType,
      action.entityName,
      action.metaEntityId ?? null,
      action.status,
      action.request ? JSON.stringify(redactLaunchLogPayload(action.request)) : null,
      action.response ? JSON.stringify(redactLaunchLogPayload(action.response)) : null,
      action.errorMessage ?? null
    )
    .run();
  return id;
}

export async function updateCreativeLaunchStatus(
  env: Env,
  launchId: string,
  input: {
    status: CreativeLaunchStatus;
    metaCampaignId?: string | null;
    errorMessage?: string | null;
  }
): Promise<void> {
  await env.ADS_AGENT_DB.prepare(
    `UPDATE creative_launches
     SET status = ?,
         updated_at = ?,
         meta_campaign_id = COALESCE(?, meta_campaign_id),
         error_message = ?
     WHERE id = ?`
  )
    .bind(
      input.status,
      nowIso(),
      input.metaCampaignId ?? null,
      input.errorMessage ?? null,
      launchId
    )
    .run();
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

interface CreativeLaunchRow {
  id: string;
  created_at: string;
  updated_at: string;
  status: CreativeLaunchStatus;
  account_key: string | null;
  account_id: string | null;
  campaign_name: string;
  destination_url: string;
  daily_budget_usd: number;
  bid_caps_json: string;
  creatives_json: string;
  primary_text: string;
  headline: string;
  cta: string;
  preview_json: string;
  meta_campaign_id: string | null;
  error_message: string | null;
}

interface CreativeLaunchActionRow {
  id: string;
  launch_id: string;
  created_at: string;
  action_type: string;
  entity_type: string;
  entity_name: string;
  meta_entity_id: string | null;
  status: CreativeLaunchAction["status"];
  request_json: string | null;
  response_json: string | null;
  error_message: string | null;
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

function normalizeCreativeLaunch(row: CreativeLaunchRow): Omit<CreativeLaunchDetails, "actions"> {
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status,
    account: row.account_key ?? "test",
    accountId: row.account_id ?? "",
    campaignName: row.campaign_name,
    destinationUrl: row.destination_url,
    dailyBudgetUsd: toNumber(row.daily_budget_usd),
    bidCapsUsd: JSON.parse(row.bid_caps_json) as number[],
    creatives: JSON.parse(row.creatives_json) as CreativeLaunchRequest["creatives"],
    primaryText: row.primary_text,
    headline: row.headline,
    cta: row.cta,
    preview: JSON.parse(row.preview_json) as CreativeLaunchPreview,
    metaCampaignId: row.meta_campaign_id,
    errorMessage: row.error_message
  };
}

function normalizeCreativeLaunchAction(row: CreativeLaunchActionRow): CreativeLaunchAction {
  return {
    id: row.id,
    launchId: row.launch_id,
    createdAt: row.created_at,
    actionType: row.action_type,
    entityType: row.entity_type,
    entityName: row.entity_name,
    metaEntityId: row.meta_entity_id,
    status: row.status,
    request: row.request_json ? JSON.parse(row.request_json) : undefined,
    response: row.response_json ? JSON.parse(row.response_json) : undefined,
    errorMessage: row.error_message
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

function redactLaunchLogPayload(value: unknown): unknown {
  if (!value || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(redactLaunchLogPayload);
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (/token|access_token|authorization/i.test(key)) {
      result[key] = "[redacted]";
    } else {
      result[key] = redactLaunchLogPayload(entry);
    }
  }
  return result;
}
