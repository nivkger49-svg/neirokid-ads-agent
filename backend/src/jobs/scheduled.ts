import { getConfig } from "../config";
import { logAgentEvent } from "../db/repository";
import { generateAndDeliverTelegramReport } from "../reports/delivery";
import type { Env } from "../types";
import { getYesterdayInTimezone, isReportSendTime } from "../utils/date";

export async function scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
  const timezone = env.REPORT_TIMEZONE ?? "Europe/Bucharest";
  const now = new Date();

  if (!isReportSendTime(now, timezone)) {
    console.log(
      `[cron] Skipping scheduled report: local time is not 07:30 ${timezone} (UTC ${now.toISOString()})`
    );
    return;
  }

  if (env.AGENT_MODE && env.AGENT_MODE !== "report_only") {
    console.log(`[cron] Skipping scheduled report: AGENT_MODE is ${env.AGENT_MODE}`);
    return;
  }

  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    const message =
      "Scheduled Telegram report skipped: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required.";
    console.error(`[cron] ${message}`);
    await safeLog(env, "error", message, { reason: "telegram_not_configured" });
    return;
  }

  const reportDate = getYesterdayInTimezone(timezone, now);

  try {
    const config = getConfig(env);

    if (config.mode !== "report_only") {
      console.log(`[cron] Skipping scheduled report: mode is ${config.mode}`);
      return;
    }

    await safeLog(env, "info", "Starting scheduled Telegram report", { reportDate, timezone });

    const delivery = await generateAndDeliverTelegramReport(env, config, reportDate);

    await safeLog(env, "info", "Scheduled Telegram report sent", {
      reportDate: delivery.date,
      runId: delivery.report.runId
    });
    console.log(`[cron] Telegram report sent for ${delivery.date}`);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`[cron] Scheduled Telegram report failed for ${reportDate}: ${errorMessage}`);
    await safeLog(env, "error", "Scheduled Telegram report failed", {
      reportDate,
      error: errorMessage
    });
  }
}

async function safeLog(
  env: Env,
  level: "info" | "warn" | "error",
  message: string,
  context?: unknown
): Promise<void> {
  try {
    await logAgentEvent(env, level, message, context);
  } catch (logError) {
    const logMessage = logError instanceof Error ? logError.message : String(logError);
    console.error(`[cron] Failed to write agent log: ${logMessage}`);
  }
}
