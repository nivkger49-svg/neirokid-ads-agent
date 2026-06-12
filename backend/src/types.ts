export type AgentMode = "report_only" | "approval_required" | "limited_autopilot";

export type EntityLevel = "campaign" | "adset" | "ad";

export interface Env {
  ADS_AGENT_DB: D1Database;
  ANALYTICS_DB: D1Database;
  AGENT_MODE?: AgentMode;
  META_ACCESS_TOKEN?: string;
  REPORT_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  META_AD_ACCOUNT_ID?: string;
  META_API_VERSION?: string;
  REPORT_TIMEZONE?: string;
  META_SPEND_CURRENCY?: string;
  ANALYTICS_REVENUE_CURRENCY?: string;
  USD_UAH_RATE?: string;
  ANALYTICS_PURCHASES_TABLE?: string;
  ANALYTICS_REVENUE_COLUMN?: string;
  ANALYTICS_PURCHASE_DATE_COLUMN?: string;
}

export interface MetaInsight {
  level: EntityLevel;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpm: number;
  cpc: number;
  date_start: string;
  date_stop: string;
}

export type MetaTopSort = "top_spend" | "top_ctr" | "lowest_cpc" | "highest_clicks";

export interface MetaTopEntity {
  level: EntityLevel;
  entityId: string;
  entityName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  adId: string | null;
  adName: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpm: number;
  cpc: number | null;
  activeDays: number;
}

export interface MetaTopReport {
  ok: true;
  days: number;
  level: EntityLevel;
  sort: MetaTopSort;
  limit: number;
  generatedAt: string;
  note: "Meta-side performance only. No purchase attribution.";
  rows: MetaTopEntity[];
}

export interface AnalyticsPurchase {
  id: string;
  purchased_at: string;
  revenue: number;
  utm_campaign?: string;
  utm_content?: string;
  utm_source?: string;
  utm_medium?: string;
  campaign_id?: string;
  adset_id?: string;
  ad_id?: string;
  fbclid?: string;
  fbc?: string;
  fbp?: string;
}

export interface AttributionHealth {
  availableFields: string[];
  missingFields: string[];
  canAttributeByAd: boolean;
  canAttributeByAdset: boolean;
  canAttributeByCampaign: boolean;
  mode: "entity" | "blended_daily";
  warning?: string;
}

export interface AnalyticsDailySummary {
  purchases: number;
  paidEvents: number;
  renewals: number;
  cancels: number;
  netRevenue: number;
  grossRevenue: number;
}

export interface EntityMetrics extends MetaInsight {
  purchases: number;
  revenue: number;
  cpa: number | null;
  roas: number | null;
}

export type RuleRecommendation =
  | "keep"
  | "watch"
  | "reduce_candidate"
  | "pause_candidate"
  | "scale_candidate";

export interface RuleEvaluation {
  entityLevel: EntityLevel;
  entityId: string;
  recommendation: RuleRecommendation;
  reason: string;
}

export interface DailyReport {
  id: string;
  runId: string;
  date: string;
  generatedAt: string;
  mode: AgentMode;
  summary: {
    spend: number;
    spendUsd: number;
    spendUah: number | null;
    impressions: number;
    clicks: number;
    ctr: number;
    cpm: number;
    cpmUsd: number;
    purchases: number;
    paidEvents: number;
    renewals: number;
    cancels: number;
    netRevenue: number;
    grossRevenue: number;
    blendedCpa: number | null;
    blendedCpaUsd: number | null;
    blendedCpaUah: number | null;
    blendedRoas: number | null;
    cpaMessage?: string;
    roasMessage?: string;
  };
  executiveSummary?: {
    spendUsd: number;
    firstPurchases: number;
    cpaUsd: number | null;
    revenueUah: number;
    roas: number | null;
    comparison?: {
      previousDate: string;
      spendChangePct: number | null;
      purchasesChangePct: number | null;
      revenueChangePct: number | null;
      cpaChangePct: number | null;
      statusIcon: "🟢" | "🟡" | "🔴";
      statusLabel: string;
      reason: string;
    };
    comparisonMessage?: string;
  };
  diagnostics: {
    metaAccountTimezone: string;
    reportTimezone: string;
    metaSpendCurrency: string;
    analyticsRevenueCurrency: string;
    usdUahRate: number | null;
    attributionMode: "entity" | "blended_daily";
    dateAlignment: string;
  };
  attribution: AttributionHealth;
  metrics: EntityMetrics[];
  rules: RuleEvaluation[];
  warnings: string[];
  markdown: string;
}
