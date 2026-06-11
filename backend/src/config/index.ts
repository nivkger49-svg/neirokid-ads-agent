import type { AgentMode, Env } from "../types";

const allowedModes: AgentMode[] = ["report_only", "approval_required", "limited_autopilot"];

export interface AppConfig {
  mode: AgentMode;
  metaApiVersion: string;
  metaAdAccountId: string;
  metaAccessToken: string;
  reportTimezone: string;
  metaSpendCurrency: string;
  analyticsRevenueCurrency: string;
  usdUahRate: number | null;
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
    metaSpendCurrency: env.META_SPEND_CURRENCY ?? "USD",
    analyticsRevenueCurrency: env.ANALYTICS_REVENUE_CURRENCY ?? "UAH",
    usdUahRate: parseOptionalNumber(env.USD_UAH_RATE),
    analyticsPurchasesTable: env.ANALYTICS_PURCHASES_TABLE ?? "user_commercial_daily",
    analyticsRevenueColumn: env.ANALYTICS_REVENUE_COLUMN ?? "net_revenue",
    analyticsPurchaseDateColumn: env.ANALYTICS_PURCHASE_DATE_COLUMN ?? "date"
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
    metaSpendCurrency: env.META_SPEND_CURRENCY ?? "USD",
    analyticsRevenueCurrency: env.ANALYTICS_REVENUE_CURRENCY ?? "UAH",
    usdUahRate: parseOptionalNumber(env.USD_UAH_RATE),
    analyticsPurchasesTable: env.ANALYTICS_PURCHASES_TABLE ?? "user_commercial_daily",
    analyticsRevenueColumn: env.ANALYTICS_REVENUE_COLUMN ?? "net_revenue",
    analyticsPurchaseDateColumn: env.ANALYTICS_PURCHASE_DATE_COLUMN ?? "date"
  };
}

function parseOptionalNumber(value: string | undefined): number | null {
  if (!value) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function requireEnv(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}
