import { afterEach, describe, expect, it, vi } from "vitest";
import askAI from "./ai.js";

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe("AI request configuration", () => {
    it("reports a missing Gemini API key before making a request", async () => {
        vi.stubEnv("GEMINI_API_KEY", "");

        await expect(askAI("hello")).rejects.toThrow(
            "GEMINI_API_KEY is missing from .env"
        );
    });
});

describe("Gemini transient failure recovery", () => {
    it("retries a temporary provider error once and returns the successful response", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({
                error: { message: "Service temporarily unavailable" }
            }), { status: 503 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({
                candidates: [{
                    finishReason: "STOP",
                    content: { parts: [{ text: "Recovered response" }] }
                }]
            }), { status: 200 }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(askAI("question")).resolves.toBe("Recovered response");
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not retry permanent provider errors", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
            error: { message: "Invalid API key" }
        }), { status: 400 }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(askAI("question")).rejects.toThrow("Invalid API key");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("does not retry a transient provider error more than once", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        const fetchMock = vi.fn().mockImplementation(() => new Response(JSON.stringify({
            error: { message: "Rate limited" }
        }), { status: 429 }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(askAI("question")).rejects.toThrow("Rate limited");
        expect(fetchMock).toHaveBeenCalledTimes(2);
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

    it("retries a transient streaming startup error before emitting any tokens", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        const streamBody = 'data: {"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":"Recovered stream"}]}}]}\\n\\n';
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({
                error: { message: "Temporarily unavailable" }
            }), { status: 503 }))
            .mockResolvedValueOnce(new Response(streamBody));
        vi.stubGlobal("fetch", fetchMock);
        const tokens = [];

        await expect(askAI.stream("question", undefined, token => tokens.push(token)))
            .resolves.toBe("Recovered stream");
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(tokens).toEqual(["Recovered stream"]);
    });

    it("retries a network failure before streaming begins", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        const streamBody = 'data: {"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":"Connected"}]}}]}\\n\\n';
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new TypeError("Network unavailable"))
            .mockResolvedValueOnce(new Response(streamBody));
        vi.stubGlobal("fetch", fetchMock);

        await expect(askAI.stream("question")).resolves.toBe("Connected");
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not retry a permanent streaming provider error", async () => {
        vi.stubEnv("GEMINI_API_KEY", "test-key");
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
            error: { message: "Invalid API key" }
        }), { status: 400 }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(askAI.stream("question")).rejects.toThrow("Invalid API key");
        expect(fetchMock).toHaveBeenCalledTimes(1);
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
