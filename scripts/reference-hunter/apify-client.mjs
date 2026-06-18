const APIFY_API_BASE = "https://api.apify.com/v2";

export class ApifyClientError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "ApifyClientError";
    this.details = details;
  }
}

export async function runActor(actorId, input, options = {}) {
  const token = String(options.token || process.env.APIFY_TOKEN || "").trim();
  if (!token || /^PASTE_/i.test(token)) throw new ApifyClientError("APIFY_TOKEN is missing");
  if (!actorId) throw new ApifyClientError("actorId is required");

  const timeoutSecs = Number(options.timeoutSecs || 180);
  const encodedActorId = encodeURIComponent(actorId.replace("/", "~"));
  const runUrl = `${APIFY_API_BASE}/acts/${encodedActorId}/runs?token=${encodeURIComponent(token)}&waitForFinish=${timeoutSecs}`;
  const runResponse = await requestJson(runUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input || {}),
  });

  const run = runResponse?.data;
  if (!run?.id) throw new ApifyClientError("Apify actor did not return a run id", { actorId, runResponse });
  if (["FAILED", "ABORTED", "TIMED-OUT"].includes(run.status)) {
    throw new ApifyClientError(`Apify actor ${actorId} finished with status ${run.status}`, { actorId, runId: run.id });
  }

  const datasetId = run.defaultDatasetId;
  if (!datasetId) return [];

  const limit = Number(options.maxItems || input?.maxItems || 100);
  const itemsUrl = `${APIFY_API_BASE}/datasets/${encodeURIComponent(datasetId)}/items?token=${encodeURIComponent(token)}&clean=true&limit=${limit}`;
  const items = await requestJson(itemsUrl, { method: "GET" });
  if (!Array.isArray(items)) {
    throw new ApifyClientError("Apify dataset response is not an array", { actorId, datasetId });
  }
  return items;
}

async function requestJson(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    throw new ApifyClientError(`Apify network error: ${error.message}`, { cause: error.message });
  }

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (response.status === 429) {
    throw new ApifyClientError("Apify rate limit reached", { status: response.status, payload });
  }
  if (!response.ok) {
    const message = typeof payload?.error?.message === "string" ? payload.error.message : `Apify request failed with HTTP ${response.status}`;
    throw new ApifyClientError(message, { status: response.status, payload });
  }
  return payload;
}
