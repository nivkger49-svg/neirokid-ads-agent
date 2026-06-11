import type { AppConfig } from "../config";
import type { AnalyticsPurchase, AttributionHealth, Env } from "../types";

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
): Promise<{ purchases: AnalyticsPurchase[]; health: AttributionHealth }> {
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

  const selectable = [
    columns.includes("id") ? "id" : `rowid AS id`,
    `${dateColumn} AS purchased_at`,
    columns.includes(revenueColumn) ? `${revenueColumn} AS revenue` : "0 AS revenue",
    ...attributionFields
      .filter((field) => columns.includes(field))
      .map((field) => `${field} AS ${field}`)
  ];

  const sql = `
    SELECT ${selectable.join(", ")}
    FROM ${table}
    WHERE date(${dateColumn}) = ?
  `;

  const { results } = await env.ANALYTICS_DB.prepare(sql).bind(date).all<Record<string, unknown>>();
  const purchases = (results ?? []).map(normalizePurchase);

  return { purchases, health };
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
    warning:
      availableFields.length === 0
        ? "No attribution fields found. Report can compare totals only."
        : undefined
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

function assertIdentifier(value: string, label: string): string {
  if (!identifierPattern.test(value)) {
    throw new Error(`${label} must be a simple SQL identifier`);
  }
  return value;
}
