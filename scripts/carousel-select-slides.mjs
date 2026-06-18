#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

const rootDir = resolve(new URL("..", import.meta.url).pathname);
const creativesDir = join(rootDir, "creatives");
const defaultSourceDir = "/Users/mister/Desktop/instagram_carousels_paid_test_candidates";
const defaultReportDir = "/Users/mister/Desktop/instagram_carousel_brain_analysis";
const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"]);

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const sourceDir = resolve(String(args.source || defaultSourceDir));
  const reportDir = resolve(String(args.reportDir || defaultReportDir));
  const limit = readPositiveInteger(args.limit ?? 5, "limit");
  const maxSlides = readPositiveInteger(args.maxSlides ?? 10, "maxSlides");
  const prefix = String(args.prefix || "ig-carousel-top");

  if (maxSlides > 10) {
    throw new Error("maxSlides cannot be greater than 10 for Meta carousel v1.");
  }
  if (!existsSync(sourceDir)) {
    throw new Error(`Source directory not found: ${sourceDir}`);
  }

  mkdirSync(creativesDir, { recursive: true });
  mkdirSync(reportDir, { recursive: true });

  const candidates = readdirSync(sourceDir)
    .filter((name) => existsSync(join(sourceDir, name, "analysis.json")))
    .sort((a, b) => rankPrefix(a) - rankPrefix(b))
    .slice(0, limit)
    .map((name, index) => selectSlidesForCandidate({
      index: index + 1,
      sourceDir: join(sourceDir, name),
      folderName: name,
      maxSlides,
      prefix
    }));

  for (const candidate of candidates) {
    writePreparedCarousel(candidate);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    sourceDir,
    creativesDir,
    maxSlides,
    totalPrepared: candidates.length,
    candidates
  };
  writeFileSync(join(reportDir, "carousel-slide-selection.json"), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(reportDir, "carousel-slide-selection.md"), renderMarkdown(report));

  console.log(JSON.stringify({
    ok: true,
    prepared: candidates.length,
    creatives: candidates.map((candidate) => ({
      creativeName: candidate.creativeName,
      source: candidate.folderName,
      selectedSlides: candidate.selectedSlides.length,
      outputDir: candidate.outputDir
    })),
    reportJson: join(reportDir, "carousel-slide-selection.json"),
    reportMarkdown: join(reportDir, "carousel-slide-selection.md"),
    metaCalls: 0
  }, null, 2));
}

function selectSlidesForCandidate(input) {
  const analysisPath = join(input.sourceDir, "analysis.json");
  const analysis = JSON.parse(readFileSync(analysisPath, "utf8"));
  const slideFiles = readdirSync(input.sourceDir)
    .filter((file) => imageExtensions.has(extname(file).toLowerCase()))
    .sort();
  const slides = (analysis.slides || []).map((slide) => {
    const sourcePath = join(input.sourceDir, slide.file);
    return {
      index: Number(slide.index),
      file: slide.file,
      sourcePath,
      text: String(slide.text || ""),
      roles: classifySlide(slide, analysis),
      score: scoreSlide(slide, analysis)
    };
  }).filter((slide) => existsSync(slide.sourcePath));

  for (const file of slideFiles) {
    if (!slides.some((slide) => slide.file === file)) {
      slides.push({
        index: slides.length + 1,
        file,
        sourcePath: join(input.sourceDir, file),
        text: "",
        roles: ["visual_slide"],
        score: 20
      });
    }
  }

  const selected = chooseSlides(slides, input.maxSlides);
  const creativeName = `${input.prefix}-${String(input.index).padStart(2, "0")}-${safeSegment(analysis.id || input.folderName)}`;
  const outputDir = join(creativesDir, creativeName);
  return {
    creativeName,
    folderName: input.folderName,
    sourceDir: input.sourceDir,
    outputDir,
    analysis: {
      id: analysis.id,
      candidateScore: analysis.candidate_score,
      pain: analysis.pain,
      hook: analysis.hook,
      visualHook: analysis.visual_hook,
      visualConcept: analysis.visual_concept,
      offerAngle: analysis.offer_angle,
      cta: analysis.CTA
    },
    selectedSlides: selected.map((slide, position) => ({
      position: position + 1,
      originalIndex: slide.index,
      file: slide.file,
      outputFile: `${String(position + 1).padStart(2, "0")}${extname(slide.file).toLowerCase()}`,
      score: slide.score,
      roles: slide.roles,
      textPreview: compact(slide.text, 220)
    })),
    droppedSlides: slides
      .filter((slide) => !selected.some((selectedSlide) => selectedSlide.file === slide.file))
      .map((slide) => ({
        originalIndex: slide.index,
        file: slide.file,
        score: slide.score,
        roles: slide.roles,
        reason: "Dropped by Brain slide selection because carousel v1 is capped at 10 cards."
      }))
  };
}

function chooseSlides(slides, maxSlides) {
  const byIndex = [...slides].sort((a, b) => a.index - b.index);
  if (byIndex.length <= maxSlides) {
    return byIndex;
  }

  const mustKeep = new Set();
  const first = byIndex[0];
  const last = byIndex[byIndex.length - 1];
  if (first) mustKeep.add(first.file);
  if (last && (last.roles.includes("cta") || last.roles.includes("offer"))) {
    mustKeep.add(last.file);
  }

  for (const role of ["problem", "reframe", "mechanism", "solution", "proof", "offer", "cta"]) {
    const best = byIndex
      .filter((slide) => slide.roles.includes(role))
      .sort((a, b) => b.score - a.score)[0];
    if (best) mustKeep.add(best.file);
  }

  const ranked = [...byIndex].sort((a, b) => b.score - a.score);
  const selectedFiles = new Set(mustKeep);
  for (const slide of ranked) {
    if (selectedFiles.size >= maxSlides) break;
    selectedFiles.add(slide.file);
  }

  return byIndex.filter((slide) => selectedFiles.has(slide.file)).slice(0, maxSlides);
}

