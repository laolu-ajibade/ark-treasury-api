import { GoogleGenAI } from "@google/genai";
import { GEMINI_CONFIG } from "../config/constants/index.js";
import { env } from "../config/env.js";
import { TechnicalError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import type { GeminiGenerateResult } from "../types/index.js";

let activeKeyIndex = 0;

function cleanKeyValue(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/^['"]+|['"]+$/g, "")
    .trim();
}

export function getGeminiKeys(): string[] {
  const candidates: string[] = [];

  if (env.GEMINI_KEY) {
    for (const part of env.GEMINI_KEY.split(",")) {
      candidates.push(cleanKeyValue(part));
    }
  }

  if (env.GEMINI_KEYS) {
    for (const part of env.GEMINI_KEYS.split(",")) {
      candidates.push(cleanKeyValue(part));
    }
  }

  const numberedKeys: Array<string | undefined> = [
    env.GEMINI_KEY_1,
    env.GEMINI_KEY_2,
    env.GEMINI_KEY_3,
  ];

  for (const raw of numberedKeys) {
    candidates.push(cleanKeyValue(raw));
  }

  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const key of candidates) {
    const normalizedLower = key.toLowerCase();
    if (!key || GEMINI_CONFIG.PLACEHOLDER_VALUES.has(normalizedLower) || seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(key);
  }

  return deduped;
}

export function getOrderedGeminiKeys(): Array<{ key: string; originalIndex: number }> {
  const keys = getGeminiKeys();
  if (keys.length === 0) return [];

  const start = activeKeyIndex % keys.length;
  const ordered: Array<{ key: string; originalIndex: number }> = [];

  for (let offset = 0; offset < keys.length; offset++) {
    const idx = (start + offset) % keys.length;
    ordered.push({ key: keys[idx], originalIndex: idx });
  }

  return ordered;
}

export function resetActiveGeminiKeyIndex(): void {
  activeKeyIndex = 0;
}

export async function generateWithGeminiFallback(
  systemInstruction: string,
  userPrompt: string,
): Promise<GeminiGenerateResult> {
  return callGeminiWithRotation(systemInstruction, userPrompt);
}

export async function generateWithGeminiImageFallback(
  systemInstruction: string,
  userPrompt: string,
  imageBase64: string,
  mimeType: string,
): Promise<GeminiGenerateResult> {
  return callGeminiWithRotation(systemInstruction, [
    { text: userPrompt },
    { inlineData: { data: imageBase64, mimeType } },
  ]);
}

async function callGeminiWithRotation(
  systemInstruction: string,
  contents: string | Array<{ text: string } | { inlineData: { data: string; mimeType: string } }>,
): Promise<GeminiGenerateResult> {
  if (env.API_PROVIDER.toLowerCase() !== GEMINI_CONFIG.PROVIDER_NAME) {
    throw new TechnicalError("Gemini provider is not active");
  }

  const orderedKeys = getOrderedGeminiKeys();
  if (orderedKeys.length === 0) {
    throw new TechnicalError("No Gemini API keys configured");
  }

  let lastErrorMessage = "Unknown Gemini failure";

  for (const { key, originalIndex } of orderedKeys) {
    try {
      const ai = new GoogleGenAI({ apiKey: key });
      const responsePromise = ai.models.generateContent({
        model: env.GEMINI_MODEL,
        contents,
        config: {
          systemInstruction,
          temperature: 0.1,
        },
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("Gemini request timed out")), GEMINI_CONFIG.TIMEOUT_MS);
      });

      const result = await Promise.race([responsePromise, timeoutPromise]);
      const text = result.text?.trim();
      if (!text) {
        throw new Error("Empty Gemini response");
      }

      activeKeyIndex = originalIndex;
      return {
        text,
        model: env.GEMINI_MODEL,
        keyIndexUsed: originalIndex,
      };
    } catch (error: unknown) {
      lastErrorMessage = error instanceof Error ? error.message : "Gemini request failed";
      logger.warn(
        { keySlot: originalIndex, reason: lastErrorMessage },
        "gemini_key_attempt_failed",
      );
    }
  }

  throw new TechnicalError(`All configured Gemini keys failed: ${lastErrorMessage}`);
}
