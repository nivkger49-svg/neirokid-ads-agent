#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const devVarsPath = join(rootDir, ".dev.vars");
const wranglerPath = join(rootDir, "wrangler.toml");

main().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exit(1);
});

async function main() {
  const env = loadEnv();
  const graphVersion = env.META_API_VERSION || "v21.0";
  const accountId = requireValue(env.AD_ACCOUNT_TEST, "AD_ACCOUNT_TEST");
  const token = requireValue(env.META_MANAGEMENT_ACCESS_TOKEN, "META_MANAGEMENT_ACCESS_TOKEN");
  const endpoint = `https://graph.facebook.com/${graphVersion}/${accountId}/campaigns`;

  const payloads = [
    {
      label: "C",
      payload: {
        name: "NeiroKid API Campaign Payload Test C",
        objective: "OUTCOME_SALES",
        status: "PAUSED",
        buying_type: "AUCTION",
        special_ad_categories: "[]"
      }
    }
  ];

  for (const attempt of payloads) {
    console.log(JSON.stringify({
      step: "test_campaign_create",
      payloadLabel: attempt.label,
      endpointPath: metaEndpointPath(endpoint),
      payload: sanitizeMetaPayload(attempt.payload)
    }, null, 2));

    const result = await metaPostForm(endpoint, token, attempt.payload);
    if (result.ok) {
      console.log(JSON.stringify({
        ok: true,
        payloadLabel: attempt.label,
        campaignId: result.payload.id,
        status: "PAUSED",
        stoppedAfterSuccess: true
      }, null, 2));
      return;
    }

    console.log(JSON.stringify({
      ok: false,
      payloadLabel: attempt.label,
      error: result.error
    }, null, 2));
  }

  process.exitCode = 1;
}

async function metaPostForm(url, token, values) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    body.set(key, Array.isArray(value) ? JSON.stringify(value) : String(value));
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Bearer ${token}`
    },
    body
  });
  const payload = await readJsonResponse(response, "Meta API");
  if (!response.ok || payload.error) {
    const error = payload.error ?? {};
    return {
      ok: false,
      error: {
        message: error.message || response.statusText,
        code: error.code,
        subcode: error.error_subcode,
        type: error.type,
        errorUserTitle: error.error_user_title,
        errorUserMsg: error.error_user_msg
      }
    };
  }
  return { ok: true, payload };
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

function metaEndpointPath(url) {
  try {
    const parsed = new URL(url);
    return parsed.pathname.replace(/^\/v[0-9.]+\//, "/");
  } catch {
    return "[invalid-url]";
  }
}

function sanitizeMetaPayload(payload) {
  const sanitized = {};
  for (const [key, value] of Object.entries(payload)) {
    sanitized[key] = value;
  }
  return sanitized;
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
