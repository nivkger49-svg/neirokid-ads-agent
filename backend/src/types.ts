export type AgentMode = "report_only" | "approval_required" | "limited_autopilot";

export type EntityLevel = "campaign" | "adset" | "ad";
export type ReportAccountKey = "main" | "test";

export interface Env {
  ADS_AGENT_DB: D1Database;
  ANALYTICS_DB: D1Database;
  AGENT_MODE?: AgentMode;
  CREATIVE_LAUNCH_ENABLED?: string;
  CREATIVE_LAUNCH_DRY_RUN?: string;
  META_ACCESS_TOKEN?: string;
  REPORT_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  META_AD_ACCOUNT_ID?: string;
  META_LAUNCH_AD_ACCOUNT_ID?: string;
  AD_ACCOUNT_MAIN?: string;
  AD_ACCOUNT_TEST?: string;
  [key: `AD_ACCOUNT_${string}`]: string | undefined;
  META_API_VERSION?: string;
  REPORT_TIMEZONE?: string;
  SCHEDULED_REPORT_ACCOUNTS?: string;
  META_SPEND_CURRENCY?: string;
  ANALYTICS_REVENUE_CURRENCY?: string;
  USD_UAH_RATE?: string;
  ANALYTICS_PURCHASES_TABLE?: string;
  ANALYTICS_REVENUE_COLUMN?: string;
  ANALYTICS_PURCHASE_DATE_COLUMN?: string;
}

export interface MetaInsight {
  account_id: string;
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
  actions?: MetaActionMetric[];
  cost_per_action_type?: MetaActionMetric[];
  action_values?: MetaActionMetric[];
  purchase_roas?: MetaActionMetric[];
  meta_purchases: number | null;
  meta_purchase_value: number | null;
  meta_cpa: number | null;
  meta_roas: number | null;
  date_start: string;
  date_stop: string;
}

export interface MetaActionMetric {
  action_type: string;
  value: string | number;
}

export type MetaTopSort =
  | "top_spend"
  | "top_ctr"
  | "lowest_cpc"
  | "highest_clicks"
  | "lowest_meta_cpa"
  | "highest_meta_purchases"
  | "highest_meta_roas";
export type CreativeStatus = "IDEA" | "READY" | "TESTING" | "WINNER" | "LOSER" | "ARCHIVED";
export type CreativeIntakeType = "spec_provided" | "spec_missing";
export type CreativeMetadataSource =
  | "creative_json"
  | "manual_override"
  | "local_stt_inference"
  | "filename_fallback";
export type HypothesisStatus = "IDEA" | "READY" | "TESTING" | "WINNER" | "LOSER" | "ARCHIVED";
export type HypothesisTestGoal = "HOOK" | "PAIN" | "ANGLE" | "FORMAT" | "PROOF" | "OFFER";
export type HypothesisDecision =
  | "INSUFFICIENT_DATA"
  | "PROMISING"
  | "WINNER_CANDIDATE"
  | "WINNER"
  | "WEAK_HOOK"
  | "WEAK_OFFER"
  | "NO_CONVERSION"
  | "KILL"
  | "SCALE";
export type CreativeTopSort =
  | "ctr"
  | "lowest_cpc"
  | "spend"
  | "clicks"
  | "lowest_meta_cpa"
  | "highest_meta_purchases"
  | "highest_meta_roas";
export type CreativeIdeaGroupBy = "hook" | "pain" | "angle" | "format" | "offer";
export type DecisionLabel =
  | "SCALE_CANDIDATE"
  | "WATCH"
  | "TEST_MORE"
  | "CUT_CANDIDATE"
  | "INSUFFICIENT_DATA";
export type HealthClass = "excellent" | "good" | "watch" | "poor" | "insufficient_data";
export type RiskLevel = "low" | "medium" | "high";

export interface DecisionScoreFields {
  healthScore: number;
  healthClass: HealthClass;
  decisionLabel: DecisionLabel;
  riskScore: number;
  riskLevel: RiskLevel;
  reasons: string[];
}

