import type {
  DailyReport,
  CreativeLaunchAction,
  CreativeLaunchActionInput,
  CreativeLaunchDetails,
  CreativeLaunchPreview,
  CreativeLaunchRequest,
  CreativeLaunchStatus,
  CreativeHypothesisInput,
  CreativeHypothesisMappingRecord,
  CreativeHypothesisRecord,
  CreativeIdeaGroupBy,
  CreativeIdeaReport,
  CreativeIdeaRow,
  CreativeMetaMappingInput,
  CreativeMetaMappingRecord,
  CreativePerformanceRow,
  CreativeRegistryInput,
  CreativeRegistryRecord,
  CreativeStatus,
  CreativeTopReport,
  CreativeTopSort,
  BrainInsightsReport,
  EntityLevel,
  EntityMetrics,
  Env,
  HypothesisDecision,
  HypothesisMatrixReport,
  HypothesisMatrixRow,
  HypothesisStatus,
  HypothesisTestGoal,
  MetaInsight,
  MetaTopEntity,
  MetaTopReport,
  MetaTopSort,
  RuleEvaluation
} from "../types";
import { calculateDecisionScore } from "../brain/decisionScore";
import {
  buildAudienceHypotheses,
  buildCreativePromptRules,
  buildNextCreativeIdeas
} from "../brain/promptRules";
import { nowIso } from "../utils/date";

let creativeRegistrySchemaReady = false;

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
        spend, impressions, clicks, ctr, cpm, cpc,
        actions_json, cost_per_action_type_json, action_values_json, purchase_roas_json,
        meta_purchases, meta_purchase_value, meta_cpa, meta_roas,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        insight.actions ? JSON.stringify(insight.actions) : null,
        insight.cost_per_action_type ? JSON.stringify(insight.cost_per_action_type) : null,
        insight.action_values ? JSON.stringify(insight.action_values) : null,
        insight.purchase_roas ? JSON.stringify(insight.purchase_roas) : null,
        insight.meta_purchases,
        insight.meta_purchase_value,
        insight.meta_cpa,
        insight.meta_roas,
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
         SUM(COALESCE(m.meta_purchases, 0)) AS meta_purchases,
         SUM(COALESCE(m.meta_purchase_value, 0)) AS meta_purchase_value,
         SUM(CASE WHEN m.meta_purchases IS NULL THEN 0 ELSE 1 END) AS meta_purchase_rows,
         SUM(CASE WHEN m.meta_purchase_value IS NULL THEN 0 ELSE 1 END) AS meta_purchase_value_rows,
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
       meta_purchases,
       meta_purchase_value,
       meta_purchase_rows,
       meta_purchase_value_rows,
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
    note: creativeIntelligenceNote,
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

export async function upsertCreativeRegistry(
  env: Env,
  input: CreativeRegistryInput
): Promise<CreativeRegistryRecord> {
  await ensureCreativeRegistryColumns(env);
  const now = nowIso();
  const status = input.status ?? "READY";
  const intakeType = input.intakeType ?? "spec_missing";
  const metadataSource = input.metadataSource ?? "local_stt_inference";
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO creative_registry (
       creative_id, created_at, updated_at, intake_type, metadata_source, confidence_score, needs_review, title, hook, pain, angle, format,
       offer, cta, language, notes, status, source_file, meta_video_id,
       text_pain, text_hook, visual_pain, visual_hook, visual_concept,
       visual_priority, conflict, final_pain, final_hook, image_path, thumbnail_path
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(creative_id) DO UPDATE SET
       updated_at = excluded.updated_at,
       intake_type = COALESCE(excluded.intake_type, intake_type),
       metadata_source = COALESCE(excluded.metadata_source, metadata_source),
       confidence_score = COALESCE(excluded.confidence_score, confidence_score),
       needs_review = COALESCE(excluded.needs_review, needs_review),
       title = excluded.title,
       hook = excluded.hook,
       pain = excluded.pain,
       angle = excluded.angle,
       format = excluded.format,
       offer = excluded.offer,
       cta = excluded.cta,
       language = excluded.language,
       notes = excluded.notes,
       status = excluded.status,
       source_file = excluded.source_file,
       meta_video_id = excluded.meta_video_id,
       text_pain = COALESCE(excluded.text_pain, text_pain),
       text_hook = COALESCE(excluded.text_hook, text_hook),
       visual_pain = COALESCE(excluded.visual_pain, visual_pain),
       visual_hook = COALESCE(excluded.visual_hook, visual_hook),
       visual_concept = COALESCE(excluded.visual_concept, visual_concept),
       visual_priority = COALESCE(excluded.visual_priority, visual_priority),
       conflict = COALESCE(excluded.conflict, conflict),
       final_pain = COALESCE(excluded.final_pain, final_pain),
       final_hook = COALESCE(excluded.final_hook, final_hook),
       image_path = COALESCE(excluded.image_path, image_path),
       thumbnail_path = COALESCE(excluded.thumbnail_path, thumbnail_path)`
  )
    .bind(
      input.creativeId,
      now,
      now,
      intakeType,
      metadataSource,
      input.confidenceScore ?? null,
      input.needsReview === undefined ? 0 : input.needsReview ? 1 : 0,
      input.title ?? null,
      input.hook ?? null,
      input.pain ?? null,
      input.angle ?? null,
      input.format ?? null,
      input.offer ?? null,
      input.cta ?? null,
      input.language ?? null,
      input.notes ?? null,
      status,
      input.sourceFile ?? null,
      input.metaVideoId ?? null,
      input.textPain ?? null,
      input.textHook ?? null,
      input.visualPain ?? null,
      input.visualHook ?? null,
      input.visualConcept ?? null,
      input.visualPriority === undefined ? null : input.visualPriority ? 1 : 0,
      input.conflict === undefined ? null : input.conflict ? 1 : 0,
      input.finalPain ?? null,
      input.finalHook ?? null,
      input.imagePath ?? null,
      input.thumbnailPath ?? null
    )
    .run();

  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT creative_id, created_at, updated_at, intake_type, metadata_source, confidence_score, needs_review, title, hook, pain, angle, format,
            offer, cta, language, notes, status, source_file, meta_video_id,
            text_pain, text_hook, visual_pain, visual_hook, visual_concept,
            visual_priority, conflict, final_pain, final_hook, image_path, thumbnail_path
     FROM creative_registry
     WHERE creative_id = ?`
  )
    .bind(input.creativeId)
    .first<CreativeRegistryRow>();

  if (!row) {
    throw new Error("Creative registry write failed.");
  }
  return normalizeCreativeRegistry(row);
}

