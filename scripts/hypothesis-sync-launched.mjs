#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, parse, resolve } from "node:path";
import { buildDrafts, loadEnv, loadWorkerUrl, safeErrorMessage, toRegistryPayload, workerPost } from "./creative-intake.mjs";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const creativesDir = join(rootDir, "creatives");
const mediaExtensions = new Set([".mp4", ".mov", ".m4v", ".webm", ".jpg", ".jpeg", ".png", ".webp"]);
const videoExtensions = new Set([".mp4", ".mov", ".m4v", ".webm"]);

const staticCreativeCards = new Map([
  ["696815037_122122304289236206_1773750083171982586_n", {
    title: "Втомлена від криків",
    hook: "Втомлена від криків?",
    pain: "емоційне виснаження мами / істерики щодня",
    angle: "мама не погана, нервова система на межі",
    format: "static poster / empathy",
    offer: "Нейровправи",
    cta: "LEARN_MORE",
    language: "UA",
    visual: "статичний постер з емоційним меседжем",
    proof: "емпатичний інсайт мами"
  }],
  ["image", {
    title: "Він постійно впирається в вас ногами",
    hook: "Він постійно впирається в вас ногами?",
    pain: "сенсорна потреба / додаткова стимуляція",
    angle: "поведінка як спосіб заспокоїтись і відчути контроль",
    format: "static poster / problem checklist",
    offer: "Нейровправи",
    cta: "LEARN_MORE",
    language: "UA",
    visual: "статичний постер з симптомами сенсорної потреби",
    proof: "пояснення причини поведінки"
  }],
  ["ЗАВАНТАЖИТИ (1)", {
    title: "Монстр, якого створює крик",
    hook: "Монстр, якого створює крик",
    pain: "крик у сімʼї / страх дитини",
    angle: "крик формує внутрішню напругу, а не дисципліну",
    format: "static illustration / emotional metaphor",
    offer: "Нейровправи",
    cta: "LEARN_MORE",
    language: "UA",
    visual: "ілюстрація емоційної метафори",
    proof: "метафора наслідку крику"
  }],
  ["ЗАВАНТАЖИТИ", {
    title: "Говоріть із дитиною так, ніби вона вчиться розуміти себе",
    hook: "Говоріть із дитиною так, ніби вона вчиться розуміти себе",
    pain: "емоційна саморегуляція / потреба в опорі",
    angle: "розуміння емоцій як внутрішня опора дитини",
    format: "static quote / supportive advice",
    offer: "Нейровправи",
    cta: "LEARN_MORE",
    language: "UA",
    visual: "статична цитата / supportive advice",
    proof: "підтримувальна порада"
  }]
]);

main().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exit(1);
});

async function main() {
  const env = loadEnv();
  const workerUrl = loadWorkerUrl(env);
  const apiKey = readRequired(env.REPORT_API_KEY, "REPORT_API_KEY");
  const files = listMediaFiles();
  const existingHypotheses = await workerGet(workerUrl, apiKey, "/hypotheses?limit=200")
    .then((response) => response.rows ?? [])
    .catch(() => []);
  const videoDrafts = await buildVideoDrafts(files, env, workerUrl, apiKey);
  const cards = [
    ...videoDrafts,
    ...files
      .filter((file) => !videoExtensions.has(extname(file).toLowerCase()))
      .map(staticFileToCard)
      .filter(Boolean)
  ];

  const synced = [];
  const hypotheses = [...existingHypotheses];
  for (const card of cards) {
    const creative = await ensureCreative(workerUrl, apiKey, card);
    const match = findHypothesisMatch(hypotheses, creative);
    const hypothesis = match ?? await createHypothesis(workerUrl, apiKey, creative);
    if (!match) {
      hypotheses.unshift(hypothesis);
    }
    const mapping = await workerPost(workerUrl, apiKey, `/hypotheses/${encodeURIComponent(hypothesis.id)}/link-creative`, {
      creativeId: creative.creativeId
    });
    synced.push({
      creativeId: creative.creativeId,
      sourceFile: creative.sourceFile,
      hypothesisId: hypothesis.id,
      hypothesisNumber: hypothesis.hypothesisNumber,
      mappingId: mapping.mapping?.id ?? null
    });
  }

  console.log(JSON.stringify({
    ok: true,
    scannedFiles: files.length,
    syncedCreatives: synced.length,
    metaCalls: 0,
    rows: synced
  }, null, 2));
}

