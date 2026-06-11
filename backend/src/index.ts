import { getConfig, getOptionalConfig } from "./config";
import { getLatestReport, getReportByDate } from "./db/repository";
import { scheduled as runScheduled } from "./jobs/scheduled";
import { runDailyReport } from "./reports/service";
import { sendTelegramReport } from "./telegram/client";
import type { Env } from "./types";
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
    const report = await runDailyReport(env, config, date);
    await sendTelegramReport(env, report.markdown);
    return jsonResponse({
      ok: true,
      sent: true,
      date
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
