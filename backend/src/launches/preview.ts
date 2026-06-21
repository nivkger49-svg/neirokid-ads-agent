import type { CreativeLaunchPreview, CreativeLaunchRequest } from "../types";
import { buildCampaignPreflightChecklist } from "../brain/promptRules";

const maxCreatives = 10;
const maxBidCaps = 10;
const maxAds = 100;
const canonicalDestinationUrl = "https://mamabezkriku.com/public/vash-profil/";
const defaultVariants = [
  {
    key: "behavior",
    angle: "Поведінка / істерики",
    headline: "Менше істерик. Більше спокою.",
    description: "Вправи для нервової системи дитини",
    primaryText: [
      "Ваша дитина часто зривується, плаче або не слухається?",
      "",
      "Багато батьків думають, що проблема в поведінці.",
      "",
      "Але часто причина — перевантаження нервової системи.",
      "",
      "NeiroKid допомагає дитині через гру:",
      "",
      "🧠 заспокоїти мозок",
      "🧘 знизити напругу",
      "🎯 навчитися краще концентруватися",
      "",
      "Без криків.",
      "Без покарань.",
      "Без нудних занять.",
      "",
      "👇 Пройдіть коротке опитування та отримайте персональні вправи для своєї дитини."
    ].join("\n"),
    priority: 1
  },
  {
    key: "mom_result",
    angle: "Результат для мами",
    headline: "10 хвилин на день, які змінюють поведінку",
    description: "Персональні нейровправи для дітей 3–12 років",
    primaryText: [
      "Я думала, що моя дитина просто неслухняна.",
      "",
      "Поки не зрозуміла, що їй потрібні не зауваження, а правильні вправи для мозку.",
      "",
      "Ми почали займатися по 10 хвилин на день.",
      "",
      "І поступово стало менше істерик, більше концентрації та спокою.",
      "",
      "NeiroKid — це прості нейроігри для дітей 3–12 років.",
      "",
      "✔ вправи під стан дитини",
      "✔ нові заняття щотижня",
      "✔ усе у форматі гри",
      "",
      "👇 Пройдіть опитування та отримайте персональний план занять."
    ].join("\n"),
    priority: 2
  },
  {
    key: "concentration",
    angle: "Концентрація",
    headline: "Ваша дитина швидко відволікається?",
    description: "Нейроігри для концентрації та уваги",
    primaryText: [
      "Ваша дитина швидко відволікається?",
      "",
      "Не може досидіти до кінця завдання?",
      "Постійно перемикається з одного на інше?",
      "",
      "Це не завжди про характер.",
      "",
      "Часто мозку просто не вистачає правильної стимуляції.",
      "",
      "NeiroKid — це короткі нейровправи у форматі гри, які допомагають розвивати:",
      "",
      "✔ концентрацію",
      "✔ увагу",
      "✔ пам’ять",
      "✔ самоконтроль",
      "",
      "Лише 10 хвилин на день.",
      "",
      "👇 Пройдіть коротке опитування та отримайте вправи саме для вашої дитини."
    ].join("\n"),
    priority: 3
  }
] as const;

