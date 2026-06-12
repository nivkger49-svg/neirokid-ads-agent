import type { AppConfig } from "../config";
import type { EntityLevel, MetaInsight } from "../types";

interface MetaPaging {
  next?: string;
}

interface MetaInsightsResponse {
  data?: Array<Record<string, string>>;
  paging?: MetaPaging;
  error?: {
    message: string;
    type?: string;
    code?: number;
  };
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

function normalizeInsight(config: AppConfig, level: EntityLevel, row: Record<string, string>): MetaInsight {
  return {
    account_id: normalizeAccountId(row.account_id ?? config.metaAdAccountId),
    level,
    campaign_id: row.campaign_id,
    campaign_name: row.campaign_name,
    adset_id: row.adset_id,
    adset_name: row.adset_name,
    ad_id: row.ad_id,
    ad_name: row.ad_name,
    spend: toNumber(row.spend),
    impressions: toInteger(row.impressions),
    clicks: toInteger(row.clicks),
    ctr: toNumber(row.ctr),
    cpm: toNumber(row.cpm),
    cpc: toNumber(row.cpc),
    date_start: row.date_start,
    date_stop: row.date_stop
  };
}

function normalizeAccountId(value: string): string {
  return value.startsWith("act_") ? value : `act_${value}`;
}

function toNumber(value: string | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toInteger(value: string | undefined): number {
  return Math.trunc(toNumber(value));
}
