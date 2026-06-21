import { workerPost } from "./creative-intake.mjs";

export async function ensureCreativeHypothesisSync(input) {
  const creativeResponse = await workerGet(
    input.workerUrl,
    input.apiKey,
    `/creative/${encodeURIComponent(input.creativeId)}`
  );
  const creative = creativeResponse.creative;
  if (!creative) {
    throw new Error(`Creative not found for hypothesis sync: ${input.creativeId}`);
  }

  const hypothesesResponse = await workerGet(input.workerUrl, input.apiKey, "/hypotheses?limit=200");
  const hypotheses = Array.isArray(hypothesesResponse.rows) ? hypothesesResponse.rows : [];
  const matched = findHypothesisMatch(hypotheses, creative);
  const hypothesis = matched ?? (await workerPost(input.workerUrl, input.apiKey, "/hypotheses/register", {
    pain: creative.finalPain ?? creative.pain,
    angle: creative.angle,
    hook: creative.finalHook ?? creative.hook,
    proof: inferProof(creative),
    format: creative.format,
    visual: inferVisual(creative),
    offer: creative.offer,
    cta: creative.cta,
    testGoal: "HOOK",
    status: "TESTING",
    notes: `Auto-created from flow for creative ${creative.creativeId}.`
  }).then((response) => response.hypothesis));

  const linked = await workerPost(
    input.workerUrl,
    input.apiKey,
    `/hypotheses/${encodeURIComponent(hypothesis.id)}/link-creative`,
    { creativeId: creative.creativeId }
  );

  return {
    creative,
    hypothesis,
    matchedExisting: Boolean(matched),
    mappingId: linked.mapping?.id ?? null
  };
}

export function inferProof(creative) {
  const text = `${creative.notes ?? ""}\n${creative.title ?? ""}\n${creative.hook ?? ""}`.toLowerCase();
  if (/нейропсих|мозок|нервов|сенсор/.test(text)) {
    return "пояснення через нервову систему";
  }
  if (/тижд|місяц|день|10 хв|7 хв|5–7 хв|5-7 хв/.test(text)) {
    return "історія до/після з часовим маркером";
  }
  if (/мама|доньк|син|дитин/.test(text)) {
    return "особиста історія мами";
  }
  return "creative concept proof not structured yet";
}

export function inferVisual(creative) {
  if (creative.visualConcept) {
    return creative.visualConcept;
  }
  if (creative.metadataSource === "creative_json") {
    return `${creative.format ?? "video"} / internal package`;
  }
  if (creative.metadataSource === "local_stt_inference") {
    return `${creative.format ?? "video"} / external inferred`;
  }
  return creative.format ?? "creative visual not structured yet";
}

export function findHypothesisMatch(hypotheses, creative) {
  const key = hypothesisKey({
    pain: creative.finalPain ?? creative.pain,
    angle: creative.angle,
    hook: creative.finalHook ?? creative.hook
  });
  return hypotheses.find((hypothesis) => hypothesisKey(hypothesis) === key) ?? null;
}

function hypothesisKey(value) {
  return [value.pain, value.angle, value.hook]
    .map((part) => String(part ?? "").trim().toLowerCase())
    .join("|");
}

async function workerGet(workerUrl, apiKey, path) {
  const response = await fetch(`${workerUrl}${path}`, {
    headers: { "x-api-key": apiKey }
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    const preview = text.replace(/\s+/g, " ").slice(0, 160);
    throw new Error(`Worker API returned non-JSON response. HTTP ${response.status}. Body preview: ${preview}`);
  }
  if (!response.ok) {
    throw new Error(payload.error || `Worker API failed: ${response.status}`);
  }
  return payload;
}
