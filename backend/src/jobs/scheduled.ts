import { getConfig } from "../config";
import { runDailyReport } from "../reports/service";
import type { Env } from "../types";
import { getReportDate } from "../utils/date";

export async function scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
  const config = getConfig(env);
  const reportDate = getReportDate();
  await runDailyReport(env, config, reportDate);
}
