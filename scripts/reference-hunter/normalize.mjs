import { createHash } from "node:crypto";

const POSITIVE_TERM_GROUPS = [
  { score: 3, terms: ["child", "children", "kid", "kids", "parent", "parents", "parenting", "mom", "mother"] },
  { score: 3, terms: ["tantrum", "tantrums", "meltdown", "meltdowns", "emotion", "emotions", "emotional", "behavior", "behaviour"] },
  { score: 3, terms: ["sensory", "adhd", "speech", "anxiety", "anxious"] },
  { score: 2, terms: ["nervous system", "calm", "calming", "boundaries", "boundary"] },
];

const NEGATIVE_TERM_GROUPS = [
  { score: -5, terms: ["church", "religion", "religious", "christian", "christianity", "bible", "biblical", "salvation", "theologian", "theology"] },
  { score: -5, terms: ["drama", "short drama", "episode", "episodes", "series", "streaming", "watch free", "free app", "game", "games", "gaming"] },
  { score: -5, terms: ["salon", "hair", "haircare", "brush", "brushing", "potty", "venue", "birthday party", "event", "events", "restaurant", "high chair"] },
];

export function buildActorInput(template, context) {
  return replaceTemplate(template, context);
}

export function normalizeReference(item, context) {
  const text = firstString(
    arrayText(item.ad_creative_bodies),
    arrayText(item.ad_creative_link_titles),
    arrayText(item.ad_creative_link_descriptions),
    arrayText(item.ad_creative_link_captions),
    item.bodyText,
    item.text,
    item.caption,
    item.description,
    item.message,
    item.adText,
    item.snapshot?.body?.text,
    item.snapshot?.caption,
    item.title,
  );
  const adId = firstString(item.adArchiveID, item.archiveId, item.ad_archive_id, item.id);
  const adLibraryUrl = firstString(
    item.adLibraryUrl,
    item.ad_library_url,
    adId ? `https://www.facebook.com/ads/library/?id=${adId}` : "",
  );
  const originalUrl = firstString(
    item.ad_snapshot_url,
    item.originalUrl,
    item.original_url,
    item.url,
    item.postUrl,
    item.videoUrl,
    item.webVideoUrl,
    item.shareUrl,
    adLibraryUrl,
  );
  const mediaUrl = firstString(
    item.mediaUrl,
    item.media_url,
    item.videoUrl,
    item.webVideoUrl,
    item.displayUrl,
    item.imageUrl,
    item.thumbnailUrl,
    item.snapshot?.images?.[0]?.original_image_url,
    item.snapshot?.videos?.[0]?.video_sd_url,
  );
  const landingUrl = firstString(
    item.landingUrl,
    item.landing_url,
    item.linkUrl,
    item.destinationUrl,
    item.snapshot?.link_url,
    item.snapshot?.cards?.[0]?.link_url,
  );
  const brandName = firstString(item.pageName, item.brandName, item.ownerUsername, item.authorMeta?.name, item.username, item.channel);
  const metaPageName = firstString(item.page_name);
  const profileUrl = firstString(
    item.profileUrl,
    item.profile_url,
    item.authorProfileUrl,
    item.ownerProfileUrl,
    item.pageUrl,
    item.facebookUrl,
    item.page_id ? `https://www.facebook.com/${item.page_id}` : "",
    item.pageId ? `https://www.facebook.com/${item.pageId}` : "",
  );
  const metrics = pickMetrics(item);
  const activeInfo = resolveActiveStatus(item, context);
  const relevance = scoreReference({
    brand_name: brandName || metaPageName,
    keyword: context.keyword,
    body_text: text,
    landing_url: landingUrl,
    original_url: originalUrl,
    profile_url: profileUrl,
    media_url: mediaUrl,
  });

  return {
    id: stableId([context.sourceId, context.productId, context.keyword, originalUrl, mediaUrl, text]),
    product: context.productId,
    source: context.sourceId,
    source_label: context.sourceLabel,
    brand_name: brandName,
    platform: context.platform,
    keyword: context.keyword,
    body_text: text,
    metrics_json: metrics,
    media_url: mediaUrl,
    profile_url: profileUrl,
    ad_library_url: adLibraryUrl,
    landing_url: landingUrl,
    original_url: originalUrl,
    raw_json: item,
    text_hash: stableId([context.sourceId, text || originalUrl || mediaUrl]),
    active_status: activeInfo.status,
    active_status_reason: activeInfo.reason,
    is_active_ad: activeInfo.isActive,
    relevance_score: relevance.relevance_score,
    matched_positive_terms: relevance.matched_positive_terms,
    matched_negative_terms: relevance.matched_negative_terms,
    collected_at: new Date().toISOString(),
  };
}

export function dedupeReferences(rows) {
  const seen = new Set();
  const unique = [];
  for (const row of rows) {
    const keys = [row.original_url, row.media_url, row.text_hash].filter(Boolean);
    const duplicate = keys.some((key) => seen.has(key));
    if (duplicate) continue;
    keys.forEach((key) => seen.add(key));
    unique.push(row);
  }
  return unique;
}

export function scoreReference(row) {
  const haystack = searchableText(row);
  const positiveMatches = matchTermGroups(haystack, POSITIVE_TERM_GROUPS);
  const negativeMatches = matchTermGroups(haystack, NEGATIVE_TERM_GROUPS);
  const relevanceScore = positiveMatches.score + negativeMatches.score;
  return {
    relevance_score: relevanceScore,
    matched_positive_terms: positiveMatches.terms,
    matched_negative_terms: negativeMatches.terms,
  };
}

