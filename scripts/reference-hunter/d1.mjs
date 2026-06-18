import { spawnSync } from "node:child_process";
import { rootDir } from "./env.mjs";
import { referenceHunterConfig } from "../../config/reference-hunter.config.mjs";

export function parseRunOptions(argv) {
  const args = new Set(argv);
  const get = (name, fallback = "") => {
    const prefix = `${name}=`;
    const inline = argv.find((arg) => arg.startsWith(prefix));
    if (inline) return inline.slice(prefix.length);
    const index = argv.indexOf(name);
    if (index >= 0 && argv[index + 1]) return argv[index + 1];
    return fallback;
  };

  return {
    write: args.has("--write"),
    remote: args.has("--remote"),
    productionOk: args.has("--production-ok") || process.env.REFERENCES_PRODUCTION_OK === "true",
    database: get("--database", process.env.REFERENCES_D1_DATABASE || referenceHunterConfig.databaseName),
    limit: Number(get("--limit", process.env.REFERENCES_LIMIT || "0")) || 0,
    source: get("--source", ""),
    keyword: get("--keyword", ""),
    product: get("--product", ""),
    countries: get("--countries", get("--country", process.env.REFERENCES_COUNTRIES || "US"))
      .split(",")
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean),
    maxRequests: Math.min(Number(get("--max-requests", process.env.REFERENCES_MAX_REQUESTS || "20")) || 20, 20),
    maxAdsTotal: Math.min(Number(get("--max-total", process.env.REFERENCES_MAX_TOTAL || "50")) || 50, 50),
    maxAdsPerKeyword: Math.min(Number(get("--max-per-keyword", process.env.REFERENCES_MAX_PER_KEYWORD || "5")) || 5, 5),
    maxKeywords: Math.min(Number(get("--max-keywords", process.env.REFERENCES_MAX_KEYWORDS || "3")) || 3, 3),
  };
}

export function assertProductionFlag(options) {
  if (options.remote && !options.productionOk) {
    throw new Error("Refusing remote D1 access without --production-ok or REFERENCES_PRODUCTION_OK=true.");
  }
}

export function executeD1(sql, options = {}) {
  assertProductionFlag(options);
  const args = ["wrangler", "d1", "execute", options.database || referenceHunterConfig.databaseName, "--command", compactSql(sql)];
  if (options.remote) args.splice(4, 0, "--remote");
  const result = spawnSync("npx", args, {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`wrangler d1 execute failed: ${result.stderr || result.stdout}`);
  }
  return parseWranglerJson(result.stdout);
}

export function queryD1(sql, options = {}) {
  const payload = executeD1(sql, options);
  return payload?.[0]?.results || [];
}

export function escapeSql(value) {
  if (value === null || value === undefined) return "NULL";
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function jsonSql(value) {
  return escapeSql(JSON.stringify(value ?? null));
}

function compactSql(sql) {
  return sql.replace(/\s+/g, " ").trim();
}

function parseWranglerJson(output) {
  const start = output.indexOf("[");
  if (start === -1) return [];
  return JSON.parse(output.slice(start));
}
