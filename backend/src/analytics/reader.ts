import type { AppConfig } from "../config";
import type { AnalyticsDailySummary, AnalyticsPurchase, AttributionHealth, Env } from "../types";

const attributionFields = [
  "utm_campaign",
  "utm_content",
  "utm_source",
  "utm_medium",
  "campaign_id",
  "adset_id",
  "ad_id",
  "fbclid",
  "fbc",
  "fbp"
];

const identifierPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;

export async function readPurchases(
  env: Env,
  config: AppConfig,
  date: string
): Promise<{
  purchases: AnalyticsPurchase[];
  summary: AnalyticsDailySummary;
  health: AttributionHealth;
}> {
  const table = assertIdentifier(config.analyticsPurchasesTable, "ANALYTICS_PURCHASES_TABLE");
  const revenueColumn = assertIdentifier(config.analyticsRevenueColumn, "ANALYTICS_REVENUE_COLUMN");
  const dateColumn = assertIdentifier(
    config.analyticsPurchaseDateColumn,
    "ANALYTICS_PURCHASE_DATE_COLUMN"
  );

  const columns = await readTableColumns(env.ANALYTICS_DB, table);
  const health = buildAttributionHealth(columns);

  if (!columns.includes(dateColumn)) {
    throw new Error(`Analytics table ${table} is missing date column ${dateColumn}`);
  }

  const summarySql = `
    SELECT
      SUM(CASE WHEN first_paid = 1 THEN 1 ELSE 0 END) AS purchases,
      SUM(CASE WHEN paid = 1 THEN 1 ELSE 0 END) AS paid_events,
      SUM(CASE WHEN renewal = 1 THEN 1 ELSE 0 END) AS renewals,
      SUM(CASE WHEN cancel = 1 THEN 1 ELSE 0 END) AS cancels,
      SUM(COALESCE(${revenueColumn}, 0)) AS net_revenue,
      SUM(COALESCE(gross_revenue, 0)) AS gross_revenue
    FROM ${table}
    WHERE date(${dateColumn}) = ?
  `;

  const row = await env.ANALYTICS_DB.prepare(summarySql)
    .bind(date)
    .first<Record<string, unknown>>();

  return {
    purchases: [],
    summary: normalizeDailySummary(row),
    health
  };
}

async function readTableColumns(db: D1Database, table: string): Promise<string[]> {
  const { results } = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  return (results ?? []).map((row) => row.name);
}

function buildAttributionHealth(columns: string[]): AttributionHealth {
  const availableFields = attributionFields.filter((field) => columns.includes(field));
  const missingFields = attributionFields.filter((field) => !columns.includes(field));
  const canAttributeByAd = columns.includes("ad_id") || columns.includes("utm_content");
  const canAttributeByAdset = columns.includes("adset_id");
  const canAttributeByCampaign = columns.includes("campaign_id") || columns.includes("utm_campaign");

  return {
    availableFields,
    missingFields,
    canAttributeByAd,
    canAttributeByAdset,
    canAttributeByCampaign,
    mode: availableFields.length === 0 ? "blended_daily" : "entity",
    warning:
      availableFields.length === 0
        ? "Attribution mode: blended daily. Campaign/adset/ad-level attribution is not available because analytics DB does not contain campaign_id/adset_id/ad_id/utm/fbclid/fbc/fbp."
        : undefined
  };
}

function normalizeDailySummary(row: Record<string, unknown> | null): AnalyticsDailySummary {
  return {
    purchases: toNumber(row?.purchases),
    paidEvents: toNumber(row?.paid_events),
    renewals: toNumber(row?.renewals),
    cancels: toNumber(row?.cancels),
    netRevenue: toNumber(row?.net_revenue),
    grossRevenue: toNumber(row?.gross_revenue)
  };
}

function normalizePurchase(row: Record<string, unknown>): AnalyticsPurchase {
  return {
    id: String(row.id),
    purchased_at: String(row.purchased_at),
    revenue: Number(row.revenue ?? 0),
    utm_campaign: optionalString(row.utm_campaign),
    utm_content: optionalString(row.utm_content),
    utm_source: optionalString(row.utm_source),
    utm_medium: optionalString(row.utm_medium),
    campaign_id: optionalString(row.campaign_id),
    adset_id: optionalString(row.adset_id),
    ad_id: optionalString(row.ad_id),
    fbclid: optionalString(row.fbclid),
    fbc: optionalString(row.fbc),
    fbp: optionalString(row.fbp)
  };
}

function optionalString(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") {
    return undefined;
  }
  return String(value);
}

function toNumber(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function assertIdentifier(value: string, label: string): string {
  if (!identifierPattern.test(value)) {
    throw new Error(`${label} must be a simple SQL identifier`);
  }
  return value;
}
