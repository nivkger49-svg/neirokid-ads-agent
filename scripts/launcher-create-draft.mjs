#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { buildPlanFromYaml, validateLaunchAccount, workerPost } from "./launch-preview.mjs";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const creativesDir = join(rootDir, "creatives");
const devVarsPath = join(rootDir, ".dev.vars");
const wranglerPath = join(rootDir, "wrangler.toml");
const opsPath = join(rootDir, "ops.json");
const metaDefaults = {
  META_OBJECTIVE: "OUTCOME_SALES",
  META_BID_STRATEGY: "LOWEST_COST_WITH_BID_CAP",
  META_OPTIMIZATION_GOAL: "OFFSITE_CONVERSIONS",
  META_BILLING_EVENT: "IMPRESSIONS",
  META_CONVERSION_EVENT: "Purchase"
};

main().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exit(1);
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let launchId = args["launch-id"];

  const env = loadEnv();
  const workerUrl = loadWorkerUrl(env);
  const apiKey = requireValue(env.REPORT_API_KEY, "REPORT_API_KEY");

  if (!launchId && args.config) {
    const plan = buildPlanFromYaml(args.config);
    validateLaunchAccount(env, plan.account);
    validateCreativeFiles(plan.creatives);
    const preview = await workerPost(workerUrl, apiKey, "/launches/preview", plan);
    launchId = preview.launchId;
    console.log(JSON.stringify({ ok: true, previewCreated: true, launchId }, null, 2));
  }

  if (!launchId) {
    throw new Error("Missing required argument: --launch-id <id> or --config <launch.yaml>");
  }

  const launch = await workerGet(workerUrl, apiKey, `/launches/${launchId}`);
  if (launch.status !== "PREVIEWED" && launch.status !== "DRAFT_FAILED") {
    throw new Error(`Launch status must be PREVIEWED or DRAFT_FAILED. Current status: ${launch.status}`);
  }
  if (launch.account === "main" || !launch.accountId) {
    throw new Error("Creative launch is allowed only for stored non-main launch plans.");
  }

  if (env.CREATIVE_LAUNCH_ENABLED !== "true") {
    await markFailed(workerUrl, apiKey, launchId, "Creative launch is disabled.");
    throw new Error("Creative launch is disabled.");
  }

  try {
    validateManagementEnv(env);
    validateCreativeFiles(launch.creatives);
  } catch (error) {
    const message = safeErrorMessage(error);
    await logAction(workerUrl, apiKey, launchId, {
      actionType: "preflight",
      entityType: "launch",
      entityName: launch.campaignName,
      status: "FAILED",
      errorMessage: message
    });
    await markFailed(workerUrl, apiKey, launchId, message);
    throw error;
  }

  if (env.CREATIVE_LAUNCH_DRY_RUN !== "false") {
    await logAction(workerUrl, apiKey, launchId, {
      actionType: "dry_run",
      entityType: "launch",
      entityName: launch.campaignName,
      status: "SKIPPED",
      request: { dryRun: true },
      response: { message: "CREATIVE_LAUNCH_DRY_RUN is not false. No Meta write calls were made." }
    });
    console.log(JSON.stringify({ ok: true, dryRun: true, launchId, metaCalls: 0 }, null, 2));
    return;
  }

  await workerPatch(workerUrl, apiKey, `/launches/${launchId}`, {
    status: "DRAFT_CREATING",
    errorMessage: null
  });

  const meta = createMetaClient(env, launch.accountId);
  const uploadedVideos = new Map();
  const createdAdsets = new Map();
  let campaignId = null;

  try {
    for (const creative of launch.creatives) {
      const videoPath = resolve(creativesDir, creative.filename);
      const response = await meta.uploadVideo(videoPath, creative.name);
      uploadedVideos.set(creative.name, response.id);
      await logAction(workerUrl, apiKey, launchId, {
        actionType: "upload_video",
        entityType: "video",
        entityName: creative.name,
        metaEntityId: response.id,
        status: "SUCCEEDED",
        request: { filename: basename(videoPath) },
        response
      });
    }

    const campaign = await meta.createCampaign(launch.campaignName);
    campaignId = campaign.id;
    await logAction(workerUrl, apiKey, launchId, {
      actionType: "create_campaign",
      entityType: "campaign",
      entityName: launch.campaignName,
      metaEntityId: campaign.id,
      status: "SUCCEEDED",
      request: { name: launch.campaignName, status: "PAUSED" },
      response: campaign
    });

    for (const adset of launch.preview.adsets) {
      const response = await meta.createAdset({
        name: adset.name,
        campaignId,
        dailyBudgetMinorUnits: launch.preview.dailyBudgetMinorUnits,
        bidCapMinorUnits: adset.bidCapMinorUnits
      });
      createdAdsets.set(adset.bidCapUsd, response.id);
      await logAction(workerUrl, apiKey, launchId, {
        actionType: "create_adset",
        entityType: "adset",
        entityName: adset.name,
        metaEntityId: response.id,
        status: "SUCCEEDED",
        request: {
          name: adset.name,
          campaignId,
          dailyBudgetMinorUnits: launch.preview.dailyBudgetMinorUnits,
          bidCapMinorUnits: adset.bidCapMinorUnits,
          status: "PAUSED"
        },
        response
      });
    }

    for (const ad of launch.preview.ads) {
      const videoId = uploadedVideos.get(ad.creativeName);
      const adsetId = createdAdsets.get(ad.bidCapUsd);
      if (!videoId || !adsetId) {
        throw new Error(`Missing video or adset state for ad: ${ad.name}`);
      }

      const creative = await meta.createAdCreative({
        name: `${ad.name} | creative`,
        videoId,
        primaryText: launch.primaryText,
        headline: launch.headline,
        cta: launch.cta,
        destinationUrl: ad.url
      });
      await logAction(workerUrl, apiKey, launchId, {
        actionType: "create_ad_creative",
        entityType: "ad_creative",
        entityName: `${ad.name} | creative`,
        metaEntityId: creative.id,
        status: "SUCCEEDED",
        request: { name: `${ad.name} | creative`, videoId, status: "PAUSED" },
        response: creative
      });

      const createdAd = await meta.createAd({
        name: ad.name,
        adsetId,
        creativeId: creative.id
      });
      await logAction(workerUrl, apiKey, launchId, {
        actionType: "create_ad",
        entityType: "ad",
        entityName: ad.name,
        metaEntityId: createdAd.id,
        status: "SUCCEEDED",
        request: { name: ad.name, adsetId, creativeId: creative.id, status: "PAUSED" },
        response: createdAd
      });
    }

    await workerPatch(workerUrl, apiKey, `/launches/${launchId}`, {
      status: "DRAFT_CREATED",
      metaCampaignId: campaignId,
      errorMessage: null
    });

    console.log(JSON.stringify({ ok: true, launchId, status: "DRAFT_CREATED", metaCampaignId: campaignId }, null, 2));
  } catch (error) {
    const message = safeErrorMessage(error);
    await logAction(workerUrl, apiKey, launchId, {
      actionType: "create_draft",
      entityType: "launch",
      entityName: launch.campaignName,
      status: "FAILED",
      errorMessage: message
    });
    await markFailed(workerUrl, apiKey, launchId, message);
    throw error;
  }
}

