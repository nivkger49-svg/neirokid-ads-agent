import type { AppConfig } from "../config";
import type { EntityLevel, MetaInsight } from "../types";

interface MetaPaging {
  next?: string;
}

interface MetaInsightsResponse {
  data?: MetaInsightsRow[];
  paging?: MetaPaging;
  error?: {
    message: string;
    type?: string;
    code?: number;
  };
}

type MetaInsightsRow = Record<string, string | MetaActionRow[] | undefined>;

interface MetaActionRow {
  action_type: string;
  value: string;
}

const fields = [
  "account_id",
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "clicks",
  "ctr",
  "cpm",
  "cpc",
  "actions",
  "cost_per_action_type",
  "action_values",
  "purchase_roas",
  "date_start",
  "date_stop"
];

export async function fetchDailyInsights(config: AppConfig, date: string): Promise<MetaInsight[]> {
  const levels: EntityLevel[] = ["campaign", "adset", "ad"];
  const batches = await Promise.all(levels.map((level) => fetchLevelInsights(config, level, date)));
  return batches.flat();
}

async function fetchLevelInsights(
  config: AppConfig,
  level: EntityLevel,
  date: string
): Promise<MetaInsight[]> {
  const results: MetaInsight[] = [];
  let url: string | undefined = buildInsightsUrl(config, level, date);

  while (url) {
    const response = await fetch(url);
    const payload = (await response.json()) as MetaInsightsResponse;

    if (!response.ok || payload.error) {
      throw new Error(
        `Meta Insights API failed for ${level}: ${payload.error?.message ?? response.statusText}`
      );
    }

    for (const row of payload.data ?? []) {
      results.push(normalizeInsight(config, level, row));
    }

    url = payload.paging?.next;
  }

  return results;
}

function buildInsightsUrl(config: AppConfig, level: EntityLevel, date: string): string {
  const base = `https://graph.facebook.com/${config.metaApiVersion}/${config.metaAdAccountId}/insights`;
  const url = new URL(base);
  url.searchParams.set("access_token", config.metaAccessToken);
  url.searchParams.set("level", level);
  url.searchParams.set("time_increment", "1");
  url.searchParams.set("fields", fields.join(","));
  url.searchParams.set("time_range", JSON.stringify({ since: date, until: date }));
  return url.toString();
}

function normalizeInsight(config: AppConfig, level: EntityLevel, row: MetaInsightsRow): MetaInsight {
  const spend = toNumber(row.spend);
  const actions = readActions(row.actions);
  const actionValues = readActions(row.action_values);
  const purchaseRoas = readActions(row.purchase_roas);
  const metaPurchases = pickPurchaseMetric(actions);
  const metaPurchaseValue = pickPurchaseMetric(actionValues);
  const metaRoas = firstPurchaseMetric(purchaseRoas) ?? (spend > 0 && metaPurchaseValue > 0 ? metaPurchaseValue / spend : null);
  return {
    account_id: normalizeAccountId(readString(row.account_id) ?? config.metaAdAccountId),
    level,
    campaign_id: readString(row.campaign_id),
    campaign_name: readString(row.campaign_name),
    adset_id: readString(row.adset_id),
    adset_name: readString(row.adset_name),
    ad_id: readString(row.ad_id),
    ad_name: readString(row.ad_name),
    spend,
    impressions: toInteger(row.impressions),
    clicks: toInteger(row.clicks),
    ctr: toNumber(row.ctr),
    cpm: toNumber(row.cpm),
    cpc: toNumber(row.cpc),
    actions,
    cost_per_action_type: readActions(row.cost_per_action_type),
    action_values: actionValues,
    purchase_roas: purchaseRoas,
    meta_purchases: metaPurchases > 0 ? metaPurchases : null,
    meta_purchase_value: metaPurchaseValue > 0 ? metaPurchaseValue : null,
    meta_cpa: metaPurchases > 0 ? spend / metaPurchases : null,
    meta_roas: metaRoas,
    date_start: readString(row.date_start) ?? "",
    date_stop: readString(row.date_stop) ?? ""
  };
}

function normalizeAccountId(value: string): string {
  return value.startsWith("act_") ? value : `act_${value}`;
}

function readString(value: string | MetaActionRow[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function readActions(value: string | MetaActionRow[] | undefined): MetaActionRow[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

function toNumber(value: string | MetaActionRow[] | undefined): number {
  if (typeof value !== "string") {
    return 0;
  }
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toInteger(value: string | MetaActionRow[] | undefined): number {
  return Math.trunc(toNumber(value));
}

function pickPurchaseMetric(rows: MetaActionRow[] | undefined): number {
  const candidates = rows ?? [];
  for (const actionType of purchaseActionPriority) {
    const row = candidates.find((candidate) => candidate.action_type === actionType);
    const value = toNumber(row?.value);
    if (value > 0) {
      return value;
    }
  }
  const fallback = candidates.find((candidate) => isPurchaseAction(candidate.action_type));
  return toNumber(fallback?.value);
}

function firstPurchaseMetric(rows: MetaActionRow[] | undefined): number | null {
  const row = (rows ?? []).find((candidate) => isPurchaseAction(candidate.action_type));
  if (!row) {
    return null;
  }
  const value = toNumber(row.value);
  return value > 0 ? value : null;
}

function isPurchaseAction(actionType: string): boolean {
  const normalized = actionType.toLowerCase();
  return normalized === "purchase" ||
    normalized.includes("purchase") ||
    normalized.includes("fb_pixel_purchase");
}

const purchaseActionPriority = [
  "offsite_conversion.fb_pixel_purchase",
  "purchase",
  "onsite_web_purchase",
  "web_in_store_purchase",
  "omni_purchase",
  "onsite_web_app_purchase",
  "web_app_in_store_purchase",
  "offsite_purchase_add_20_s_calls"
];