export function parseLaunchRequest(input: unknown): CreativeLaunchRequest {
  if (!input || typeof input !== "object") {
    throw new ValidationError("Launch plan must be a JSON object.");
  }

  const value = input as Record<string, unknown>;
  const campaignName = readString(value.campaignName, "campaignName");
  const destinationUrl = readString(value.destinationUrl, "destinationUrl");
  const dailyBudgetUsd = readPositiveNumber(value.dailyBudgetUsd, "dailyBudgetUsd");
  const launchMode = readLaunchMode(value.launchMode);
  const bidCapsUsd = launchMode === "max_value"
    ? []
    : readPositiveNumberArray(value.bidCapsUsd, "bidCapsUsd");
  const creatives = readCreatives(value.creatives);
  const primaryText = readString(value.primaryText, "primaryText");
  const headline = readString(value.headline, "headline");
  const cta = readString(value.cta ?? "LEARN_MORE", "cta");
  const status = readString(value.status, "status");
  const account = readOptionalAccount(value.account);
  const variants = readVariants(value.variants);

  if (status !== "PAUSED") {
    throw new ValidationError("status must be PAUSED. ACTIVE launches are forbidden.");
  }

  if (!destinationUrl.startsWith("https://")) {
    throw new ValidationError("destinationUrl must start with https://.");
  }

  if (!isAllowedDestinationUrl(destinationUrl)) {
    throw new ValidationError(`destinationUrl must be ${canonicalDestinationUrl}.`);
  }

  if (bidCapsUsd.length > maxBidCaps) {
    throw new ValidationError(`bidCapsUsd cannot contain more than ${maxBidCaps} values.`);
  }

  if (creatives.length > maxCreatives) {
    throw new ValidationError(`creatives cannot contain more than ${maxCreatives} items.`);
  }

  const adsetCount = launchMode === "max_value" ? 1 : bidCapsUsd.length;

  if (adsetCount * creatives.length > maxAds) {
    throw new ValidationError(`Launch cannot create more than ${maxAds} ads.`);
  }

  return {
    launchMode,
    campaignName,
    destinationUrl,
    dailyBudgetUsd,
    bidCapsUsd,
    creatives,
    variants,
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
  const variants = plan.variants && plan.variants.length > 0 ? plan.variants : [...defaultVariants];
  const sortedVariants = [...variants].sort((a, b) => a.priority - b.priority);
  const primaryVariant = sortedVariants[0];
  const launchMode = plan.launchMode ?? "bid_cap";
  const adsets = launchMode === "max_value"
    ? [
        {
          name: `${plan.campaignName} | max value`,
          bidCapUsd: null,
          bidCapMinorUnits: null
        }
      ]
    : plan.bidCapsUsd.map((bidCap) => ({
        name: `${plan.campaignName} | bidcap ${formatBidCap(bidCap)}`,
        bidCapUsd: bidCap,
        bidCapMinorUnits: usdToMinorUnits(bidCap)
      }));

  const ads = adsets.flatMap((adset) =>
    plan.creatives.map((creative) => {
      const creativeSlug = slugify(creative.name);
      return {
        name: launchMode === "max_value"
          ? `${creative.name} | max value`
          : `${creative.name} | bidcap ${formatBidCap(adset.bidCapUsd ?? 0)}`,
        creativeName: creative.name,
        filename: creative.filename,
        creativeType: creative.type ?? "video",
        variantKey: primaryVariant.key,
        angle: primaryVariant.angle,
        headline: primaryVariant.headline,
        description: primaryVariant.description,
        primaryText: primaryVariant.primaryText,
        copyVariantMode: "single_best" as const,
        copyVariants: sortedVariants,
        bidCapUsd: adset.bidCapUsd,
        url: buildUtmUrl(plan.destinationUrl, {
          utm_campaign: campaignSlug,
          utm_content: creativeSlug,
          utm_term: launchMode === "max_value"
            ? "strategy_max_value"
            : `bidcap_${formatBidCap(adset.bidCapUsd ?? 0)}`
        })
      };
    })
  );

  const previewBase: Omit<CreativeLaunchPreview, "preflightChecklist"> = {
    account: account.key,
    accountId: account.accountId,
    launchMode,
    campaignName: plan.campaignName,
    destinationUrl: plan.destinationUrl,
    cta: plan.cta,
    dailyBudgetUsd: plan.dailyBudgetUsd,
    dailyBudgetMinorUnits: usdToMinorUnits(plan.dailyBudgetUsd),
    campaignsToCreate: 1,
    adsetsToCreate: adsets.length,
    adsToCreate: ads.length,
    bidCapsUsd: plan.bidCapsUsd,
    adsets,
    ads,
    warnings: [
      "Только Meta-side draft creation. Все сущности должны оставаться PAUSED.",
      "Существующие campaigns, adsets, ads, budgets, pixels, events и billing settings менять нельзя.",
      "Copy variants не размножают ads в v1. Для ad creative используется первый приоритетный copy variant; остальные остаются сохраненными для будущих copy tests.",
      "Carousel creatives считаются как один ad на папку с JPG/PNG/WEBP-слайдами.",
      launchMode === "max_value"
        ? "Max value mode создает один adset без bid cap и использует Meta delivery без ручного cap."
        : "Bid cap mode создает adset на каждый bid cap."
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

  return {
    ...previewBase,
    preflightChecklist: buildCampaignPreflightChecklist(plan, previewBase)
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

function readLaunchMode(value: unknown): "bid_cap" | "max_value" {
  if (value === undefined || value === null || value === "") {
    return "bid_cap";
  }
  if (value !== "bid_cap" && value !== "max_value") {
    throw new ValidationError("launchMode must be bid_cap or max_value.");
  }
  return value;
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
      filename: readString(creative.filename, `creatives[${index}].filename`),
      type: readCreativeType(creative.type, `creatives[${index}].type`)
    };
  });
}

function readCreativeType(value: unknown, field: string): CreativeLaunchRequest["creatives"][number]["type"] {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (value !== "video" && value !== "image" && value !== "carousel") {
    throw new ValidationError(`${field} must be one of: video, image, carousel.`);
  }
  return value;
}

function readVariants(value: unknown): CreativeLaunchRequest["variants"] {
  if (value === undefined || value === null) {
    return [...defaultVariants];
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError("variants must be a non-empty array.");
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new ValidationError(`variants[${index}] must be an object.`);
    }
    const variant = item as Record<string, unknown>;
    return {
      key: readString(variant.key, `variants[${index}].key`),
      angle: readString(variant.angle, `variants[${index}].angle`),
      headline: readString(variant.headline, `variants[${index}].headline`),
      description: readString(variant.description, `variants[${index}].description`),
      primaryText: readString(variant.primaryText, `variants[${index}].primaryText`),
      priority: readPositiveNumber(variant.priority, `variants[${index}].priority`)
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

function isAllowedDestinationUrl(destinationUrl: string): boolean {
  const url = new URL(destinationUrl);
  const canonical = new URL(canonicalDestinationUrl);
  return url.origin === canonical.origin && url.pathname === canonical.pathname;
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
