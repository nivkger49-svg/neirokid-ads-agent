#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv, loadWorkerUrl, parseArgs, requireValue, safeErrorMessage, workerPost } from "./launch-preview.mjs";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const historyDir = join(rootDir, "creatives", "history");
const tmpDir = join(rootDir, ".tmp", "history");
const outputJson = join(tmpDir, "historical-winners-brain-flow.json");
const outputMarkdown = join(tmpDir, "historical-winners-brain-flow.md");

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
const defaultLimit = 30;
const maxMetaRequests = 300;
const maxMediaBytes = 50 * 1024 * 1024;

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
  const syncBrain = readBoolean(args["sync-brain"] ?? false);
  const datePreset = String(args["date-preset"] || "last_90d");
  const delayMs = readInteger(args.delayMs || args["delay-ms"] || env.META_REQUEST_DELAY_MS || defaultDelayMs, "delayMs", 0, 10_000);
  const maxAds = readInteger(args.maxAds || args["max-ads"] || env.HISTORY_MAX_ADS_PER_RUN || defaultMaxAdsPerRun, "maxAds", 1, 100);
  const limit = readInteger(args.limit || defaultLimit, "limit", 1, 50);
  const ctx = { apiVersion, token, requestCount: 0, delayMs, maxRequests: maxMetaRequests };

  mkdirSync(historyDir, { recursive: true });
  mkdirSync(tmpDir, { recursive: true });

  const account = await graphGet(ctx, `/${accountId}`, {
    fields: "id,name,currency,timezone_name,account_status,disable_reason"
  });
  const insights = await fetchAdInsights(ctx, { accountId, datePreset, maxAds });
  const winners = insights
    .map(normalizeInsight)
    .filter((row) => row.spend > 50 && (row.metaPurchases ?? 0) >= 1)
    .sort((a, b) => (b.metaPurchases ?? 0) - (a.metaPurchases ?? 0) || (a.metaCpa ?? Number.MAX_SAFE_INTEGER) - (b.metaCpa ?? Number.MAX_SAFE_INTEGER))
    .slice(0, limit);

  const worker = syncBrain ? {
    workerUrl: loadWorkerUrl(env),
    apiKey: requireValue(env.REPORT_API_KEY, "REPORT_API_KEY"),
    hypotheses: await workerGet(loadWorkerUrl(env), requireValue(env.REPORT_API_KEY, "REPORT_API_KEY"), "/hypotheses?limit=200")
      .then((response) => response.rows ?? [])
      .catch(() => [])
  } : null;

  const rows = [];
  for (const insight of winners) {
    const row = await importWinner(ctx, insight, worker);
    rows.push(row);
  }

  const report = buildReport({
    account,
    accountId,
    datePreset,
    maxAds,
    limit,
    syncBrain,
    requestCount: ctx.requestCount,
    scanned: insights.map(normalizeInsight),
    rows
  });

  writeFileSync(outputJson, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(outputMarkdown, renderMarkdown(report));
  printSummary(report);
}

