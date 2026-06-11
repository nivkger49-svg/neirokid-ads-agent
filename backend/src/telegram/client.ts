import type { Env } from "../types";

const telegramChunkSize = 3500;

interface TelegramResponse {
  ok: boolean;
  description?: string;
}

export async function sendTelegramReport(env: Env, text: string): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    throw new Error("Telegram is not configured: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required.");
  }

  const chunks = splitMessage(text, telegramChunkSize);

  for (const chunk of chunks) {
    const response = await fetch(
      `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text: chunk
        })
      }
    );
    const payload = (await response.json()) as TelegramResponse;

    if (!response.ok || !payload.ok) {
      throw new Error(`Telegram sendMessage failed: ${payload.description ?? response.statusText}`);
    }
  }
}

export function splitMessage(text: string, chunkSize = telegramChunkSize): string[] {
  if (text.length <= chunkSize) {
    return [text];
  }

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > chunkSize) {
    const splitAt = findSplitPoint(remaining, chunkSize);
    chunks.push(remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
  }

  if (remaining.length > 0) {
    chunks.push(remaining);
  }

  return chunks;
}

function findSplitPoint(text: string, limit: number): number {
  const newlineIndex = text.lastIndexOf("\n", limit);
  if (newlineIndex > 0) {
    return newlineIndex + 1;
  }

  const spaceIndex = text.lastIndexOf(" ", limit);
  return spaceIndex > 0 ? spaceIndex + 1 : limit;
}
