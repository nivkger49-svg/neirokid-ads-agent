#!/usr/bin/env node

import { referenceHunterConfig } from "../config/reference-hunter.config.mjs";
import { runActor } from "./reference-hunter/apify-client.mjs";
import { parseRunOptions } from "./reference-hunter/d1.mjs";
import { loadLocalEnv } from "./reference-hunter/env.mjs";
import {
  buildActorInput,
  dedupeReferences,
  isActiveReference,
  isRelevantReference,
  normalizeReference,
  withRelevance,
} from "./reference-hunter/normalize.mjs";

loadLocalEnv();

const DEFAULT_KEYWORDS = [
  "tantrums",
  "emotional regulation kids",
  "sensory processing",
  "ADHD parenting",
  "stop yelling at kids",
];

const HARD_LIMITS = {
  maxKeywords: 5,
  maxActorRuns: 5,
  maxItemsPerKeyword: 5,
  maxTotalItems: 25,
};

const options = parseRunOptions(process.argv.slice(2));
const source = referenceHunterConfig.sources.find((item) => item.id === "apify_meta_ads");
if (!source) throw new Error("Missing apify_meta_ads source in config/reference-hunter.config.mjs");

const keywords = resolveKeywords(options).slice(0, HARD_LIMITS.maxKeywords);
const maxItemsPerKeyword = Math.min(options.maxAdsPerKeyword || 5, HARD_LIMITS.maxItemsPerKeyword);
const maxActorRuns = Math.min(options.maxRequests || 5, HARD_LIMITS.maxActorRuns);
const maxTotalItems = Math.min(options.maxAdsTotal || 25, HARD_LIMITS.maxTotalItems);
const dryRun = !options.write;

printSafeModeSummary({ keywords, maxActorRuns, maxItemsPerKeyword, maxTotalItems, dryRun });
assertSafeLimits({ keywords, maxActorRuns, maxItemsPerKeyword, maxTotalItems });

const rows = [];
const counts = new Map();
let actorRuns = 0;
let totalItems = 0;
let stoppedReason = "";

for (const keyword of keywords) {
  if (actorRuns >= maxActorRuns || totalItems >= maxTotalItems) break;
  const remaining = maxTotalItems - totalItems;
  const maxItems = Math.min(maxItemsPerKeyword, remaining);
  const context = {
    productId: keyword === "stop yelling at kids" ? "mama_bez_kriku" : "neurokid",
    sourceId: source.id,
    sourceLabel: source.label,
    platform: source.platform,
    keyword,
    country: options.countries[0] || source.country || "US",
    countries: options.countries,
    language: source.language,
    maxItems,
    activeOnly: true,
  };
  const input = buildActorInput(source.inputTemplate, context);
  console.log(`[discover] ${keyword}`);
  try {
    actorRuns += 1;
    const items = await runActor(source.actorId, input, { maxItems });
    const usable = items
      .map((item) => normalizeReference(item, context))
      .filter((row) => row.original_url && row.profile_url && row.brand_name && isActiveReference(row));
    rows.push(...usable);
    totalItems += items.length;
    counts.set(keyword, usable.length);
    console.log(`  actor_items=${items.length}, usable_advertiser_ads=${usable.length}`);
    await delay(1000 + Math.floor(Math.random() * 1000));
  } catch (error) {
    stoppedReason = error.message;
    console.error(`  stopped: ${error.message}`);
    break;
  }
}

const uniqueRows = dedupeReferences(rows).map(withRelevance).filter(isRelevantReference);
const advertisers = groupAdvertisers(uniqueRows)
  .sort((a, b) => b.relevance_score - a.relevance_score || b.active_ads_seen - a.active_ads_seen)
  .slice(0, 20);

console.log("");
console.log("Counts by keyword:");
for (const keyword of keywords) console.log(`- ${keyword}: ${counts.get(keyword) || 0}`);
console.log("");
console.log(`[discover] actor_runs=${actorRuns}, actor_items=${totalItems}, advertiser_candidates=${advertisers.length}, dryRun=${dryRun}`);
if (stoppedReason) console.log(`[discover] stopped_reason=${stoppedReason}`);
console.log("");
console.log("Top advertisers:");
advertisers.forEach(printAdvertiser);