async function importWinner(ctx, insight, worker) {
  const ad = normalizeAd(await fetchAdDetails(ctx, insight.adId));
  const creativeId = ad.creative.creativeId || `ad_${insight.adId}`;
  const creativeDir = join(historyDir, safePathSegment(creativeId));
  mkdirSync(creativeDir, { recursive: true });

  const videoAsset = ad.creative.videoId
    ? await fetchVideoAsset(ctx, ad.creative.videoId).catch((error) => ({ error: safeErrorMessage(error) }))
    : null;
  const media = await downloadCreativeMedia({
    creativeDir,
    creative: ad.creative,
    videoAsset
  });
  const analysis = analyzeCreative({ insight, ad, media });
  const registryPayload = buildRegistryPayload({ insight, ad, analysis, media });
  const metadata = {
    importedAt: new Date().toISOString(),
    importMode: "historical_winners_brain_flow",
    source: "main_meta_account_read_only",
    account: {
      accountId: insight.accountId,
      accountName: insight.accountName
    },
    performance: performancePayload(insight),
    ad,
    analysis,
    media,
    registryPayload,
    metaMutations: 0
  };
  writeFileSync(join(creativeDir, "metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`);

  let sync = {
    brainSynced: false,
    creativeStatus: "not_synced",
    hypothesisId: null,
    hypothesisNumber: null,
    creativeMappingId: null,
    hypothesisMappingId: null
  };

  if (worker) {
    sync = await syncWinnerToBrain(worker, {
      registryPayload,
      insight,
      ad,
      analysis
    });
  }

  return {
    creativeId,
    adId: insight.adId,
    adName: insight.adName,
    campaignId: insight.campaignId,
    campaignName: insight.campaignName,
    adsetId: insight.adsetId,
    adsetName: insight.adsetName,
    localDir: creativeDir,
    performance: performancePayload(insight),
    media,
    analysis,
    sync
  };
}

async function syncWinnerToBrain(worker, input) {
  const creative = await workerPost(worker.workerUrl, worker.apiKey, "/creative/register", input.registryPayload)
    .then((response) => response.creative);
  const match = findHypothesisMatch(worker.hypotheses, input.analysis);
  const hypothesis = match ?? await workerPost(worker.workerUrl, worker.apiKey, "/hypotheses/register", {
    pain: input.analysis.pain,
    angle: input.analysis.angle,
    hook: input.analysis.hook,
    proof: input.analysis.proof,
    format: input.analysis.format,
    visual: input.analysis.visual,
    offer: input.analysis.offer,
    cta: input.analysis.cta,
    testGoal: "HOOK",
    status: "TESTING",
    notes: `Historical Meta winner import. Source ad ${input.insight.adId}. Spend ${fmt(input.insight.spend)}, purchases ${fmt(input.insight.metaPurchases)}, CPA ${fmt(input.insight.metaCpa)}.`
  }).then((response) => response.hypothesis);
  if (!match) {
    worker.hypotheses.unshift(hypothesis);
  }
  const hypothesisMapping = await workerPost(worker.workerUrl, worker.apiKey, `/hypotheses/${encodeURIComponent(hypothesis.id)}/link-creative`, {
    creativeId: input.registryPayload.creativeId
  });
  const creativeMapping = await workerPost(worker.workerUrl, worker.apiKey, "/creative/map-meta", {
    creativeId: input.registryPayload.creativeId,
    campaignId: input.insight.campaignId,
    adsetId: input.insight.adsetId,
    adId: input.insight.adId,
    ...(input.ad.creative.videoId ? { metaVideoId: input.ad.creative.videoId } : {})
  });
  return {
    brainSynced: true,
    creativeStatus: creative.status,
    hypothesisId: hypothesis.id,
    hypothesisNumber: hypothesis.hypothesisNumber,
    creativeMappingId: creativeMapping.mapping?.id ?? null,
    hypothesisMappingId: hypothesisMapping.mapping?.id ?? null
  };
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
      if (toNumber(row.spend) > 0) rows.push(row);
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

async function fetchVideoAsset(ctx, videoId) {
  return graphGet(ctx, `/${videoId}`, {
    fields: "id,source,picture,thumbnails"
  });
}

async function downloadCreativeMedia(input) {
  const media = {
    downloaded: [],
    skipped: [],
    errors: [],
    mediaMissing: false,
    thumbnailUrl: input.creative.thumbnailUrl ?? null,
    imageUrl: input.creative.imageUrl ?? input.creative.objectStorySpec?.video_data?.image_url ?? null,
    videoId: input.creative.videoId ?? null,
    videoSourceAvailable: Boolean(input.videoAsset?.source),
    videoPictureUrl: input.videoAsset?.picture ?? null
  };
  const candidates = [
    { label: "thumbnail", url: media.thumbnailUrl, filename: "thumbnail.jpg" },
    { label: "image", url: media.imageUrl, filename: "image.jpg" },
    { label: "video_preview", url: media.videoPictureUrl, filename: "video_preview.jpg" },
    { label: "video", url: input.videoAsset?.source, filename: "video.mp4", maxBytes: maxMediaBytes }
  ];
  for (const candidate of candidates) {
    if (!candidate.url) {
      media.skipped.push({ label: candidate.label, reason: "not_available" });
      continue;
    }
    const result = await downloadFile(candidate.url, join(input.creativeDir, candidate.filename), {
      maxBytes: candidate.maxBytes ?? 8 * 1024 * 1024
    });
    if (result.ok) {
      media.downloaded.push({ label: candidate.label, file: candidate.filename, bytes: result.bytes });
    } else {
      media.errors.push({ label: candidate.label, error: result.error });
    }
  }
  media.mediaMissing = media.downloaded.length === 0;
  return media;
}

async function downloadFile(url, filePath, options) {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (contentLength > options.maxBytes) {
      return { ok: false, error: `skipped_large_file_${contentLength}_bytes` };
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > options.maxBytes) {
      return { ok: false, error: `skipped_large_file_${bytes.length}_bytes` };
    }
    writeFileSync(filePath, bytes);
    return { ok: true, bytes: bytes.length };
  } catch (error) {
    return { ok: false, error: safeErrorMessage(error) };
  }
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

function buildRegistryPayload(input) {
  const creativeId = input.ad.creative.creativeId || `ad_${input.insight.adId}`;
  return {
    creativeId,
    title: input.ad.creative.headline || input.insight.adName || creativeId,
    hook: input.analysis.hook,
    pain: input.analysis.pain,
    angle: input.analysis.angle,
    format: input.analysis.format,
    offer: input.analysis.offer,
    cta: input.analysis.cta,
    language: "UA",
    notes: [
      "Historical Meta winner import from main account.",
      "Meta-attributed performance only. No NeiroKid internal purchase, revenue, LTV, renewal, cancel, or cohort attribution is used.",
      `Ad: ${input.insight.adName} (${input.insight.adId})`,
      `Campaign: ${input.insight.campaignName} (${input.insight.campaignId})`,
      `Adset: ${input.insight.adsetName} (${input.insight.adsetId})`,
      `Spend: ${fmt(input.insight.spend)} USD`,
      `Purchases: ${fmt(input.insight.metaPurchases)}`,
      `CPA: ${fmt(input.insight.metaCpa)} USD`,
      `CTR: ${fmt(input.insight.ctr)}%`,
      `ROAS: ${fmt(input.insight.metaRoas)}`,
      `Downloaded media: ${input.media.downloaded.map((item) => item.file).join(", ") || "none"}`,
      input.ad.creative.body ? `Creative body:\n${input.ad.creative.body}` : null
    ].filter(Boolean).join("\n"),
    status: "TESTING",
    sourceFile: `history/${creativeId}/metadata.json`,
    metaVideoId: input.ad.creative.videoId ?? undefined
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
  const visual = inferVisual(text, creative, input.media);
  const offer = inferOffer(text);
  const confidenceScore = calculateConfidence({ text, pain, angle, hook, format, visual, creative, media: input.media });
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

function buildReport(input) {
  const mediaDownloaded = input.rows.filter((row) => row.media.downloaded.length > 0).length;
  const videosDownloaded = input.rows.filter((row) => row.media.downloaded.some((item) => item.label === "video")).length;
  return {
    ok: true,
    mode: "historical_winners_existing_brain_flow",
    generatedAt: new Date().toISOString(),
    summary: {
      accountId: input.accountId,
      accountName: input.account.name ?? null,
      currency: input.account.currency ?? null,
      timezoneName: input.account.timezone_name ?? null,
      datePreset: input.datePreset,
      maxAdsScanned: input.maxAds,
      adsWithSpend: input.scanned.length,
      adsSpendGt50: input.scanned.filter((row) => row.spend > 50).length,
      adsMatchedFilter: input.rows.length,
      uniqueCreatives: new Set(input.rows.map((row) => row.creativeId)).size,
      mediaDownloaded,
      mediaMissing: input.rows.length - mediaDownloaded,
      videosDownloaded,
      syncBrain: input.syncBrain,
      syncedCreatives: input.rows.filter((row) => row.sync.brainSynced).length,
      metaRequests: input.requestCount,
      metaMutations: 0,
      newMigrations: 0,
      newHistoricalTables: 0
    },
    topCreatives: input.rows.map((row) => ({
      creativeId: row.creativeId,
      adId: row.adId,
      adName: row.adName,
      campaignName: row.campaignName,
      localDir: row.localDir,
      performance: row.performance,
      media: row.media,
      analysis: row.analysis,
      sync: row.sync
    })),
    topPain: aggregateConcept(input.rows, "pain", 20),
    topAngles: aggregateConcept(input.rows, "angle", 20),
    topHooks: aggregateConcept(input.rows, "hook", 20),
    topFormats: aggregateConcept(input.rows, "format", 20),
    topVisualConcepts: aggregateConcept(input.rows, "visual", 20),
    outputs: {
      json: outputJson,
      markdown: outputMarkdown,
      creativesHistoryDir: historyDir
    }
  };
}

function renderMarkdown(report) {
  return [
    "# Historical Winners Brain Flow",
    "",
    `Generated: ${report.generatedAt}`,
    `Account: ${report.summary.accountId} ${report.summary.accountName ?? ""}`.trim(),
    `Period: ${report.summary.datePreset}`,
    "",
    "## Summary",
    `- Ads matched spend > $50 and purchases >= 1: ${report.summary.adsMatchedFilter}`,
    `- Unique creatives: ${report.summary.uniqueCreatives}`,
    `- Media downloaded: ${report.summary.mediaDownloaded}`,
    `- Media missing: ${report.summary.mediaMissing}`,
    `- Videos downloaded: ${report.summary.videosDownloaded}`,
    `- Synced to Brain: ${report.summary.syncedCreatives}`,
    `- Meta requests: ${report.summary.metaRequests}`,
    `- Meta mutations: ${report.summary.metaMutations}`,
    "",
    "## Top Creatives",
    "| # | Creative | Ad | Spend | Purchases | CPA | CTR | ROAS | Media | Pain | Angle | Hook | Format | Visual |",
    "|---|---|---|---:|---:|---:|---:|---:|---|---|---|---|---|---|",
    ...report.topCreatives.map((row, index) =>
      `| ${index + 1} | ${escapeCell(row.creativeId)} | ${escapeCell(row.adName)} | ${fmt(row.performance.spend)} | ${fmt(row.performance.purchases)} | ${fmt(row.performance.cpa)} | ${fmt(row.performance.ctr)}% | ${fmt(row.performance.roas)} | ${escapeCell(row.media.downloaded.map((item) => item.file).join(", ") || "missing")} | ${escapeCell(row.analysis.pain)} | ${escapeCell(row.analysis.angle)} | ${escapeCell(row.analysis.hook)} | ${escapeCell(row.analysis.format)} | ${escapeCell(row.analysis.visual)} |`
    ),
    "",
    renderConceptSection("Top Pain", report.topPain),
    renderConceptSection("Top Angles", report.topAngles),
    renderConceptSection("Top Hooks", report.topHooks),
    renderConceptSection("Top Formats", report.topFormats),
    renderConceptSection("Top Visual Concepts", report.topVisualConcepts)
  ].join("\n") + "\n";
}

function printSummary(report) {
  console.log("Historical Winners Brain Flow:");
  console.log(`- account: ${report.summary.accountId} ${report.summary.accountName ?? ""}`.trim());
  console.log(`- period: ${report.summary.datePreset}`);
  console.log(`- matched ads: ${report.summary.adsMatchedFilter}`);
  console.log(`- unique creatives: ${report.summary.uniqueCreatives}`);
  console.log(`- media downloaded: ${report.summary.mediaDownloaded}`);
  console.log(`- media missing: ${report.summary.mediaMissing}`);
  console.log(`- videos downloaded: ${report.summary.videosDownloaded}`);
  console.log(`- synced to Brain: ${report.summary.syncedCreatives}`);
  console.log(`- meta requests: ${report.summary.metaRequests}`);
  console.log(`- Meta mutations: ${report.summary.metaMutations}`);
  console.log(`- output JSON: ${outputJson}`);
  console.log(`- output Markdown: ${outputMarkdown}`);
  console.log("");
  console.log(JSON.stringify({
    ok: true,
    summary: report.summary,
    topCreatives: report.topCreatives.slice(0, 10),
    topPain: report.topPain.slice(0, 10),
    topAngles: report.topAngles.slice(0, 10),
    topHooks: report.topHooks.slice(0, 10),
    topFormats: report.topFormats.slice(0, 10),
    topVisualConcepts: report.topVisualConcepts.slice(0, 10)
  }, null, 2));
}

function aggregateConcept(rows, key, limit) {
  const groups = new Map();
  for (const row of rows) {
    const value = String(row.analysis[key] ?? "unknown").trim() || "unknown";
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
    current.spend += row.performance.spend;
    current.purchases += row.performance.purchases ?? 0;
    current.purchaseValue += row.performance.purchaseValue ?? 0;
    current.clicks += row.performance.clicks;
    current.impressions += row.performance.impressions;
    groups.set(value, current);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      ctr: group.impressions > 0 ? group.clicks / group.impressions * 100 : null,
      cpc: group.clicks > 0 ? group.spend / group.clicks : null,
      cpa: group.purchases > 0 ? group.spend / group.purchases : null,
      roas: group.spend > 0 && group.purchaseValue > 0 ? group.purchaseValue / group.spend : null
    }))
    .sort((a, b) => b.purchases - a.purchases || (a.cpa ?? Number.MAX_SAFE_INTEGER) - (b.cpa ?? Number.MAX_SAFE_INTEGER))
    .slice(0, limit);
}

function renderConceptSection(title, rows) {
  return [
    `## ${title}`,
    "| # | Concept | Ads | Spend | Purchases | CPA | ROAS |",
    "|---|---|---:|---:|---:|---:|---:|",
    ...rows.map((row, index) =>
      `| ${index + 1} | ${escapeCell(row.value)} | ${row.adsCount} | ${fmt(row.spend)} | ${fmt(row.purchases)} | ${fmt(row.cpa)} | ${fmt(row.roas)} |`
    ),
    ""
  ].join("\n");
}

function performancePayload(insight) {
  return {
    spend: insight.spend,
    purchases: insight.metaPurchases,
    purchaseValue: insight.metaPurchaseValue,
    cpa: insight.metaCpa,
    roas: insight.metaRoas,
    ctr: insight.ctr,
    cpc: insight.cpc,
    cpm: insight.cpm,
    clicks: insight.clicks,
    impressions: insight.impressions,
    reach: insight.reach,
    dateStart: insight.dateStart,
    dateStop: insight.dateStop
  };
}

const painRules = [
  [/гриз|куса|копа|стриб|стиска|тіло|сенсор/i, "сенсорна потреба / тіло і саморегуляція"],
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
  [/мозок|нервов|нейро|сенсор/i, "пояснення через нервову систему"],
  [/100 карток|pdf|друкований/i, "конкретний продукт / набір"],
  [/спеціаліст|нейропсих/i, "експертність"]
];

function inferByRules(text, rules, fallback) {
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;
}

function inferAngle(text, pain) {
  if (/тіло|сенсор|відчуває тіло|додаткової стимуляції/i.test(text)) {
    return "поведінка як потреба в сенсорній регуляції";
  }
  if (/це не про поведінку|мозок|нервов|нейро/i.test(text)) {
    return "поведінка як сигнал нервової системи";
  }
  if (/10 хв|7 хв|прост|гра|без екранів/i.test(text)) {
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
  if (/поясн|мозок|нервов|сенсор/i.test(text)) return "expert explainer";
  if (/карток|pdf|набір/i.test(text)) return "product offer";
  if (creative.videoId) return "video / problem-solution";
  return "unknown";
}

function inferVisual(text, creative, media) {
  if (media.downloaded.some((item) => item.label === "video")) return "downloaded video creative";
  if (creative.imageHash && !creative.videoId) return "static image/poster";
  if (creative.videoId && /карток|pdf|набір/i.test(text)) return "product/card demo video";
  if (creative.videoId && /мама|моя дитина|я думала/i.test(text)) return "mother story video";
  if (creative.videoId) return "video creative thumbnail";
  if (media.downloaded.length > 0) return "downloaded static preview";
  return "creative asset unavailable";
}

function inferOffer(text) {
  if (/карток|pdf|друкований/i.test(text)) return "картки емоцій";
  if (/neirokid|нейроігри|нейровправ|вправ/i.test(text)) return "Нейровправи / NeiroKid";
  return "unknown offer";
}

function calculateConfidence(input) {
  let score = 0;
  if (input.text.length > 40) score += 0.2;
  if (input.hook) score += 0.15;
  if (input.pain !== "unspecified pain") score += 0.15;
  if (input.angle) score += 0.15;
  if (input.format !== "unknown") score += 0.1;
  if (input.visual !== "creative asset unavailable") score += 0.1;
  if (input.creative.creativeId) score += 0.1;
  if (input.media.downloaded.length > 0) score += 0.05;
  return Number(Math.min(score, 1).toFixed(2));
}

function findHypothesisMatch(hypotheses, analysis) {
  const key = hypothesisKey(analysis);
  return hypotheses.find((hypothesis) => hypothesisKey(hypothesis) === key) ?? null;
}

function hypothesisKey(value) {
  return [value.pain, value.angle, value.hook]
    .map((part) => String(part ?? "").trim().toLowerCase())
    .join("|");
}

async function workerGet(workerUrl, apiKey, path) {
  const response = await fetch(`${workerUrl}${path}`, {
    headers: { "x-api-key": apiKey }
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Worker API returned non-JSON response. HTTP ${response.status}. Body preview: ${text.replace(/\s+/g, " ").slice(0, 160)}`);
  }
  if (!response.ok) {
    throw new Error(payload.error || `Worker API failed: ${response.status}`);
  }
  return payload;
}

function readBoolean(value) {
  if (value === true) return true;
  return String(value ?? "").toLowerCase() === "true";
}

function readInteger(value, name, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

function safePathSegment(value) {
  return String(value ?? "unknown").replace(/[^a-zA-Z0-9_.-]/g, "_");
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

function extractDestinationUrl(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.video_data?.call_to_action?.value?.link ??
    objectStorySpec?.link_data?.link ??
    assetFeedSpec?.link_urls?.[0]?.website_url ??
    null;
}

function extractCtaType(objectStorySpec, assetFeedSpec) {
  return objectStorySpec?.video_data?.call_to_action?.type ??
    objectStorySpec?.link_data?.call_to_action?.type ??
    assetFeedSpec?.call_to_action_types?.[0] ??
    null;
}

function pickPurchaseMetric(items) {
  return firstPurchaseMetric(items) ?? 0;
}

function firstPurchaseMetric(items) {
  if (!Array.isArray(items)) return null;
  const priority = [
    "offsite_conversion.fb_pixel_purchase",
    "purchase",
    "onsite_web_purchase",
    "web_in_store_purchase",
    "omni_purchase"
  ];
  for (const actionType of priority) {
    const match = items.find((item) => item.action_type === actionType);
    if (match) return toNumber(match.value);
  }
  const fallback = items.find((item) => String(item.action_type ?? "").toLowerCase().includes("purchase"));
  return fallback ? toNumber(fallback.value) : null;
}

function isRateLimitError(error) {
  return error?.code === 4 || error?.code === 17 || error?.code === 613 || error?.error_subcode === 2446079;
}

function formatMetaError(error) {
  return [
    error?.message,
    error?.code ? `code=${error.code}` : null,
    error?.error_subcode ? `subcode=${error.error_subcode}` : null,
    error?.error_user_title ? `title=${error.error_user_title}` : null,
    error?.error_user_msg ? `user_msg=${error.error_user_msg}` : null
  ].filter(Boolean).join(" ");
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function normalizeAccountId(value) {
  const raw = readString(value);
  return raw.startsWith("act_") ? raw : `act_${raw}`;
}

function readString(value) {
  return value === undefined || value === null ? "" : String(value);
}

function toNumber(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toInteger(value) {
  const parsed = Number.parseInt(String(value ?? 0), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function fmt(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "";
  return Number(value).toFixed(2).replace(/\.00$/, "");
}

function escapeCell(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}
