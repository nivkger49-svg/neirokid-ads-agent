import { getConfig, getOptionalConfig } from "./config";
import { getLatestReport, getMetaTopReport, getReportByDate } from "./db/repository";
import { scheduled as runScheduled } from "./jobs/scheduled";
import { generateAndDeliverTelegramReport } from "./reports/delivery";
import { runDailyReport } from "./reports/service";
import type { EntityLevel, Env, MetaTopReport, MetaTopSort } from "./types";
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
      telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID)
    });
  }

  if (request.method === "POST" && path === "/reports/run") {
    const authResponse = requireReportApiKey(request, env);
    if (authResponse) {
      return authResponse;
    }
    const config = getConfig(env);
    const date = getReportDate(url.searchParams.get("date") ?? undefined);
    const report = await runDailyReport(env, config, date);
    return jsonResponse(report);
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
    const config = getConfig(env);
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
    const report = await getLatestReport(env);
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

    const parsed = parseMetaTopParams(url.searchParams);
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
    const report = await getReportByDate(env, reportMatch[1]);
    if (!report) {
      return jsonResponse({ error: "Report not found" }, { status: 404 });
    }
    return wantsMarkdown(request)
      ? textResponse(report.markdown)
      : jsonResponse(report.payload);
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

function parseMetaTopParams(searchParams: URLSearchParams):
  | { days: number; level: EntityLevel; sort: MetaTopSort; limit: number }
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

  return { days, level, sort, limit };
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
