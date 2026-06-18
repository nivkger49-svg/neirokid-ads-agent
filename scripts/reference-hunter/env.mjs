import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function loadLocalEnv() {
  for (const fileName of [".dev.vars", ".env"]) {
    const filePath = path.join(rootDir, fileName);
    if (existsSync(filePath)) loadEnvFile(filePath);
  }
}

export function requireEnv(name) {
  const value = String(process.env[name] || "").trim();
  if (!value || isPlaceholder(value)) {
    throw new Error(`Missing ${name}. Add it to .dev.vars or export it in the shell.`);
  }
  return value;
}

function loadEnvFile(filePath) {
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key] && !isPlaceholder(value)) process.env[key] = value;
  }
}

function isPlaceholder(value) {
  return /^PASTE_/i.test(value) || /_HERE$/i.test(value);
}
