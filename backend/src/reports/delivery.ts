import type { AppConfig } from "../config";
import { sendTelegramReport } from "../telegram/client";
import type { DailyReport, Env } from "../types";
import { runDailyReport } from "./service";

export interface TelegramReportDelivery {
  date: string;
  sent: true;
  report: DailyReport;
}

export async function generateAndDeliverTelegramReport(
  env: Env,
  config: AppConfig,
  reportDate: string
): Promise<TelegramReportDelivery> {
  const report = await runDailyReport(env, config, reportDate);

  if (!report.markdown.trim()) {
    throw new Error("Report generation produced empty content; skipping Telegram send.");
  }

  await sendTelegramReport(env, report.markdown);

  return {
    date: reportDate,
    sent: true,
    report
  };
}
