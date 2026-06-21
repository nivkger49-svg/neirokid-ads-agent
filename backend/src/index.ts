import { getConfigForAccount, getOptionalConfig, resolveLaunchAccount } from "./config";
import {
  addCreativeLaunchAction,
  createCreativeMetaMapping,
  createCreativeHypothesis,
  createCreativeLaunch,
  getBrainInsightsReport,
  getCreativeHypothesis,
  getCreativeIdeaReport,
  getCreativeLaunchDetails,
  getCreativeRegistry,
  getCreativeTopReport,
  getHypothesisMatrixReport,
  getLatestReport,
  getMetaTopReport,
  getReportByDate,
  linkCreativeToHypothesis,
  listCreativeHypotheses,
  renderBrainInsightsText,
  updateCreativeLaunchStatus,
  upsertCreativeRegistry
} from "./db/repository";
import { scheduled as runScheduled } from "./jobs/scheduled";
import { buildLaunchPreview, parseLaunchRequest, ValidationError } from "./launches/preview";
import { generateAndDeliverTelegramReport } from "./reports/delivery";
import { runDailyReport } from "./reports/service";
import { sendTelegramReport } from "./telegram/client";
import type {
  CreativeIdeaGroupBy,
  CreativeLaunchActionInput,
  CreativeLaunchStatus,
  CreativeMetaMappingInput,
  CreativeRegistryInput,
  CreativeStatus,
  CreativeTopReport,
  CreativeTopSort,
  EntityLevel,
  Env,
  HypothesisStatus,
  HypothesisTestGoal,
  MetaTopReport,
  MetaTopSort
} from "./types";
import { getReportDate } from "./utils/date";
import { jsonResponse, textResponse } from "./utils/http";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (error) {
      return jsonResponse(
        {
          error: error instanceof Error ? error.message : String(error)
        },
        { status: 500 }
      );
    }
  },

  async scheduled(event: ScheduledEvent, env: Env): Promise<void> {
    await runScheduled(event, env);
  }
};

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "GET" && path === "/health") {
    const config = getOptionalConfig(env);
    return jsonResponse({
      ok: true,
      service: "neirokid-ads-agent",
      mode: config.mode,
      metaConfigured: Boolean(config.metaAdAccountId && config.metaAccessToken),
      telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
      creativeLaunchEnabled: env.CREATIVE_LAUNCH_ENABLED === "true",
      creativeLaunchDryRun: env.CREATIVE_LAUNCH_DRY_RUN !== "false"
    });
  }

  if (request.method === "POST" && path === "/reports/run") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const config = getConfigForAccount(env, url.searchParams.get("account") ?? undefined);
    const date = getReportDate(url.searchParams.get("date") ?? undefined);
    const report = await runDailyReport(env, config, date);
    return jsonResponse(report);
  }

  if (request.method === "POST" && path === "/launches/preview") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }

    try {
      const plan = parseLaunchRequest(await request.json());
      const launchAccount = resolveLaunchAccount(env, plan.account);
      const preview = buildLaunchPreview(plan, launchAccount);
      const launchId = await createCreativeLaunch(env, plan, preview, launchAccount);
      return jsonResponse({
        launchId,
        ...preview
      });
    } catch (error) {
      if (error instanceof ValidationError) {
        return jsonResponse({ error: error.message }, { status: 400 });
      }
      throw error;
    }
  }

  if (request.method === "POST" && path === "/reports/send-telegram") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
      return jsonResponse(
        {
          error: "Telegram is not configured: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required."
        },
        { status: 500 }
      );
    }
    const config = getConfigForAccount(env, url.searchParams.get("account") ?? undefined);
    const date = getReportDate(url.searchParams.get("date") ?? undefined);
    const delivery = await generateAndDeliverTelegramReport(env, config, date);
    return jsonResponse({
      ok: true,
      sent: delivery.sent,
      date: delivery.date
    });
  }

  if (request.method === "GET" && path === "/reports/latest") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const config = getConfigForAccount(env, url.searchParams.get("account") ?? undefined);
    const defaultConfig = getConfigForAccount(env, undefined);
    const report = await getLatestReport(env, config.metaAdAccountId, defaultConfig.metaAdAccountId);
    if (!report) {
      return jsonResponse({ error: "No reports found" }, { status: 404 });
    }
    return wantsMarkdown(request)
      ? textResponse(report.markdown)
      : jsonResponse(report.payload);
  }

  if (request.method === "GET" && path === "/meta/top") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }

    const parsed = parseMetaTopParams(env, url.searchParams);
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }

    const report = await getMetaTopReport(env, parsed);
    return wantsPlainText(request) ? textResponse(renderMetaTopText(report)) : jsonResponse(report);
  }

  if (request.method === "POST" && path === "/creative/register") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const parsed = parseCreativeRegistryInput(await request.json());
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }
    const creative = await upsertCreativeRegistry(env, parsed);
    return jsonResponse({ ok: true, creative });
  }

  const creativeMatch = path.match(/^\/creative\/([^/]+)$/);
  if (request.method === "GET" && creativeMatch && !["top", "ideas"].includes(creativeMatch[1])) {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const creativeId = decodeURIComponent(creativeMatch[1]);
    const creative = await getCreativeRegistry(env, creativeId);
    if (!creative) {
      return jsonResponse({ error: "Creative not found" }, { status: 404 });
    }
    return jsonResponse({ ok: true, creative });
  }

  if (request.method === "POST" && path === "/creative/map-meta") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const parsed = parseCreativeMetaMappingInput(await request.json());
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }
    const mapping = await createCreativeMetaMapping(env, parsed);
    return jsonResponse({ ok: true, mapping });
  }

  if (request.method === "POST" && path === "/hypotheses/register") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const parsed = parseCreativeHypothesisInput(await request.json());
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }
    const hypothesis = await createCreativeHypothesis(env, parsed);
    return jsonResponse({ ok: true, hypothesis });
  }

  if (request.method === "GET" && path === "/hypotheses") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const limit = Number(url.searchParams.get("limit") ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return jsonResponse({ error: "limit must be an integer between 1 and 200" }, { status: 400 });
    }
    const rows = await listCreativeHypotheses(env, { limit });
    return jsonResponse({ ok: true, count: rows.length, rows });
  }

  if (request.method === "GET" && path === "/brain/matrix") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const parsed = parseDaysLimit(url.searchParams, { defaultDays: 30, maxDays: 365 });
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }
    const report = await getHypothesisMatrixReport(env, parsed);
    return jsonResponse(report);
  }

  const hypothesisLinkMatch = path.match(/^\/hypotheses\/([^/]+)\/link-creative$/);
  if (request.method === "POST" && hypothesisLinkMatch) {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const body = (await request.json()) as Record<string, unknown>;
    const creativeId = readOptionalString(body.creativeId);
    if (!creativeId) {
      return jsonResponse({ error: "creativeId is required." }, { status: 400 });
    }
    try {
      const mapping = await linkCreativeToHypothesis(env, decodeURIComponent(hypothesisLinkMatch[1]), creativeId);
      return jsonResponse({ ok: true, mapping });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return jsonResponse({ error: message }, { status: message.includes("not found") ? 404 : 400 });
    }
  }

  const hypothesisMatch = path.match(/^\/hypotheses\/([^/]+)$/);
  if (request.method === "GET" && hypothesisMatch) {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const hypothesis = await getCreativeHypothesis(env, decodeURIComponent(hypothesisMatch[1]));
    if (!hypothesis) {
      return jsonResponse({ error: "Hypothesis not found" }, { status: 404 });
    }
    return jsonResponse({ ok: true, hypothesis });
  }

  if (request.method === "GET" && path === "/creative/top") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const parsed = parseCreativeTopParams(url.searchParams);
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }
    const report = await getCreativeTopReport(env, parsed);
    return wantsPlainText(request) ? textResponse(renderCreativeTopText(report)) : jsonResponse(report);
  }

  if (request.method === "GET" && path === "/creative/ideas") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const parsed = parseCreativeIdeaParams(url.searchParams);
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }
    const report = await getCreativeIdeaReport(env, parsed);
    return jsonResponse(report);
  }

  if (request.method === "GET" && path === "/brain/insights") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const parsed = parseDaysLimit(url.searchParams, { defaultDays: 30, maxDays: 365 });
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }
    const report = await getBrainInsightsReport(env, parsed.days);
    return wantsPlainText(request) ? textResponse(renderBrainInsightsText(report)) : jsonResponse(report);
  }

  if (request.method === "POST" && path === "/brain/send-telegram") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
      return jsonResponse(
        {
          error: "Telegram is not configured: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required."
        },
        { status: 500 }
      );
    }
    const parsed = parseDaysLimit(url.searchParams, { defaultDays: 7, maxDays: 90 });
    if ("error" in parsed) {
      return jsonResponse({ error: parsed.error }, { status: 400 });
    }
    const report = await getBrainInsightsReport(env, parsed.days);
    await sendTelegramReport(env, renderBrainInsightsText(report));
    return jsonResponse({ ok: true, sent: true, days: parsed.days });
  }

  const reportMatch = path.match(/^\/reports\/(\d{4}-\d{2}-\d{2})$/);
  if (request.method === "GET" && reportMatch) {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const config = getConfigForAccount(env, url.searchParams.get("account") ?? undefined);
    const defaultConfig = getConfigForAccount(env, undefined);
    const report = await getReportByDate(
      env,
      reportMatch[1],
      config.metaAdAccountId,
      defaultConfig.metaAdAccountId
    );
    if (!report) {
      return jsonResponse({ error: "Report not found" }, { status: 404 });
    }
    return wantsMarkdown(request)
      ? textResponse(report.markdown)
      : jsonResponse(report.payload);
  }

  const launchMatch = path.match(/^\/launches\/([0-9a-f-]{36})$/i);
  if (launchMatch) {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }

    if (request.method === "GET") {
      const launch = await getCreativeLaunchDetails(env, launchMatch[1]);
      if (!launch) {
        return jsonResponse({ error: "Launch not found" }, { status: 404 });
      }
      return jsonResponse(launch);
    }

    if (request.method === "PATCH") {
      const body = (await request.json()) as Record<string, unknown>;
      const status = body.status;
      if (!isCreativeLaunchStatus(status)) {
        return jsonResponse(
          { error: "status must be one of: PREVIEWED, DRAFT_CREATING, DRAFT_CREATED, DRAFT_FAILED" },
          { status: 400 }
        );
      }
      await updateCreativeLaunchStatus(env, launchMatch[1], {
        status,
        metaCampaignId: typeof body.metaCampaignId === "string" ? body.metaCampaignId : null,
        errorMessage: typeof body.errorMessage === "string" ? body.errorMessage : null
      });
      return jsonResponse({ ok: true, launchId: launchMatch[1], status });
    }
  }

  const launchActionsMatch = path.match(/^\/launches\/([0-9a-f-]{36})\/actions$/i);
  if (request.method === "POST" && launchActionsMatch) {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const body = (await request.json()) as CreativeLaunchActionInput;
    const validationError = validateActionInput(body);
    if (validationError) {
      return jsonResponse({ error: validationError }, { status: 400 });
    }
    const actionId = await addCreativeLaunchAction(env, launchActionsMatch[1], body);
    return jsonResponse({ ok: true, launchId: launchActionsMatch[1], actionId });
  }

  return jsonResponse({ error: "Not found" }, { status: 404 });
}