export async function getCreativeRegistry(
  env: Env,
  creativeId: string
): Promise<CreativeRegistryRecord | null> {
  await ensureCreativeRegistryColumns(env);
  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT creative_id, created_at, updated_at, intake_type, metadata_source, confidence_score, needs_review, title, hook, pain, angle, format,
            offer, cta, language, notes, status, source_file, meta_video_id,
            text_pain, text_hook, visual_pain, visual_hook, visual_concept,
            visual_priority, conflict, final_pain, final_hook, image_path, thumbnail_path
     FROM creative_registry
     WHERE creative_id = ?`
  )
    .bind(creativeId)
    .first<CreativeRegistryRow>();

  return row ? normalizeCreativeRegistry(row) : null;
}

async function ensureCreativeRegistryColumns(env: Env): Promise<void> {
  if (creativeRegistrySchemaReady) {
    return;
  }

  const info = await env.ADS_AGENT_DB.prepare("PRAGMA table_info(creative_registry)").all<{
    name: string;
  }>();
  const existing = new Set((info.results ?? []).map((row) => row.name));

  const statements = [
    ["intake_type", "ALTER TABLE creative_registry ADD COLUMN intake_type TEXT DEFAULT 'spec_missing'"],
    ["metadata_source", "ALTER TABLE creative_registry ADD COLUMN metadata_source TEXT DEFAULT 'local_stt_inference'"],
    ["confidence_score", "ALTER TABLE creative_registry ADD COLUMN confidence_score REAL"],
    ["needs_review", "ALTER TABLE creative_registry ADD COLUMN needs_review INTEGER DEFAULT 0"],
    ["text_pain", "ALTER TABLE creative_registry ADD COLUMN text_pain TEXT"],
    ["text_hook", "ALTER TABLE creative_registry ADD COLUMN text_hook TEXT"],
    ["visual_pain", "ALTER TABLE creative_registry ADD COLUMN visual_pain TEXT"],
    ["visual_hook", "ALTER TABLE creative_registry ADD COLUMN visual_hook TEXT"],
    ["visual_concept", "ALTER TABLE creative_registry ADD COLUMN visual_concept TEXT"],
    ["visual_priority", "ALTER TABLE creative_registry ADD COLUMN visual_priority INTEGER DEFAULT 0"],
    ["conflict", "ALTER TABLE creative_registry ADD COLUMN conflict INTEGER DEFAULT 0"],
    ["final_pain", "ALTER TABLE creative_registry ADD COLUMN final_pain TEXT"],
    ["final_hook", "ALTER TABLE creative_registry ADD COLUMN final_hook TEXT"],
    ["image_path", "ALTER TABLE creative_registry ADD COLUMN image_path TEXT"],
    ["thumbnail_path", "ALTER TABLE creative_registry ADD COLUMN thumbnail_path TEXT"]
  ] as const;

  for (const [column, sql] of statements) {
    if (!existing.has(column)) {
      await env.ADS_AGENT_DB.prepare(sql).run();
    }
  }

  creativeRegistrySchemaReady = true;
}

export async function createCreativeMetaMapping(
  env: Env,
  input: CreativeMetaMappingInput
): Promise<CreativeMetaMappingRecord> {
  const id = crypto.randomUUID();
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO creative_meta_mapping (
       id, creative_id, campaign_id, adset_id, ad_id, meta_video_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.creativeId,
      input.campaignId ?? null,
      input.adsetId ?? null,
      input.adId ?? null,
      input.metaVideoId ?? null,
      nowIso()
    )
    .run();

  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT id, creative_id, campaign_id, adset_id, ad_id, meta_video_id, created_at
     FROM creative_meta_mapping
     WHERE id = ?`
  )
    .bind(id)
    .first<CreativeMetaMappingRow>();

  if (!row) {
    throw new Error("Creative mapping write failed.");
  }
  return normalizeCreativeMetaMapping(row);
}

export async function createCreativeHypothesis(
  env: Env,
  input: CreativeHypothesisInput
): Promise<CreativeHypothesisRecord> {
  const id = crypto.randomUUID();
  const now = nowIso();
  const hypothesisNumber = input.hypothesisNumber ?? await nextHypothesisNumber(env);
  const status = input.status ?? "READY";
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO creative_hypotheses (
       id, hypothesis_number, pain, angle, hook, proof, format, visual,
       offer, cta, test_goal, parent_hypothesis_id, status, notes, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      hypothesisNumber,
      input.pain ?? null,
      input.angle ?? null,
      input.hook ?? null,
      input.proof ?? null,
      input.format ?? null,
      input.visual ?? null,
      input.offer ?? null,
      input.cta ?? null,
      input.testGoal,
      input.parentHypothesisId ?? null,
      status,
      input.notes ?? null,
      now,
      now
    )
    .run();

  const row = await getCreativeHypothesisRow(env, id);
  if (!row) {
    throw new Error("Creative hypothesis write failed.");
  }
  return normalizeCreativeHypothesis(row);
}

export async function listCreativeHypotheses(
  env: Env,
  options: { limit: number }
): Promise<CreativeHypothesisRecord[]> {
  const rows = await env.ADS_AGENT_DB.prepare(
    `SELECT id, hypothesis_number, pain, angle, hook, proof, format, visual,
            offer, cta, test_goal, parent_hypothesis_id, status, notes, created_at, updated_at
     FROM creative_hypotheses
     ORDER BY created_at DESC
     LIMIT ?`
  )
    .bind(options.limit)
    .all<CreativeHypothesisRow>();

  return (rows.results ?? []).map(normalizeCreativeHypothesis);
}

export async function getCreativeHypothesis(
  env: Env,
  hypothesisId: string
): Promise<(CreativeHypothesisRecord & { linkedCreatives: CreativeRegistryRecord[] }) | null> {
  const row = await getCreativeHypothesisRow(env, hypothesisId);
  if (!row) {
    return null;
  }
  const linked = await env.ADS_AGENT_DB.prepare(
    `SELECT cr.creative_id, cr.created_at, cr.updated_at, cr.title, cr.hook, cr.pain, cr.angle,
            cr.format, cr.offer, cr.cta, cr.language, cr.notes, cr.status, cr.source_file, cr.meta_video_id,
            cr.text_pain, cr.text_hook, cr.visual_pain, cr.visual_hook, cr.visual_concept,
            cr.visual_priority, cr.conflict, cr.final_pain, cr.final_hook, cr.image_path, cr.thumbnail_path
     FROM creative_hypothesis_mapping chm
     INNER JOIN creative_registry cr
       ON cr.creative_id = chm.creative_id
     WHERE chm.hypothesis_id = ?
     ORDER BY chm.created_at ASC`
  )
    .bind(hypothesisId)
    .all<CreativeRegistryRow>();

  return {
    ...normalizeCreativeHypothesis(row),
    linkedCreatives: (linked.results ?? []).map(normalizeCreativeRegistry)
  };
}