function createMetaClient(env, launchAccountId) {
  const graphBase = `https://graph.facebook.com/${env.META_API_VERSION || "v21.0"}`;
  const adAccountId = launchAccountId;
  const token = env.META_MANAGEMENT_ACCESS_TOKEN;
  const pageId = env.META_PAGE_ID;
  const pixelId = env.META_PIXEL_ID;
  const targeting = JSON.parse(env.META_TARGETING_JSON);
  const metaConfig = { ...metaDefaults, ...env };

  return {
    async uploadVideo(videoPath, name) {
      const bytes = readFileSync(videoPath);
      const form = new FormData();
      form.set("source", new Blob([bytes], { type: "video/mp4" }), basename(videoPath));
      form.set("title", name);
      return metaFetch(`${graphBase}/${adAccountId}/advideos`, token, form);
    },

    createCampaign(name) {
      return metaPostForm(`${graphBase}/${adAccountId}/campaigns`, token, {
        name,
        objective: metaConfig.META_OBJECTIVE,
        status: "PAUSED",
        special_ad_categories: "[]"
      });
    },

    createAdset(input) {
      return metaPostForm(`${graphBase}/${adAccountId}/adsets`, token, {
        name: input.name,
        campaign_id: input.campaignId,
        daily_budget: String(input.dailyBudgetMinorUnits),
        bid_amount: String(input.bidCapMinorUnits),
        bid_strategy: metaConfig.META_BID_STRATEGY,
        billing_event: metaConfig.META_BILLING_EVENT,
        optimization_goal: metaConfig.META_OPTIMIZATION_GOAL,
        promoted_object: JSON.stringify({
          pixel_id: pixelId,
          custom_event_type: metaConfig.META_CONVERSION_EVENT
        }),
        targeting: JSON.stringify(targeting),
        status: "PAUSED"
      });
    },

    createAdCreative(input) {
      return metaPostForm(`${graphBase}/${adAccountId}/adcreatives`, token, {
        name: input.name,
        object_story_spec: JSON.stringify({
          page_id: pageId,
          video_data: {
            video_id: input.videoId,
            title: input.headline,
            message: input.primaryText,
            call_to_action: {
              type: input.cta,
              value: {
                link: input.destinationUrl
              }
            }
          }
        })
      });
    },

    createAd(input) {
      return metaPostForm(`${graphBase}/${adAccountId}/ads`, token, {
        name: input.name,
        adset_id: input.adsetId,
        creative: JSON.stringify({ creative_id: input.creativeId }),
        status: "PAUSED"
      });
    }
  };
}

