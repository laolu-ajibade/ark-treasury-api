import { describe, expect, it, vi } from "vitest";
import { SAFE_AI_ERROR_MESSAGE, createSafeAiErrorResponse } from "../src/lib/aiError.js";

describe("createSafeAiErrorResponse", () => {
  it("logs full error server-side and returns generic 503 JSON without leaking provider details", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = createSafeAiErrorResponse(
      "Intelligence Ask",
      new Error("429 RESOURCE_EXHAUSTED for key AQ.Ab8RN6..."),
    );

    expect(errorSpy).toHaveBeenCalledOnce();
    expect(res.status).toBe(503);
    expect(res.headers["Content-Type"]).toBe("application/json");
    expect(res.body).toEqual({ error: SAFE_AI_ERROR_MESSAGE });
    expect(JSON.stringify(res.body)).not.toContain("429");
    expect(JSON.stringify(res.body)).not.toContain("AQ.Ab8RN6");

    errorSpy.mockRestore();
  });
});
