#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, parse, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const creativesDir = join(rootDir, "creatives");
const tempDir = join(rootDir, ".tmp", "creative-intake");
const devVarsPath = join(rootDir, ".dev.vars");
const wranglerPath = join(rootDir, "wrangler.toml");
const opsPath = join(rootDir, "ops.json");
const videoExtensions = new Set([".mp4", ".mov", ".m4v", ".webm"]);
const lowConfidenceThreshold = 0.5;

if (resolve(process.argv[1] || "") === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(safeErrorMessage(error));
    process.exit(1);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0] || "preview";
  if (command !== "preview" && command !== "approve") {
    throw new Error("Usage: creative-intake.mjs preview [--latest 2] or creative-intake.mjs approve --creative-id NK-2026-001");
  }

  const env = loadEnv();
  const drafts = await buildDrafts({
    latest: args.latest ? readPositiveInteger(args.latest, "latest") : null,
    checkRegistry: command === "preview"
  }, env);

  if (command === "preview") {
    printPreview(drafts);
    return;
  }

  const creativeId = readString(args["creative-id"], "creative-id");
  const draft = drafts.find((candidate) => candidate.creativeId === creativeId);
  if (!draft) {
    throw new Error(`Creative not found in creatives/: ${creativeId}`);
  }
  const workerUrl = loadWorkerUrl(env);
  const apiKey = readString(env.REPORT_API_KEY, "REPORT_API_KEY");
  const response = await workerPost(workerUrl, apiKey, "/creative/register", toRegistryPayload(draft));
  console.log(JSON.stringify({
    ok: true,
    creativeId,
    status: response.creative?.status ?? draft.status,
    sourceFile: draft.sourceFile,
    confidenceScore: draft.confidenceScore,
    warnings: draft.warnings
  }, null, 2));
}

