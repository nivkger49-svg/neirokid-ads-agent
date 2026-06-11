import { getConfig, getOptionalConfig } from "./config";
import { getLatestReport, getReportByDate } from "./db/repository";
import { scheduled as runScheduled } from "./jobs/scheduled";
import { runDailyReport } from "./reports/service";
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
      metaConfigured: Boolean(config.metaAdAccountId && config.metaAccessToken)
    });
  }

  if (request.method === "POST" && path === "/reports/run") {
    const config = getConfig(env);
    const date = getReportDate(url.searchParams.get("date") ?? undefined);
    const report = await runDailyReport(env, config, date);
    return jsonResponse(report);
  }

  if (request.method === "GET" && path === "/reports/latest") {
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