if (dryRun) {
  console.log("Dry-run only. No D1 write. No AI.");
}

function resolveKeywords(runOptions) {
  if (runOptions.keyword) return [runOptions.keyword];
  return DEFAULT_KEYWORDS;
}

function assertSafeLimits(summary) {
  if (summary.keywords.length > HARD_LIMITS.maxKeywords) throw new Error("Unsafe: keywords exceed hard cap");
  if (summary.maxActorRuns > HARD_LIMITS.maxActorRuns) throw new Error("Unsafe: actor runs exceed hard cap");
  if (summary.maxItemsPerKeyword > HARD_LIMITS.maxItemsPerKeyword) throw new Error("Unsafe: items per keyword exceed hard cap");
  if (summary.maxTotalItems > HARD_LIMITS.maxTotalItems) throw new Error("Unsafe: total items exceed hard cap");
}

function printSafeModeSummary(summary) {
  console.log("Apify Advertiser Discovery Safe Mode");
  console.log("");
  console.log(`Source: ${source.label}`);
  console.log("Mode: advertiser discovery");
  console.log("Keywords:");
  for (const keyword of summary.keywords) console.log(`- ${keyword}`);
  console.log("");
  console.log(`Max actor runs: ${summary.maxActorRuns}`);
  console.log(`Max items per keyword: ${summary.maxItemsPerKeyword}`);
  console.log(`Max total ads/items: ${summary.maxTotalItems}`);
  console.log("Pagination: disabled");
  console.log("Enrichment: disabled");
  console.log("Auto-repeat: disabled");
  console.log(`Write: ${!summary.dryRun}`);
  console.log(`Dry run: ${summary.dryRun}`);
  console.log("");
}

function groupAdvertisers(referenceRows) {
  const grouped = new Map();
  for (const row of referenceRows) {
    const key = row.profile_url || row.brand_name;
    if (!key) continue;
    const existing = grouped.get(key) || {
      advertiser_name: row.brand_name,
      page_profile_url: row.profile_url,
      ads_library_url: row.ad_library_url,
      sample_active_ad_url: row.original_url,
      sample_text: row.body_text,
      matched_keywords: new Set(),
      active_ads_seen: 0,
      relevance_score: 0,
      matched_positive_terms: new Set(),
      matched_negative_terms: new Set(),
      active_statuses: new Set(),
    };
    existing.matched_keywords.add(row.keyword);
    existing.active_ads_seen += 1;
    existing.relevance_score = Math.max(existing.relevance_score, row.relevance_score);
    for (const term of row.matched_positive_terms) existing.matched_positive_terms.add(term);
    for (const term of row.matched_negative_terms) existing.matched_negative_terms.add(term);
    existing.active_statuses.add(row.active_status || "unknown");
    grouped.set(key, existing);
  }
  return [...grouped.values()].map((item) => ({
    ...item,
    matched_keywords: [...item.matched_keywords],
    matched_positive_terms: [...item.matched_positive_terms],
    matched_negative_terms: [...item.matched_negative_terms],
    active_statuses: [...item.active_statuses],
  }));
}

function printAdvertiser(item, index) {
  console.log(`Advertiser ${index + 1}`);
  console.log(`Advertiser: ${item.advertiser_name}`);
  console.log(`Profile: ${item.page_profile_url}`);
  console.log(`Ads Library: ${item.ads_library_url || ""}`);
  console.log(`Sample Active Ad: ${item.sample_active_ad_url}`);
  console.log(`Matched Keyword: ${item.matched_keywords.join(", ")}`);
  console.log(`Active Ads Seen: ${item.active_ads_seen}`);
  console.log(`Active Status: ${item.active_statuses.join(", ")}`);
  console.log(`Relevance Score: ${item.relevance_score}`);
  console.log(`Why Relevant: matched ${item.matched_positive_terms.join(", ") || "niche terms"}`);
  console.log(`Sample Text:\n${String(item.sample_text || "").slice(0, 500)}`);
  console.log("");
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
