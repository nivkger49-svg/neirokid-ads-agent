#!/usr/bin/env node
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { basename, extname, join, parse, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { buildPlanFromYaml, validateLaunchAccount, workerPost } from "./launch-preview.mjs";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const creativesDir = join(rootDir, "creatives");
const tempLaunchDir = join(rootDir, ".tmp", "creative-launch");
const devVarsPath = join(rootDir, ".dev.vars");
const wranglerPath = join(rootDir, "wrangler.toml");
const opsPath = join(rootDir, "ops.json");
const metaDefaults = {
  META_OBJECTIVE: "OUTCOME_SALES",
  META_BID_STRATEGY: "LOWEST_COST_WITH_BID_CAP",
  META_OPTIMIZATION_GOAL: "OFFSITE_CONVERSIONS",
  META_BILLING_EVENT: "IMPRESSIONS",
  META_CONVERSION_EVENT: "PURCHASE"
};

main().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exit(1);
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let launchId = args["launch-id"];
  const resumeMode = args.resume === "true" || args.resume === true;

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

  const resumeState = buildResumeState(launch);
  const resumePlan = buildResumePlan(launch, resumeState);
  printResumePlan(resumePlan);

  if (resumeMode && env.RESUME_DRAFT_CREATE_APPROVED !== "true") {
    console.log("");
    console.log("Resume stopped before Meta calls. Set RESUME_DRAFT_CREATE_APPROVED=true only after explicit approval.");
    console.log(JSON.stringify({ ok: true, launchId, resumeReady: true, metaCalls: 0 }, null, 2));
    return;
  }

  try {
    validateManagementEnv(env);
    validateCreativeFiles(launch.creatives.filter((creative) => !resumeState.videos.has(creative.name)));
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
  const uploadedVideos = new Map(resumeState.videos);
  const createdAdsets = new Map(resumeState.adsets);
  const createdAdCreatives = new Map(resumeState.adCreatives);
  const createdAds = new Map(resumeState.ads);
  const createdMappings = new Set(resumeState.mappings);
  let campaignId = resumeState.campaignId;

  try {
    for (const creative of launch.creatives) {
      if (uploadedVideos.has(creative.name)) {
        continue;
      }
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

    if (!campaignId) {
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
    }

    for (const adset of launch.preview.adsets) {
      if (createdAdsets.has(adset.name)) {
        continue;
      }
      const response = await meta.createAdset({
        name: adset.name,
        campaignId,
        dailyBudgetMinorUnits: launch.preview.dailyBudgetMinorUnits,
        bidCapMinorUnits: adset.bidCapMinorUnits
      });
      createdAdsets.set(adset.name, response.id);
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
      const adsetName = adsetNameForBidCap(launch, ad.bidCapUsd);
      const adsetId = createdAdsets.get(adsetName);
      if (!videoId || !adsetId) {
        throw new Error(`Missing video or adset state for ad: ${ad.name}`);
      }

      if (createdAds.has(ad.name)) {
        await ensureCreativeMapping({
          workerUrl,
          apiKey,
          launchId,
          ad,
          adId: createdAds.get(ad.name),
          adsetId,
          campaignId,
          videoId,
          createdMappings
        });
        continue;
      }

      const adCreativeName = `${ad.name} | creative`;
      let creativeId = createdAdCreatives.get(adCreativeName);
      if (!creativeId) {
        const creative = await meta.createAdCreative({
          name: adCreativeName,
          videoId,
          primaryText: ad.primaryText || launch.primaryText,
          headline: ad.headline || launch.headline,
          cta: launch.cta,
          destinationUrl: ad.url
        });
        creativeId = creative.id;
        createdAdCreatives.set(adCreativeName, creative.id);
        await logAction(workerUrl, apiKey, launchId, {
          actionType: "create_ad_creative",
          entityType: "ad_creative",
          entityName: adCreativeName,
          metaEntityId: creative.id,
          status: "SUCCEEDED",
          request: { name: adCreativeName, videoId, status: "PAUSED" },
          response: creative
        });
      }

      const createdAd = await meta.createAd({
        name: ad.name,
        adsetId,
        creativeId
      });
      createdAds.set(ad.name, createdAd.id);
      await logAction(workerUrl, apiKey, launchId, {
        actionType: "create_ad",
        entityType: "ad",
        entityName: ad.name,
        metaEntityId: createdAd.id,
        status: "SUCCEEDED",
        request: { name: ad.name, adsetId, creativeId, status: "PAUSED" },
        response: createdAd
      });
      await ensureCreativeMapping({
        workerUrl,
        apiKey,
        launchId,
        ad,
        adId: createdAd.id,
        adsetId,
        campaignId,
        videoId,
        createdMappings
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
  const targeting = normalizeTargeting(JSON.parse(env.META_TARGETING_JSON));
  const metaConfig = { ...metaDefaults, ...env };

  return {
    async uploadVideo(videoPath, name) {
      const uploadPath = prepareVideoForUpload(videoPath);
      const fileSize = statSync(uploadPath).size;
      if (metaConfig.META_VIDEO_UPLOAD_MODE === "resumable") {
        return uploadVideoResumable({
          graphBase,
          adAccountId,
          token,
          videoPath: uploadPath,
          name,
          fileSize
        });
      }
      logSafeMetaRequest(`${graphBase}/${adAccountId}/advideos`, {
        source: basename(uploadPath),
        title: name,
        file_size: String(fileSize)
      }, "upload_video");
      const bytes = readFileSync(uploadPath);
      const form = new FormData();
      form.set("source", new Blob([bytes], { type: mimeTypeForVideo(uploadPath) }), basename(uploadPath));
      form.set("title", name);
      return metaFetch(`${graphBase}/${adAccountId}/advideos`, token, form, {
        stepName: "upload_video"
      });
    },

    createCampaign(name) {
      return metaPostForm(`${graphBase}/${adAccountId}/campaigns`, token, buildCampaignPayload(name, metaConfig), {
        stepName: "create_campaign"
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
          custom_event_type: String(metaConfig.META_CONVERSION_EVENT).toUpperCase()
        }),
        targeting: JSON.stringify(targeting),
        status: "PAUSED"
      }, {
        stepName: "create_adset"
      });
    },

    async createAdCreative(input) {
      const imageUrl = await this.getVideoThumbnailUrl(input.videoId);
      return metaPostForm(`${graphBase}/${adAccountId}/adcreatives`, token, {
        name: input.name,
        object_story_spec: JSON.stringify({
          page_id: pageId,
          video_data: {
            video_id: input.videoId,
            image_url: imageUrl,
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
      }, {
        stepName: "create_ad_creative"
      });
    },

    async getVideoThumbnailUrl(videoId) {
      for (let attempt = 1; attempt <= 8; attempt += 1) {
        const payload = await metaGet(`${graphBase}/${videoId}/thumbnails?fields=uri,is_preferred&limit=25`, token, {
          stepName: "get_video_thumbnail"
        });
        const thumbnails = Array.isArray(payload.data) ? payload.data : [];
        const preferred = thumbnails.find((thumbnail) => thumbnail.is_preferred && thumbnail.uri) ?? thumbnails.find((thumbnail) => thumbnail.uri);
        if (preferred?.uri) {
          return preferred.uri;
        }
        if (attempt < 8) {
          await sleep(5000);
        }
      }
      throw new Error(`Missing thumbnail URL for video after retries: ${videoId}`);
    },

    createAd(input) {
      return metaPostForm(`${graphBase}/${adAccountId}/ads`, token, {
        name: input.name,
        adset_id: input.adsetId,
        creative: JSON.stringify({ creative_id: input.creativeId }),
        status: "PAUSED"
      }, {
        stepName: "create_ad"
      });
    }
  };
}

function prepareVideoForUpload(videoPath) {
  const fileSize = statSync(videoPath).size;
  const directLimit = 95 * 1024 * 1024;
  if (fileSize <= directLimit) {
    return videoPath;
  }

  const ffmpeg = which("ffmpeg");
  if (!ffmpeg) {
    throw new Error(`Video is too large for direct upload and ffmpeg was not found: ${basename(videoPath)}`);
  }

  mkdirSync(tempLaunchDir, { recursive: true });
  const outputPath = join(tempLaunchDir, `${parse(videoPath).name}.upload.mp4`);
  const result = spawnSync(ffmpeg, [
    "-y",
    "-i", videoPath,
    "-vf", "scale='min(1080,iw)':-2",
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "26",
    "-c:a", "aac",
    "-b:a", "128k",
    "-movflags", "+faststart",
    outputPath
  ], { encoding: "utf8" });

  if (result.status !== 0) {
    throw new Error(`Video compression failed for ${basename(videoPath)}: ${compactError(result.stderr || result.stdout)}`);
  }

  const outputSize = statSync(outputPath).size;
  if (outputSize > directLimit) {
    throw new Error(`Compressed video is still too large for direct upload: ${basename(outputPath)} (${outputSize} bytes)`);
  }
  return outputPath;
}

function buildCampaignPayload(name, metaConfig) {
  return {
        name,
        objective: metaConfig.META_OBJECTIVE,
        status: "PAUSED",
        special_ad_categories: JSON.stringify([]),
        buying_type: "AUCTION",
        is_adset_budget_sharing_enabled: "false"
  };
}

function normalizeTargeting(targeting) {
  return {
    ...targeting,
    targeting_automation: {
      ...(targeting.targeting_automation ?? {}),
      advantage_audience: Number(targeting.targeting_automation?.advantage_audience ?? 0)
    }
  };
}

async function uploadVideoResumable(input) {
  const start = await metaPostForm(`${input.graphBase}/${input.adAccountId}/advideos`, input.token, {
    upload_phase: "start",
    file_size: String(input.fileSize)
  });
  const uploadSessionId = requireValue(start.upload_session_id, "Meta upload_session_id");
  const videoId = requireValue(start.video_id, "Meta video_id");
  let startOffset = Number(start.start_offset ?? 0);
  let endOffset = Number(start.end_offset ?? 0);
  const file = openSync(input.videoPath, "r");

  try {
    while (startOffset < input.fileSize) {
      const chunkSize = Math.max(0, endOffset - startOffset) || Math.min(4 * 1024 * 1024, input.fileSize - startOffset);
      const buffer = Buffer.alloc(chunkSize);
      const bytesRead = readSync(file, buffer, 0, chunkSize, startOffset);
      const form = new FormData();
      form.set("upload_phase", "transfer");
      form.set("upload_session_id", uploadSessionId);
      form.set("start_offset", String(startOffset));
      form.set("video_file_chunk", new Blob([buffer.subarray(0, bytesRead)], { type: mimeTypeForVideo(input.videoPath) }), basename(input.videoPath));
      const transfer = await metaFetch(`${input.graphBase}/${input.adAccountId}/advideos`, input.token, form);
      startOffset = Number(transfer.start_offset ?? startOffset + bytesRead);
      endOffset = Number(transfer.end_offset ?? Math.min(startOffset + 4 * 1024 * 1024, input.fileSize));
    }
  } finally {
    closeSync(file);
  }

  await metaPostForm(`${input.graphBase}/${input.adAccountId}/advideos`, input.token, {
    upload_phase: "finish",
    upload_session_id: uploadSessionId,
    title: input.name
  });
  return { id: videoId };
}

function mimeTypeForVideo(filePath) {
  const extension = extname(filePath).toLowerCase();
  if (extension === ".mov") {
    return "video/quicktime";
  }
  if (extension === ".mp4" || extension === ".m4v") {
    return "video/mp4";
  }
  return "application/octet-stream";
}

function buildResumeState(launch) {
  const state = {
    videos: new Map(),
    campaignId: launch.metaCampaignId || null,
    adsets: new Map(),
    adCreatives: new Map(),
    ads: new Map(),
    mappings: new Set(),
    failedActions: []
  };

  for (const action of launch.actions ?? []) {
    if (action.status === "FAILED") {
      state.failedActions.push(action);
      continue;
    }
    if (action.status !== "SUCCEEDED" || !action.metaEntityId) {
      continue;
    }
    if (action.actionType === "upload_video" && action.entityType === "video") {
      state.videos.set(action.entityName, action.metaEntityId);
    }
    if (action.actionType === "create_campaign" && action.entityType === "campaign") {
      state.campaignId = action.metaEntityId;
    }
    if (action.actionType === "create_adset" && action.entityType === "adset") {
      state.adsets.set(action.entityName, action.metaEntityId);
    }
    if (action.actionType === "create_ad_creative" && action.entityType === "ad_creative") {
      state.adCreatives.set(action.entityName, action.metaEntityId);
    }
    if (action.actionType === "create_ad" && action.entityType === "ad") {
      state.ads.set(action.entityName, action.metaEntityId);
    }
    if (action.actionType === "map_creative_meta" && action.entityType === "creative_mapping") {
      state.mappings.add(action.entityName);
    }
  }

  return state;
}

function buildResumePlan(launch, state) {
  const videoNames = launch.creatives.map((creative) => creative.name);
  const adsetNames = launch.preview.adsets.map((adset) => adset.name);
  const adNames = launch.preview.ads.map((ad) => ad.name);
  return {
    launchId: launch.id,
    status: launch.status,
    existingUploadedVideos: videoNames.filter((name) => state.videos.has(name)),
    videosToUpload: videoNames.filter((name) => !state.videos.has(name)),
    campaignToCreate: state.campaignId ? "no" : "yes",
    existingCampaignId: state.campaignId,
    adsetsToCreate: adsetNames.filter((name) => !state.adsets.has(name)),
    adsToCreate: adNames.filter((name) => !state.ads.has(name)),
    mappingsToCreate: adNames.filter((name) => state.ads.has(name) && !state.mappings.has(name)),
    failedActions: state.failedActions.map((action) => ({
      actionType: action.actionType,
      entityType: action.entityType,
      entityName: action.entityName,
      errorMessage: action.errorMessage
    }))
  };
}

function printResumePlan(plan) {
  console.log("Resume plan:");
  console.log(`- launchId: ${plan.launchId}`);
  console.log(`- status: ${plan.status}`);
  console.log(`- existing uploaded videos: ${plan.existingUploadedVideos.length}`);
  console.log(`- videos to upload: ${plan.videosToUpload.length}`);
  console.log(`- campaign to create: ${plan.campaignToCreate}`);
  console.log(`- adsets to create: ${plan.adsetsToCreate.length}`);
  console.log(`- ads to create: ${plan.adsToCreate.length}`);
  console.log(`- creative mappings to create: ${plan.mappingsToCreate.length}`);
  if (plan.failedActions.length > 0) {
    console.log("- failed actions:");
    for (const action of plan.failedActions) {
      console.log(`  - ${action.actionType} ${action.entityType} ${action.entityName}: ${action.errorMessage}`);
    }
  }
}

async function ensureCreativeMapping(input) {
  if (input.createdMappings.has(input.ad.name)) {
    return;
  }
  const request = {
    creativeId: input.ad.creativeName,
    campaignId: input.campaignId,
    adsetId: input.adsetId,
    adId: input.adId,
    metaVideoId: input.videoId
  };
  const response = await workerPost(input.workerUrl, input.apiKey, "/creative/map-meta", request);
  input.createdMappings.add(input.ad.name);
  await logAction(input.workerUrl, input.apiKey, input.launchId, {
    actionType: "map_creative_meta",
    entityType: "creative_mapping",
    entityName: input.ad.name,
    metaEntityId: input.adId,
    status: "SUCCEEDED",
    request,
    response
  });
}

function adsetNameForBidCap(launch, bidCapUsd) {
  const adset = launch.preview.adsets.find((candidate) => candidate.bidCapUsd === bidCapUsd);
  if (!adset) {
    throw new Error(`Missing adset preview for bid cap: ${bidCapUsd}`);
  }
  return adset.name;
}

async function metaPostForm(url, token, values, context = {}) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    body.set(key, value);
  }
  logSafeMetaRequest(url, values, context.stepName);
  return metaFetch(url, token, body, context);
}

async function metaFetch(url, token, body, context = {}) {
  const headers = {
    authorization: `Bearer ${token}`
  };
  if (!(body instanceof FormData)) {
    headers["content-type"] = "application/x-www-form-urlencoded";
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body
  });
  const payload = await readJsonResponse(response, "Meta API");
  if (!response.ok || payload.error) {
    const error = payload.error ?? {};
    const parts = [`Meta API error${context.stepName ? ` at ${context.stepName}` : ""}: ${error.message || response.statusText}`];
    if (error.code !== undefined) {
      parts.push(`code=${error.code}`);
    }
    if (error.error_subcode !== undefined) {
      parts.push(`subcode=${error.error_subcode}`);
    }
    if (error.error_user_title) {
      parts.push(`user_title=${error.error_user_title}`);
    }
    if (error.error_user_msg) {
      parts.push(`user_msg=${error.error_user_msg}`);
    }
    throw new Error(parts.join(" "));
  }
  return payload;
}

async function metaGet(url, token, context = {}) {
  console.log(JSON.stringify({
    step: context.stepName ?? "meta_get",
    endpointPath: metaEndpointPath(url),
    payload: {}
  }, null, 2));
  const response = await fetch(url, {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`
    }
  });
  const payload = await readJsonResponse(response, "Meta API");
  if (!response.ok || payload.error) {
    const error = payload.error ?? {};
    const parts = [`Meta API error${context.stepName ? ` at ${context.stepName}` : ""}: ${error.message || response.statusText}`];
    if (error.code !== undefined) {
      parts.push(`code=${error.code}`);
    }
    if (error.error_subcode !== undefined) {
      parts.push(`subcode=${error.error_subcode}`);
    }
    if (error.error_user_title) {
      parts.push(`user_title=${error.error_user_title}`);
    }
    if (error.error_user_msg) {
      parts.push(`user_msg=${error.error_user_msg}`);
    }
    throw new Error(parts.join(" "));
  }
  return payload;
}

function logSafeMetaRequest(url, payload, stepName = "meta_request") {
  console.log(JSON.stringify({
    step: stepName,
    endpointPath: metaEndpointPath(url),
    payload: sanitizeMetaPayload(payload)
  }, null, 2));
}

function metaEndpointPath(url) {
  try {
    const parsed = new URL(url);
    return parsed.pathname.replace(/^\/v[0-9.]+\//, "/");
  } catch {
    return "[invalid-url]";
  }
}

function sanitizeMetaPayload(payload) {
  const redactedKeys = new Set(["access_token", "token", "upload_session_id"]);
  const sanitized = {};
  for (const [key, value] of Object.entries(payload)) {
    sanitized[key] = redactedKeys.has(key) ? "[redacted]" : value;
  }
  return sanitized;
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

function which(command) {
  const result = spawnSync("sh", ["-lc", `command -v ${command}`], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function workerGet(workerUrl, apiKey, path) {
  const response = await fetch(`${workerUrl}${path}`, {
    headers: { "x-api-key": apiKey }
  });
  const payload = await readJsonResponse(response, "Worker API");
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
  const payload = await readJsonResponse(response, "Worker API");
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
    const payload = await readJsonResponse(response, "Worker API");
    throw new Error(payload.error || `Failed to log launch action: ${response.status}`);
  }
}

async function readJsonResponse(response, label) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    const preview = text.replace(/\s+/g, " ").slice(0, 160);
    throw new Error(`${label} returned non-JSON response. HTTP ${response.status}. Body preview: ${preview}`);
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
  const env = {};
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
        env[match[1]] = match[2];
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
        env[key] = value;
      }
    }
  }
  return { ...env, ...process.env };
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

function compactError(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 220) || "unknown error";
}
