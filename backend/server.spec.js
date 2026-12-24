import http from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { app, createRateLimiter } = require("./server");

let server;
let port;

const authenticatedCookies =
    "intervai_access=mock-access-token; intervai_refresh=mock-refresh-token";
const authenticatedUser = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    email: "candidate@example.test",
    user_metadata: { full_name: "Test Candidate" }
};

function requestJson(path, method, body, headers = {}) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : JSON.stringify(body);
        const request = http.request({
            hostname: "127.0.0.1",
            port,
            path,
            method,
            headers: {
                ...(payload
                    ? {
                        "Content-Type": "application/json",
                        "Content-Length": Buffer.byteLength(payload)
                    }
                    : {}),
                ...headers
            }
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
                    body: parsedBody,
                    headers: response.headers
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

function requestAuthenticatedJson(path, method, body) {
    return requestJson(path, method, body, {
        Cookie: authenticatedCookies,
        "X-IntervAI-Account": authenticatedUser.id
    });
}

function stubSupabaseAndAI(aiFetch) {
    vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-publishable-key");
    vi.stubEnv("SITE_URL", "http://127.0.0.1");
    vi.stubGlobal("fetch", async (input, options) => {
        const url = new URL(input);
        if (url.pathname === "/auth/v1/user") {
            return new Response(
                JSON.stringify(authenticatedUser),
                { status: 200, headers: { "Content-Type": "application/json" } }
            );
        }
        return aiFetch(input, options);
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson(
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson(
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson(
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson("/api/ai-question", "POST", {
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson("/api/chat-buddy", "POST", {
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson("/api/chat-buddy", "POST", {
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson("/api/interview-chat", "POST", {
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson("/api/interview-chat", "POST", {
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson("/api/interview-chat", "POST", {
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
        stubSupabaseAndAI(mockFetch);

        const response = await requestAuthenticatedJson("/api/interview-chat", "POST", {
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
    it("requires a verified account before accepting audio uploads", async () => {
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-publishable-key");

        const response = await requestJson("/api/transcribe", "POST");

        expect(response.status).toBe(401);
        expect(response.body.error).toContain("Sign in");
    });
});

describe("Supabase authentication", () => {
    it("creates an account without exposing provider tokens to browser JavaScript", async () => {
        const providerFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                user: {
                    id: authenticatedUser.id,
                    email: authenticatedUser.email,
                    user_metadata: { full_name: "Test Candidate" }
                },
                session: null
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-publishable-key");
        vi.stubEnv("SITE_URL", "http://127.0.0.1");
        vi.stubGlobal("fetch", providerFetch);

        const response = await requestJson("/api/auth/signup", "POST", {
            fullName: "Test Candidate",
            email: "Candidate@Example.test",
            password: "example-secure-password"
        });

        expect(response.status).toBe(202);
        expect(response.body.requiresEmailVerification).toBe(true);
        expect(response.body).not.toHaveProperty("access_token");
        expect(response.body).not.toHaveProperty("refresh_token");
        expect(providerFetch).toHaveBeenCalledOnce();
        const signup = JSON.parse(providerFetch.mock.calls[0][1].body);
        expect(signup.email).toBe("candidate@example.test");
        expect(signup.data.full_name).toBe("Test Candidate");
    });

    it("sets HttpOnly session cookies and returns no bearer tokens on sign-in", async () => {
        const providerFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({
                access_token: "mock-access-token",
                refresh_token: "mock-refresh-token",
                expires_in: 3600,
                user: authenticatedUser
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        ));
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-publishable-key");
        vi.stubEnv("SITE_URL", "http://127.0.0.1");
        vi.stubGlobal("fetch", providerFetch);

        const response = await requestJson("/api/auth/login", "POST", {
            email: authenticatedUser.email,
            password: "example-secure-password"
        });

        expect(response.status).toBe(200);
        expect(response.body.user.id).toBe(authenticatedUser.id);
        expect(response.body).not.toHaveProperty("access_token");
        expect(response.body).not.toHaveProperty("refresh_token");
        expect(response.headers["set-cookie"].join(";"))
            .toContain("HttpOnly");
        expect(response.headers["set-cookie"].join(";"))
            .toContain("SameSite=Lax");
    });

    it("rejects private API requests without a verified session", async () => {
        const providerFetch = vi.fn();
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-publishable-key");
        vi.stubGlobal("fetch", providerFetch);

        const response = await requestJson("/api/chat-buddy", "POST", {
            message: "Help me prepare.",
            history: [],
            jobRole: "Backend Developer",
            experienceLevel: "Intermediate",
            userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        });

        expect(response.status).toBe(401);
        expect(providerFetch).not.toHaveBeenCalled();
    });

    it("derives the owner of cloud data from the verified account", async () => {
        const postgrestFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify([{ id: "11111111-1111-4111-8111-111111111111" }]),
            { status: 201, headers: { "Content-Type": "application/json" } }
        ));
        stubSupabaseAndAI(postgrestFetch);

        const answers = Array.from({ length: 5 }, (_, index) => ({
            question: `Question ${index + 1}`,
            answer: `Answer ${index + 1}`,
            evaluation: "Clear structure.",
            score: 8
        }));
        const response = await requestAuthenticatedJson(
            "/api/data/sessions/sync",
            "POST",
            {
                sessions: [{
                    id: "11111111-1111-4111-8111-111111111111",
                    user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                    type: "practice",
                    category: "Technical",
                    jobRole: "Backend Developer",
                    experienceLevel: "Intermediate",
                    completedAt: "2026-12-24T00:00:00.000Z",
                    durationSeconds: 120,
                    answers,
                    score: 8,
                    evaluation: "A complete evaluation."
                }]
            }
        );

        expect(response.status).toBe(200);
        expect(response.body.imported).toBe(1);
        expect(postgrestFetch).toHaveBeenCalledOnce();
        const [url, options] = postgrestFetch.mock.calls[0];
        expect(new URL(url).pathname).toBe("/rest/v1/interview_sessions");
        expect(options.headers.Authorization).toBe(
            "Bearer mock-access-token"
        );
        expect(JSON.parse(options.body)[0].user_id)
            .toBe(authenticatedUser.id);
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

describe("request protection and account preferences", () => {
    it("rejects cross-origin AI requests before contacting providers", async () => {
        vi.stubEnv("SITE_URL", "http://127.0.0.1");
        const fetchProvider = vi.fn();
        vi.stubGlobal("fetch", fetchProvider);
        const response = await requestJson("/api/interview-chat", "POST", {}, {
            Origin: "https://untrusted.example",
            Cookie: authenticatedCookies
        });
        expect(response.status).toBe(403);
        expect(fetchProvider).not.toHaveBeenCalled();
    });

    it("sets browser security headers and rejects inherited question categories", async () => {
        const response = await requestJson("/api/question?category=__proto__", "GET");
        expect(response.status).toBe(400);
        expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
        expect(response.headers["x-content-type-options"]).toBe("nosniff");
    });

    it("uses session cookies when the user does not choose to stay signed in", async () => {
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-key");
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
            access_token: "access", refresh_token: "refresh", expires_in: 3600,
            user: authenticatedUser
        }), { status: 200 })));
        const response = await requestJson("/api/auth/login", "POST", {
            email: authenticatedUser.email, password: "example-password", remember: false
        });
        expect(response.status).toBe(200);
        expect(response.headers["set-cookie"].join(";")).not.toContain("Max-Age");
        expect(response.headers["set-cookie"].join(";")).toContain("intervai_remember=0");
    });

    it("validates pagination before requesting account history", async () => {
        const provider = vi.fn();
        stubSupabaseAndAI(provider);
        const response = await requestAuthenticatedJson("/api/data/sessions?offset=-1", "GET");
        expect(response.status).toBe(400);
        expect(provider).not.toHaveBeenCalled();
    });
});

describe("account binding", () => {
    it("refuses to delete history when the browser expects a different account", async () => {
        const mutation = vi.fn();
        stubSupabaseAndAI(mutation);
        const response = await requestJson("/api/data/sessions", "DELETE", undefined, {
            Cookie: authenticatedCookies,
            "X-IntervAI-Account": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        });
        expect(response.status).toBe(409);
        expect(mutation).not.toHaveBeenCalled();
    });

    it("accepts a signup session returned at the top level", async () => {
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-key");
        vi.stubEnv("SITE_URL", "http://127.0.0.1");
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
            access_token: "access", refresh_token: "refresh", expires_in: 3600,
            user: authenticatedUser
        }), { status: 200 })));
        const response = await requestJson("/api/auth/signup", "POST", {
            fullName: "Test Candidate", email: "candidate@example.test",
            password: "example-secure-password"
        });
        expect(response.status).toBe(202);
        expect(response.body.requiresEmailVerification).toBe(false);
        expect(response.headers["set-cookie"].join(";")).toContain("intervai_access=");
    });
});

describe("API boundary coverage", () => {
    it("serves public options and health without a session", async () => {
        expect((await requestJson("/api/test", "GET")).status).toBe(200);
        const options = await requestJson("/api/interview-options", "GET");
        expect(options.status).toBe(200);
        expect(options.body.jobRoles).toContain("Backend Developer");
        expect((await requestJson("/api/question?category=Technical", "GET")).status).toBe(200);
    });

    it("requires authentication for private endpoints", async () => {
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-key");
        const routes = [
            ["GET", "/api/auth/session"], ["GET", "/api/data/sessions"],
            ["GET", "/api/data/preferences"], ["PUT", "/api/data/preferences"],
            ["POST", "/api/data/sessions/sync"], ["DELETE", "/api/data/sessions"],
            ["PUT", "/api/auth/profile"], ["POST", "/api/auth/password"],
            ["DELETE", "/api/auth/account"], ["POST", "/api/ai-question"],
            ["POST", "/api/evaluate"], ["POST", "/api/evaluate-stream"],
            ["POST", "/api/interview-chat"], ["POST", "/api/interview-evaluation"],
            ["POST", "/api/chat-buddy"], ["POST", "/api/transcribe"]
        ];
        for (const [method, path] of routes) {
            expect((await requestJson(path, method)).status, path).toBe(401);
        }
    });

    it("rejects invalid inputs before requesting AI", async () => {
        const upstream = vi.fn();
        stubSupabaseAndAI(upstream);
        for (const path of ["/api/ai-question", "/api/evaluate", "/api/evaluate-stream",
            "/api/interview-chat", "/api/interview-evaluation", "/api/chat-buddy"]) {
            const response = await requestAuthenticatedJson(path, "POST", { category: "invalid", message: "" });
            expect(response.status, path).toBe(400);
        }
        expect(upstream).not.toHaveBeenCalled();
    });
});
