#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv, parseArgs, requireValue, safeErrorMessage } from "./launch-preview.mjs";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const outputDir = join(rootDir, ".tmp", "history");
const outputJson = join(outputDir, "top-creative-insights-90d.json");
const outputMarkdown = join(outputDir, "top-creative-insights-90d.md");
const checkpointPath = join(outputDir, "top-creative-insights-checkpoint.json");

const metaFields = [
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

const defaultDelayMs = 300;
const defaultMaxAdsPerRun = 100;
const defaultLimit = 50;
const maxMetaRequests = 300;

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
  const delayMs = readInteger(args.delayMs || args["delay-ms"] || env.META_REQUEST_DELAY_MS || defaultDelayMs, "delayMs", 0, 10_000);
  const maxAds = readInteger(args.maxAds || args["max-ads"] || env.HISTORY_MAX_ADS_PER_RUN || defaultMaxAdsPerRun, "maxAds", 1, 100);
  const limit = readInteger(args.limit || defaultLimit, "limit", 1, 50);
  const datePreset = String(args["date-preset"] || "last_90d");
  const ctx = {
    apiVersion,
    token,
    requestCount: 0,
    delayMs,
    maxRequests: maxMetaRequests
  };

  mkdirSync(outputDir, { recursive: true });

  const account = await graphGet(ctx, `/${accountId}`, {
    fields: "id,name,currency,timezone_name,account_status,disable_reason"
  });

  const allInsights = await fetchAdInsights(ctx, {
    accountId,
    datePreset,
    maxAds
  });
  const eligibleInsights = allInsights
    .map(normalizeInsight)
    .filter((row) => row.spend > 50 && (row.metaPurchases ?? 0) >= 1)
    .sort((a, b) => (b.metaPurchases ?? 0) - (a.metaPurchases ?? 0) || a.metaCpa - b.metaCpa)
    .slice(0, limit);

  const rows = [];
  let creativeMissing = 0;
  for (const insight of eligibleInsights) {
    try {
      const ad = await fetchAdDetails(ctx, insight.adId);
      const normalizedAd = normalizeAd(ad);
      const analysis = analyzeCreative({
        insight,
        ad: normalizedAd
      });
      rows.push({
        insight,
        ad: normalizedAd,
        creativeMissing: !normalizedAd.creative.creativeId,
        analysis
      });
      if (!normalizedAd.creative.creativeId) {
        creativeMissing += 1;
      }
      saveCheckpoint({
        accountId,
        datePreset,
        requestCount: ctx.requestCount,
        processed: rows.length,
        totalEligible: eligibleInsights.length,
        lastAdId: insight.adId
      });
    } catch (error) {
      rows.push({
        insight,
        ad: null,
        creativeMissing: true,
        analysis: fallbackAnalysis(insight),
        error: safeErrorMessage(error)
      });
      creativeMissing += 1;
    }
  }

  const report = buildReport({
    account,
    accountId,
    datePreset,
    maxAds,
    limit,
    requestCount: ctx.requestCount,
    allInsights: allInsights.map(normalizeInsight),
    rows,
    creativeMissing
  });

  writeFileSync(outputJson, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(outputMarkdown, renderMarkdown(report));
  printSummary(report);
}

async function fetchAdInsights(ctx, input) {
  const rows = [];
  let next = buildGraphUrl(ctx, `/${input.accountId}/insights`, {
    level: "ad",
    fields: metaFields.join(","),
    date_preset: input.datePreset,
    time_increment: "all_days",
    sort: "spend_descending",
    limit: String(Math.min(input.maxAds, 100))
  });
  while (next && rows.length < input.maxAds) {
    const payload = await fetchJson(ctx, next);
    for (const row of payload.data ?? []) {
      if (toNumber(row.spend) > 0) {
        rows.push(row);
      }
      if (rows.length >= input.maxAds) break;
    }
    next = payload.paging?.next ?? null;
  }
  return rows.slice(0, input.maxAds);
}

async function fetchAdDetails(ctx, adId) {
  return graphGet(ctx, `/${adId}`, {
    fields: [
      "id",
      "name",
      "status",
      "effective_status",
      "created_time",
      "updated_time",
      "campaign{id,name,objective,status,effective_status,created_time,updated_time}",
      "adset{id,name,optimization_goal,bid_strategy,billing_event,status,effective_status,created_time,updated_time}",
      "creative{id,name,thumbnail_url,body,title,image_hash,image_url,video_id,call_to_action_type,link_url,object_story_spec,asset_feed_spec,degrees_of_freedom_spec}"
    ].join(",")
  });
}

async function graphGet(ctx, path, params) {
  return fetchJson(ctx, buildGraphUrl(ctx, path, params));
}

function buildGraphUrl(ctx, path, params) {
  const url = new URL(`https://graph.facebook.com/${ctx.apiVersion}${path}`);
  url.searchParams.set("access_token", ctx.token);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

async function fetchJson(ctx, url) {
  if (ctx.requestCount >= ctx.maxRequests) {
    throw new Error(`Stopped before Meta request limit: ${ctx.maxRequests}`);
  }
  if (ctx.requestCount > 0 && ctx.delayMs > 0) {
    await delay(ctx.delayMs);
  }
  ctx.requestCount += 1;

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
    if (isRateLimitError(error)) {
      saveCheckpoint({
        stopped: "rate_limit",
        requestCount: ctx.requestCount,
        error: sanitizeMetaError(error)
      });
      throw new Error(`Meta rate limit; stopped safely. ${formatMetaError(error)}`);
    }
    throw new Error(formatMetaError(error));
  }
  return payload;
}

function normalizeInsight(row) {
  const spend = toNumber(row.spend);
  const purchases = pickPurchaseMetric(row.actions);
  const purchaseValue = pickPurchaseMetric(row.action_values);
  const metaRoas = firstPurchaseMetric(row.purchase_roas) ?? (spend > 0 && purchaseValue > 0 ? purchaseValue / spend : null);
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
    metaRoas,
    dateStart: readString(row.date_start),
    dateStop: readString(row.date_stop)
  };
}