export type CreativePromptType =
  | "STORYTELLING"
  | "EXPERT_VIDEO"
  | "DIRECT_OFFER"
  | "REFERENCE_ADAPTATION";

export interface CreativePromptRule {
  promptType: CreativePromptType;
  priority: number;
  title: string;
  structure: string[];
  prompt: string;
  recommendedFor: string;
}

export type AudienceHypothesisType =
  | "direct_interest"
  | "adjacent_interest"
  | "broad_advantage"
  | "retargeting";

export interface AudienceHypothesis {
  name: string;
  type: AudienceHypothesisType;
  rationale: string;
  targetingPrompt: string;
  audienceSizeGuidance: string;
}

export interface CreativeIdeaRecommendation {
  promptType: CreativePromptType;
  pain: string | null;
  hook: string | null;
  format: string | null;
  brief: string;
  audienceHypotheses: AudienceHypothesis[];
}

export interface CampaignPreflightCheck {
  id: string;
  label: string;
  status: "pass" | "warn";
  detail: string;
}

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
  metaPurchases: number | null;
  metaCpa: number | null;
  metaPurchaseValue: number | null;
  metaRoas: number | null;
  activeDays: number;
  healthScore: number;
  healthClass: HealthClass;
  decisionLabel: DecisionLabel;
  riskScore: number;
  riskLevel: RiskLevel;
  reasons: string[];
}

export interface MetaTopReport {
  ok: true;
  days: number;
  account: ReportAccountKey;
  accountId: string;
  level: EntityLevel;
  sort: MetaTopSort;
  limit: number;
  generatedAt: string;
  note: string;
  rows: MetaTopEntity[];
}

export interface CreativeRegistryInput {
  creativeId: string;
  intakeType?: CreativeIntakeType;
  metadataSource?: CreativeMetadataSource;
  confidenceScore?: number;
  needsReview?: boolean;
  title?: string;
  hook?: string;
  pain?: string;
  angle?: string;
  format?: string;
  offer?: string;
  cta?: string;
  language?: string;
  notes?: string;
  status?: CreativeStatus;
  sourceFile?: string;
  metaVideoId?: string;
  textPain?: string;
  textHook?: string;
  visualPain?: string;
  visualHook?: string;
  visualConcept?: string;
  visualPriority?: boolean;
  conflict?: boolean;
  finalPain?: string;
  finalHook?: string;
  imagePath?: string;
  thumbnailPath?: string;
}

export interface CreativeRegistryRecord {
  creativeId: string;
  createdAt: string;
  updatedAt: string;
  intakeType: CreativeIntakeType;
  metadataSource: CreativeMetadataSource;
  confidenceScore: number | null;
  needsReview: boolean;
  title: string | null;
  hook: string | null;
  pain: string | null;
  angle: string | null;
  format: string | null;
  offer: string | null;
  cta: string | null;
  language: string | null;
  notes: string | null;
  status: CreativeStatus;
  sourceFile: string | null;
  metaVideoId: string | null;
  textPain: string | null;
  textHook: string | null;
  visualPain: string | null;
  visualHook: string | null;
  visualConcept: string | null;
  visualPriority: boolean;
  conflict: boolean;
  finalPain: string | null;
  finalHook: string | null;
  imagePath: string | null;
  thumbnailPath: string | null;
}

export interface CreativeMetaMappingInput {
  creativeId: string;
  campaignId?: string;
  adsetId?: string;
  adId?: string;
  metaVideoId?: string;
}

export interface CreativeMetaMappingRecord {
  id: string;
  creativeId: string;
  campaignId: string | null;
  adsetId: string | null;
  adId: string | null;
  metaVideoId: string | null;
  createdAt: string;
}

export interface CreativeHypothesisInput {
  hypothesisNumber?: string;
  pain?: string;
  angle?: string;
  hook?: string;
  proof?: string;
  format?: string;
  visual?: string;
  offer?: string;
  cta?: string;
  testGoal: HypothesisTestGoal;
  parentHypothesisId?: string;
  status?: HypothesisStatus;
  notes?: string;
}

