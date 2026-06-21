#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { buildDrafts, loadEnv, loadWorkerUrl, safeErrorMessage, toRegistryPayload, workerPost } from "./creative-intake.mjs";
import { ensureCreativeHypothesisSync } from "./brain-hypothesis-sync.mjs";

const canonicalDestinationUrl = "https://mamabezkriku.com/public/vash-profil/";
const defaultBidCapsUsd = [4, 5];
const defaultBudgetUsd = 5;

main().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exit(1);
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mode = String(args.mode || "preview").toLowerCase();
  if (!["preview", "prepare", "draft"].includes(mode)) {
    throw new Error("mode must be one of: preview, prepare, draft.");
  }

  const env = loadEnv();
  const latest = args.latest ? readPositiveInteger(args.latest, "latest") : 2;
  const bidCapsUsd = args["bid-caps"] ? parseNumberList(args["bid-caps"], "bid-caps") : defaultBidCapsUsd;
  const dailyBudgetUsd = args["budget-usd"] ? readPositiveNumber(args["budget-usd"], "budget-usd") : defaultBudgetUsd;
  const campaignName = args["campaign-name"] || defaultCampaignName();

  const drafts = await buildDrafts({ latest, checkRegistry: true }, env);
  if (drafts.length === 0) {
    throw new Error("No video creatives found in creatives/.");
  }
  if (drafts.length !== latest) {
    throw new Error(`Expected ${latest} latest videos, found ${drafts.length}. Add videos to creatives/ first.`);
  }

  const plan = buildLaunchPlan({ drafts, campaignName, dailyBudgetUsd, bidCapsUsd });
  printFlowPreview({ mode, drafts, plan });

  if (mode === "preview") {
    console.log("");
    console.log("Stopped before Worker writes and Meta calls. Use --mode prepare to approve creatives and create launch preview.");
    console.log(JSON.stringify({ ok: true, mode, metaCalls: 0, workerWrites: 0 }, null, 2));
    return;
  }

  const workerUrl = loadWorkerUrl(env);
  const apiKey = readString(env.REPORT_API_KEY, "REPORT_API_KEY");

  const registered = [];
  const hypotheses = [];
  for (const draft of drafts) {
    if (draft.alreadyRegistered && !shouldRefreshRegistry(draft)) {
      registered.push({
        creativeId: draft.creativeId,
        status: "already_registered",
        source: sourceKind(draft)
      });
    } else {
      const response = await workerPost(workerUrl, apiKey, "/creative/register", toRegistryPayload(draft));
      registered.push({
        creativeId: draft.creativeId,
        status: draft.alreadyRegistered ? "updated_from_package" : response.creative?.status ?? draft.status,
        source: sourceKind(draft)
      });
    }
    const hypothesisSync = await ensureCreativeHypothesisSync({
      workerUrl,
      apiKey,
      creativeId: draft.creativeId
    });
    hypotheses.push({
      creativeId: draft.creativeId,
      hypothesisId: hypothesisSync.hypothesis.id,
      hypothesisNumber: hypothesisSync.hypothesis.hypothesisNumber,
      matchedExisting: hypothesisSync.matchedExisting,
      mappingId: hypothesisSync.mappingId
    });
  }

  const preview = await workerPost(workerUrl, apiKey, "/launches/preview", plan);
  printLaunchPreview(preview);
  printHypothesisPreview(hypotheses);

  if (mode === "prepare") {
    console.log("");
    console.log("Stopped before Meta calls. Creative registry and launch preview are ready.");
    console.log(JSON.stringify({
      ok: true,
      mode,
      registered,
      hypotheses,
      launchId: preview.launchId,
      metaCalls: 0
    }, null, 2));
    return;
  }

  if (env.FLOW_DRAFT_CREATE_APPROVED !== "true") {
    console.log("");
    console.log("Draft create stopped before Meta calls. Set FLOW_DRAFT_CREATE_APPROVED=true only after explicit approval.");
    console.log(JSON.stringify({
      ok: true,
      mode,
      registered,
      hypotheses,
      launchId: preview.launchId,
      draftReady: true,
      metaCalls: 0
    }, null, 2));
    return;
  }

  const result = spawnSync("npm", ["run", "launch:create-draft", "--", "--launch-id", preview.launchId], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    stdio: "inherit",
    env: {
      ...process.env,
      FLOW_DRAFT_CREATE_APPROVED: "true",
      CREATIVE_LAUNCH_ENABLED: "true",
      CREATIVE_LAUNCH_DRY_RUN: "false"
    }
  });
  if (result.status !== 0) {
    throw new Error(`launch:create-draft failed with exit code ${result.status}`);
  }
}

