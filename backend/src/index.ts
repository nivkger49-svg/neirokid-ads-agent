import { getConfigForAccount, getOptionalConfig, resolveLaunchAccount } from "./config";
import {
  addCreativeLaunchAction,
  createCreativeLaunch,
  getCreativeLaunchDetails,
  getLatestReport,
  getMetaTopReport,
  getReportByDate,
  updateCreativeLaunchStatus
} from "./db/repository";
import { scheduled as runScheduled } from "./jobs/scheduled";
import { buildLaunchPreview, parseLaunchRequest, ValidationError } from "./launches/preview";
import { generateAndDeliverTelegramReport } from "./reports/delivery";
import { runDailyReport } from "./reports/service";
import type {
  CreativeLaunchActionInput,
  CreativeLaunchStatus,
  EntityLevel,
  Env,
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
    return { error: "sort must be one of: top_spend, top_ctr, lowest_cpc, highest_clicks" };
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
    value === "highest_clicks"
  );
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
    `Meta Entity History Report`,
    `Days: ${report.days}`,
    `Level: ${report.level}`,
    `Sort: ${report.sort}`,
    report.note,
    "",
    "Rank | Name | ID | Spend | Impressions | Clicks | CTR | CPM | CPC | Active days"
  ];

  report.rows.forEach((row, index) => {
    lines.push(
      [
        String(index + 1),
        row.entityName ?? "unknown",
        row.entityId,
        formatNumber(row.spend),
        String(row.impressions),
        String(row.clicks),
        `${formatNumber(row.ctr)}%`,
        formatNumber(row.cpm),
        row.cpc === null ? "n/a" : formatNumber(row.cpc),
        String(row.activeDays)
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