export async function buildDrafts(options, env) {
  if (!existsSync(creativesDir)) {
    throw new Error(`Missing creatives directory: ${creativesDir}`);
  }

  const videos = readdirSync(creativesDir)
    .filter((filename) => videoExtensions.has(extname(filename).toLowerCase()))
    .map((filename) => {
      const absolutePath = join(creativesDir, filename);
      const resolved = resolve(absolutePath);
      if (!resolved.startsWith(`${creativesDir}/`)) {
        throw new Error(`Creative file must stay inside creatives directory: ${filename}`);
      }
      const stat = statSync(absolutePath);
      return { filename, absolutePath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const selected = options.latest ? videos.slice(0, options.latest) : videos;
  const drafts = [];
  for (const video of selected) {
    const draft = buildDraft(video, env);
    if (options.checkRegistry) {
      draft.alreadyRegistered = await isAlreadyRegistered(env, draft.creativeId);
    }
    drafts.push(draft);
  }
  return drafts;
}

function buildDraft(video, env) {
  const stem = parse(video.filename).name;
  const spec = readCreativeSpec(video);
  if (spec) {
    return buildDraftFromSpec(video, spec);
  }
  const warnings = [];
  const transcriptResult = transcribeVideo(video, env);
  warnings.push(...transcriptResult.warnings);

  const transcript = transcriptResult.transcript;
  const creativeId = stem;
  const language = detectLanguage(transcript);
  const hook = inferHook(transcript);
  const pain = inferPain(transcript);
  const angle = inferAngle(transcript, pain);
  const format = inferFormat(transcript);
  const offer = "Нейровправи";
  const cta = "LEARN_MORE";
  const title = inferTitle(transcript, stem);
  const confidenceScore = calculateConfidence({
    transcript,
    hook,
    pain,
    angle,
    format,
    language,
    sttOk: transcriptResult.ok
  });

  if (confidenceScore < lowConfidenceThreshold) {
    warnings.push("Low confidence creative classification. Review before approve.");
  }

  return {
    creativeId,
    intakeType: "spec_missing",
    metadataSource: transcriptResult.ok ? "local_stt_inference" : "filename_fallback",
    title,
    hook,
    pain,
    angle,
    format,
    offer,
    cta,
    language,
    notes: [
      `Creative Intake v2 source: local video speech-to-text`,
      `Transcript chars: ${transcript.length}`,
      `Confidence score: ${confidenceScore.toFixed(2)}`,
      transcript ? `Transcript:\n${transcript}` : null
    ].filter(Boolean).join("\n"),
    sourceFile: video.filename,
    transcript,
    transcriptSource: transcriptResult.source,
    audioFile: transcriptResult.audioFile ? basename(transcriptResult.audioFile) : null,
    status: confidenceScore >= lowConfidenceThreshold ? "READY" : "IDEA",
    confidenceScore,
    needsReview: confidenceScore < lowConfidenceThreshold,
    confidenceLevel: confidenceLevel(confidenceScore),
    warnings,
    alreadyRegistered: false
  };
}

function buildDraftFromSpec(video, spec) {
  const creativeId = readRequiredSpecString(spec.creative_id, "creative_id");
  const sourceVideo = readRequiredSpecString(spec.source_video, "source_video");
  if (sourceVideo !== video.filename) {
    throw new Error(`Creative spec source_video mismatch for ${video.filename}: expected ${video.filename}, received ${sourceVideo}`);
  }
  const draft = {
    creativeId,
    intakeType: "spec_provided",
    metadataSource: "creative_json",
    title: readRequiredSpecString(spec.title, "title"),
    hook: readRequiredSpecString(spec.hook, "hook"),
    pain: readRequiredSpecString(spec.pain, "pain"),
    angle: readRequiredSpecString(spec.angle, "angle"),
    format: readRequiredSpecString(spec.format, "format"),
    offer: readRequiredSpecString(spec.offer, "offer"),
    cta: readRequiredSpecString(spec.cta, "cta"),
    language: readRequiredSpecString(spec.language, "language"),
    notes: buildSpecNotes(spec),
    sourceFile: video.filename,
    transcript: typeof spec.voiceover_text === "string" ? spec.voiceover_text : "",
    transcriptSource: "creative_json",
    audioFile: null,
    status: "READY",
    confidenceScore: 1,
    needsReview: false,
    confidenceLevel: "high",
    warnings: [],
    alreadyRegistered: false
  };
  return draft;
}

function transcribeVideo(video, env) {
  const ffmpeg = which("ffmpeg");
  if (!ffmpeg) {
    return {
      ok: false,
      transcript: "",
      source: "unavailable",
      audioFile: null,
      warnings: ["ffmpeg is required for Creative Intake v2 audio extraction."]
    };
  }

  mkdirSync(tempDir, { recursive: true });
  const audioFile = join(tempDir, `${parse(video.filename).name}.wav`);
  const audio = spawnSync(ffmpeg, [
    "-y",
    "-i", video.absolutePath,
    "-vn",
    "-acodec", "pcm_s16le",
    "-ar", "16000",
    "-ac", "1",
    audioFile
  ], { encoding: "utf8" });

  if (audio.status !== 0) {
    return {
      ok: false,
      transcript: "",
      source: "ffmpeg",
      audioFile,
      warnings: [`Audio extraction failed: ${compactError(audio.stderr)}`]
    };
  }

  const stt = runLocalSpeechToText(audioFile, env);
  return {
    ...stt,
    audioFile,
    warnings: stt.ok ? stt.warnings : [
      ...stt.warnings,
      "Local speech-to-text is not configured. Install whisper.cpp or whisper CLI before running Creative Intake v2."
    ]
  };
}

function runLocalSpeechToText(audioFile, env) {
  const whisper = which("whisper");
  if (whisper) {
    return runOpenAiWhisperCli(whisper, audioFile);
  }

  const whisperCli = which("whisper-cli") || which("main");
  if (whisperCli) {
    const modelPath = env.WHISPER_MODEL_PATH || findDefaultWhisperCppModel();
    if (!modelPath) {
      return {
        ok: false,
        transcript: "",
        source: "whisper.cpp",
        warnings: ["WHISPER_MODEL_PATH is required for whisper.cpp CLI."]
      };
    }
    return runWhisperCppCli(whisperCli, modelPath, audioFile);
  }

  return {
    ok: false,
    transcript: "",
    source: "unavailable",
    warnings: []
  };
}

function runOpenAiWhisperCli(binary, audioFile) {
  const outputDir = tempDir;
  const result = spawnSync(binary, [
    audioFile,
    "--task", "transcribe",
    "--output_format", "txt",
    "--output_dir", outputDir,
    "--fp16", "False"
  ], { encoding: "utf8" });

  if (result.status !== 0) {
    return {
      ok: false,
      transcript: "",
      source: "whisper",
      warnings: [`whisper CLI failed: ${compactError(result.stderr || result.stdout)}`]
    };
  }

  const transcriptPath = join(outputDir, `${parse(audioFile).name}.txt`);
  return readTranscriptFile(transcriptPath, "whisper");
}

function runWhisperCppCli(binary, modelPath, audioFile) {
  const outputBase = join(tempDir, parse(audioFile).name);
  const result = spawnSync(binary, [
    "-m", modelPath,
    "-f", audioFile,
    "-otxt",
    "-of", outputBase,
    "-l", "auto"
  ], { encoding: "utf8" });

  if (result.status !== 0) {
    return {
      ok: false,
      transcript: "",
      source: "whisper.cpp",
      warnings: [`whisper.cpp CLI failed: ${compactError(result.stderr || result.stdout)}`]
    };
  }

  return readTranscriptFile(`${outputBase}.txt`, "whisper.cpp");
}

function findDefaultWhisperCppModel() {
  const candidates = [
    join(rootDir, ".models", "ggml-base.bin"),
    join(rootDir, ".models", "ggml-small.bin"),
    "/opt/homebrew/share/whisper-cpp/for-tests-ggml-tiny.bin",
    "/usr/local/share/whisper-cpp/for-tests-ggml-tiny.bin",
    "/opt/homebrew/opt/whisper-cpp/share/whisper-cpp/for-tests-ggml-tiny.bin",
    "/usr/local/opt/whisper-cpp/share/whisper-cpp/for-tests-ggml-tiny.bin"
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function readTranscriptFile(filePath, source) {
  if (!existsSync(filePath)) {
    return {
      ok: false,
      transcript: "",
      source,
      warnings: [`Speech-to-text completed but transcript file was not found: ${basename(filePath)}`]
    };
  }
  const transcript = readFileSync(filePath, "utf8").trim();
  return {
    ok: Boolean(transcript),
    transcript,
    source,
    warnings: transcript ? [] : ["Speech-to-text returned an empty transcript."]
  };
}

function inferHook(transcript) {
  const lines = meaningfulLines(transcript);
  return lines[0] ?? null;
}

function inferTitle(transcript, fallback) {
  const hook = inferHook(transcript);
  if (!hook) {
    return fallback;
  }
  return hook.length > 54 ? `${hook.slice(0, 51).trim()}...` : hook;
}

function inferPain(transcript) {
  const normalized = transcript.toLowerCase();
  const matches = [
    [/сад(ок|ку|ика)|після садка/, "перевантаження після садка"],
    [/перевантаж|нервов|імпульс|спокійніш|заспок/, "перевантаження нервової системи"],
    [/крик|крич|зрив|істерик|истерик/, "емоційні зриви / крик"],
    [/не слух|неслух|непослух|не слуш/, "непослух"],
    [/сором|стыд|дивляться|смотрят/, "сором мами через поведінку дитини"],
    [/втом|устал|устала|устали/, "втома батьків"],
    [/сон|засина|спать/, "проблеми зі сном"],
    [/уваг|вниман/, "нестача уваги / концентрації"]
  ];
  return matches.find(([pattern]) => pattern.test(normalized))?.[1] ?? null;
}

function inferAngle(transcript, pain) {
  const normalized = transcript.toLowerCase();
  if (/нервов|сенсор|перевантаж/.test(normalized) || pain?.includes("перевантаження")) {
    return "поведінка як сигнал нервової системи";
  }
  if (/мам|мама|батьк|родител/.test(normalized)) {
    return "підтримка мами через поведінкову проблему";
  }
  return pain ? `${pain} як вирішувана щоденна проблема` : null;
}

function inferFormat(transcript) {
  const normalized = transcript.toLowerCase();
  if (/я |мені|моя|мой|мне/.test(normalized)) {
    return "UGC / personal story";
  }
  if (/\?/.test(transcript)) {
    return "problem-solution";
  }
  return transcript ? "voiceover / problem-solution" : null;
}

function detectLanguage(transcript) {
  if (!transcript) {
    return null;
  }
  const ukrainianScore = countMatches(transcript, /[іїєґІЇЄҐ]/g);
  const russianScore = countMatches(transcript, /[ыэъЫЭЪ]/g);
  return russianScore > ukrainianScore ? "RU" : "UA";
}

function calculateConfidence(input) {
  let score = 0;
  if (input.sttOk) score += 0.2;
  if (input.transcript.length >= 40) score += 0.2;
  if (input.hook) score += 0.15;
  if (input.pain) score += 0.15;
  if (input.angle) score += 0.1;
  if (input.format) score += 0.1;
  if (input.language) score += 0.1;
  return Number(score.toFixed(2));
}

function confidenceLevel(score) {
  if (score >= 0.8) {
    return "high";
  }
  if (score >= 0.5) {
    return "medium";
  }
  return "low";
}

function meaningfulLines(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/^#/.test(line));
}

function countMatches(value, pattern) {
  return value.match(pattern)?.length ?? 0;
}

async function isAlreadyRegistered(env, creativeId) {
  try {
    const workerUrl = loadWorkerUrl(env);
    const apiKey = readString(env.REPORT_API_KEY, "REPORT_API_KEY");
    const response = await fetch(`${workerUrl}/creative/${encodeURIComponent(creativeId)}`, {
      headers: { "x-api-key": apiKey }
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function toRegistryPayload(draft) {
  return {
    creativeId: draft.creativeId,
    intakeType: draft.intakeType,
    metadataSource: draft.metadataSource,
    confidenceScore: draft.confidenceScore,
    needsReview: draft.needsReview,
    title: draft.title,
    hook: draft.hook,
    pain: draft.pain,
    angle: draft.angle,
    format: draft.format,
    offer: draft.offer,
    cta: draft.cta,
    language: draft.language,
    notes: draft.notes,
    status: draft.status,
    sourceFile: draft.sourceFile,
    textPain: draft.pain,
    textHook: draft.hook,
    visualConcept: draft.intakeType === "spec_provided"
      ? `${draft.format ?? "video"} / internal package`
      : `${draft.format ?? "video"} / external inferred`,
    finalPain: draft.pain,
    finalHook: draft.hook
  };
}

function printPreview(drafts) {
  if (drafts.length === 0) {
    console.log("No video creatives found in creatives/.");
    return;
  }
  console.log(JSON.stringify({
    ok: true,
    count: drafts.length,
    input: drafts.every((draft) => draft.intakeType === "spec_provided") ? "spec_only" : "mixed",
    drafts
  }, null, 2));
}

function readCreativeSpec(video) {
  const specPath = join(creativesDir, `${parse(video.filename).name}.creative.json`);
  if (!existsSync(specPath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(specPath, "utf8"));
  } catch (error) {
    throw new Error(`Invalid creative spec JSON for ${video.filename}: ${compactError(error instanceof Error ? error.message : String(error))}`);
  }
}

function readRequiredSpecString(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Creative spec field ${field} is required.`);
  }
  return value.trim();
}

function buildSpecNotes(spec) {
  return [
    "Creative Intake source: structured creative.json",
    typeof spec.voiceover_text === "string" && spec.voiceover_text.trim() ? `Voiceover:\n${spec.voiceover_text.trim()}` : null
  ].filter(Boolean).join("\n");
}

function parseArgs(args) {
  const parsed = { _: [] };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith("--")) {
      parsed[arg.slice(2)] = args[index + 1];
      index += 1;
    } else {
      parsed._.push(arg);
    }
  }
  return parsed;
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
        env[trimmed.slice(0, index)] = trimmed.slice(index + 1);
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
  return readString(parsed.workerUrl, "ops.json workerUrl").replace(/\/+$/, "");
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

function which(command) {
  const result = spawnSync("sh", ["-lc", `command -v ${command}`], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

function readString(value, name) {
  if (!value || typeof value !== "string") {
    throw new Error(`Missing required value: ${name}`);
  }
  return value.trim();
}

function readPositiveInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

function compactError(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 220) || "unknown error";
}

export function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/EA[A-Za-z0-9_-]+/g, "[redacted]");
}