function classifySlide(slide, analysis) {
  const text = `${slide.text || ""} ${analysis.caption || ""}`.toLowerCase();
  const roles = [];
  if (Number(slide.index) === 1) roles.push("first_slide_hook");
  if (matches(text, ["бʼє", "б'є", "штовха", "крич", "істер", "плаче", "не слух", "відволік", "вибух", "боляче"])) {
    roles.push("problem");
  }
  if (matches(text, ["не тому", "не характер", "нервова система", "мозок", "насправді", "це не"])) {
    roles.push("reframe");
  }
  if (matches(text, ["нейронаука", "дослідж", "психолог", "нейробіолог", "префронтальна", "дзеркальні нейрони"])) {
    roles.push("proof");
  }
  if (matches(text, ["тіло", "рух", "енергі", "сенсор", "імпульс", "саморегуляц", "контроль"])) {
    roles.push("mechanism");
  }
  if (matches(text, ["що робити", "допомагає", "прибрати", "зупинити", "спокій", "меж", "послідовність"])) {
    roles.push("solution");
  }
  if (matches(text, ["neirokid", "нейровправ", "емоційні картки", "sos", "додаток", "план", "вправи"])) {
    roles.push("offer");
  }
  if (matches(text, ["опитування", "напишіть", "коментар", "пройдіть", "отримайте", "деталі"])) {
    roles.push("cta");
  }
  if (roles.length === 0) roles.push("explanation");
  return [...new Set(roles)];
}

function scoreSlide(slide, analysis) {
  const roles = classifySlide(slide, analysis);
  let score = 0;
  const roleScores = {
    first_slide_hook: 100,
    problem: 70,
    reframe: 64,
    proof: 54,
    mechanism: 50,
    solution: 68,
    offer: 78,
    cta: 82,
    explanation: 28,
    visual_slide: 20
  };
  for (const role of roles) score += roleScores[role] || 0;
  const length = compact(slide.text, 10000).length;
  if (length >= 35 && length <= 420) score += 12;
  if (length > 650) score -= 16;
  if (String(slide.text || "").includes("?")) score += 8;
  return score;
}

function writePreparedCarousel(candidate) {
  rmSync(candidate.outputDir, { recursive: true, force: true });
  mkdirSync(candidate.outputDir, { recursive: true });
  for (const selected of candidate.selectedSlides) {
    cpSync(join(candidate.sourceDir, selected.file), join(candidate.outputDir, selected.outputFile));
  }
  for (const file of ["metadata.json", "caption.txt", "analysis.json", "why_selected.txt"]) {
    const source = join(candidate.sourceDir, file);
    if (existsSync(source)) {
      cpSync(source, join(candidate.outputDir, file));
    }
  }
  writeFileSync(join(candidate.outputDir, "slide_selection.json"), `${JSON.stringify(candidate, null, 2)}\n`);
  writeFileSync(join(candidate.outputDir, "slide_selection.md"), renderCandidateMarkdown(candidate));
}

function renderMarkdown(report) {
  const rows = report.candidates.map((candidate, index) =>
    `| ${index + 1} | ${candidate.creativeName} | ${candidate.selectedSlides.length} | ${candidate.droppedSlides.length} | ${escapeCell(candidate.analysis.pain)} | ${escapeCell(candidate.analysis.hook)} | ${escapeCell(candidate.outputDir)} |`
  ).join("\n");
  return `# Carousel Slide Selection

Meta calls: **0**

Source: \`${report.sourceDir}\`

Prepared creatives dir: \`${report.creativesDir}\`

| # | Creative | Selected | Dropped | Pain | Hook | Output |
|---:|---|---:|---:|---|---|---|
${rows}
`;
}

function renderCandidateMarkdown(candidate) {
  const selectedRows = candidate.selectedSlides.map((slide) =>
    `| ${slide.position} | ${slide.originalIndex} | ${slide.outputFile} | ${slide.score} | ${slide.roles.join(", ")} | ${escapeCell(slide.textPreview)} |`
  ).join("\n");
  const droppedRows = candidate.droppedSlides.map((slide) =>
    `| ${slide.originalIndex} | ${slide.file} | ${slide.score} | ${slide.roles.join(", ")} |`
  ).join("\n") || "| - | - | - | - |";
  return `# ${candidate.creativeName}

Source: \`${candidate.sourceDir}\`

Pain: ${candidate.analysis.pain}

Hook: ${candidate.analysis.hook}

Visual concept: ${candidate.analysis.visualConcept}

## Selected Slides

| Position | Original | File | Score | Roles | Text |
|---:|---:|---|---:|---|---|
${selectedRows}

## Dropped Slides

| Original | File | Score | Roles |
|---:|---|---:|---|
${droppedRows}
`;
}

function parseArgs(args) {
  const result = {};
  for (let i = 0; i < args.length; i += 1) {
    const item = args[i];
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = args[i + 1];
    if (!next || next.startsWith("--")) {
      result[key] = true;
    } else {
      result[key] = next;
      i += 1;
    }
  }
  return result;
}

function readPositiveInteger(value, field) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${field} must be a positive integer.`);
  }
  return parsed;
}

function rankPrefix(name) {
  const match = String(name).match(/^(\d+)_/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function safeSegment(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "carousel";
}

function matches(text, terms) {
  return terms.some((term) => text.includes(term.toLowerCase()));
}

function compact(value, max) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function escapeCell(value) {
  return String(value ?? "").replaceAll("|", "\\|").replace(/\s+/g, " ").trim();
}
