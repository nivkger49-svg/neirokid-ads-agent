#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extname, join, parse, resolve } from "node:path";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const creativesDir = join(rootDir, "creatives");
const devVarsPath = join(rootDir, ".dev.vars");
const wranglerPath = join(rootDir, "wrangler.toml");
const opsPath = join(rootDir, "ops.json");
const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"]);

if (resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(safeErrorMessage(error));
    process.exit(1);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const configPath = args.config || "launch.yaml";
  const env = loadEnv();
  const workerUrl = loadWorkerUrl(env);
  const apiKey = requireValue(env.REPORT_API_KEY, "REPORT_API_KEY");
  const plan = buildPlanFromYaml(configPath);

  validateLaunchAccount(env, plan.account);
  validateCreativeFiles(plan.creatives);

  const preview = await workerPost(workerUrl, apiKey, "/launches/preview", plan);
  printPreview(preview);
  console.log("");
  console.log(JSON.stringify({ launchId: preview.launchId }, null, 2));
}

export function buildPlanFromYaml(configPath) {
  const config = parseSimpleYaml(resolve(rootDir, configPath));
  const videos = readOptionalArray(config.videos);
  const carousels = readOptionalArray(config.carousels);
  if (videos.length === 0 && carousels.length === 0) {
    throw new Error("launch config must include videos or carousels.");
  }
  if (config.status && String(config.status).toUpperCase() !== "PAUSED") {
    throw new Error("status must be PAUSED. ACTIVE launches are forbidden.");
  }
  const creatives = [
    ...videos.map((filename) => {
      const value = readString(filename, "videos[]");
      return {
        name: parse(value).name,
        filename: value,
        type: isImageFile(value) ? "image" : "video"
      };
    }),
    ...carousels.map((filename) => {
      const value = readString(filename, "carousels[]");
      return {
        name: parse(value).name,
        filename: value,
        type: "carousel"
      };
    })
  ];
  return {
    account: readString(config.account || "test", "account"),
    launchMode: readLaunchMode(config.launchMode),
    campaignName: readString(config.campaignName, "campaignName"),
    destinationUrl: readString(config.websiteUrl, "websiteUrl"),
    dailyBudgetUsd: readNumber(config.budgetUsd, "budgetUsd"),
    bidCapsUsd: readBidCaps(config),
    creatives,
    primaryText: readString(config.primaryText, "primaryText"),
    headline: readString(config.headline, "headline"),
    cta: readString(config.cta || "LEARN_MORE", "cta"),
    status: "PAUSED"
  };
}

export function validateCreativeFiles(creatives) {
  for (const creative of creatives) {
    const resolved = resolve(creativesDir, creative.filename);
    if (!resolved.startsWith(`${creativesDir}/`)) {
      throw new Error(`Creative file must stay inside creatives directory: ${creative.filename}`);
    }
    if (!existsSync(resolved)) {
      throw new Error(`Creative file not found: ${creative.filename}`);
    }
    if (creative.type === "carousel") {
      if (!statSync(resolved).isDirectory()) {
        throw new Error(`Carousel creative must be a directory inside creatives/: ${creative.filename}`);
      }
      const slides = listCarouselSlides(resolved);
      if (slides.length < 2) {
        throw new Error(`Carousel creative must contain at least 2 image slides: ${creative.filename}`);
      }
      if (slides.length > 10) {
        throw new Error(`Carousel creative cannot contain more than 10 slides: ${creative.filename}`);
      }
      continue;
    }
    if (statSync(resolved).isDirectory()) {
      throw new Error(`Non-carousel creative must be a file: ${creative.filename}`);
    }
  }
}

export function validateLaunchAccount(env, account) {
  const normalized = readString(account || "test", "account").toLowerCase();
  if (normalized === "main") {
    throw new Error("account=main is reports only. Use a launch account such as test or scale1.");
  }
  const envKey = `AD_ACCOUNT_${normalized.toUpperCase()}`;
  if (!env[envKey] && !(normalized === "test" && env.META_LAUNCH_AD_ACCOUNT_ID)) {
    throw new Error(`Unknown launch account: ${normalized}. Missing ${envKey}.`);
  }
}

