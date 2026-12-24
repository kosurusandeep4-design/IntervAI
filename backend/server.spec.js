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

describe("role-targeted practice questions", () => {
    it("includes the selected role and experience in the AI prompt", async () => {
        const mockFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{ text: "How would you make an API idempotent?" }]
                    }
                }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson("/api/ai-question", "POST", {
            category: "Technical",
            difficulty: "Intermediate",
            jobRole: "Backend Developer",
            experienceLevel: "Experienced",
            previousQuestions: []
        });

        expect(response.status).toBe(200);
        expect(response.body.question)
            .toBe("How would you make an API idempotent?");
        const requestBody = JSON.parse(mockFetch.mock.calls[0][1].body);
        expect(requestBody.contents[0].parts[0].text)
            .toContain("JOB ROLE: Backend Developer");
        expect(requestBody.contents[0].parts[0].text)
            .toContain("EXPERIENCE LEVEL: Experienced");
    });
});

describe("career coach API", () => {
    it("uses the mocked AI provider and returns a real coach response", async () => {
        const mockFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{ text: "Use a concise STAR example." }]
                    }
                }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson("/api/chat-buddy", "POST", {
            message: "How can I structure a behavioral answer?",
            history: [],
            jobRole: "Backend Developer",
            experienceLevel: "Intermediate"
        });

        expect(response.status).toBe(200);
        expect(response.body.reply).toBe("Use a concise STAR example.");
        expect(mockFetch).toHaveBeenCalledOnce();
    });

    it("reports a missing server AI key without calling the provider", async () => {
        const mockFetch = vi.fn();
        vi.stubEnv("GEMINI_API_KEY", "");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson("/api/chat-buddy", "POST", {
            message: "Help me prepare.",
            history: [],
            jobRole: "Backend Developer",
            experienceLevel: "Intermediate"
        });

        expect(response.status).toBe(503);
        expect(response.body.error).toContain("not configured");
        expect(mockFetch).not.toHaveBeenCalled();
    });
});

describe("interview progression state machine", () => {
    it("allows a relevant follow-up on the tenth main question", async () => {
        const mockFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{
                            text: "DECISION: FOLLOW_UP\nWhat was your specific contribution?"
                        }]
                    }
                }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson("/api/interview-chat", "POST", {
            action: "answer",
            category: "Technical",
            jobRole: "Backend Developer",
            experienceLevel: "Intermediate",
            history: interviewHistory(),
            answer: "I helped improve the service reliability.",
            questionNumber: 10,
            followUpCount: 0
        });

        expect(response.status).toBe(200);
        expect(response.body.reply)
            .toBe("What was your specific contribution?");
        expect(response.body.questionNumber).toBe(10);
        expect(response.body.followUpCount).toBe(1);
        expect(response.body.finished).toBe(false);
    });

    it("does not allow the AI to end an interview before question ten", async () => {
        const mockFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{ text: "DECISION: END_INTERVIEW\nThank you." }]
                    }
                }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson("/api/interview-chat", "POST", {
            action: "answer",
            category: "Technical",
            jobRole: "Backend Developer",
            experienceLevel: "Intermediate",
            history: interviewHistory(8),
            answer: "I would improve the system gradually.",
            questionNumber: 9,
            followUpCount: 0
        });

        expect(response.status).toBe(503);
        expect(response.body.finished).not.toBe(true);
    });

    it("rejects a client that jumps ahead of its conversation history", async () => {
        const mockFetch = vi.fn();
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson("/api/interview-chat", "POST", {
            action: "answer",
            category: "Technical",
            jobRole: "Backend Developer",
            experienceLevel: "Intermediate",
            history: [{
                role: "interviewer",
                content: "How do you design a resilient API?"
            }],
            answer: "I would define retries and idempotency.",
            questionNumber: 10,
            followUpCount: 0
        });

        expect(response.status).toBe(409);
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it("ends the interview only after the final main question", async () => {
        const mockFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{
                            text: "DECISION: END_INTERVIEW\nThank you for your time."
                        }]
                    }
                }]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("GEMINI_API_KEY", "mock-gemini-key");
        vi.stubGlobal("fetch", mockFetch);

        const response = await requestJson("/api/interview-chat", "POST", {
            action: "answer",
            category: "Technical",
            jobRole: "Backend Developer",
            experienceLevel: "Intermediate",
            history: interviewHistory(9),
            answer: "I would monitor service health and error rates.",
            questionNumber: 10,
            followUpCount: 0
        });

        expect(response.status).toBe(200);
        expect(response.body.finished).toBe(true);
        expect(response.body.transition).toBe("complete");
        expect(response.body.questionNumber).toBe(10);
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
