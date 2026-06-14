import { getConfigForAccount } from "../config";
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
    const accounts = scheduledReportAccounts(env);
    await safeLog(env, "info", "Starting scheduled Telegram reports", {
      reportDate,
      timezone,
      accounts
    });

    for (const account of accounts) {
      try {
        const config = getConfigForAccount(env, account);

        if (config.mode !== "report_only") {
          console.log(`[cron] Skipping ${account} scheduled report: mode is ${config.mode}`);
          continue;
        }

        const delivery = await generateAndDeliverTelegramReport(env, config, reportDate);

        await safeLog(env, "info", "Scheduled Telegram report sent", {
          account,
          accountId: config.metaAdAccountId,
          reportDate: delivery.date,
          runId: delivery.report.runId
        });
        console.log(`[cron] Telegram report sent for ${delivery.date} account=${account}`);
      } catch (accountError) {
        const accountErrorMessage =
          accountError instanceof Error ? accountError.message : String(accountError);
        console.error(
          `[cron] Scheduled Telegram report failed for ${reportDate} account=${account}: ${accountErrorMessage}`
        );
        await safeLog(env, "error", "Scheduled Telegram report failed for account", {
          account,
          reportDate,
          error: accountErrorMessage
        });
      }
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`[cron] Scheduled Telegram report failed for ${reportDate}: ${errorMessage}`);
    await safeLog(env, "error", "Scheduled Telegram report failed", {
      reportDate,
      error: errorMessage
    });
  }
}

function scheduledReportAccounts(env: Env): string[] {
  const raw = env.SCHEDULED_REPORT_ACCOUNTS ?? "main,test";
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .filter((value, index, array) => array.indexOf(value) === index);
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
