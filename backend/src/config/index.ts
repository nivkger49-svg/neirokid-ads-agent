import type { AgentMode, Env } from "../types";

const allowedModes: AgentMode[] = ["report_only", "approval_required", "limited_autopilot"];

export interface AppConfig {
  mode: AgentMode;
  metaApiVersion: string;
  metaAdAccountId: string;
  metaAccessToken: string;
  reportTimezone: string;
  analyticsPurchasesTable: string;
  analyticsRevenueColumn: string;
  analyticsPurchaseDateColumn: string;
}

export function getConfig(env: Env): AppConfig {
  const mode = env.AGENT_MODE ?? "report_only";
  if (!allowedModes.includes(mode)) {
    throw new Error(`Unsupported AGENT_MODE: ${mode}`);
  }

  return {
    mode,
    metaApiVersion: env.META_API_VERSION ?? "v21.0",
    metaAdAccountId: requireEnv(env.META_AD_ACCOUNT_ID, "META_AD_ACCOUNT_ID"),
    metaAccessToken: requireEnv(env.META_ACCESS_TOKEN, "META_ACCESS_TOKEN"),
    reportTimezone: env.REPORT_TIMEZONE ?? "Europe/Bucharest",
    analyticsPurchasesTable: env.ANALYTICS_PURCHASES_TABLE ?? "purchases",
    analyticsRevenueColumn: env.ANALYTICS_REVENUE_COLUMN ?? "revenue",
    analyticsPurchaseDateColumn: env.ANALYTICS_PURCHASE_DATE_COLUMN ?? "purchased_at"
  };
}

export function getOptionalConfig(env: Env): Partial<AppConfig> & { mode: AgentMode } {
  const mode = env.AGENT_MODE ?? "report_only";
  if (!allowedModes.includes(mode)) {
    throw new Error(`Unsupported AGENT_MODE: ${mode}`);
  }

  return {
    mode,
    metaApiVersion: env.META_API_VERSION ?? "v21.0",
    metaAdAccountId: env.META_AD_ACCOUNT_ID ?? "",
    metaAccessToken: env.META_ACCESS_TOKEN ?? "",
    reportTimezone: env.REPORT_TIMEZONE ?? "Europe/Bucharest",
    analyticsPurchasesTable: env.ANALYTICS_PURCHASES_TABLE ?? "purchases",
    analyticsRevenueColumn: env.ANALYTICS_REVENUE_COLUMN ?? "revenue",
    analyticsPurchaseDateColumn: env.ANALYTICS_PURCHASE_DATE_COLUMN ?? "purchased_at"
  };
}

function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}
