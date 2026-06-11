export type AgentMode = "report_only" | "approval_required" | "limited_autopilot";

export type EntityLevel = "campaign" | "adset" | "ad";

export interface Env {
  ADS_AGENT_DB: D1Database;
  ANALYTICS_DB: D1Database;
  AGENT_MODE?: AgentMode;
  META_ACCESS_TOKEN?: string;
  META_AD_ACCOUNT_ID?: string;
  META_API_VERSION?: string;
  REPORT_TIMEZONE?: string;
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
  warning?: string;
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
    impressions: number;
    clicks: number;
    purchases: number;
    revenue: number;
    cpa: number | null;
    roas: number | null;
  };
  attribution: AttributionHealth;
  metrics: EntityMetrics[];
  rules: RuleEvaluation[];
  warnings: string[];
  markdown: string;
}
