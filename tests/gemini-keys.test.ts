import { afterEach, describe, expect, it } from "vitest";
import { env } from "../src/config/env.js";
import {
  getGeminiKeys,
  getOrderedGeminiKeys,
  resetActiveGeminiKeyIndex,
} from "../src/lib/geminiClient.js";

describe("Gemini key loading & rotation", () => {
  const originalKey = env.GEMINI_KEY;
  const originalKeys = env.GEMINI_KEYS;
  const originalKey2 = env.GEMINI_KEY_2;

  afterEach(() => {
    env.GEMINI_KEY = originalKey;
    env.GEMINI_KEYS = originalKeys;
    env.GEMINI_KEY_2 = originalKey2;
    resetActiveGeminiKeyIndex();
  });

  it("strips quotes/whitespace, skips empty/placeholders, and deduplicates preserving order", () => {
    env.GEMINI_KEY = ' "key-alpha" , key-beta ';
    env.GEMINI_KEYS = "key-beta, none, key-gamma";
    env.GEMINI_KEY_2 = "  'key-alpha'  ";

    const keys = getGeminiKeys();
    expect(keys).toEqual(["key-alpha", "key-beta", "key-gamma"]);
  });

  it("orders keys starting from activeKeyIndex", () => {
    env.GEMINI_KEY = "k1, k2";
    env.GEMINI_KEYS = undefined;
    env.GEMINI_KEY_2 = "k3";

    const ordered = getOrderedGeminiKeys();
    expect(ordered.map((item) => item.key)).toEqual(["k1", "k2", "k3"]);
  });
});
