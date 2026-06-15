#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv, parseArgs, requireValue, safeErrorMessage } from "./launch-preview.mjs";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const outputDir = join(rootDir, ".tmp", "history");
const defaultFields = [
  "account_id",
  "account_name",
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "reach",
  "clicks",
  "ctr",
  "cpc",
  "cpm",
  "actions",
  "action_values",
  "cost_per_action_type",
  "purchase_roas",
  "date_start",
  "date_stop"
];

if (resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(safeErrorMessage(error));
    process.exit(1);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = loadEnv();
  const token = requireValue(env.META_ACCESS_TOKEN, "META_ACCESS_TOKEN");
  const accountId = normalizeAccountId(env.AD_ACCOUNT_MAIN || env.META_AD_ACCOUNT_ID);
  const apiVersion = env.META_API_VERSION || "v21.0";
  const limit = readLimit(args.limit || "50");
  const datePreset = String(args["date-preset"] || "last_30d");

  const account = await graphGet({
    apiVersion,
    path: `/${accountId}`,
    token,
    params: {
      fields: "id,name,currency,timezone_name,account_status,disable_reason"
    }
  });

  const insights = await fetchTopAdInsights({
    apiVersion,
    accountId,
    token,
    datePreset,
    limit
  });

  const enriched = [];
  for (const row of insights) {
    const adId = readString(row.ad_id);
    if (!adId) {
      continue;
    }
    const ad = await fetchAdDetails({ apiVersion, token, adId });
    enriched.push({
      insight: normalizeInsight(row),
      ad: normalizeAd(ad)
    });
  }

  const creativeFieldAvailability = summarizeCreativeFields(enriched);
  const insightFieldAvailability = summarizeInsightFields(insights);
  const result = {
    ok: true,
    mode: "read_only_discovery",
    metaCalls: {
      mutations: 0,
      writes: 0
    },
    account: {
      accountId,
      accountName: account.name ?? null,
      currency: account.currency ?? null,
      timezoneName: account.timezone_name ?? null,
      accountStatus: account.account_status ?? null,
      disableReason: account.disable_reason ?? null,
      business: null
    },
    query: {
      datePreset,
      limit,
      selectedAds: enriched.length,
      rule: "Top ads by spend with spend > 0"
    },
    availability: {
      creativeFields: creativeFieldAvailability,
      insightFields: insightFieldAvailability,
      metaPurchasesAvailable: insightFieldAvailability.metaPurchasesRows > 0,
      metaPurchaseValueAvailable: insightFieldAvailability.metaPurchaseValueRows > 0,
      metaRoasAvailable: insightFieldAvailability.metaRoasRows > 0
    },
    sampleAds: enriched.slice(0, 5),
    ads: enriched
  };

  mkdirSync(outputDir, { recursive: true });
  const outputPath = join(outputDir, "main-account-discovery.json");
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`);

  printSummary(result, outputPath);
}

async function fetchTopAdInsights(input) {
  const rows = [];
  let next = buildGraphUrl({
    apiVersion: input.apiVersion,
    path: `/${input.accountId}/insights`,
    token: input.token,
    params: {
      level: "ad",
      fields: defaultFields.join(","),
      date_preset: input.datePreset,
      time_increment: "all_days",
      sort: "spend_descending",
      limit: String(input.limit)
    }
  });

  while (next && rows.length < input.limit) {
    const payload = await fetchJson(next);
    for (const row of payload.data ?? []) {
      if (toNumber(row.spend) > 0) {
        rows.push(row);
      }
      if (rows.length >= input.limit) {
        break;
      }
    }
    next = payload.paging?.next;
  }
  return rows;
}

async function fetchAdDetails(input) {
  return graphGet({
    apiVersion: input.apiVersion,
    path: `/${input.adId}`,
    token: input.token,
    params: {
      fields: [
        "id",
        "name",
        "status",
        "effective_status",
        "created_time",
        "updated_time",
        "campaign{id,name,objective,status,effective_status,created_time,updated_time}",
        "adset{id,name,optimization_goal,bid_strategy,billing_event,status,effective_status,created_time,updated_time}",
        "creative{id,name,thumbnail_url,body,title,image_hash,video_id,call_to_action_type,link_url,object_story_spec,asset_feed_spec}"
      ].join(",")
    }
  });
}

async function graphGet(input) {
  const url = buildGraphUrl(input);
  return fetchJson(url);
}

function buildGraphUrl(input) {
  const url = new URL(`https://graph.facebook.com/${input.apiVersion}${input.path}`);
  url.searchParams.set("access_token", input.token);
  for (const [key, value] of Object.entries(input.params ?? {})) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

async function fetchJson(url) {
  const response = await fetch(url);
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Meta API returned non-JSON response. HTTP ${response.status}. Body preview: ${text.replace(/\s+/g, " ").slice(0, 180)}`);
  }
  if (!response.ok || payload.error) {
    const error = payload.error ?? {};
    throw new Error([
      "Meta API error",
      error.message ? `message=${error.message}` : null,
      error.code ? `code=${error.code}` : null,
      error.error_subcode ? `subcode=${error.error_subcode}` : null,
      error.error_user_title ? `title=${error.error_user_title}` : null,
      error.error_user_msg ? `user_msg=${error.error_user_msg}` : null
    ].filter(Boolean).join(" | "));
  }
  return payload;
}

function normalizeInsight(row) {
  const spend = toNumber(row.spend);
  const clicks = toNumber(row.clicks);
  const purchases = pickPurchaseMetric(row.actions);
  const purchaseValue = pickPurchaseMetric(row.action_values);
  const roas = firstPurchaseMetric(row.purchase_roas) ?? (spend > 0 && purchaseValue > 0 ? purchaseValue / spend : null);
  return {
    accountId: normalizeAccountId(readString(row.account_id)),
    accountName: readString(row.account_name),
    campaignId: readString(row.campaign_id),
    campaignName: readString(row.campaign_name),
    adsetId: readString(row.adset_id),
    adsetName: readString(row.adset_name),
    adId: readString(row.ad_id),
    adName: readString(row.ad_name),
    spend,
    impressions: toInteger(row.impressions),
    reach: toInteger(row.reach),
    clicks: toInteger(row.clicks),
    ctr: toNumber(row.ctr),
    cpc: toNumber(row.cpc),
    cpm: toNumber(row.cpm),
    metaPurchases: purchases > 0 ? purchases : null,
    metaPurchaseValue: purchaseValue > 0 ? purchaseValue : null,
    metaCpa: purchases > 0 ? spend / purchases : null,
    metaRoas: roas,
    hasActions: Array.isArray(row.actions),
    hasActionValues: Array.isArray(row.action_values),
    hasCostPerActionType: Array.isArray(row.cost_per_action_type),
    hasPurchaseRoas: Array.isArray(row.purchase_roas),
    dateStart: readString(row.date_start),
    dateStop: readString(row.date_stop)
  };
}

function normalizeAd(ad) {
  const creative = ad.creative ?? {};
  return {
    adId: ad.id ?? null,
    adName: ad.name ?? null,
    status: ad.status ?? null,
    effectiveStatus: ad.effective_status ?? null,
    createdTime: ad.created_time ?? null,
    updatedTime: ad.updated_time ?? null,
    campaign: ad.campaign ? {
      campaignId: ad.campaign.id ?? null,
      campaignName: ad.campaign.name ?? null,
      objective: ad.campaign.objective ?? null,
      status: ad.campaign.status ?? null,
      effectiveStatus: ad.campaign.effective_status ?? null,
      createdTime: ad.campaign.created_time ?? null,
      updatedTime: ad.campaign.updated_time ?? null
    } : null,
    adset: ad.adset ? {
      adsetId: ad.adset.id ?? null,
      adsetName: ad.adset.name ?? null,
      optimizationGoal: ad.adset.optimization_goal ?? null,
      bidStrategy: ad.adset.bid_strategy ?? null,
      billingEvent: ad.adset.billing_event ?? null,
      status: ad.adset.status ?? null,
      effectiveStatus: ad.adset.effective_status ?? null,
      createdTime: ad.adset.created_time ?? null,
      updatedTime: ad.adset.updated_time ?? null
    } : null,
    creative: {
      creativeId: creative.id ?? null,
      creativeName: creative.name ?? null,
      videoId: creative.video_id ?? extractVideoId(creative.object_story_spec, creative.asset_feed_spec),
      imageHash: creative.image_hash ?? extractImageHash(creative.object_story_spec, creative.asset_feed_spec),
      thumbnailUrl: creative.thumbnail_url ?? null,
      body: creative.body ?? extractBody(creative.object_story_spec, creative.asset_feed_spec),
      headline: creative.title ?? extractHeadline(creative.object_story_spec, creative.asset_feed_spec),
      linkDescription: extractLinkDescription(creative.object_story_spec, creative.asset_feed_spec),
      ctaType: creative.call_to_action_type ?? extractCtaType(creative.object_story_spec, creative.asset_feed_spec),
      destinationUrl: creative.link_url ?? extractDestinationUrl(creative.object_story_spec, creative.asset_feed_spec),
      hasObjectStorySpec: Boolean(creative.object_story_spec),
      hasAssetFeedSpec: Boolean(creative.asset_feed_spec),
      objectStorySpec: creative.object_story_spec ?? null,
      assetFeedSpec: creative.asset_feed_spec ?? null
    }
  };
}

function summarizeCreativeFields(rows) {
  const fields = [
    "creativeId",
    "videoId",
    "imageHash",
    "thumbnailUrl",
    "body",
    "headline",
    "linkDescription",
    "ctaType",
    "destinationUrl",
    "hasObjectStorySpec",
    "hasAssetFeedSpec"
  ];
  return Object.fromEntries(fields.map((field) => [
    field,
    rows.filter((row) => Boolean(row.ad.creative?.[field])).length
  ]));
}

function summarizeInsightFields(rows) {
  return {
    rows: rows.length,
    actionsRows: rows.filter((row) => Array.isArray(row.actions)).length,
    actionValuesRows: rows.filter((row) => Array.isArray(row.action_values)).length,
    costPerActionTypeRows: rows.filter((row) => Array.isArray(row.cost_per_action_type)).length,
    purchaseRoasRows: rows.filter((row) => Array.isArray(row.purchase_roas)).length,
    metaPurchasesRows: rows.filter((row) => pickPurchaseMetric(row.actions) > 0).length,
    metaPurchaseValueRows: rows.filter((row) => pickPurchaseMetric(row.action_values) > 0).length,
    metaRoasRows: rows.filter((row) => firstPurchaseMetric(row.purchase_roas) !== null).length
  };
}

function printSummary(result, outputPath) {
  console.log("Main account historical discovery:");
  console.log(`- account: ${result.account.accountId} ${result.account.accountName ?? ""}`.trim());
  console.log(`- currency: ${result.account.currency ?? "unknown"}`);
  console.log(`- timezone: ${result.account.timezoneName ?? "unknown"}`);
  console.log(`- selected ads with spend > 0: ${result.query.selectedAds}`);
  console.log(`- creative fields available: ${JSON.stringify(result.availability.creativeFields)}`);
  console.log(`- insight fields available: ${JSON.stringify(result.availability.insightFields)}`);
  console.log(`- output: ${outputPath}`);
  console.log("- Meta mutations: 0");
  console.log("");
  console.log(JSON.stringify({
    ok: true,
    account: result.account,
    selectedAds: result.query.selectedAds,
    availability: result.availability,
    sampleAds: result.sampleAds.map((row) => ({
      adId: row.insight.adId,
      adName: row.insight.adName,
      spend: row.insight.spend,
      clicks: row.insight.clicks,
      ctr: row.insight.ctr,
      metaPurchases: row.insight.metaPurchases,
      metaCpa: row.insight.metaCpa,
      creative: {
        creativeId: row.ad.creative.creativeId,
        videoId: row.ad.creative.videoId,
        imageHash: row.ad.creative.imageHash,
        thumbnailUrl: row.ad.creative.thumbnailUrl,
        body: row.ad.creative.body,
        headline: row.ad.creative.headline,
        ctaType: row.ad.creative.ctaType
      }
    }))
  }, null, 2));
}

function extractVideoId(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.video_data?.video_id ??
    objectStorySpec?.link_data?.child_attachments?.find((item) => item.video_id)?.video_id ??
    assetFeedSpec?.videos?.[0]?.video_id ??
    null;
}

function extractImageHash(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.link_data?.image_hash ??
    assetFeedSpec?.images?.[0]?.hash ??
    null;
}

function extractBody(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.video_data?.message ??
    objectStorySpec?.link_data?.message ??
    assetFeedSpec?.bodies?.[0]?.text ??
    null;
}

function extractHeadline(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.video_data?.title ??
    objectStorySpec?.link_data?.name ??
    assetFeedSpec?.titles?.[0]?.text ??
    null;
}

function extractLinkDescription(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.video_data?.link_description ??
    objectStorySpec?.link_data?.description ??
    assetFeedSpec?.descriptions?.[0]?.text ??
    null;
}

function extractCtaType(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.video_data?.call_to_action?.type ??
    objectStorySpec?.link_data?.call_to_action?.type ??
    assetFeedSpec?.call_to_action_types?.[0] ??
    null;
}

function extractDestinationUrl(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.video_data?.call_to_action?.value?.link ??
    objectStorySpec?.link_data?.call_to_action?.value?.link ??
    objectStorySpec?.link_data?.link ??
    assetFeedSpec?.link_urls?.[0]?.website_url ??
    null;
}

function normalizeAccountId(value) {
  const raw = readString(value);
  if (!raw) {
    return "";
  }
  return raw.startsWith("act_") ? raw : `act_${raw}`;
}

function readString(value) {
  return typeof value === "string" ? value : null;
}

function toNumber(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toInteger(value) {
  return Math.trunc(toNumber(value));
}

function pickPurchaseMetric(rows) {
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

function firstPurchaseMetric(rows) {
  const row = (rows ?? []).find((candidate) => isPurchaseAction(candidate.action_type));
  if (!row) {
    return null;
  }
  const value = toNumber(row.value);
  return value > 0 ? value : null;
}

function isPurchaseAction(actionType) {
  const normalized = String(actionType ?? "").toLowerCase();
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

function readLimit(value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new Error("limit must be an integer between 1 and 100.");
  }
  return parsed;
}