export async function linkCreativeToHypothesis(
  env: Env,
  hypothesisId: string,
  creativeId: string
): Promise<CreativeHypothesisMappingRecord> {
  const hypothesis = await getCreativeHypothesisRow(env, hypothesisId);
  if (!hypothesis) {
    throw new Error("Hypothesis not found.");
  }
  const creative = await getCreativeRegistry(env, creativeId);
  if (!creative) {
    throw new Error("Creative not found.");
  }

  const existing = await env.ADS_AGENT_DB.prepare(
    `SELECT id, hypothesis_id, creative_id, created_at
     FROM creative_hypothesis_mapping
     WHERE hypothesis_id = ? AND creative_id = ?`
  )
    .bind(hypothesisId, creativeId)
    .first<CreativeHypothesisMappingRow>();

  if (existing) {
    return normalizeCreativeHypothesisMapping(existing);
  }

  const id = crypto.randomUUID();
  await env.ADS_AGENT_DB.prepare(
    `INSERT INTO creative_hypothesis_mapping (id, hypothesis_id, creative_id, created_at)
     VALUES (?, ?, ?, ?)`
  )
    .bind(id, hypothesisId, creativeId, nowIso())
    .run();

  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT id, hypothesis_id, creative_id, created_at
     FROM creative_hypothesis_mapping
     WHERE id = ?`
  )
    .bind(id)
    .first<CreativeHypothesisMappingRow>();

  if (!row) {
    throw new Error("Creative hypothesis mapping write failed.");
  }
  return normalizeCreativeHypothesisMapping(row);
}

export async function getHypothesisMatrixReport(
  env: Env,
  options: { days: number; limit: number }
): Promise<HypothesisMatrixReport> {
  const rows = await getHypothesisMatrixRows(env, options.days);
  return {
    ok: true,
    days: options.days,
    limit: options.limit,
    generatedAt: nowIso(),
    note: creativeIntelligenceNote,
    rows: rows
      .sort(compareHypothesisMatrixRows)
      .slice(0, options.limit)
  };
}

export async function getCreativeTopReport(
  env: Env,
  options: { days: number; sort: CreativeTopSort; limit: number }
): Promise<CreativeTopReport> {
  const rows = await getCreativePerformanceRows(env, options.days);
  return {
    ok: true,
    days: options.days,
    sort: options.sort,
    limit: options.limit,
    generatedAt: nowIso(),
    note: creativeIntelligenceNote,
    rows: rows.sort((a, b) => compareCreativeRows(a, b, options.sort)).slice(0, options.limit)
  };
}

export async function getCreativeIdeaReport(
  env: Env,
  options: { days: number; groupBy: CreativeIdeaGroupBy; limit: number }
): Promise<CreativeIdeaReport> {
  const rows = aggregateIdeaRows(await getCreativePerformanceRows(env, options.days), options.groupBy)
    .sort(compareIdeaRows)
    .slice(0, options.limit);
  const seed = rows[0];
  return {
    ok: true,
    days: options.days,
    groupBy: options.groupBy,
    limit: options.limit,
    generatedAt: nowIso(),
    note: creativeIntelligenceNote,
    rows,
    copywriterPrompts: buildCreativePromptRules({
      pain: seed?.groupBy === "pain" ? seed.value : null,
      hook: seed?.groupBy === "hook" ? seed.value : null,
      format: seed?.groupBy === "format" ? seed.value : null
    }),
    audienceHypotheses: buildAudienceHypotheses({
      pain: seed?.groupBy === "pain" ? seed.value : null,
      hook: seed?.groupBy === "hook" ? seed.value : null,
      format: seed?.groupBy === "format" ? seed.value : null
    }),
    nextCreativeIdeas: buildNextCreativeIdeas({
      topPains: options.groupBy === "pain" ? rows : [],
      topHooks: options.groupBy === "hook" ? rows : [],
      topFormats: options.groupBy === "format" ? rows : []
    })
  };
}

export async function getBrainInsightsReport(env: Env, days: number): Promise<BrainInsightsReport> {
  const performance = await getCreativePerformanceRows(env, days);
  const topHooks = aggregateIdeaRows(performance, "hook").sort(compareIdeaRows).slice(0, 5);
  const topPains = aggregateIdeaRows(performance, "pain").sort(compareIdeaRows).slice(0, 5);
  const topAngles = aggregateIdeaRows(performance, "angle").sort(compareIdeaRows).slice(0, 5);
  const topFormats = aggregateIdeaRows(performance, "format").sort(compareIdeaRows).slice(0, 5);
  const topOffers = aggregateIdeaRows(performance, "offer").sort(compareIdeaRows).slice(0, 5);
  const weakThemes = [
    ...aggregateIdeaRows(performance, "hook"),
    ...aggregateIdeaRows(performance, "pain"),
    ...aggregateIdeaRows(performance, "format")
  ]
    .filter((row) => row.clicks >= 10 || (row.metaPurchases ?? 0) >= minPurchasesForCpaSignal || row.spend > 0)
    .sort(compareWeakIdeaRows)
    .slice(0, 5);

  const bestPain = topPains[0]?.value ?? null;
  const bestHook = topHooks[0]?.value ?? null;
  const bestFormat = topFormats[0]?.value ?? null;
  const topScaleCandidates = performance
    .filter((row) => row.decisionLabel === "SCALE_CANDIDATE")
    .sort((a, b) => b.healthScore - a.healthScore || a.riskScore - b.riskScore)
    .slice(0, 5);
  const watchList = performance
    .filter((row) => row.decisionLabel === "WATCH" || row.decisionLabel === "TEST_MORE")
    .sort((a, b) => b.spend - a.spend || b.riskScore - a.riskScore)
    .slice(0, 5);
  const cutCandidates = performance
    .filter((row) => row.decisionLabel === "CUT_CANDIDATE")
    .sort((a, b) => b.riskScore - a.riskScore || b.spend - a.spend)
    .slice(0, 5);
  const creativeRisks = performance
    .filter((row) => row.riskLevel === "high" || row.riskScore >= 60)
    .sort((a, b) => b.riskScore - a.riskScore || b.spend - a.spend)
    .slice(0, 5);
  const copywriterPrompts = buildCreativePromptRules({
    pain: bestPain,
    hook: bestHook,
    format: bestFormat
  });
  const audienceHypotheses = buildAudienceHypotheses({
    pain: bestPain,
    hook: bestHook,
    format: bestFormat
  });
  const nextCreativeIdeas = buildNextCreativeIdeas({ topPains, topHooks, topFormats });
  const reasonParts = [
    bestPain ? `Боль "${bestPain}" среди сильных тем по Meta CPA при достаточном объеме покупок, иначе по CTR/CPC.` : null,
    bestHook ? `Хук "${bestHook}" выглядит сильным Meta-side сигналом.` : null,
    bestFormat ? `Формат "${bestFormat}" лидирует по Meta CPA или вторичным CTR/CPC сигналам.` : null
  ].filter(Boolean);

  return {
    ok: true,
    days,
    generatedAt: nowIso(),
    note: creativeIntelligenceNote,
    topHooks,
    topPains,
    topAngles,
    topFormats,
    topOffers,
    weakThemes,
    topScaleCandidates,
    watchList,
    cutCandidates,
    creativeRisks,
    copywriterPrompts,
    audienceHypotheses,
    nextCreativeIdeas,
    recommendations: [
      {
        type: "creative_brief",
        pain: bestPain,
        hook: bestHook,
        format: bestFormat,
        reason: reasonParts.length > 0
          ? `Создать 5 новых видео вокруг этой комбинации. ${reasonParts.join(" ")}`
          : "Пока недостаточно mapped creative performance data. Зарегистрируй и замапь больше креативов перед выводами."
      }
    ]
  };
}

export function renderBrainInsightsText(report: BrainInsightsReport): string {
  const lines = [
    "Еженедельный Creative Intelligence",
    `Период, дней: ${report.days}`,
    report.note,
    "",
    "Лучшие хуки:",
    ...renderIdeaList(report.topHooks),
    "",
    "Лучшие боли:",
    ...renderIdeaList(report.topPains),
    "",
    "Лучшие форматы:",
    ...renderIdeaList(report.topFormats),
    "",
    "Слабые темы:",
    ...renderIdeaList(report.weakThemes),
    "",
    "Кандидаты на масштабирование:",
    ...renderCreativeDecisionList(report.topScaleCandidates),
    "",
    "Список наблюдения:",
    ...renderCreativeDecisionList(report.watchList),
    "",
    "Кандидаты на урезание:",
    ...renderCreativeDecisionList(report.cutCandidates),
    "",
    "Риски креативов:",
    ...renderCreativeDecisionList(report.creativeRisks),
    "",
    "Промпты копирайтера:",
    ...report.copywriterPrompts
      .slice(0, 3)
      .map((prompt) => `- ${prompt.promptType}: ${prompt.title}. ${prompt.prompt}`),
    "",
    "Гипотезы аудиторий:",
    ...report.audienceHypotheses
      .slice(0, 3)
      .map((hypothesis) => `- ${hypothesis.name}: ${hypothesis.rationale} ${hypothesis.targetingPrompt}`),
    "",
    "Следующие креативные идеи:",
    ...report.nextCreativeIdeas.map((idea) => `- ${idea.promptType}: ${idea.brief}`),
    "",
    "Рекомендации:",
    ...report.recommendations.map((recommendation) => `- ${recommendation.reason}`)
  ];
  return `${lines.join("\n")}\n`;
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
  meta_purchases: number | null;
  meta_purchase_value: number | null;
  meta_purchase_rows: number;
  meta_purchase_value_rows: number;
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

interface CreativeRegistryRow {
  creative_id: string;
  created_at: string;
  updated_at: string;
  intake_type: "spec_provided" | "spec_missing" | null;
  metadata_source: "creative_json" | "manual_override" | "local_stt_inference" | "filename_fallback" | null;
  confidence_score: number | null;
  needs_review: number | null;
  title: string | null;
  hook: string | null;
  pain: string | null;
  angle: string | null;
  format: string | null;
  offer: string | null;
  cta: string | null;
  language: string | null;
  notes: string | null;
  status: CreativeStatus;
  source_file: string | null;
  meta_video_id: string | null;
  text_pain: string | null;
  text_hook: string | null;
  visual_pain: string | null;
  visual_hook: string | null;
  visual_concept: string | null;
  visual_priority: number | null;
  conflict: number | null;
  final_pain: string | null;
  final_hook: string | null;
  image_path: string | null;
  thumbnail_path: string | null;
}

interface CreativeMetaMappingRow {
  id: string;
  creative_id: string;
  campaign_id: string | null;
  adset_id: string | null;
  ad_id: string | null;
  meta_video_id: string | null;
  created_at: string;
}

interface CreativeHypothesisRow {
  id: string;
  hypothesis_number: string;
  pain: string | null;
  angle: string | null;
  hook: string | null;
  proof: string | null;
  format: string | null;
  visual: string | null;
  offer: string | null;
  cta: string | null;
  test_goal: HypothesisTestGoal;
  parent_hypothesis_id: string | null;
  status: HypothesisStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface CreativeHypothesisMappingRow {
  id: string;
  hypothesis_id: string;
  creative_id: string;
  created_at: string;
}

interface CreativePerformanceSqlRow {
  creative_id: string;
  title: string | null;
  hook: string | null;
  pain: string | null;
  angle: string | null;
  format: string | null;
  offer: string | null;
  text_pain: string | null;
  text_hook: string | null;
  visual_pain: string | null;
  visual_hook: string | null;
  visual_concept: string | null;
  visual_priority: number | null;
  conflict: number | null;
  final_pain: string | null;
  final_hook: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  meta_purchases: number | null;
  meta_purchase_value: number | null;
  meta_purchase_rows: number;
  meta_purchase_value_rows: number;
  active_days: number;
}

interface HypothesisMatrixSqlRow {
  hypothesis_id: string;
  hypothesis_number: string;
  pain: string | null;
  angle: string | null;
  hook: string | null;
  proof: string | null;
  format: string | null;
  visual: string | null;
  offer: string | null;
  cta: string | null;
  test_goal: HypothesisTestGoal;
  parent_hypothesis_id: string | null;
  status: HypothesisStatus;
  linked_creatives_count: number;
  creative_ids: string | null;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  meta_purchases: number | null;
  meta_purchase_value: number | null;
  meta_purchase_rows: number | null;
  meta_purchase_value_rows: number | null;
  active_days: number | null;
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

function normalizeCreativeRegistry(row: CreativeRegistryRow): CreativeRegistryRecord {
  return {
    creativeId: row.creative_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    intakeType: row.intake_type ?? "spec_missing",
    metadataSource: row.metadata_source ?? "local_stt_inference",
    confidenceScore: row.confidence_score,
    needsReview: Boolean(row.needs_review),
    title: row.title,
    hook: row.hook,
    pain: row.pain,
    angle: row.angle,
    format: row.format,
    offer: row.offer,
    cta: row.cta,
    language: row.language,
    notes: row.notes,
    status: row.status,
    sourceFile: row.source_file,
    metaVideoId: row.meta_video_id,
    textPain: row.text_pain,
    textHook: row.text_hook,
    visualPain: row.visual_pain,
    visualHook: row.visual_hook,
    visualConcept: row.visual_concept,
    visualPriority: Boolean(row.visual_priority),
    conflict: Boolean(row.conflict),
    finalPain: row.final_pain,
    finalHook: row.final_hook,
    imagePath: row.image_path,
    thumbnailPath: row.thumbnail_path
  };
}

function normalizeCreativeMetaMapping(row: CreativeMetaMappingRow): CreativeMetaMappingRecord {
  return {
    id: row.id,
    creativeId: row.creative_id,
    campaignId: row.campaign_id,
    adsetId: row.adset_id,
    adId: row.ad_id,
    metaVideoId: row.meta_video_id,
    createdAt: row.created_at
  };
}

function normalizeCreativeHypothesis(row: CreativeHypothesisRow): CreativeHypothesisRecord {
  return {
    id: row.id,
    hypothesisNumber: row.hypothesis_number,
    pain: row.pain,
    angle: row.angle,
    hook: row.hook,
    proof: row.proof,
    format: row.format,
    visual: row.visual,
    offer: row.offer,
    cta: row.cta,
    testGoal: row.test_goal,
    parentHypothesisId: row.parent_hypothesis_id,
    status: row.status,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function normalizeCreativeHypothesisMapping(
  row: CreativeHypothesisMappingRow
): CreativeHypothesisMappingRecord {
  return {
    id: row.id,
    hypothesisId: row.hypothesis_id,
    creativeId: row.creative_id,
    createdAt: row.created_at
  };
}

async function getCreativeHypothesisRow(
  env: Env,
  hypothesisId: string
): Promise<CreativeHypothesisRow | null> {
  return env.ADS_AGENT_DB.prepare(
    `SELECT id, hypothesis_number, pain, angle, hook, proof, format, visual,
            offer, cta, test_goal, parent_hypothesis_id, status, notes, created_at, updated_at
     FROM creative_hypotheses
     WHERE id = ? OR hypothesis_number = ?`
  )
    .bind(hypothesisId, hypothesisId)
    .first<CreativeHypothesisRow>();
}

async function nextHypothesisNumber(env: Env): Promise<string> {
  const row = await env.ADS_AGENT_DB.prepare(
    `SELECT hypothesis_number
     FROM creative_hypotheses
     WHERE hypothesis_number LIKE 'H-%'
     ORDER BY hypothesis_number DESC
     LIMIT 1`
  )
    .first<{ hypothesis_number: string }>();
  const next = row?.hypothesis_number
    ? Number(row.hypothesis_number.replace(/^H-/, "")) + 1
    : 1;
  return `H-${String(Number.isFinite(next) ? next : 1).padStart(3, "0")}`;
}

export function trimReportMetrics(metrics: EntityMetrics[], limit = 50): EntityMetrics[] {
  return [...metrics].sort((a, b) => b.spend - a.spend).slice(0, limit);
}

const creativeIntelligenceNote =
  "Только Meta-attributed performance. Не используются внутренние покупки NeiroKid, revenue, LTV, renewals, cancels или cohort attribution." as const;

const minClicksForCreativeSignal = 30;
const minPurchasesForCpaSignal = 1;

async function getHypothesisMatrixRows(env: Env, days: number): Promise<HypothesisMatrixRow[]> {
  const rows = await env.ADS_AGENT_DB.prepare(
    `WITH run_accounts AS (
       SELECT
         r.id,
         r.report_date,
         COALESCE(m.account_id, '') AS account_id,
         ROW_NUMBER() OVER (
           PARTITION BY r.report_date, COALESCE(m.account_id, '')
           ORDER BY COALESCE(r.finished_at, r.started_at) DESC, r.started_at DESC
         ) AS rn
       FROM report_runs r
       INNER JOIN meta_daily_metrics m
         ON m.report_run_id = r.id
        AND m.report_date = r.report_date
       WHERE r.status = 'finished'
         AND r.report_date >= date('now', ?)
     ),
     latest_runs AS (
       SELECT id, report_date, account_id
       FROM run_accounts
       WHERE rn = 1
     ),
     mapped_metrics AS (
       SELECT
         ch.id AS hypothesis_id,
         chm.creative_id,
         m.report_date,
         MAX(m.spend) AS spend,
         MAX(m.impressions) AS impressions,
         MAX(m.clicks) AS clicks,
         MAX(COALESCE(m.meta_purchases, 0)) AS meta_purchases,
         MAX(COALESCE(m.meta_purchase_value, 0)) AS meta_purchase_value,
         MAX(CASE WHEN m.meta_purchases IS NULL THEN 0 ELSE 1 END) AS meta_purchase_rows,
         MAX(CASE WHEN m.meta_purchase_value IS NULL THEN 0 ELSE 1 END) AS meta_purchase_value_rows
       FROM creative_hypotheses ch
       INNER JOIN creative_hypothesis_mapping chm
         ON chm.hypothesis_id = ch.id
       INNER JOIN creative_meta_mapping cmm
         ON cmm.creative_id = chm.creative_id
       INNER JOIN meta_daily_metrics m
         ON (
           (cmm.ad_id IS NOT NULL AND m.ad_id = cmm.ad_id)
           OR (cmm.ad_id IS NULL AND cmm.adset_id IS NOT NULL AND m.adset_id = cmm.adset_id)
           OR (cmm.ad_id IS NULL AND cmm.adset_id IS NULL AND cmm.campaign_id IS NOT NULL AND m.campaign_id = cmm.campaign_id)
         )
       INNER JOIN latest_runs lr
         ON lr.id = m.report_run_id
        AND lr.report_date = m.report_date
        AND lr.account_id = COALESCE(m.account_id, '')
       GROUP BY ch.id, chm.creative_id, m.report_date, m.id
     ),
     aggregated_metrics AS (
       SELECT
         hypothesis_id,
         SUM(spend) AS spend,
         SUM(impressions) AS impressions,
         SUM(clicks) AS clicks,
         SUM(meta_purchases) AS meta_purchases,
         SUM(meta_purchase_value) AS meta_purchase_value,
         SUM(meta_purchase_rows) AS meta_purchase_rows,
         SUM(meta_purchase_value_rows) AS meta_purchase_value_rows,
         COUNT(DISTINCT report_date) AS active_days
       FROM mapped_metrics
       GROUP BY hypothesis_id
     ),
     linked_creatives AS (
       SELECT
         hypothesis_id,
         COUNT(DISTINCT creative_id) AS linked_creatives_count,
         GROUP_CONCAT(DISTINCT creative_id) AS creative_ids
       FROM creative_hypothesis_mapping
       GROUP BY hypothesis_id
     )
     SELECT
       ch.id AS hypothesis_id,
       ch.hypothesis_number,
       ch.pain,
       ch.angle,
       ch.hook,
       ch.proof,
       ch.format,
       ch.visual,
       ch.offer,
       ch.cta,
       ch.test_goal,
       ch.parent_hypothesis_id,
       ch.status,
       COALESCE(lc.linked_creatives_count, 0) AS linked_creatives_count,
       lc.creative_ids,
       am.spend,
       am.impressions,
       am.clicks,
       am.meta_purchases,
       am.meta_purchase_value,
       am.meta_purchase_rows,
       am.meta_purchase_value_rows,
       am.active_days
     FROM creative_hypotheses ch
     LEFT JOIN linked_creatives lc
       ON lc.hypothesis_id = ch.id
     LEFT JOIN aggregated_metrics am
       ON am.hypothesis_id = ch.id`
  )
    .bind(`-${Math.max(days - 1, 0)} days`)
    .all<HypothesisMatrixSqlRow>();

  return (rows.results ?? []).map(normalizeHypothesisMatrixRow);
}

function normalizeHypothesisMatrixRow(row: HypothesisMatrixSqlRow): HypothesisMatrixRow {
  const spend = toNumber(row.spend);
  const impressions = toInteger(row.impressions);
  const clicks = toInteger(row.clicks);
  const metaPurchases = toNumber(row.meta_purchases);
  const rawMetaPurchaseValue = toNumber(row.meta_purchase_value);
  const hasPurchaseRows = toInteger(row.meta_purchase_rows) > 0;
  const hasPurchaseValueRows = toInteger(row.meta_purchase_value_rows) > 0;
  const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
  const cpc = clicks > 0 ? spend / clicks : null;
  const cpm = impressions > 0 ? (spend / impressions) * 1000 : 0;
  const metaPurchasesValue = hasPurchaseRows ? metaPurchases : null;
  const metaPurchaseValue = hasPurchaseValueRows ? rawMetaPurchaseValue : null;
  const metaCpa = metaPurchasesValue !== null && metaPurchasesValue > 0 ? spend / metaPurchasesValue : null;
  const metaRoas = metaPurchaseValue !== null && spend > 0 ? metaPurchaseValue / spend : null;
  const activeDays = toInteger(row.active_days);
  const score = calculateHypothesisConfidence({
    linkedCreatives: toInteger(row.linked_creatives_count),
    spend,
    clicks,
    metaPurchases: metaPurchasesValue,
    activeDays
  });
  const decision = decideHypothesis({
    status: row.status,
    testGoal: row.test_goal,
    spend,
    clicks,
    ctr,
    cpc,
    metaPurchases: metaPurchasesValue,
    metaCpa,
    confidenceScore: score
  });

  return {
    hypothesisId: row.hypothesis_id,
    hypothesisNumber: row.hypothesis_number,
    pain: row.pain,
    angle: row.angle,
    hook: row.hook,
    proof: row.proof,
    format: row.format,
    visual: row.visual,
    offer: row.offer,
    cta: row.cta,
    testGoal: row.test_goal,
    parentHypothesisId: row.parent_hypothesis_id,
    status: row.status,
    linkedCreativesCount: toInteger(row.linked_creatives_count),
    creativeIds: row.creative_ids ? row.creative_ids.split(",").filter(Boolean) : [],
    spend,
    impressions,
    clicks,
    ctr,
    cpc,
    cpm,
    metaPurchases: metaPurchasesValue,
    metaCpa,
    metaPurchaseValue,
    metaRoas,
    activeDays,
    decision,
    confidenceScore: score,
    reasons: explainHypothesisDecision(decision, {
      clicks,
      metaPurchases: metaPurchasesValue,
      metaCpa,
      confidenceScore: score,
      testGoal: row.test_goal
    })
  };
}

async function getCreativePerformanceRows(env: Env, days: number): Promise<CreativePerformanceRow[]> {
  const rows = await env.ADS_AGENT_DB.prepare(
    `WITH run_accounts AS (
       SELECT
         r.id,
         r.report_date,
         COALESCE(m.account_id, '') AS account_id,
         ROW_NUMBER() OVER (
           PARTITION BY r.report_date, COALESCE(m.account_id, '')
           ORDER BY COALESCE(r.finished_at, r.started_at) DESC, r.started_at DESC
         ) AS rn
       FROM report_runs r
       INNER JOIN meta_daily_metrics m
         ON m.report_run_id = r.id
        AND m.report_date = r.report_date
       WHERE r.status = 'finished'
         AND r.report_date >= date('now', ?)
     ),
     latest_runs AS (
       SELECT id, report_date, account_id
       FROM run_accounts
       WHERE rn = 1
     ),
     mapped_metrics AS (
       SELECT
         cr.creative_id,
         cr.title,
         COALESCE(cr.final_hook, cr.hook) AS hook,
         COALESCE(cr.final_pain, cr.pain) AS pain,
         cr.angle,
         cr.format,
         cr.offer,
         cr.text_pain,
         cr.text_hook,
         cr.visual_pain,
         cr.visual_hook,
         cr.visual_concept,
         cr.visual_priority,
         cr.conflict,
         cr.final_pain,
         cr.final_hook,
         m.report_date,
         MAX(m.spend) AS spend,
         MAX(m.impressions) AS impressions,
         MAX(m.clicks) AS clicks,
         MAX(COALESCE(m.meta_purchases, 0)) AS meta_purchases,
         MAX(COALESCE(m.meta_purchase_value, 0)) AS meta_purchase_value,
         MAX(CASE WHEN m.meta_purchases IS NULL THEN 0 ELSE 1 END) AS meta_purchase_rows,
         MAX(CASE WHEN m.meta_purchase_value IS NULL THEN 0 ELSE 1 END) AS meta_purchase_value_rows
       FROM creative_registry cr
       INNER JOIN creative_meta_mapping cmm
         ON cmm.creative_id = cr.creative_id
       INNER JOIN meta_daily_metrics m
         ON (
           (cmm.ad_id IS NOT NULL AND m.ad_id = cmm.ad_id)
           OR (cmm.ad_id IS NULL AND cmm.adset_id IS NOT NULL AND m.adset_id = cmm.adset_id)
           OR (cmm.ad_id IS NULL AND cmm.adset_id IS NULL AND cmm.campaign_id IS NOT NULL AND m.campaign_id = cmm.campaign_id)
         )
       INNER JOIN latest_runs lr
         ON lr.id = m.report_run_id
        AND lr.report_date = m.report_date
        AND lr.account_id = COALESCE(m.account_id, '')
       GROUP BY
         cr.creative_id, cr.title, COALESCE(cr.final_hook, cr.hook), COALESCE(cr.final_pain, cr.pain),
         cr.angle, cr.format, cr.offer, cr.text_pain, cr.text_hook, cr.visual_pain, cr.visual_hook,
         cr.visual_concept, cr.visual_priority, cr.conflict, cr.final_pain, cr.final_hook,
         m.report_date, m.id
     ),
     aggregated AS (
       SELECT
         creative_id,
         title,
         hook,
         pain,
         angle,
         format,
         offer,
         text_pain,
         text_hook,
         visual_pain,
         visual_hook,
         visual_concept,
         visual_priority,
         conflict,
         final_pain,
         final_hook,
         SUM(spend) AS spend,
         SUM(impressions) AS impressions,
         SUM(clicks) AS clicks,
         SUM(meta_purchases) AS meta_purchases,
         SUM(meta_purchase_value) AS meta_purchase_value,
         SUM(meta_purchase_rows) AS meta_purchase_rows,
         SUM(meta_purchase_value_rows) AS meta_purchase_value_rows,
         COUNT(DISTINCT report_date) AS active_days
       FROM mapped_metrics
       GROUP BY creative_id, title, hook, pain, angle, format, offer,
         text_pain, text_hook, visual_pain, visual_hook, visual_concept,
         visual_priority, conflict, final_pain, final_hook
     )
     SELECT
       creative_id, title, hook, pain, angle, format, offer,
       text_pain, text_hook, visual_pain, visual_hook, visual_concept,
       visual_priority, conflict, final_pain, final_hook,
       spend, impressions, clicks,
       meta_purchases, meta_purchase_value, meta_purchase_rows, meta_purchase_value_rows,
       active_days
     FROM aggregated`
  )
    .bind(`-${Math.max(days - 1, 0)} days`)
    .all<CreativePerformanceSqlRow>();

  return (rows.results ?? []).map(normalizeCreativePerformanceRow);
}

function normalizeCreativePerformanceRow(row: CreativePerformanceSqlRow): CreativePerformanceRow {
  const spend = toNumber(row.spend);
  const impressions = toInteger(row.impressions);
  const clicks = toInteger(row.clicks);
  const metaPurchases = toNumber(row.meta_purchases);
  const rawMetaPurchaseValue = toNumber(row.meta_purchase_value);
  const hasPurchaseRows = toInteger(row.meta_purchase_rows) > 0;
  const hasPurchaseValueRows = toInteger(row.meta_purchase_value_rows) > 0;
  const decision = calculateDecisionScore({
    spend,
    impressions,
    clicks,
    ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
    cpc: clicks > 0 ? spend / clicks : null,
    cpm: impressions > 0 ? (spend / impressions) * 1000 : 0,
    metaPurchases: hasPurchaseRows ? metaPurchases : null,
    metaCpa: hasPurchaseRows && metaPurchases > 0 ? spend / metaPurchases : null,
    metaRoas: hasPurchaseValueRows && spend > 0 ? rawMetaPurchaseValue / spend : null,
    activeDays: toInteger(row.active_days)
  });
  return {
    creativeId: row.creative_id,
    title: row.title,
    hook: row.hook,
    pain: row.pain,
    angle: row.angle,
    format: row.format,
    offer: row.offer,
    textPain: row.text_pain,
    textHook: row.text_hook,
    visualPain: row.visual_pain,
    visualHook: row.visual_hook,
    visualConcept: row.visual_concept,
    visualPriority: Boolean(row.visual_priority),
    conflict: Boolean(row.conflict),
    finalPain: row.final_pain,
    finalHook: row.final_hook,
    spend,
    impressions,
    clicks,
    ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
    cpc: clicks > 0 ? spend / clicks : null,
    cpm: impressions > 0 ? (spend / impressions) * 1000 : 0,
    metaPurchases: hasPurchaseRows ? metaPurchases : null,
    metaCpa: hasPurchaseRows && metaPurchases > 0 ? spend / metaPurchases : null,
    metaPurchaseValue: hasPurchaseValueRows ? rawMetaPurchaseValue : null,
    metaRoas: hasPurchaseValueRows && spend > 0 ? rawMetaPurchaseValue / spend : null,
    activeDays: toInteger(row.active_days),
    healthScore: decision.healthScore,
    healthClass: decision.healthClass,
    decisionLabel: decision.decisionLabel,
    riskScore: decision.riskScore,
    riskLevel: decision.riskLevel,
    creativeRiskScore: decision.riskScore,
    reasons: decision.reasons
  };
}

function compareCreativeRows(a: CreativePerformanceRow, b: CreativePerformanceRow, sort: CreativeTopSort): number {
  if (sort === "lowest_meta_cpa") {
    return compareNullableAscending(a.metaCpa, b.metaCpa) || (b.metaPurchases ?? 0) - (a.metaPurchases ?? 0) || b.clicks - a.clicks;
  }
  if (sort === "highest_meta_purchases") {
    return (b.metaPurchases ?? -1) - (a.metaPurchases ?? -1) || compareNullableAscending(a.metaCpa, b.metaCpa) || b.clicks - a.clicks;
  }
  if (sort === "highest_meta_roas") {
    return (b.metaRoas ?? -1) - (a.metaRoas ?? -1) || (b.metaPurchases ?? 0) - (a.metaPurchases ?? 0) || b.clicks - a.clicks;
  }
  if (sort === "ctr") {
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
  if (sort === "clicks") {
    return b.clicks - a.clicks || b.ctr - a.ctr;
  }
  return b.spend - a.spend || b.clicks - a.clicks;
}

function aggregateIdeaRows(rows: CreativePerformanceRow[], groupBy: CreativeIdeaGroupBy): CreativeIdeaRow[] {
  const groups = new Map<
    string,
    {
      creativeIds: Set<string>;
      spend: number;
      impressions: number;
      clicks: number;
      metaPurchases: number;
      metaPurchaseValue: number;
      hasMetaPurchases: boolean;
      hasMetaPurchaseValue: boolean;
      activeDays: number;
    }
  >();
  for (const row of rows) {
    const value = (row[groupBy] ?? "").trim() || "Unspecified";
    const current = groups.get(value) ?? {
      creativeIds: new Set<string>(),
      spend: 0,
      impressions: 0,
      clicks: 0,
      metaPurchases: 0,
      metaPurchaseValue: 0,
      hasMetaPurchases: false,
      hasMetaPurchaseValue: false,
      activeDays: 0
    };
    current.creativeIds.add(row.creativeId);
    current.spend += row.spend;
    current.impressions += row.impressions;
    current.clicks += row.clicks;
    if (row.metaPurchases !== null) {
      current.metaPurchases += row.metaPurchases;
      current.hasMetaPurchases = true;
    }
    if (row.metaPurchaseValue !== null) {
      current.metaPurchaseValue += row.metaPurchaseValue;
      current.hasMetaPurchaseValue = true;
    }
    current.activeDays = Math.max(current.activeDays, row.activeDays);
    groups.set(value, current);
  }

  return [...groups.entries()].map(([value, group]) => {
    const metaPurchases = group.hasMetaPurchases ? group.metaPurchases : null;
    const metaPurchaseValue = group.hasMetaPurchaseValue ? group.metaPurchaseValue : null;
    const averageCtr = group.impressions > 0 ? (group.clicks / group.impressions) * 100 : 0;
    const averageCpc = group.clicks > 0 ? group.spend / group.clicks : null;
    const averageCpm = group.impressions > 0 ? (group.spend / group.impressions) * 1000 : 0;
    const metaCpa = metaPurchases !== null && metaPurchases > 0 ? group.spend / metaPurchases : null;
    const metaRoas = metaPurchaseValue !== null && group.spend > 0 ? metaPurchaseValue / group.spend : null;
    const decision = calculateDecisionScore({
      spend: group.spend,
      impressions: group.impressions,
      clicks: group.clicks,
      ctr: averageCtr,
      cpc: averageCpc,
      cpm: averageCpm,
      metaPurchases,
      metaCpa,
      metaRoas,
      activeDays: group.activeDays
    });
    return {
      groupBy,
      value,
      creatives: group.creativeIds.size,
      spend: group.spend,
      impressions: group.impressions,
      clicks: group.clicks,
      averageCtr,
      averageCpc,
      averageCpm,
      metaPurchases,
      metaCpa,
      metaPurchaseValue,
      metaRoas,
      healthScore: decision.healthScore,
      healthClass: decision.healthClass,
      decisionLabel: decision.decisionLabel,
      riskScore: decision.riskScore,
      riskLevel: decision.riskLevel,
      creativeRiskScore: decision.riskScore,
      reasons: decision.reasons
    };
  });
}

function compareIdeaRows(a: CreativeIdeaRow, b: CreativeIdeaRow): number {
  const aHasCpaSignal = (a.metaPurchases ?? 0) >= minPurchasesForCpaSignal;
  const bHasCpaSignal = (b.metaPurchases ?? 0) >= minPurchasesForCpaSignal;
  if (aHasCpaSignal || bHasCpaSignal) {
    if (!aHasCpaSignal) {
      return 1;
    }
    if (!bHasCpaSignal) {
      return -1;
    }
    return compareNullableAscending(a.metaCpa, b.metaCpa) || (b.metaPurchases ?? 0) - (a.metaPurchases ?? 0) || b.clicks - a.clicks;
  }

  const aHasClickSignal = a.clicks >= minClicksForCreativeSignal;
  const bHasClickSignal = b.clicks >= minClicksForCreativeSignal;
  if (aHasClickSignal || bHasClickSignal) {
    if (!aHasClickSignal) {
      return 1;
    }
    if (!bHasClickSignal) {
      return -1;
    }
  }
  return b.averageCtr - a.averageCtr || (a.averageCpc ?? Number.MAX_SAFE_INTEGER) - (b.averageCpc ?? Number.MAX_SAFE_INTEGER) || b.clicks - a.clicks;
}

function renderIdeaList(rows: CreativeIdeaRow[]): string[] {
  if (rows.length === 0) {
    return ["- Пока недостаточно mapped creative performance data."];
  }
  return rows.map((row) =>
    `- ${row.value}: ${row.decisionLabel}, health ${row.healthScore}/${row.healthClass}, risk ${row.riskScore}/${row.riskLevel}, creatives ${row.creatives}, Meta purchases ${formatNullable(row.metaPurchases)}, Meta CPA ${formatNullable(row.metaCpa)}, CTR ${formatNumber(row.averageCtr)}%, CPC ${row.averageCpc === null ? "н/д" : formatNumber(row.averageCpc)}, clicks ${row.clicks}`
  );
}

function renderCreativeDecisionList(rows: CreativePerformanceRow[]): string[] {
  if (rows.length === 0) {
    return ["- Пока нет подходящих креативов-кандидатов."];
  }
  return rows.map((row) =>
    `- ${row.creativeId}: ${row.decisionLabel}, health ${row.healthScore}/${row.healthClass}, risk ${row.riskScore}/${row.riskLevel}, spend ${formatNumber(row.spend)}, Meta purchases ${formatNullable(row.metaPurchases)}, Meta CPA ${formatNullable(row.metaCpa)}. ${row.reasons.slice(0, 2).join(" ")}`
  );
}

function normalizeMetaTopRow(row: MetaTopRow, level: EntityLevel): MetaTopEntity {
  const spend = toNumber(row.spend);
  const impressions = toInteger(row.impressions);
  const clicks = toInteger(row.clicks);
  const metaPurchases = toNumber(row.meta_purchases);
  const rawMetaPurchaseValue = toNumber(row.meta_purchase_value);
  const hasPurchaseRows = toInteger(row.meta_purchase_rows) > 0;
  const hasPurchaseValueRows = toInteger(row.meta_purchase_value_rows) > 0;
  const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
  const cpm = impressions > 0 ? (spend / impressions) * 1000 : 0;
  const cpc = clicks > 0 ? spend / clicks : null;

  const metaPurchasesValue = hasPurchaseRows ? metaPurchases : null;
  const metaPurchaseValue = hasPurchaseValueRows ? rawMetaPurchaseValue : null;
  const metaCpa = hasPurchaseRows && metaPurchases > 0 ? spend / metaPurchases : null;
  const metaRoas = hasPurchaseValueRows && spend > 0 ? rawMetaPurchaseValue / spend : null;
  const decision = calculateDecisionScore({
    spend,
    impressions,
    clicks,
    ctr,
    cpc,
    cpm,
    metaPurchases: metaPurchasesValue,
    metaCpa,
    metaRoas,
    activeDays: toInteger(row.active_days)
  });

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
    metaPurchases: metaPurchasesValue,
    metaCpa,
    metaPurchaseValue,
    metaRoas,
    activeDays: toInteger(row.active_days),
    healthScore: decision.healthScore,
    healthClass: decision.healthClass,
    decisionLabel: decision.decisionLabel,
    riskScore: decision.riskScore,
    riskLevel: decision.riskLevel,
    reasons: decision.reasons
  };
}

function compareMetaTopRows(a: MetaTopEntity, b: MetaTopEntity, sort: MetaTopSort): number {
  if (sort === "lowest_meta_cpa") {
    return compareNullableAscending(a.metaCpa, b.metaCpa) || (b.metaPurchases ?? 0) - (a.metaPurchases ?? 0) || b.clicks - a.clicks;
  }

  if (sort === "highest_meta_purchases") {
    return (b.metaPurchases ?? -1) - (a.metaPurchases ?? -1) || compareNullableAscending(a.metaCpa, b.metaCpa) || b.clicks - a.clicks;
  }

  if (sort === "highest_meta_roas") {
    return (b.metaRoas ?? -1) - (a.metaRoas ?? -1) || (b.metaPurchases ?? 0) - (a.metaPurchases ?? 0) || b.clicks - a.clicks;
  }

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

function compareWeakIdeaRows(a: CreativeIdeaRow, b: CreativeIdeaRow): number {
  const aHasCpaSignal = (a.metaPurchases ?? 0) >= minPurchasesForCpaSignal;
  const bHasCpaSignal = (b.metaPurchases ?? 0) >= minPurchasesForCpaSignal;
  if (aHasCpaSignal || bHasCpaSignal) {
    if (!aHasCpaSignal) {
      return -1;
    }
    if (!bHasCpaSignal) {
      return 1;
    }
    return compareNullableDescending(a.metaCpa, b.metaCpa) || (a.metaPurchases ?? 0) - (b.metaPurchases ?? 0);
  }

  return a.averageCtr - b.averageCtr || (b.averageCpc ?? 0) - (a.averageCpc ?? 0) || a.clicks - b.clicks;
}

function compareHypothesisMatrixRows(a: HypothesisMatrixRow, b: HypothesisMatrixRow): number {
  const decisionRank: Record<HypothesisDecision, number> = {
    SCALE: 9,
    WINNER: 8,
    WINNER_CANDIDATE: 7,
    PROMISING: 6,
    WEAK_HOOK: 4,
    WEAK_OFFER: 4,
    NO_CONVERSION: 3,
    KILL: 2,
    INSUFFICIENT_DATA: 1
  };
  return (
    decisionRank[b.decision] - decisionRank[a.decision] ||
    b.confidenceScore - a.confidenceScore ||
    compareNullableAscending(a.metaCpa, b.metaCpa) ||
    b.clicks - a.clicks
  );
}

function calculateHypothesisConfidence(input: {
  linkedCreatives: number;
  spend: number;
  clicks: number;
  metaPurchases: number | null;
  activeDays: number;
}): number {
  let score = 0;
  if (input.linkedCreatives > 0) score += 0.2;
  if (input.activeDays > 0) score += 0.15;
  if (input.clicks >= 10) score += 0.15;
  if (input.clicks >= minClicksForCreativeSignal) score += 0.15;
  if ((input.metaPurchases ?? 0) >= minPurchasesForCpaSignal) score += 0.25;
  if (input.spend > 0) score += 0.1;
  return Number(Math.min(score, 1).toFixed(2));
}

function decideHypothesis(input: {
  status: HypothesisStatus;
  testGoal: HypothesisTestGoal;
  spend: number;
  clicks: number;
  ctr: number;
  cpc: number | null;
  metaPurchases: number | null;
  metaCpa: number | null;
  confidenceScore: number;
}): HypothesisDecision {
  if (input.status === "WINNER") {
    return "WINNER";
  }
  if (input.status === "LOSER" || input.status === "ARCHIVED") {
    return "KILL";
  }
  if (input.confidenceScore < 0.45) {
    return "INSUFFICIENT_DATA";
  }
  if ((input.metaPurchases ?? 0) >= minPurchasesForCpaSignal && input.metaCpa !== null) {
    if (input.metaCpa <= 6) {
      return input.confidenceScore >= 0.75 ? "SCALE" : "WINNER_CANDIDATE";
    }
    if (input.metaCpa <= 10) {
      return "PROMISING";
    }
    return input.testGoal === "OFFER" ? "WEAK_OFFER" : "NO_CONVERSION";
  }
  if (input.clicks >= minClicksForCreativeSignal && input.spend >= 10) {
    if (input.ctr < 1) {
      return input.testGoal === "HOOK" ? "WEAK_HOOK" : "NO_CONVERSION";
    }
    return "PROMISING";
  }
  return "INSUFFICIENT_DATA";
}

function explainHypothesisDecision(
  decision: HypothesisDecision,
  input: {
    clicks: number;
    metaPurchases: number | null;
    metaCpa: number | null;
    confidenceScore: number;
    testGoal: HypothesisTestGoal;
  }
): string[] {
  const reasons = [
    `test_goal=${input.testGoal}`,
    `confidence=${input.confidenceScore}`,
    `Meta purchases=${formatNullable(input.metaPurchases)}`,
    `Meta CPA=${formatNullable(input.metaCpa)}`
  ];
  if (decision === "INSUFFICIENT_DATA") {
    reasons.push(`нужно больше данных: минимум ${minClicksForCreativeSignal} clicks или ${minPurchasesForCpaSignal} Meta purchase`);
  }
  if (decision === "WEAK_HOOK") {
    reasons.push("CTR/click signal слабый для теста hook");
  }
  if (decision === "WEAK_OFFER") {
    reasons.push("есть расход/клики, но offer не дает приемлемый Meta CPA");
  }
  return reasons;
}

function compareNullableAscending(a: number | null, b: number | null): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return a - b;
}

function compareNullableDescending(a: number | null, b: number | null): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return -1;
  }
  if (b === null) {
    return 1;
  }
  return b - a;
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

function formatNullable(value: number | null): string {
  return value === null ? "недостаточно данных" : formatNumber(value);
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US", {
    maximumFractionDigits: 2
  });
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
