import type { CreativeLaunchPreview, CreativeLaunchRequest } from "../types";

const maxCreatives = 10;
const maxBidCaps = 10;
const maxAds = 100;

export function parseLaunchRequest(input: unknown): CreativeLaunchRequest {
  if (!input || typeof input !== "object") {
    throw new ValidationError("Launch plan must be a JSON object.");
  }

  const value = input as Record<string, unknown>;
  const campaignName = readString(value.campaignName, "campaignName");
  const destinationUrl = readString(value.destinationUrl, "destinationUrl");
  const dailyBudgetUsd = readPositiveNumber(value.dailyBudgetUsd, "dailyBudgetUsd");
  const bidCapsUsd = readPositiveNumberArray(value.bidCapsUsd, "bidCapsUsd");
  const creatives = readCreatives(value.creatives);
  const primaryText = readString(value.primaryText, "primaryText");
  const headline = readString(value.headline, "headline");
  const cta = readString(value.cta ?? "LEARN_MORE", "cta");
  const status = readString(value.status, "status");
  const account = readOptionalAccount(value.account);

  if (status !== "PAUSED") {
    throw new ValidationError("status must be PAUSED. ACTIVE launches are forbidden.");
  }

  if (!destinationUrl.startsWith("https://")) {
    throw new ValidationError("destinationUrl must start with https://.");
  }

  if (bidCapsUsd.length > maxBidCaps) {
    throw new ValidationError(`bidCapsUsd cannot contain more than ${maxBidCaps} values.`);
  }

  if (creatives.length > maxCreatives) {
    throw new ValidationError(`creatives cannot contain more than ${maxCreatives} items.`);
  }

  if (bidCapsUsd.length * creatives.length > maxAds) {
    throw new ValidationError(`Launch cannot create more than ${maxAds} ads.`);
  }

  return {
    campaignName,
    destinationUrl,
    dailyBudgetUsd,
    bidCapsUsd,
    creatives,
    primaryText,
    headline,
    cta,
    status: "PAUSED",
    ...(account ? { account } : {})
  };
}

export function buildLaunchPreview(
  plan: CreativeLaunchRequest,
  account: { key: string; accountId: string }
): CreativeLaunchPreview {
  const campaignSlug = slugify(plan.campaignName);
  const adsets = plan.bidCapsUsd.map((bidCap) => ({
    name: `${plan.campaignName} | bidcap ${formatBidCap(bidCap)}`,
    bidCapUsd: bidCap,
    bidCapMinorUnits: usdToMinorUnits(bidCap)
  }));

  const ads = plan.bidCapsUsd.flatMap((bidCap) =>
    plan.creatives.map((creative) => {
      const creativeSlug = slugify(creative.name);
      return {
        name: `${creative.name} | bidcap ${formatBidCap(bidCap)}`,
        creativeName: creative.name,
        filename: creative.filename,
        bidCapUsd: bidCap,
        url: buildUtmUrl(plan.destinationUrl, {
          utm_campaign: campaignSlug,
          utm_content: creativeSlug,
          utm_term: `bidcap_${formatBidCap(bidCap)}`
        })
      };
    })
  );

  return {
    account: account.key,
    accountId: account.accountId,
    campaignName: plan.campaignName,
    destinationUrl: plan.destinationUrl,
    cta: plan.cta,
    dailyBudgetUsd: plan.dailyBudgetUsd,
    dailyBudgetMinorUnits: usdToMinorUnits(plan.dailyBudgetUsd),
    campaignsToCreate: 1,
    adsetsToCreate: plan.bidCapsUsd.length,
    adsToCreate: ads.length,
    bidCapsUsd: plan.bidCapsUsd,
    adsets,
    ads,
    warnings: [
      "Meta-side draft creation only. All entities must stay PAUSED.",
      "No existing campaigns, adsets, ads, budgets, pixels, events, or billing settings may be changed."
    ],
    safety: {
      status: "SAFE_PAUSED_DRAFT",
      activeLaunchImpossible: true,
      existingEntitiesUntouched: true,
      metaWriteCallsInPreview: 0
    },
    validation: {
      ok: true
    }
  };
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export function usdToMinorUnits(value: number): number {
  return Math.round(value * 100);
}

function readString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function readPositiveNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new ValidationError(`${field} must be a positive number.`);
  }
  return value;
}

function readPositiveNumberArray(value: unknown, field: string): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError(`${field} must be a non-empty array.`);
  }
  return value.map((item, index) => readPositiveNumber(item, `${field}[${index}]`));
}

function readCreatives(value: unknown): CreativeLaunchRequest["creatives"] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError("creatives must be a non-empty array.");
  }

  return value.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new ValidationError(`creatives[${index}] must be an object.`);
    }
    const creative = item as Record<string, unknown>;
    return {
      name: readString(creative.name, `creatives[${index}].name`),
      filename: readString(creative.filename, `creatives[${index}].filename`)
    };
  });
}

function readOptionalAccount(value: unknown): CreativeLaunchRequest["account"] | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string" || !value.trim()) {
    throw new ValidationError("account must be a non-empty string.");
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "main") {
    throw new ValidationError("Launcher account=main is reports only. Use a non-main launch account.");
  }
  if (!/^[a-z0-9_]+$/.test(normalized)) {
    throw new ValidationError("account must contain only letters, numbers, and underscores.");
  }
  return normalized;
}

function buildUtmUrl(destinationUrl: string, values: Record<string, string>): string {
  const url = new URL(destinationUrl);
  url.searchParams.set("utm_source", "meta");
  url.searchParams.set("utm_medium", "paid_social");
  for (const [key, value] of Object.entries(values)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

function formatBidCap(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value).replace(/\./g, "_");
}
