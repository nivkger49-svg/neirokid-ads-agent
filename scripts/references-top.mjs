#!/usr/bin/env node

import { parseRunOptions, queryD1 } from "./reference-hunter/d1.mjs";
import { loadLocalEnv } from "./reference-hunter/env.mjs";
import { isRelevantReference, printReferenceSummary, withRelevance } from "./reference-hunter/normalize.mjs";

loadLocalEnv();

const options = parseRunOptions(process.argv.slice(2));
const limit = options.limit || 20;

const rows = queryD1(
  `SELECT id, product, source, source_label, platform, brand_name, keyword, hook, body_text, pain,
          promise, format, visual_description, cta, niche, score, reason, relevance_score,
          matched_positive_terms, matched_negative_terms, media_url,
          profile_url, ad_library_url, landing_url, original_url, collected_at
   FROM reference_hunter_references
   WHERE status != 'rejected'
     AND original_url IS NOT NULL
     AND original_url != ''
   ORDER BY collected_at DESC
   LIMIT ${Math.max(limit * 5, 100)}`,
  options,
);

const topRows = rows
  .map(withRelevance)
  .filter(isRelevantReference)
  .sort((a, b) => b.relevance_score - a.relevance_score)
  .slice(0, limit);

console.log(`[top] references=${topRows.length}`);
console.log("");
topRows.forEach((row, index) => printReferenceSummary(row, index + 1));