function normalizeAd(ad) {
  const creative = ad.creative ?? {};
  return {
    adId: ad.id ?? null,
    adName: ad.name ?? null,
    effectiveStatus: ad.effective_status ?? null,
    createdTime: ad.created_time ?? null,
    campaign: ad.campaign ? {
      campaignId: ad.campaign.id ?? null,
      campaignName: ad.campaign.name ?? null,
      objective: ad.campaign.objective ?? null,
      effectiveStatus: ad.campaign.effective_status ?? null
    } : null,
    adset: ad.adset ? {
      adsetId: ad.adset.id ?? null,
      adsetName: ad.adset.name ?? null,
      optimizationGoal: ad.adset.optimization_goal ?? null,
      bidStrategy: ad.adset.bid_strategy ?? null,
      effectiveStatus: ad.adset.effective_status ?? null
    } : null,
    creative: {
      creativeId: creative.id ?? null,
      creativeName: creative.name ?? null,
      body: creative.body ?? extractBody(creative.object_story_spec, creative.asset_feed_spec),
      headline: creative.title ?? extractHeadline(creative.object_story_spec, creative.asset_feed_spec),
      description: extractLinkDescription(creative.object_story_spec, creative.asset_feed_spec),
      ctaType: creative.call_to_action_type ?? extractCtaType(creative.object_story_spec, creative.asset_feed_spec),
      destinationUrl: creative.link_url ?? extractDestinationUrl(creative.object_story_spec, creative.asset_feed_spec),
      thumbnailUrl: creative.thumbnail_url ?? null,
      imageUrl: creative.image_url ?? null,
      imageHash: creative.image_hash ?? extractImageHash(creative.object_story_spec, creative.asset_feed_spec),
      videoId: creative.video_id ?? extractVideoId(creative.object_story_spec, creative.asset_feed_spec),
      objectStorySpec: creative.object_story_spec ?? null,
      assetFeedSpec: creative.asset_feed_spec ?? null,
      degreesOfFreedomSpec: creative.degrees_of_freedom_spec ?? null
    }
  };
}

function analyzeCreative(input) {
  const creative = input.ad.creative;
  const text = normalizeText([
    creative.body,
    creative.headline,
    creative.description,
    creative.creativeName,
    input.insight.adName
  ].filter(Boolean).join("\n"));
  const hook = firstMeaningfulLine(creative.body) ?? creative.headline ?? input.insight.adName;
  const pain = inferByRules(text, painRules, "unspecified pain");
  const angle = inferAngle(text, pain);
  const proof = inferByRules(text, proofRules, "creative claim / offer proof");
  const format = inferFormat(text, creative);
  const visual = inferVisual(text, creative);
  const offer = inferOffer(text);
  const confidenceScore = calculateConfidence({ text, pain, angle, hook, format, visual, creative });
  return {
    pain,
    angle,
    hook,
    proof,
    format,
    visual,
    offer,
    cta: creative.ctaType ?? "unknown",
    confidenceScore
  };
}

