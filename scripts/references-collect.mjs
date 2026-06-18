#!/usr/bin/env node

import { referenceHunterConfig } from "../config/reference-hunter.config.mjs";
import { runActor } from "./reference-hunter/apify-client.mjs";
import { parseRunOptions, executeD1, escapeSql, jsonSql } from "./reference-hunter/d1.mjs";
import { loadLocalEnv } from "./reference-hunter/env.mjs";
import { searchMetaAdsLibrary, MetaAdsLibraryError } from "./reference-hunter/meta-ads-library-client.mjs";
import {
  buildActorInput,
  dedupeReferences,
  isRelevantReference,
  normalizeReference,
  printReferenceSummary,
  withRelevance,
} from "./reference-hunter/normalize.mjs";

loadLocalEnv();

const options = parseRunOptions(process.argv.slice(2));
const dryRun = !options.write;
const rows = [];
const counts = new Map();
let failures = 0;
let requestCount = 0;
let adsTotal = 0;
let keywordCount = 0;

const selectedSources = referenceHunterConfig.sources.filter((item) => {
  if (options.source) return item.id === options.source;
  return item.enabled;
});

console.log("Reference Hunter Safe Mode");
console.log(`Source: ${selectedSources.map((source) => source.id).join(", ") || "none"}`);
console.log(`Keywords count: max ${options.maxKeywords}`);
console.log(`Max requests: ${options.maxRequests}`);
console.log(`Max ads total: ${options.maxAdsTotal}`);
console.log(`Max ads per keyword: ${options.maxAdsPerKeyword}`);
console.log(`Countries: ${options.countries.join(", ")}`);
console.log(`dryRun=${dryRun}`);
console.log("");

for (const [productId, product] of Object.entries(referenceHunterConfig.products)) {
  if (options.product && options.product !== productId) continue;
  for (const keyword of product.keywords) {
    if (options.keyword && options.keyword !== keyword) continue;
    if (keywordCount >= options.maxKeywords) break;
    keywordCount += 1;
    for (const source of selectedSources) {
      if (options.source && options.source !== source.id) continue;
      if (requestCount >= options.maxRequests || adsTotal >= options.maxAdsTotal) break;
      const maxItems = Math.min(options.limit || source.maxItems || options.maxAdsPerKeyword, options.maxAdsPerKeyword, options.maxAdsTotal - adsTotal);
      const context = {
        productId,
        sourceId: source.id,
        sourceLabel: source.label,
        platform: source.platform,
        keyword,
        country: options.countries[0] || source.country || "US",
        countries: options.countries,
        language: source.language,
        maxItems,
      };
      const countKey = `${productId} | ${keyword}`;
      console.log(`[collect] ${productId}/${source.id}/${keyword}`);
      try {
        requestCount += 1;
        const items = source.type === "meta_ads_library_api"
          ? await searchMetaAdsLibrary({ keyword, countries: options.countries, limit: maxItems })
          : await runApifySource(source, context, maxItems);
        await delay(1000 + Math.floor(Math.random() * 1000));
        counts.set(countKey, (counts.get(countKey) || 0) + items.length);
        if (!items.length) {
          console.log("  empty result");
          continue;
        }
        const normalized = items
          .map((item) => normalizeReference(item, context))
          .filter((row) => row.original_url);
        rows.push(...normalized);
        adsTotal += normalized.length;
        console.log(`  fetched ${items.length}, usable_with_original_url ${normalized.length}`);
      } catch (error) {
        failures += 1;
        counts.set(countKey, counts.get(countKey) || 0);
        console.error(`  failed: ${error.message}`);
        if (error instanceof MetaAdsLibraryError || error.details?.isRateLimit || error.details?.isPermission) {
          console.error("  stopping safe-mode run after Meta API error");
          break;
        }
        break;
      }
    }
    if (failures || requestCount >= options.maxRequests || adsTotal >= options.maxAdsTotal) break;
  }
  if (failures || keywordCount >= options.maxKeywords || requestCount >= options.maxRequests || adsTotal >= options.maxAdsTotal) break;
}

const uniqueRows = dedupeReferences(rows);
const scoredRows = uniqueRows.map(withRelevance);
const relevantRows = scoredRows.filter(isRelevantReference);
const topRows = [...relevantRows]
  .sort((a, b) => b.relevance_score - a.relevance_score)
  .slice(0, 20);

console.log("");
console.log("Counts by keyword:");
for (const [key, count] of counts.entries()) {
  console.log(`- ${key}: ${count}`);
}

console.log("");
console.log(`[collect] found=${rows.length}, duplicates_removed=${rows.length - uniqueRows.length}, unique=${uniqueRows.length}, relevant=${relevantRows.length}, filtered_out=${uniqueRows.length - relevantRows.length}, dryRun=${dryRun}`);
console.log("");
console.log("Top references:");
topRows.forEach((row, index) => printReferenceSummary(row, index + 1));

if (dryRun) {
  console.log("[collect] Dry-run only. Re-run with --write to save to ADS_AGENT_DB. Use --remote --production-ok only when remote write is intended.");
  process.exit(failures ? 2 : 0);
}

for (const row of uniqueRows) {
  executeD1(
    `INSERT OR IGNORE INTO reference_hunter_references (
      id, product, source, source_label, brand_name, platform, keyword, body_text,
      metrics_json, media_url, profile_url, ad_library_url, landing_url, original_url,
      raw_json, text_hash, relevance_score, matched_positive_terms, matched_negative_terms,
      status, created_at, collected_at
    ) VALUES (
      ${escapeSql(row.id)}, ${escapeSql(row.product)}, ${escapeSql(row.source)}, ${escapeSql(row.source_label)},
      ${escapeSql(row.brand_name)}, ${escapeSql(row.platform)}, ${escapeSql(row.keyword)}, ${escapeSql(row.body_text)},
      ${jsonSql(row.metrics_json)}, ${escapeSql(row.media_url)}, ${escapeSql(row.profile_url)}, ${escapeSql(row.ad_library_url)},
      ${escapeSql(row.landing_url)}, ${escapeSql(row.original_url)}, ${jsonSql(row.raw_json)}, ${escapeSql(row.text_hash)},
      ${Number(row.relevance_score) || 0}, ${jsonSql(row.matched_positive_terms || [])}, ${jsonSql(row.matched_negative_terms || [])},
      'new', datetime('now'), ${escapeSql(row.collected_at)}
    )`,
    options,
  );
}

console.log(`[collect] saved ${uniqueRows.length} references to ${options.database}`);
if (failures) process.exit(2);

async function runApifySource(source, context, maxItems) {
  if (source.type !== "apify_actor" || !source.enabled) {
    throw new Error(`Source ${source.id} is disabled`);
  }
  const input = buildActorInput(source.inputTemplate, context);
  return runActor(source.actorId, input, { maxItems });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
