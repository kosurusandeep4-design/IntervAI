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

describe("Gemini response integrity", () => {
    it("rejects truncated responses and excludes thought parts", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        vi.stubGlobal("fetch", vi.fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({
                candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "Partial" }] } }]
            })))
            .mockResolvedValueOnce(new Response(JSON.stringify({
                candidates: [{ finishReason: "STOP", content: { parts: [
                    { text: "Internal", thought: true }, { text: "Visible" }
                ] } }]
            }))));
        await expect(askAI("question")).rejects.toThrow("could not complete");
        await expect(askAI("question")).resolves.toBe("Visible");
        vi.unstubAllGlobals();
    });

    it("rejects incomplete streams instead of marking partial feedback complete", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
            'data: {"candidates":[{"content":{"parts":[{"text":"Partial"}]}}]}\n\n'
        )));
        await expect(askAI.stream("question")).rejects.toThrow("incomplete");
        vi.unstubAllGlobals();
    });

    it("accepts a completed stream without exposing thought parts", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
            'data: {"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":"Internal","thought":true},{"text":"Visible"}]}}]}\n\n'
        )));
        const tokens = [];
        await expect(askAI.stream("question", undefined, token => tokens.push(token))).resolves.toBe("Visible");
        expect(tokens).toEqual(["Visible"]);
        vi.unstubAllGlobals();
    });
});