function fallbackAnalysis(insight) {
  return {
    pain: "unknown",
    angle: "unknown",
    hook: insight.adName,
    proof: "unknown",
    format: "unknown",
    visual: "creative missing",
    offer: "unknown",
    cta: "unknown",
    confidenceScore: 0
  };
}

function buildReport(input) {
  const selectedRows = input.rows;
  const uniqueCreatives = new Set(selectedRows.map((row) => row.ad?.creative?.creativeId).filter(Boolean));
  const summary = {
    accountId: input.accountId,
    accountName: input.account.name ?? null,
    currency: input.account.currency ?? null,
    timezoneName: input.account.timezone_name ?? null,
    datePreset: input.datePreset,
    metaRequests: input.requestCount,
    maxAdsScanned: input.maxAds,
    adsWithSpend: input.allInsights.length,
    adsSpendGt50: input.allInsights.filter((row) => row.spend > 50).length,
    adsPurchasesGte1: input.allInsights.filter((row) => (row.metaPurchases ?? 0) >= 1).length,
    adsMatchedFilter: selectedRows.length,
    uniqueCreatives: uniqueCreatives.size,
    creativesFetched: selectedRows.length - input.creativeMissing,
    creativesMissing: input.creativeMissing,
    uniquePain: uniqueCount(selectedRows.map((row) => row.analysis.pain)),
    uniqueAngles: uniqueCount(selectedRows.map((row) => row.analysis.angle)),
    uniqueHooks: uniqueCount(selectedRows.map((row) => row.analysis.hook)),
    uniqueFormats: uniqueCount(selectedRows.map((row) => row.analysis.format)),
    metaMutations: 0,
    dbWrites: 0
  };
  const topAds = selectedRows
    .sort((a, b) => (b.insight.metaPurchases ?? 0) - (a.insight.metaPurchases ?? 0) || a.insight.metaCpa - b.insight.metaCpa)
    .map((row) => ({
      adId: row.insight.adId,
      adName: row.insight.adName,
      creativeId: row.ad?.creative?.creativeId ?? null,
      spend: row.insight.spend,
      purchases: row.insight.metaPurchases,
      cpa: row.insight.metaCpa,
      roas: row.insight.metaRoas,
      ctr: row.insight.ctr,
      clicks: row.insight.clicks,
      campaignName: row.insight.campaignName,
      creativeMissing: row.creativeMissing,
      ...row.analysis
    }));
  return {
    ok: true,
    mode: "read_only_top_creative_insights",
    generatedAt: new Date().toISOString(),
    summary,
    topAds,
    topPain: aggregateConcept(topAds, "pain", 20),
    topAngles: aggregateConcept(topAds, "angle", 20),
    topHooks: aggregateConcept(topAds, "hook", 20),
    topFormats: aggregateConcept(topAds, "format", 20),
    topVisualConcepts: aggregateConcept(topAds, "visual", 20),
    outputs: {
      json: outputJson,
      markdown: outputMarkdown
    }
  };
}

function aggregateConcept(rows, key, limit) {
  const groups = new Map();
  for (const row of rows) {
    const value = String(row[key] ?? "unknown").trim() || "unknown";
    const current = groups.get(value) ?? {
      value,
      adsCount: 0,
      spend: 0,
      purchases: 0,
      purchaseValue: 0,
      clicks: 0,
      impressions: 0
    };
    current.adsCount += 1;
    current.spend += row.spend;
    current.purchases += row.purchases ?? 0;
    current.clicks += row.clicks;
    groups.set(value, current);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      cpa: group.purchases > 0 ? group.spend / group.purchases : null,
      roas: null
    }))
    .sort((a, b) => b.purchases - a.purchases || (a.cpa ?? Number.MAX_SAFE_INTEGER) - (b.cpa ?? Number.MAX_SAFE_INTEGER))
    .slice(0, limit);
}