function wantsMarkdown(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/markdown") || accept.includes("text/plain");
}

function wantsPlainText(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/plain");
}

function parseMetaTopParams(env: Env, searchParams: URLSearchParams):
  | {
      days: number;
      account: "main" | "test";
      accountId: string;
      defaultAccountId: string;
      level: EntityLevel;
      sort: MetaTopSort;
      limit: number;
    }
  | { error: string } {
  const days = Number(searchParams.get("days") ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    return { error: "days must be an integer between 1 and 365" };
  }

  const level = searchParams.get("level") ?? "ad";
  if (!isEntityLevel(level)) {
    return { error: "level must be one of: campaign, adset, ad" };
  }

  const sort = searchParams.get("sort") ?? "top_spend";
  if (!isMetaTopSort(sort)) {
    return { error: "sort must be one of: top_spend, top_ctr, lowest_cpc, highest_clicks, lowest_meta_cpa, highest_meta_purchases, highest_meta_roas" };
  }

  const limit = Number(searchParams.get("limit") ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return { error: "limit must be an integer between 1 and 100" };
  }

  try {
    const config = getConfigForAccount(env, searchParams.get("account") ?? undefined);
    const defaultConfig = getConfigForAccount(env, undefined);
    return {
      days,
      account: config.account,
      accountId: config.metaAdAccountId,
      defaultAccountId: defaultConfig.metaAdAccountId,
      level,
      sort,
      limit
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function isEntityLevel(value: string): value is EntityLevel {
  return value === "campaign" || value === "adset" || value === "ad";
}

function isMetaTopSort(value: string): value is MetaTopSort {
  return (
    value === "top_spend" ||
    value === "top_ctr" ||
    value === "lowest_cpc" ||
    value === "highest_clicks" ||
    value === "lowest_meta_cpa" ||
    value === "highest_meta_purchases" ||
    value === "highest_meta_roas"
  );
}

function isCreativeTopSort(value: string): value is CreativeTopSort {
  return (
    value === "ctr" ||
    value === "lowest_cpc" ||
    value === "spend" ||
    value === "clicks" ||
    value === "lowest_meta_cpa" ||
    value === "highest_meta_purchases" ||
    value === "highest_meta_roas"
  );
}

function isCreativeIdeaGroupBy(value: string): value is CreativeIdeaGroupBy {
  return value === "hook" || value === "pain" || value === "angle" || value === "format" || value === "offer";
}

function isCreativeStatus(value: string): value is CreativeStatus {
  return value === "IDEA" || value === "READY" || value === "TESTING" || value === "WINNER" || value === "LOSER" || value === "ARCHIVED";
}

function isHypothesisStatus(value: string): value is HypothesisStatus {
  return value === "IDEA" || value === "READY" || value === "TESTING" || value === "WINNER" || value === "LOSER" || value === "ARCHIVED";
}

function isHypothesisTestGoal(value: string): value is HypothesisTestGoal {
  return value === "HOOK" || value === "PAIN" || value === "ANGLE" || value === "FORMAT" || value === "PROOF" || value === "OFFER";
}

function parseCreativeRegistryInput(value: unknown): CreativeRegistryInput | { error: string } {
  if (!value || typeof value !== "object") {
    return { error: "Creative payload must be an object." };
  }
  const body = value as Record<string, unknown>;
  const creativeId = readOptionalString(body.creativeId);
  if (!creativeId) {
    return { error: "creativeId is required." };
  }
  const status = readOptionalString(body.status);
  if (status && !isCreativeStatus(status)) {
    return { error: "status must be one of: IDEA, READY, TESTING, WINNER, LOSER, ARCHIVED." };
  }
  return {
    creativeId,
    intakeType: readOptionalCreativeIntakeType(body.intakeType),
    metadataSource: readOptionalCreativeMetadataSource(body.metadataSource),
    confidenceScore: readOptionalNumber(body.confidenceScore),
    needsReview: readOptionalBoolean(body.needsReview),
    title: readOptionalString(body.title),
    hook: readOptionalString(body.hook),
    pain: readOptionalString(body.pain),
    angle: readOptionalString(body.angle),
    format: readOptionalString(body.format),
    offer: readOptionalString(body.offer),
    cta: readOptionalString(body.cta),
    language: readOptionalString(body.language),
    notes: readOptionalString(body.notes),
    status: status as CreativeStatus | undefined,
    sourceFile: readOptionalString(body.sourceFile),
    metaVideoId: readOptionalString(body.metaVideoId),
    textPain: readOptionalString(body.textPain),
    textHook: readOptionalString(body.textHook),
    visualPain: readOptionalString(body.visualPain),
    visualHook: readOptionalString(body.visualHook),
    visualConcept: readOptionalString(body.visualConcept),
    visualPriority: readOptionalBoolean(body.visualPriority),
    conflict: readOptionalBoolean(body.conflict),
    finalPain: readOptionalString(body.finalPain),
    finalHook: readOptionalString(body.finalHook),
    imagePath: readOptionalString(body.imagePath),
    thumbnailPath: readOptionalString(body.thumbnailPath)
  };
}

function parseCreativeMetaMappingInput(value: unknown): CreativeMetaMappingInput | { error: string } {
  if (!value || typeof value !== "object") {
    return { error: "Creative mapping payload must be an object." };
  }
  const body = value as Record<string, unknown>;
  const creativeId = readOptionalString(body.creativeId);
  if (!creativeId) {
    return { error: "creativeId is required." };
  }
  const mapping = {
    creativeId,
    campaignId: readOptionalString(body.campaignId),
    adsetId: readOptionalString(body.adsetId),
    adId: readOptionalString(body.adId),
    metaVideoId: readOptionalString(body.metaVideoId)
  };
  if (!mapping.campaignId && !mapping.adsetId && !mapping.adId && !mapping.metaVideoId) {
    return { error: "At least one of campaignId, adsetId, adId, metaVideoId is required." };
  }
  return mapping;
}

function parseCreativeHypothesisInput(value: unknown):
  | {
      hypothesisNumber?: string;
      pain?: string;
      angle?: string;
      hook?: string;
      proof?: string;
      format?: string;
      visual?: string;
      offer?: string;
      cta?: string;
      testGoal: HypothesisTestGoal;
      parentHypothesisId?: string;
      status?: HypothesisStatus;
      notes?: string;
    }
  | { error: string } {
  if (!value || typeof value !== "object") {
    return { error: "Hypothesis payload must be an object." };
  }
  const body = value as Record<string, unknown>;
  const testGoal = readOptionalString(body.testGoal);
  if (!testGoal || !isHypothesisTestGoal(testGoal)) {
    return { error: "testGoal must be one of: HOOK, PAIN, ANGLE, FORMAT, PROOF, OFFER." };
  }
  const status = readOptionalString(body.status);
  if (status && !isHypothesisStatus(status)) {
    return { error: "status must be one of: IDEA, READY, TESTING, WINNER, LOSER, ARCHIVED." };
  }
  return {
    hypothesisNumber: readOptionalString(body.hypothesisNumber),
    pain: readOptionalString(body.pain),
    angle: readOptionalString(body.angle),
    hook: readOptionalString(body.hook),
    proof: readOptionalString(body.proof),
    format: readOptionalString(body.format),
    visual: readOptionalString(body.visual),
    offer: readOptionalString(body.offer),
    cta: readOptionalString(body.cta),
    testGoal,
    parentHypothesisId: readOptionalString(body.parentHypothesisId),
    status: status as HypothesisStatus | undefined,
    notes: readOptionalString(body.notes)
  };
}

function parseCreativeTopParams(searchParams: URLSearchParams):
  | { days: number; sort: CreativeTopSort; limit: number }
  | { error: string } {
  const parsed = parseDaysLimit(searchParams, { defaultDays: 30, maxDays: 365 });
  if ("error" in parsed) {
    return parsed;
  }
  const sort = searchParams.get("sort") ?? "ctr";
  if (!isCreativeTopSort(sort)) {
    return { error: "sort must be one of: ctr, lowest_cpc, spend, clicks, lowest_meta_cpa, highest_meta_purchases, highest_meta_roas" };
  }
  return { ...parsed, sort };
}

function parseCreativeIdeaParams(searchParams: URLSearchParams):
  | { days: number; groupBy: CreativeIdeaGroupBy; limit: number }
  | { error: string } {
  const parsed = parseDaysLimit(searchParams, { defaultDays: 30, maxDays: 365 });
  if ("error" in parsed) {
    return parsed;
  }
  const groupBy = searchParams.get("groupBy") ?? "hook";
  if (!isCreativeIdeaGroupBy(groupBy)) {
    return { error: "groupBy must be one of: hook, pain, angle, format, offer" };
  }
  return { ...parsed, groupBy };
}

function parseDaysLimit(
  searchParams: URLSearchParams,
  options: { defaultDays: number; maxDays: number }
): { days: number; limit: number } | { error: string } {
  const days = Number(searchParams.get("days") ?? options.defaultDays);
  if (!Number.isInteger(days) || days < 1 || days > options.maxDays) {
    return { error: `days must be an integer between 1 and ${options.maxDays}` };
  }
  const limit = Number(searchParams.get("limit") ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return { error: "limit must be an integer between 1 and 100" };
  }
  return { days, limit };
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value === 1 ? true : value === 0 ? false : undefined;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") {
      return true;
    }
    if (normalized === "false" || normalized === "0") {
      return false;
    }
  }
  return undefined;
}

function readOptionalNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readOptionalCreativeIntakeType(value: unknown): "spec_provided" | "spec_missing" | undefined {
  return value === "spec_provided" || value === "spec_missing" ? value : undefined;
}

function readOptionalCreativeMetadataSource(
  value: unknown
): "creative_json" | "manual_override" | "local_stt_inference" | "filename_fallback" | undefined {
  return value === "creative_json" ||
    value === "manual_override" ||
    value === "local_stt_inference" ||
    value === "filename_fallback"
    ? value
    : undefined;
}

function isCreativeLaunchStatus(value: unknown): value is CreativeLaunchStatus {
  return (
    value === "PREVIEWED" ||
    value === "DRAFT_CREATING" ||
    value === "DRAFT_CREATED" ||
    value === "DRAFT_FAILED"
  );
}

function validateActionInput(value: CreativeLaunchActionInput): string | null {
  if (!value || typeof value !== "object") {
    return "Action payload must be an object.";
  }
  if (typeof value.actionType !== "string" || !value.actionType.trim()) {
    return "actionType must be a non-empty string.";
  }
  if (typeof value.entityType !== "string" || !value.entityType.trim()) {
    return "entityType must be a non-empty string.";
  }
  if (typeof value.entityName !== "string" || !value.entityName.trim()) {
    return "entityName must be a non-empty string.";
  }
  if (
    value.status !== "STARTED" &&
    value.status !== "SUCCEEDED" &&
    value.status !== "FAILED" &&
    value.status !== "SKIPPED"
  ) {
    return "status must be one of: STARTED, SUCCEEDED, FAILED, SKIPPED.";
  }
  return null;
}

function renderMetaTopText(report: MetaTopReport): string {
  const lines = [
    `Отчет по Meta entity history`,
    `Период, дней: ${report.days}`,
    `Уровень: ${report.level}`,
    `Сортировка: ${report.sort}`,
    report.note,
    "",
    "Ранг | Название | ID | Решение | Health | Risk | Spend | Impressions | Clicks | CTR | CPM | CPC | Meta purchases | Meta CPA | Meta value | Meta ROAS | Active days | Причины"
  ];

  report.rows.forEach((row, index) => {
    lines.push(
      [
        String(index + 1),
        row.entityName ?? "unknown",
        row.entityId,
        row.decisionLabel,
        `${row.healthScore}/${row.healthClass}`,
        `${row.riskScore}/${row.riskLevel}`,
        formatNumber(row.spend),
        String(row.impressions),
        String(row.clicks),
        `${formatNumber(row.ctr)}%`,
        formatNumber(row.cpm),
        row.cpc === null ? "н/д" : formatNumber(row.cpc),
        row.metaPurchases === null ? "недостаточно данных" : formatNumber(row.metaPurchases),
        row.metaCpa === null ? "недостаточно данных" : formatNumber(row.metaCpa),
        row.metaPurchaseValue === null ? "недостаточно данных" : formatNumber(row.metaPurchaseValue),
        row.metaRoas === null ? "недостаточно данных" : formatNumber(row.metaRoas),
        String(row.activeDays),
        row.reasons.slice(0, 2).join("; ")
      ].join(" | ")
    );
  });

  return `${lines.join("\n")}\n`;
}

function renderCreativeTopText(report: CreativeTopReport): string {
  const lines = [
    "Отчет по эффективности креативов",
    `Период, дней: ${report.days}`,
    `Сортировка: ${report.sort}`,
    report.note,
    "",
    "Ранг | Креатив | Решение | Health | Risk | Hook | Pain | Format | Spend | Impressions | Clicks | CTR | CPM | CPC | Meta purchases | Meta CPA | Meta value | Meta ROAS | Active days | Причины"
  ];

  report.rows.forEach((row, index) => {
    lines.push(
      [
        String(index + 1),
        row.creativeId,
        row.decisionLabel,
        `${row.healthScore}/${row.healthClass}`,
        `${row.riskScore}/${row.riskLevel}`,
        row.hook ?? "",
        row.pain ?? "",
        row.format ?? "",
        formatNumber(row.spend),
        String(row.impressions),
        String(row.clicks),
        `${formatNumber(row.ctr)}%`,
        formatNumber(row.cpm),
        row.cpc === null ? "н/д" : formatNumber(row.cpc),
        row.metaPurchases === null ? "недостаточно данных" : formatNumber(row.metaPurchases),
        row.metaCpa === null ? "недостаточно данных" : formatNumber(row.metaCpa),
        row.metaPurchaseValue === null ? "недостаточно данных" : formatNumber(row.metaPurchaseValue),
        row.metaRoas === null ? "недостаточно данных" : formatNumber(row.metaRoas),
        String(row.activeDays),
        row.reasons.slice(0, 2).join("; ")
      ].join(" | ")
    );
  });

  return `${lines.join("\n")}\n`;
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US", {
    maximumFractionDigits: 2
  });
}

function requireReportApiKey(request: Request, env: Env): Response | null {
  if (!env.REPORT_API_KEY) {
    return jsonResponse({ error: "REPORT_API_KEY is not configured" }, { status: 401 });
  }

  const providedKey = getProvidedApiKey(request);
  if (!providedKey) {
    return jsonResponse({ error: "Missing report API key" }, { status: 401 });
  }

  if (providedKey !== env.REPORT_API_KEY) {
    return jsonResponse({ error: "Invalid report API key" }, { status: 403 });
  }

  return null;
}

function getProvidedApiKey(request: Request): string | null {
  const headerKey = request.headers.get("x-api-key");
  if (headerKey) {
    return headerKey;
  }

  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? null;
}
