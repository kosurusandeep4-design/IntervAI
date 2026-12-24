const http = require("node:http");
const { afterAll, beforeAll, describe, expect, it, vi } = require("vitest");
const { app, createRateLimiter } = require("./server");

let server;
let port;

function requestJson(path, method, body) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : JSON.stringify(body);
        const request = http.request({
            hostname: "127.0.0.1",
            port,
            path,
            method,
            headers: payload
                ? {
                    "Content-Type": "application/json",
                    "Content-Length": Buffer.byteLength(payload)
                }
                : {}
        }, (response) => {
            let responseBody = "";

            response.setEncoding("utf8");
            response.on("data", chunk => {
                responseBody += chunk;
            });
            response.on("end", () => {
                let parsedBody;

                try {
                    parsedBody = responseBody ? JSON.parse(responseBody) : null;
                } catch (error) {
                    return reject(error);
                }

                resolve({
                    status: response.statusCode,
                    body: parsedBody
                });
            });
        });

        request.on("error", reject);

        if (payload) {
            request.write(payload);
        }

        request.end();
    });
}

function interviewHistory(answerCount = 10) {
    const history = [];

    for (let index = 1; index <= answerCount; index += 1) {
        history.push({
            role: "interviewer",
            content: `Question ${index}: Explain your approach.`
        });
        history.push({
            role: "candidate",
            content: `Answer ${index}: I would first clarify the requirements.`
        });
    }

    return history;
}

beforeAll(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    port = server.address().port;
});

afterAll(async () => {
    await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
    });
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe("final interview evaluation API", () => {
    it("evaluates the completed interview with the supplied conversation", async () => {
        const mockFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{ text: "Overall score: 8/10\nStrong: Clear reasoning." }]
                    }
                }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson(
            "/api/interview-evaluation",
            "POST",
            {
                category: "Technical",
                jobRole: "Backend Developer",
                experienceLevel: "Intermediate",
                history: interviewHistory()
            }
        );

        expect(response.status).toBe(200);
        expect(response.body.evaluation).toContain("Overall score: 8/10");
        expect(mockFetch).toHaveBeenCalledOnce();
        const requestBody = JSON.parse(mockFetch.mock.calls[0][1].body);
        expect(requestBody.contents[0].parts[0].text)
            .toContain("Answer 10: I would first clarify the requirements.");
    });

    it("keeps live interview responses separate from evaluation", async () => {
        const mockFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{
                            text: "DECISION: NEXT_QUESTION\nWhat tradeoffs did you consider?"
                        }]
                    }
                }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson(
            "/api/interview-chat",
            "POST",
            {
                action: "answer",
                category: "Technical",
                jobRole: "Backend Developer",
                experienceLevel: "Intermediate",
                history: [{
                    role: "interviewer",
                    content: "How do you design a resilient API?"
                }],
                answer: "I would define retries and idempotency.",
                questionNumber: 1,
                followUpCount: 0
            }
        );

        expect(response.status).toBe(200);
        expect(response.body.reply)
            .toBe("What tradeoffs did you consider?");
        expect(response.body).not.toHaveProperty("evaluation");
        expect(response.body).not.toHaveProperty("score");
    });

    it("rejects incomplete interviews before calling the AI provider", async () => {
        const mockFetch = vi.fn();
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson(
            "/api/interview-evaluation",
            "POST",
            {
                category: "Technical",
                jobRole: "Backend Developer",
                experienceLevel: "Intermediate",
                history: interviewHistory(9)
            }
        );

        expect(response.status).toBe(400);
        expect(mockFetch).not.toHaveBeenCalled();
    });
});

describe("transcription readiness", () => {
    it("returns a retryable response while the Whisper worker is unavailable", async () => {
        const response = await requestJson("/api/transcribe", "POST");

        expect(response.status).toBe(503);
        expect(response.body.error).toContain("temporarily unavailable");
    });
});

describe("API rate limiter", () => {
    it("rejects requests beyond the configured window limit", () => {
        const middleware = createRateLimiter({
            limit: 1,
            windowMs: 60_000,
            now: () => 1_000
        });
        const response = {
            headers: {},
            setHeader(name, value) {
                this.headers[name] = value;
            },
            status(code) {
                this.statusCode = code;
                return this;
            },
            json(body) {
                this.body = body;
                return this;
            }
        };
        let nextCalls = 0;
        const request = {
            ip: "127.0.0.1",
            socket: { remoteAddress: "127.0.0.1" }
        };

        middleware(request, response, () => {
            nextCalls += 1;
        });

        middleware(request, response, () => {
            nextCalls += 1;
        });

        expect(nextCalls).toBe(1);
        expect(response.statusCode).toBe(429);
        expect(response.headers["Retry-After"]).toBeTruthy();
    });
});
