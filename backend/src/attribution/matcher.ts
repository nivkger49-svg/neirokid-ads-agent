import type { AnalyticsPurchase, AttributionHealth, EntityMetrics, MetaInsight } from "../types";

export function attributePurchases(
  insights: MetaInsight[],
  purchases: AnalyticsPurchase[],
  health: AttributionHealth
): EntityMetrics[] {
  return insights.map((insight) => {
    const matched = purchases.filter((purchase) => matchesInsight(insight, purchase, health));
    const revenue = matched.reduce((sum, purchase) => sum + purchase.revenue, 0);

    return {
      ...insight,
      purchases: matched.length,
      revenue,
      cpa: matched.length > 0 ? insight.spend / matched.length : null,
      roas: insight.spend > 0 ? revenue / insight.spend : null
    };
  });
}

function matchesInsight(
  insight: MetaInsight,
  purchase: AnalyticsPurchase,
  health: AttributionHealth
): boolean {
  if (insight.level === "ad" && health.canAttributeByAd) {
    return Boolean(
      (insight.ad_id && purchase.ad_id === insight.ad_id) ||
        (insight.ad_id && purchase.utm_content === insight.ad_id) ||
        (insight.ad_name && purchase.utm_content === insight.ad_name)
    );
  }

  if (insight.level === "adset" && health.canAttributeByAdset) {
    return Boolean(insight.adset_id && purchase.adset_id === insight.adset_id);
  }

  if (insight.level === "campaign" && health.canAttributeByCampaign) {
    return Boolean(
      (insight.campaign_id && purchase.campaign_id === insight.campaign_id) ||
        (insight.campaign_id && purchase.utm_campaign === insight.campaign_id) ||
        (insight.campaign_name && purchase.utm_campaign === insight.campaign_name)
    );
  }

  return false;
}