export function withRelevance(row) {
  const existingScore = Number(row.relevance_score);
  if (Number.isFinite(existingScore) && (row.matched_positive_terms || row.matched_negative_terms)) {
    return {
      ...row,
      relevance_score: existingScore,
      matched_positive_terms: parseTerms(row.matched_positive_terms),
      matched_negative_terms: parseTerms(row.matched_negative_terms),
    };
  }
  return { ...row, ...scoreReference(row) };
}

export function isRelevantReference(row) {
  const scored = withRelevance(row);
  if (scored.relevance_score <= 0 && scored.matched_negative_terms.length > 0) return false;
  return scored.relevance_score >= 3;
}

export function isActiveReference(row) {
  return row.is_active_ad !== false && row.active_status !== "inactive";
}

export function printReferenceSummary(row, index = 1) {
  const scored = withRelevance(row);
  console.log(`Reference ${index}`);
  console.log(`Source: ${row.source_label || row.source || ""}`);
  console.log(`Platform: ${row.platform || ""}`);
  console.log(`Product: ${row.product || ""}`);
  console.log(`Keyword: ${row.keyword || ""}`);
  console.log(`Author: ${row.brand_name || ""}`);
  console.log(`Active Status: ${row.active_status || "unknown"}`);
  if (row.active_status_reason) console.log(`Active Reason: ${row.active_status_reason}`);
  console.log(`Relevance Score: ${scored.relevance_score}`);
  console.log(`Matched Positive Terms: ${scored.matched_positive_terms.join(", ") || "-"}`);
  console.log(`Matched Negative Terms: ${scored.matched_negative_terms.join(", ") || "-"}`);
  console.log(`Original: ${row.original_url || ""}`);
  console.log(`Profile: ${row.profile_url || ""}`);
  if (row.ad_library_url) console.log(`Ad Library: ${row.ad_library_url}`);
  if (row.media_url) console.log(`Media: ${row.media_url}`);
  if (row.body_text) console.log(`Text:\n${String(row.body_text).slice(0, 500)}`);
  console.log("");
}

function replaceTemplate(value, context) {
  if (Array.isArray(value)) return value.map((item) => replaceTemplate(item, context));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceTemplate(item, context)]));
  }
  if (typeof value !== "string") return value;
  const replaced = value
    .replaceAll("{{keyword}}", context.keyword)
    .replaceAll("{{keywordEncoded}}", encodeURIComponent(context.keyword))
    .replaceAll("{{country}}", context.country)
    .replaceAll("{{language}}", context.language)
    .replaceAll("{{maxItems}}", String(context.maxItems));
  return /^\d+$/.test(replaced) ? Number(replaced) : replaced;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
}

function arrayText(value) {
  return Array.isArray(value) ? value.filter(Boolean).join("\n") : "";
}

function stableId(parts) {
  return createHash("sha256").update(parts.filter(Boolean).join("|")).digest("hex").slice(0, 32);
}

function pickMetrics(item) {
  const keys = ["likes", "comments", "shares", "views", "playCount", "diggCount", "commentCount", "shareCount", "impressions", "spend"];
  return Object.fromEntries(keys.filter((key) => item[key] !== undefined).map((key) => [key, item[key]]));
}

function resolveActiveStatus(item, context) {
  const explicit = firstString(
    item.activeStatus,
    item.active_status,
    item.adActiveStatus,
    item.ad_active_status,
    item.deliveryStatus,
    item.delivery_status,
    item.status,
  ).toLowerCase();
  const explicitInactive = ["inactive", "not_active", "ended", "disabled", "archived", "deleted", "paused"].some((term) => explicit.includes(term));
  const explicitActive = ["active", "currently_active", "delivering"].some((term) => explicit.includes(term));
  if (explicitInactive && !explicitActive) {
    return { isActive: false, status: "inactive", reason: `explicit status: ${explicit}` };
  }
  if (explicitActive) {
    return { isActive: true, status: "active", reason: `explicit status: ${explicit}` };
  }

  const stopDate = firstString(
    item.ad_delivery_stop_time,
    item.adDeliveryStopTime,
    item.endDate,
    item.end_date,
    item.stopDate,
    item.stop_date,
  );
  if (stopDate) {
    const parsed = Date.parse(stopDate);
    if (Number.isFinite(parsed) && parsed <= Date.now()) {
      return { isActive: false, status: "inactive", reason: `stop date passed: ${stopDate}` };
    }
    return { isActive: true, status: "active", reason: `future/no passed stop date: ${stopDate}` };
  }

  if (context?.activeOnly) {
    return { isActive: true, status: "assumed_active_from_search", reason: "source query used active_status=active" };
  }

  return { isActive: null, status: "unknown", reason: "" };
}

function searchableText(row) {
  return [
    row.keyword,
    row.brand_name,
    row.hook,
    row.body_text,
    row.pain,
    row.promise,
    row.format,
    row.visual_description,
    row.cta,
    row.niche,
    row.landing_url,
    row.original_url,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function matchTermGroups(haystack, groups) {
  const terms = [];
  let score = 0;
  for (const group of groups) {
    const matchedInGroup = group.terms.filter((term) => containsTerm(haystack, term));
    if (!matchedInGroup.length) continue;
    terms.push(...matchedInGroup);
    score += group.score;
  }
  return { score, terms: [...new Set(terms)] };
}

function containsTerm(haystack, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (term.includes(" ")) return haystack.includes(term);
  return new RegExp(`\\b${escaped}\\b`, "i").test(haystack);
}

function parseTerms(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return value.split(",").map((term) => term.trim()).filter(Boolean);
    }
  }
  return [];
}