function renderMarkdown(report) {
  const lines = [
    "# Main Meta Top Creative Insights",
    "",
    `Generated: ${report.generatedAt}`,
    `Account: ${report.summary.accountId} ${report.summary.accountName ?? ""}`.trim(),
    `Period: ${report.summary.datePreset}`,
    "",
    "## Summary",
    `- Ads scanned with spend: ${report.summary.adsWithSpend}`,
    `- Ads spend > $50: ${report.summary.adsSpendGt50}`,
    `- Ads matched spend > $50 and purchases >= 1: ${report.summary.adsMatchedFilter}`,
    `- Unique creatives: ${report.summary.uniqueCreatives}`,
    `- Creatives fetched: ${report.summary.creativesFetched}`,
    `- Creatives missing: ${report.summary.creativesMissing}`,
    `- Meta requests: ${report.summary.metaRequests}`,
    `- Meta mutations: ${report.summary.metaMutations}`,
    "",
    "## Top Ads",
    "| # | Ad | Spend | Purchases | CPA | ROAS | CTR | Pain | Angle | Hook | Format | Visual |",
    "|---|---|---:|---:|---:|---:|---:|---|---|---|---|---|",
    ...report.topAds.map((row, index) =>
      `| ${index + 1} | ${escapeCell(row.adName)} | ${fmt(row.spend)} | ${fmt(row.purchases)} | ${fmt(row.cpa)} | ${fmt(row.roas)} | ${fmt(row.ctr)}% | ${escapeCell(row.pain)} | ${escapeCell(row.angle)} | ${escapeCell(row.hook)} | ${escapeCell(row.format)} | ${escapeCell(row.visual)} |`
    ),
    "",
    renderConceptSection("Top Pain", report.topPain),
    renderConceptSection("Top Angles", report.topAngles),
    renderConceptSection("Top Hooks", report.topHooks),
    renderConceptSection("Top Formats", report.topFormats),
    renderConceptSection("Top Visual Concepts", report.topVisualConcepts)
  ];
  return `${lines.join("\n")}\n`;
}

function renderConceptSection(title, rows) {
  return [
    `## ${title}`,
    "| # | Concept | Ads | Spend | Purchases | CPA |",
    "|---|---|---:|---:|---:|---:|",
    ...rows.map((row, index) =>
      `| ${index + 1} | ${escapeCell(row.value)} | ${row.adsCount} | ${fmt(row.spend)} | ${fmt(row.purchases)} | ${fmt(row.cpa)} |`
    ),
    ""
  ].join("\n");
}

function printSummary(report) {
  console.log("Main Meta Top Creative Insights:");
  console.log(`- account: ${report.summary.accountId} ${report.summary.accountName ?? ""}`.trim());
  console.log(`- period: ${report.summary.datePreset}`);
  console.log(`- ads scanned with spend: ${report.summary.adsWithSpend}`);
  console.log(`- ads spend > $50: ${report.summary.adsSpendGt50}`);
  console.log(`- ads matched spend > $50 and purchases >= 1: ${report.summary.adsMatchedFilter}`);
  console.log(`- unique creatives: ${report.summary.uniqueCreatives}`);
  console.log(`- creatives fetched: ${report.summary.creativesFetched}`);
  console.log(`- creatives missing: ${report.summary.creativesMissing}`);
  console.log(`- unique pain: ${report.summary.uniquePain}`);
  console.log(`- unique angles: ${report.summary.uniqueAngles}`);
  console.log(`- unique hooks: ${report.summary.uniqueHooks}`);
  console.log(`- unique formats: ${report.summary.uniqueFormats}`);
  console.log(`- meta requests: ${report.summary.metaRequests}`);
  console.log(`- Meta mutations: ${report.summary.metaMutations}`);
  console.log(`- output JSON: ${outputJson}`);
  console.log(`- output Markdown: ${outputMarkdown}`);
  console.log("");
  console.log(JSON.stringify({
    ok: true,
    summary: report.summary,
    topAds: report.topAds.slice(0, 10),
    topPain: report.topPain.slice(0, 10),
    topAngles: report.topAngles.slice(0, 10),
    topHooks: report.topHooks.slice(0, 10),
    topFormats: report.topFormats.slice(0, 10),
    topVisualConcepts: report.topVisualConcepts.slice(0, 10)
  }, null, 2));
}

function saveCheckpoint(value) {
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(checkpointPath, `${JSON.stringify({
    ...value,
    updatedAt: new Date().toISOString()
  }, null, 2)}\n`);
}

const painRules = [
  [/відволіка|концентрац|уваг|екран|зосеред/i, "нестача уваги / концентрації"],
  [/крик|крич|істерик|плаче|зривається|зірватися/i, "емоційні зриви / істерики"],
  [/нервов|перевантаж|імпульс|заспок/i, "перевантаження нервової системи"],
  [/слуха|неслух|поведін/i, "непослух / поведінка"],
  [/карток|емоцій|що сказати/i, "емоційна грамотність / картки емоцій"],
  [/мама|безсил|втом|паніка/i, "втома мами / безсилля"],
  [/сон|засина/i, "сон / засинання"],
  [/садоч|школ/i, "адаптація садок / школа"]
];

const proofRules = [
  [/10 хв|7 хв|день|тижд|місяц/i, "часовий результат / щоденна практика"],
  [/відгук|мама|істор/i, "історія мами / кейс"],
  [/мозок|нервов|нейро/i, "пояснення через нервову систему"],
  [/100 карток|pdf|друкований/i, "конкретний продукт / набір"],
  [/спеціаліст|нейропсих/i, "експертність"]
];