export function loadEnv() {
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

export function loadWorkerUrl(env) {
  if (env.WORKER_URL) {
    return env.WORKER_URL.replace(/\/+$/, "");
  }
  if (!existsSync(opsPath)) {
    throw new Error("Missing ops.json with workerUrl.");
  }
  const parsed = JSON.parse(readFileSync(opsPath, "utf8"));
  return requireValue(parsed.workerUrl, "ops.json workerUrl").replace(/\/+$/, "");
}

export async function workerPost(workerUrl, apiKey, path, body) {
  const response = await fetch(`${workerUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify(body)
  });
  const payload = await readJsonResponse(response, "Worker API");
  if (!response.ok) {
    throw new Error(payload.error || `Worker API failed: ${response.status}`);
  }
  return payload;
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

export function parseArgs(args) {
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

export function requireValue(value, name) {
  if (!value || typeof value !== "string") {
    throw new Error(`Missing required value: ${name}`);
  }
  return value;
}

export function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/EA[A-Za-z0-9_-]+/g, "[redacted]");
}

function parseSimpleYaml(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`Launch config not found: ${filePath}`);
  }
  if (extname(filePath) !== ".yaml" && extname(filePath) !== ".yml") {
    throw new Error("Launch config must be a .yaml or .yml file.");
  }

  const result = {};
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  let currentListKey = null;
  let currentBlockKey = null;
  let blockLines = [];

  const flushBlock = () => {
    if (currentBlockKey) {
      result[currentBlockKey] = blockLines.join("\n").trim();
      currentBlockKey = null;
      blockLines = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, "  ");
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    if (currentBlockKey && (/^\s+/.test(line) || !trimmed.includes(":"))) {
      blockLines.push(line.replace(/^\s{0,2}/, ""));
      continue;
    }

    flushBlock();

    const listMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (listMatch && currentListKey) {
      result[currentListKey].push(coerceValue(listMatch[1]));
      continue;
    }

    const keyMatch = trimmed.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!keyMatch) {
      throw new Error(`Unsupported launch.yaml line: ${rawLine}`);
    }

    const [, key, value] = keyMatch;
    currentListKey = null;

    if (value === "|") {
      currentBlockKey = key;
      blockLines = [];
      continue;
    }

    if (!value) {
      result[key] = [];
      currentListKey = key;
      continue;
    }

    result[key] = coerceValue(value);
  }

  flushBlock();
  return result;
}

function coerceValue(value) {
  const cleaned = value.trim().replace(/^["']|["']$/g, "");
  const numeric = Number(cleaned);
  return cleaned !== "" && Number.isFinite(numeric) ? numeric : cleaned;
}

function readString(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function readNumber(value, field) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${field} must be a positive number.`);
  }
  return value;
}

function requireArray(value, field) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${field} must be a non-empty list.`);
  }
  return value;
}

function readOptionalArray(value) {
  if (value === undefined || value === null) {
    return [];
  }
  return requireArray(value, "videos/carousels");
}

function readLaunchMode(value) {
  if (value === undefined || value === null || value === "") {
    return "bid_cap";
  }
  const normalized = readString(value, "launchMode");
  if (normalized !== "bid_cap" && normalized !== "max_value") {
    throw new Error("launchMode must be bid_cap or max_value.");
  }
  return normalized;
}

function readBidCaps(config) {
  const launchMode = readLaunchMode(config.launchMode);
  if (launchMode === "max_value") {
    return [];
  }
  return requireArray(config.bidCapsUsd, "bidCapsUsd").map((value, index) =>
    readNumber(value, `bidCapsUsd[${index}]`)
  );
}

function listCarouselSlides(dir) {
  return readdirSync(dir)
    .filter((file) => imageExtensions.has(extname(file).toLowerCase()))
    .sort();
}

function isImageFile(filePath) {
  return imageExtensions.has(extname(filePath).toLowerCase());
}

function printPreview(preview) {
  console.log(`Campaign: ${preview.campaignName}`);
  console.log(`Account: ${preview.account}`);
  console.log(`Budget: $${preview.dailyBudgetUsd}`);
  console.log(`Launch mode: ${preview.launchMode}`);
  console.log(`Bid caps: ${preview.bidCapsUsd.length > 0 ? preview.bidCapsUsd.join(", ") : "-"}`);
  console.log(`Creatives: ${preview.adsToCreate / preview.adsetsToCreate}`);
  console.log("");
  console.log("Will create:");
  console.log(`${preview.campaignsToCreate} campaign`);
  console.log(`${preview.adsetsToCreate} adsets`);
  console.log(`${preview.adsToCreate} ads`);
  console.log("");
  console.log("Status: PAUSED");
  console.log("");
  console.log("Warnings:");
  for (const warning of preview.warnings) {
    console.log(`- ${warning}`);
  }
}