export interface CreativeHypothesisRecord {
  id: string;
  hypothesisNumber: string;
  pain: string | null;
  angle: string | null;
  hook: string | null;
  proof: string | null;
  format: string | null;
  visual: string | null;
  offer: string | null;
  cta: string | null;
  testGoal: HypothesisTestGoal;
  parentHypothesisId: string | null;
  status: HypothesisStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreativeHypothesisMappingRecord {
  id: string;
  hypothesisId: string;
  creativeId: string;
  createdAt: string;
}

export interface HypothesisMatrixRow {
  hypothesisId: string;
  hypothesisNumber: string;
  pain: string | null;
  angle: string | null;
  hook: string | null;
  proof: string | null;
  format: string | null;
  visual: string | null;
  offer: string | null;
  cta: string | null;
  testGoal: HypothesisTestGoal;
  parentHypothesisId: string | null;
  status: HypothesisStatus;
  linkedCreativesCount: number;
  creativeIds: string[];
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number | null;
  cpm: number;
  metaPurchases: number | null;
  metaCpa: number | null;
  metaPurchaseValue: number | null;
  metaRoas: number | null;
  activeDays: number;
  decision: HypothesisDecision;
  confidenceScore: number;
  reasons: string[];
}

export interface HypothesisMatrixReport {
  ok: true;
  days: number;
  limit: number;
  generatedAt: string;
  note: string;
  rows: HypothesisMatrixRow[];
}

export interface CreativePerformanceRow {
  creativeId: string;
  title: string | null;
  hook: string | null;
  pain: string | null;
  angle: string | null;
  format: string | null;
  offer: string | null;
  textPain: string | null;
  textHook: string | null;
  visualPain: string | null;
  visualHook: string | null;
  visualConcept: string | null;
  visualPriority: boolean;
  conflict: boolean;
  finalPain: string | null;
  finalHook: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number | null;
  cpm: number;
  metaPurchases: number | null;
  metaCpa: number | null;
  metaPurchaseValue: number | null;
  metaRoas: number | null;
  activeDays: number;
  healthScore: number;
  healthClass: HealthClass;
  decisionLabel: DecisionLabel;
  riskScore: number;
  riskLevel: RiskLevel;
  creativeRiskScore: number;
  reasons: string[];
}

export interface CreativeTopReport {
  ok: true;
  days: number;
  sort: CreativeTopSort;
  limit: number;
  generatedAt: string;
  note: string;
  rows: CreativePerformanceRow[];
}

export interface CreativeIdeaRow {
  groupBy: CreativeIdeaGroupBy;
  value: string;
  creatives: number;
  spend: number;
  impressions: number;
  clicks: number;
  averageCtr: number;
  averageCpc: number | null;
  averageCpm: number;
  metaPurchases: number | null;
  metaCpa: number | null;
  metaPurchaseValue: number | null;
  metaRoas: number | null;
  healthScore: number;
  healthClass: HealthClass;
  decisionLabel: DecisionLabel;
  riskScore: number;
  riskLevel: RiskLevel;
  creativeRiskScore: number;
  reasons: string[];
}

export interface CreativeIdeaReport {
  ok: true;
  days: number;
  groupBy: CreativeIdeaGroupBy;
  limit: number;
  generatedAt: string;
  note: string;
  rows: CreativeIdeaRow[];
  copywriterPrompts: CreativePromptRule[];
  audienceHypotheses: AudienceHypothesis[];
  nextCreativeIdeas: CreativeIdeaRecommendation[];
}

export interface BrainInsightsReport {
  ok: true;
  days: number;
  generatedAt: string;
  note: string;
  topHooks: CreativeIdeaRow[];
  topPains: CreativeIdeaRow[];
  topAngles: CreativeIdeaRow[];
  topFormats: CreativeIdeaRow[];
  topOffers: CreativeIdeaRow[];
  weakThemes: CreativeIdeaRow[];
  topScaleCandidates: CreativePerformanceRow[];
  watchList: CreativePerformanceRow[];
  cutCandidates: CreativePerformanceRow[];
  creativeRisks: CreativePerformanceRow[];
  copywriterPrompts: CreativePromptRule[];
  audienceHypotheses: AudienceHypothesis[];
  nextCreativeIdeas: CreativeIdeaRecommendation[];
  recommendations: Array<{
    type: "creative_brief";
    pain: string | null;
    hook: string | null;
    format: string | null;
    reason: string;
  }>;
}

export type CreativeLaunchStatus =
  | "PREVIEWED"
  | "DRAFT_CREATING"
  | "DRAFT_CREATED"
  | "DRAFT_FAILED";

export interface CreativeLaunchCreative {
  name: string;
  filename: string;
  type?: "video" | "image" | "carousel";
}

export interface CreativeLaunchVariant {
  key: string;
  angle: string;
  headline: string;
  description: string;
  primaryText: string;
  priority: number;
}

export interface CreativeLaunchRequest {
  account?: string;
  launchMode?: "bid_cap" | "max_value";
  campaignName: string;
  destinationUrl: string;
  dailyBudgetUsd: number;
  bidCapsUsd: number[];
  creatives: CreativeLaunchCreative[];
  variants?: CreativeLaunchVariant[];
  primaryText: string;
  headline: string;
  cta: string;
  status: "PAUSED";
}

export interface CreativeLaunchPreviewAdset {
  name: string;
  bidCapUsd: number | null;
  bidCapMinorUnits: number | null;
}

export interface CreativeLaunchPreviewAd {
  name: string;
  creativeName: string;
  filename: string;
  creativeType: "video" | "image" | "carousel";
  variantKey: string;
  angle: string;
  headline: string;
  description: string;
  primaryText: string;
  copyVariantMode: "single_best";
  copyVariants: CreativeLaunchVariant[];
  bidCapUsd: number | null;
  url: string;
}

export interface CreativeLaunchPreview {
  account: string;
  accountId: string;
  launchMode: "bid_cap" | "max_value";
  campaignName: string;
  destinationUrl: string;
  cta: string;
  dailyBudgetUsd: number;
  dailyBudgetMinorUnits: number;
  campaignsToCreate: 1;
  adsetsToCreate: number;
  adsToCreate: number;
  bidCapsUsd: number[];
  adsets: CreativeLaunchPreviewAdset[];
  ads: CreativeLaunchPreviewAd[];
  warnings: string[];
  preflightChecklist: CampaignPreflightCheck[];
  safety: {
    status: "SAFE_PAUSED_DRAFT";
    activeLaunchImpossible: true;
    existingEntitiesUntouched: true;
    metaWriteCallsInPreview: 0;
  };
  validation: {
    ok: true;
  };
}

export interface StoredCreativeLaunch {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: CreativeLaunchStatus;
  account: string;
  accountId: string;
  campaignName: string;
  destinationUrl: string;
  dailyBudgetUsd: number;
  bidCapsUsd: number[];
  creatives: CreativeLaunchCreative[];
  primaryText: string;
  headline: string;
  cta: string;
  preview: CreativeLaunchPreview;
  metaCampaignId: string | null;
  errorMessage: string | null;
}

export interface CreativeLaunchActionInput {
  actionType: string;
  entityType: string;
  entityName: string;
  metaEntityId?: string | null;
  status: "STARTED" | "SUCCEEDED" | "FAILED" | "SKIPPED";
  request?: unknown;
  response?: unknown;
  errorMessage?: string | null;
}

export interface CreativeLaunchAction extends CreativeLaunchActionInput {
  id: string;
  launchId: string;
  createdAt: string;
}

export interface CreativeLaunchDetails extends StoredCreativeLaunch {
  actions: CreativeLaunchAction[];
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
  account?: ReportAccountKey;
  accountId?: string;
  summary: {
    spend: number;
    spendUsd: number;
    spendUah: number | null;
    impressions: number;
    clicks: number;
    ctr: number;
    cpm: number;
    cpmUsd: number;
    metaPurchases: number | null;
    metaPurchaseValue: number | null;
    metaCpaUsd: number | null;
    metaRoas: number | null;
    metaCpaMessage?: string;
    metaRoasMessage?: string;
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
    metaPurchases: number | null;
    metaCpaUsd: number | null;
    metaRoas: number | null;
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
