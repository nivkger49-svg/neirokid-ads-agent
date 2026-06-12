import type { AgentMode, Env, ReportAccountKey } from "../types";

const allowedModes: AgentMode[] = ["report_only", "approval_required", "limited_autopilot"];
const allowedReportAccounts: ReportAccountKey[] = ["main", "test"];

export interface AppConfig {
  mode: AgentMode;
  account: ReportAccountKey;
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
  return getConfigForAccount(env, undefined);
}

export function getConfigForAccount(env: Env, account: string | undefined): AppConfig {
  const mode = env.AGENT_MODE ?? "report_only";
  if (!allowedModes.includes(mode)) {
    throw new Error(`Unsupported AGENT_MODE: ${mode}`);
  }
  const selectedAccount = resolveReportAccount(env, account);

  return {
    mode,
    account: selectedAccount.key,
    metaApiVersion: env.META_API_VERSION ?? "v21.0",
    metaAdAccountId: selectedAccount.accountId,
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

export function resolveLaunchAccount(env: Env, account: string | undefined): {
  key: string;
  accountId: string;
} {
  const selected = normalizeLaunchAccountKey(account ?? "test");
  if (selected === "main") {
    throw new Error("Creative launch is allowed only for non-main launch accounts.");
  }

  const envKey = `AD_ACCOUNT_${selected.toUpperCase()}` as keyof Env;
  const envVars = env as unknown as Record<string, string | undefined>;
  return {
    key: selected,
    accountId: requireEnv(envVars[String(envKey)] ?? fallbackLaunchAccount(env, selected), String(envKey))
  };
}

export function getOptionalConfig(env: Env): Partial<AppConfig> & { mode: AgentMode } {
  const mode = env.AGENT_MODE ?? "report_only";
  if (!allowedModes.includes(mode)) {
    throw new Error(`Unsupported AGENT_MODE: ${mode}`);
  }

  return {
    mode,
    account: "main",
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

function resolveReportAccount(env: Env, account: string | undefined): {
  key: ReportAccountKey;
  accountId: string;
} {
  if (!account) {
    return {
      key: "main",
      accountId: requireEnv(env.META_AD_ACCOUNT_ID, "META_AD_ACCOUNT_ID")
    };
  }

  const selected = normalizeReportAccountKey(account);
  if (selected === "main") {
    return {
      key: "main",
      accountId: requireEnv(env.AD_ACCOUNT_MAIN ?? env.META_AD_ACCOUNT_ID, "AD_ACCOUNT_MAIN")
    };
  }

  return {
    key: "test",
    accountId: requireEnv(env.AD_ACCOUNT_TEST ?? env.META_LAUNCH_AD_ACCOUNT_ID, "AD_ACCOUNT_TEST")
  };
}

function normalizeReportAccountKey(value: string): ReportAccountKey {
  if (allowedReportAccounts.includes(value as ReportAccountKey)) {
    return value as ReportAccountKey;
  }
  throw new Error("account must be one of: main, test");
}

function normalizeLaunchAccountKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[a-z0-9_]+$/.test(normalized)) {
    throw new Error("Launch account must contain only letters, numbers, and underscores.");
  }
  return normalized;
}

function fallbackLaunchAccount(env: Env, selected: string): string | undefined {
  if (selected === "test") {
    return env.META_LAUNCH_AD_ACCOUNT_ID ?? env.AD_ACCOUNT_TEST;
  }
  return undefined;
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