function buildLaunchPlan(input) {
  return {
    account: "test",
    campaignName: String(input.campaignName),
    destinationUrl: canonicalDestinationUrl,
    dailyBudgetUsd: input.dailyBudgetUsd,
    bidCapsUsd: input.bidCapsUsd,
    creatives: input.drafts.map((draft) => ({
      name: draft.creativeId,
      filename: draft.sourceFile
    })),
    primaryText: "NeiroKid",
    headline: "NeiroKid",
    cta: "LEARN_MORE",
    status: "PAUSED"
  };
}

function printFlowPreview(input) {
  const adsToCreate = input.plan.creatives.length * input.plan.bidCapsUsd.length;
  console.log("New creative test flow:");
  console.log(`- mode: ${input.mode}`);
  console.log(`- videos: ${input.plan.creatives.length}`);
  console.log(`- campaign: ${input.plan.campaignName}`);
  console.log(`- destinationUrl: ${input.plan.destinationUrl}`);
  console.log(`- budget USD: ${input.plan.dailyBudgetUsd}`);
  console.log(`- bid caps USD: ${input.plan.bidCapsUsd.join(", ")}`);
  console.log(`- status: PAUSED`);
  console.log(`- expected ads: ${adsToCreate}`);
  console.log("- copy variants: stored on preview, not multiplied into separate ads");
  console.log("");
  console.log("Creative cards:");
  for (const draft of input.drafts) {
    console.log(`- ${draft.creativeId}`);
    console.log(`  title: ${draft.title}`);
    console.log(`  hook: ${draft.hook ?? "unknown"}`);
    console.log(`  pain: ${draft.pain ?? "unknown"}`);
    console.log(`  angle: ${draft.angle ?? "unknown"}`);
    console.log(`  format: ${draft.format ?? "unknown"}`);
    console.log(`  language: ${draft.language ?? "unknown"}`);
    console.log(`  source: ${sourceKind(draft)}`);
    console.log(`  confidence: ${draft.confidenceScore} (${draft.confidenceLevel})`);
    console.log(`  registry: ${draft.alreadyRegistered ? "already registered" : "will register in prepare/draft mode"}`);
    if (draft.warnings.length > 0) {
      console.log(`  warnings: ${draft.warnings.join("; ")}`);
    }
  }
}

function printLaunchPreview(preview) {
  console.log("");
  console.log("Launch preview:");
  console.log(`- launchId: ${preview.launchId}`);
  console.log(`- campaigns: ${preview.campaignsToCreate}`);
  console.log(`- adsets: ${preview.adsetsToCreate}`);
  console.log(`- ads: ${preview.adsToCreate}`);
  console.log(`- safety: ${preview.safetyStatus ?? "unknown"}`);
  console.log("");
  console.log("Planned mapping after draft create:");
  for (const ad of preview.ads ?? []) {
    console.log(`- ${ad.creativeName} -> ${ad.name}`);
  }
}

function printHypothesisPreview(rows) {
  console.log("");
  console.log("Hypothesis matrix:");
  for (const row of rows) {
    console.log(`- ${row.creativeId} -> ${row.hypothesisNumber}${row.matchedExisting ? " (existing)" : " (new)"}`);
  }
}

function defaultCampaignName() {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const hour = String(now.getHours()).padStart(2, "0");
  const minute = String(now.getMinutes()).padStart(2, "0");
  return `NeiroKid Creative Test ${date} ${hour}${minute}`;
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

function parseNumberList(value, name) {
  return String(value)
    .split(",")
    .map((part, index) => readPositiveNumber(part.trim(), `${name}[${index}]`));
}

function readPositiveInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function readPositiveNumber(value, name) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive number.`);
  }
  return parsed;
}

function readString(value, name) {
  if (!value || typeof value !== "string") {
    throw new Error(`Missing required value: ${name}`);
  }
  return value.trim();
}

function sourceKind(draft) {
  if (draft.intakeType === "spec_provided") {
    return "internal_package";
  }
  return "external_inferred";
}

function shouldRefreshRegistry(draft) {
  return draft.intakeType === "spec_provided";
}