async function metaPostForm(url, token, values) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    body.set(key, value);
  }
  return metaFetch(url, token, body);
}

async function metaFetch(url, token, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`
    },
    body
  });
  const payload = await response.json();
  if (!response.ok || payload.error) {
    throw new Error(`Meta API error: ${payload.error?.message || response.statusText}`);
  }
  return payload;
}

function validateManagementEnv(env) {
  const required = [
    "AD_ACCOUNT_TEST",
    "META_PAGE_ID",
    "META_PIXEL_ID",
    "META_TARGETING_JSON",
    "META_MANAGEMENT_ACCESS_TOKEN"
  ];
  const missing = required.filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new Error(`Missing required creative launcher env vars: ${missing.join(", ")}`);
  }
  JSON.parse(env.META_TARGETING_JSON);
}

function validateCreativeFiles(creatives) {
  for (const creative of creatives) {
    const resolved = resolve(creativesDir, creative.filename);
    if (!resolved.startsWith(`${creativesDir}/`)) {
      throw new Error(`Creative file must stay inside creatives directory: ${creative.filename}`);
    }
    if (!existsSync(resolved)) {
      throw new Error(`Creative file not found before Meta calls: ${creative.filename}`);
    }
  }
}

async function workerGet(workerUrl, apiKey, path) {
  const response = await fetch(`${workerUrl}${path}`, {
    headers: { "x-api-key": apiKey }
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || `Worker API failed: ${response.status}`);
  }
  return payload;
}

async function workerPatch(workerUrl, apiKey, path, body) {
  const response = await fetch(`${workerUrl}${path}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify(body)
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || `Worker API failed: ${response.status}`);
  }
  return payload;
}

async function logAction(workerUrl, apiKey, launchId, body) {
  const response = await fetch(`${workerUrl}/launches/${launchId}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const payload = await response.json();
    throw new Error(payload.error || `Failed to log launch action: ${response.status}`);
  }
}

async function markFailed(workerUrl, apiKey, launchId, errorMessage) {
  await workerPatch(workerUrl, apiKey, `/launches/${launchId}`, {
    status: "DRAFT_FAILED",
    errorMessage
  });
}

function loadWorkerUrl(env) {
  if (env.WORKER_URL) {
    return env.WORKER_URL.replace(/\/+$/, "");
  }

  if (!existsSync(opsPath)) {
    throw new Error("Missing ops.json with workerUrl.");
  }
  const parsed = JSON.parse(readFileSync(opsPath, "utf8"));
  return requireValue(parsed.workerUrl, "ops.json workerUrl").replace(/\/+$/, "");
}

function loadEnv() {
  const env = { ...process.env };
  if (existsSync(wranglerPath)) {
    const lines = readFileSync(wranglerPath, "utf8").split(/\r?\n/);
    let inVars = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === "[vars]") {
        inVars = true;
        continue;
      }
      if (trimmed.startsWith("[") && trimmed !== "[vars]") {
        inVars = false;
      }
      if (!inVars || !trimmed || trimmed.startsWith("#")) {
        continue;
      }
      const match = trimmed.match(/^([A-Z0-9_]+)\s*=\s*"?(.*?)"?$/);
      if (match) {
        env[match[1]] = env[match[1]] || match[2];
      }
    }
  }
  if (existsSync(devVarsPath)) {
    const lines = readFileSync(devVarsPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }
      const index = trimmed.indexOf("=");
      if (index > 0) {
        const key = trimmed.slice(0, index);
        const value = trimmed.slice(index + 1);
        env[key] = env[key] || value;
      }
    }
  }
  return env;
}

function parseArgs(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith("--")) {
      parsed[arg.slice(2)] = args[index + 1];
      index += 1;
    }
  }
  return parsed;
}

function requireValue(value, name) {
  if (!value || typeof value !== "string") {
    throw new Error(`Missing required value: ${name}`);
  }
  return value;
}

function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/EA[A-Za-z0-9_-]+/g, "[redacted]");
}
