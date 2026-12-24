import { afterEach, describe, expect, it, vi } from "vitest";
import askAI from "./ai.js";

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("AI request configuration", () => {
    it("reports a missing Gemini API key before making a request", async () => {
        vi.stubEnv("GEMINI_API_KEY", "");

        await expect(askAI("hello")).rejects.toThrow(
            "GEMINI_API_KEY is missing from .env"
        );
    });
});