function inferByRules(text, rules, fallback) {
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;
}

function inferAngle(text, pain) {
  if (/це не про поведінку|мозок|нервов|нейро/i.test(text)) {
    return "поведінка як сигнал нервової системи";
  }
  if (/10 хв|прост|гра|без екранів/i.test(text)) {
    return "просте щоденне рішення для мами";
  }
  if (/карток|емоцій|що сказати/i.test(text)) {
    return "готові слова і дії в емоційний момент";
  }
  if (/мама|безсил|паніка|втом/i.test(text)) {
    return "підтримка мами через проблему дитини";
  }
  return `${pain} як вирішувана проблема`;
}

function inferFormat(text, creative) {
  if (creative.imageHash && !creative.videoId) return "static poster";
  if (/я думала|моя дитина|ми почали|мені/i.test(text)) return "UGC / personal story";
  if (/поясн|мозок|нервов/i.test(text)) return "expert explainer";
  if (/карток|pdf|набір/i.test(text)) return "product offer";
  if (creative.videoId) return "video / problem-solution";
  return "unknown";
}

function inferVisual(text, creative) {
  if (creative.imageHash && !creative.videoId) return "static image/poster";
  if (creative.videoId && /карток|pdf|набір/i.test(text)) return "product/card demo video";
  if (creative.videoId && /мама|моя дитина|я думала/i.test(text)) return "mother story video";
  if (creative.videoId) return "video creative";
  return "creative asset unavailable";
}

function inferOffer(text) {
  if (/карток|pdf|друкований/i.test(text)) return "картки емоцій";
  if (/neirokid|нейроігри|нейровправ/i.test(text)) return "Нейровправи / NeiroKid";
  return "unknown offer";
}

function calculateConfidence(input) {
  let score = 0;
  if (input.text.length > 40) score += 0.25;
  if (input.hook) score += 0.15;
  if (input.pain !== "unspecified pain") score += 0.15;
  if (input.angle) score += 0.15;
  if (input.format !== "unknown") score += 0.1;
  if (input.visual !== "creative asset unavailable") score += 0.1;
  if (input.creative.creativeId) score += 0.1;
  return Number(Math.min(score, 1).toFixed(2));
}

function firstMeaningfulLine(value) {
  return String(value ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) ?? null;
}

function normalizeText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function uniqueCount(values) {
  return new Set(values.filter(Boolean)).size;
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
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
  if (!raw) return "";
  return raw.startsWith("act_") ? raw : `act_${raw}`;
}

function pickPurchaseMetric(rows) {
  const candidates = rows ?? [];
  for (const actionType of purchaseActionPriority) {
    const row = candidates.find((candidate) => candidate.action_type === actionType);
    const value = toNumber(row?.value);
    if (value > 0) return value;
  }
  const fallback = candidates.find((candidate) => isPurchaseAction(candidate.action_type));
  return toNumber(fallback?.value);
}

function firstPurchaseMetric(rows) {
  const row = (rows ?? []).find((candidate) => isPurchaseAction(candidate.action_type));
  if (!row) return null;
  const value = toNumber(row.value);
  return value > 0 ? value : null;
}

function isPurchaseAction(actionType) {
  const normalized = String(actionType ?? "").toLowerCase();
  return normalized === "purchase" || normalized.includes("purchase") || normalized.includes("fb_pixel_purchase");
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

function isRateLimitError(error) {
  const code = Number(error.code);
  const subcode = Number(error.error_subcode);
  return [4, 17, 32, 613, 80004].includes(code) || [2446079, 1487390].includes(subcode);
}

function formatMetaError(error) {
  return [
    "Meta API error",
    error.message ? `message=${error.message}` : null,
    error.code ? `code=${error.code}` : null,
    error.error_subcode ? `subcode=${error.error_subcode}` : null,
    error.error_user_title ? `title=${error.error_user_title}` : null,
    error.error_user_msg ? `user_msg=${error.error_user_msg}` : null
  ].filter(Boolean).join(" | ");
}

function sanitizeMetaError(error) {
  return {
    message: error.message ?? null,
    code: error.code ?? null,
    subcode: error.error_subcode ?? null
  };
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

function readInteger(value, name, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

function fmt(value) {
  if (value === null || value === undefined) return "n/a";
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function escapeCell(value) {
  return String(value ?? "n/a").replace(/\|/g, "\\|").replace(/\s+/g, " ").slice(0, 180);
}