function listMediaFiles() {
  if (!existsSync(creativesDir)) {
    throw new Error(`Missing creatives directory: ${creativesDir}`);
  }
  return readdirSync(creativesDir)
    .filter((filename) => mediaExtensions.has(extname(filename).toLowerCase()))
    .filter((filename) => !filename.startsWith("."));
}

async function buildVideoDrafts(files, env, workerUrl, apiKey) {
  const videoFiles = files.filter((file) => videoExtensions.has(extname(file).toLowerCase()));
  const existing = [];
  const missing = [];
  for (const filename of videoFiles) {
    const creativeId = parse(filename).name;
    const creative = await workerGet(workerUrl, apiKey, `/creative/${encodeURIComponent(creativeId)}`)
      .then((response) => response.creative)
      .catch(() => null);
    if (creative) {
      existing.push({
        creativeId: creative.creativeId,
        title: creative.title,
        hook: creative.hook,
        pain: creative.pain,
        angle: creative.angle,
        format: creative.format,
        offer: creative.offer,
        cta: creative.cta,
        language: creative.language,
        notes: creative.notes,
        status: creative.status,
        sourceFile: creative.sourceFile ?? filename,
        visual: "local video creative",
        proof: inferProof(creative)
      });
    } else {
      missing.push(filename);
    }
  }

  if (missing.length === 0) {
    return existing;
  }

  const drafts = await buildDrafts({ latest: null, checkRegistry: false }, env);
  const missingSet = new Set(missing);
  return [
    ...existing,
    ...drafts
      .filter((draft) => missingSet.has(draft.sourceFile))
      .map((draft) => ({
        ...toRegistryPayload(draft),
        visual: "local video creative",
        proof: inferProof(draft)
      }))
  ];
}

function staticFileToCard(filename) {
  const creativeId = parse(filename).name;
  const card = staticCreativeCards.get(creativeId);
  if (!card) {
    return null;
  }
  return {
    creativeId,
    ...card,
    status: "READY",
    sourceFile: filename,
    notes: "Hypothesis Matrix sync from local launched static creative."
  };
}

async function ensureCreative(workerUrl, apiKey, card) {
  const existing = await workerGet(workerUrl, apiKey, `/creative/${encodeURIComponent(card.creativeId)}`)
    .then((response) => response.creative)
    .catch(() => null);
  if (existing) {
    return {
      ...card,
      ...existing,
      visual: card.visual,
      proof: card.proof
    };
  }
  const response = await workerPost(workerUrl, apiKey, "/creative/register", card);
  return {
    ...card,
    ...response.creative
  };
}

async function createHypothesis(workerUrl, apiKey, creative) {
  const response = await workerPost(workerUrl, apiKey, "/hypotheses/register", {
    pain: creative.pain,
    angle: creative.angle,
    hook: creative.hook,
    proof: creative.proof,
    format: creative.format,
    visual: creative.visual,
    offer: creative.offer,
    cta: creative.cta,
    testGoal: "HOOK",
    status: "TESTING",
    notes: `Created by brain:sync-launched for creative ${creative.creativeId}.`
  });
  return response.hypothesis;
}

function findHypothesisMatch(hypotheses, creative) {
  const key = hypothesisKey(creative);
  return hypotheses.find((hypothesis) => hypothesisKey(hypothesis) === key) ?? null;
}

function hypothesisKey(value) {
  return [value.pain, value.angle, value.hook]
    .map((part) => String(part ?? "").trim().toLowerCase())
    .join("|");
}

function inferProof(creative) {
  const text = `${creative.notes ?? ""}\n${creative.title ?? ""}\n${creative.hook ?? ""}`.toLowerCase();
  if (/нейропсих|мозок|нервов|сенсор/.test(text)) {
    return "пояснення через нервову систему";
  }
  if (/тижд|місяц|день|10 хв|7 хв/.test(text)) {
    return "історія до/після з часовим маркером";
  }
  return "creative concept proof not structured yet";
}

async function workerGet(workerUrl, apiKey, path) {
  const response = await fetch(`${workerUrl}${path}`, {
    headers: { "x-api-key": apiKey }
  });
  return readJsonResponse(response, "Worker API");
}

async function readJsonResponse(response, label) {
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    const preview = text.replace(/\s+/g, " ").slice(0, 160);
    throw new Error(`${label} returned non-JSON response. HTTP ${response.status}. Body preview: ${preview}`);
  }
  if (!response.ok) {
    throw new Error(payload.error || `${label} failed: ${response.status}`);
  }
  return payload;
}

function readRequired(value, name) {
  if (!value || typeof value !== "string" || !value.trim()) {
    throw new Error(`Missing required value: ${name}`);
  }
  return value.trim();
}
