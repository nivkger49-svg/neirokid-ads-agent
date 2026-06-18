const DEFAULT_META_API_VERSION = "v21.0";
const DEFAULT_FIELDS = [
  "id",
  "ad_snapshot_url",
  "page_id",
  "page_name",
  "ad_creative_bodies",
  "ad_creative_link_titles",
  "ad_creative_link_descriptions",
  "ad_creative_link_captions",
  "ad_delivery_start_time",
  "ad_delivery_stop_time",
  "publisher_platforms",
  "ad_reached_countries",
].join(",");

export class MetaAdsLibraryError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "MetaAdsLibraryError";
    this.details = details;
  }
}

export async function searchMetaAdsLibrary(input, options = {}) {
  const token = String(options.token || process.env.META_ACCESS_TOKEN || "").trim();
  if (!token) throw new MetaAdsLibraryError("META_ACCESS_TOKEN is missing");

  const apiVersion = String(options.apiVersion || process.env.META_API_VERSION || DEFAULT_META_API_VERSION).trim();
  const searchTerms = String(input.keyword || "").trim();
  if (!searchTerms) throw new MetaAdsLibraryError("keyword is required");

  const url = new URL(`https://graph.facebook.com/${apiVersion}/ads_archive`);
  url.searchParams.set("access_token", token);
  url.searchParams.set("search_terms", searchTerms);
  url.searchParams.set("ad_active_status", "ACTIVE");
  url.searchParams.set("ad_type", "ALL");
  url.searchParams.set("ad_reached_countries", JSON.stringify(input.countries || ["US"]));
  url.searchParams.set("limit", String(input.limit || 5));
  url.searchParams.set("fields", DEFAULT_FIELDS);

  const response = await fetch(url);
  const payload = await response.json().catch(async () => ({ raw: await response.text() }));

  if (!response.ok || payload.error) {
    const error = payload.error || {};
    const code = Number(error.code || response.status);
    const message = String(error.message || `Meta Ads Library API failed with HTTP ${response.status}`);
    const isRateLimit = code === 4 || code === 17 || code === 32 || code === 613 || response.status === 429;
    const isPermission = code === 10 || code === 100 || code === 190 || response.status === 400 || response.status === 403;
    throw new MetaAdsLibraryError(message, {
      code,
      type: error.type,
      status: response.status,
      isRateLimit,
      isPermission,
    });
  }

  return Array.isArray(payload.data) ? payload.data : [];
}
