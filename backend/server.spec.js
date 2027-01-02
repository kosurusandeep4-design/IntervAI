import http from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { app, createRateLimiter } = require("./server");
const { legacyReportId } = require("./auth");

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
                    const isJson = String(response.headers["content-type"] || "").includes("application/json");
                    parsedBody = response.statusCode >= 300 && response.statusCode < 400
                        ? responseBody
                        : responseBody && isJson
                            ? JSON.parse(responseBody)
                            : responseBody || null;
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
    const runtimeStates = new Map();
    const persistenceCalls = [];
    vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-publishable-key");
    vi.stubEnv("SITE_URL", "http://127.0.0.1");
    vi.stubGlobal("fetch", async (input, options = {}) => {
        const url = new URL(input);
        if (url.pathname === "/auth/v1/user") {
            return new Response(
                JSON.stringify(authenticatedUser),
                { status: 200, headers: { "Content-Type": "application/json" } }
            );
        }
        if (url.pathname === "/rest/v1/interview_runtime_states") {
            const method = options.method || "GET";
            persistenceCalls.push(method);
            if (method === "POST") {
                const row = JSON.parse(options.body);
                runtimeStates.set(row.id, row);
                return new Response(null, { status: 201 });
            }
            const idFilter = url.searchParams.get("id") || "";
            const userFilter = url.searchParams.get("user_id") || "";
            const id = idFilter.startsWith("eq.") ? idFilter.slice(3) : "";
            const userId = userFilter.startsWith("eq.") ? userFilter.slice(3) : "";
            const row = runtimeStates.get(id);
            if (!row || row.user_id !== userId || Date.parse(row.expires_at) <= Date.now()) {
                return new Response("[]", { status: 200 });
            }
            if (method === "PATCH") {
                row.state = JSON.parse(options.body).state;
                return new Response(JSON.stringify([{ id }]), { status: 200 });
            }
            return new Response(JSON.stringify([{ state: row.state }]), { status: 200 });
        }
        return aiFetch(input, options);
    });
    return persistenceCalls;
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

const interviewContext = { category: "Technical", jobRole: "Backend Developer", experienceLevel: "Intermediate" };

function geminiText(text) {
    return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] }));
}

describe("server-verified interview progress", () => {
    it("rejects fabricated transcripts and requires a completed server session", async () => {
        const provider = vi.fn();
        stubSupabaseAndAI(provider);
        const response = await requestAuthenticatedJson("/api/interview-evaluation", "POST", {
            ...interviewContext, history: interviewHistory()
        });
        expect(response.status).toBe(409);
        expect(provider).not.toHaveBeenCalled();
    });

    it("advances ten server-issued questions, rejects jumps, and evaluates only stored answers", async () => {
        let count = 0;
        const generationPrompts = [];
        const provider = vi.fn(async (_url, options) => {
            const body = JSON.parse(options.body);
            if (!body.generationConfig.responseSchema) return geminiText("Overall score: 8/10");
            count++;
            const prompt = JSON.parse(body.contents[0].parts[0].text);
            generationPrompts.push(prompt);
            if (prompt.instruction.includes("follow-up if needed")) {
                return geminiText(JSON.stringify({ question: "", followUp: false }));
            }
            return geminiText(JSON.stringify({ question: "How would you solve problem " + count + "?", followUp: false }));
        });
        vi.stubEnv("GEMINI_API_KEY", "mock-key");
        stubSupabaseAndAI(provider);
        const start = await requestAuthenticatedJson("/api/interview-chat", "POST", { ...interviewContext, action: "start" });
        expect(start.status).toBe(200);
        const token = start.body.interviewToken;
        const jump = await requestAuthenticatedJson("/api/interview-chat", "POST", {
            ...interviewContext, action: "answer", interviewToken: token, step: 9, answer: "Jump"
        });
        expect(jump.status).toBe(409);
        for (let step = 0; step < 10; step++) {
            const input = { ...interviewContext, action: "answer", interviewToken: token, step, answer: "Answer " + step };
            const response = await requestAuthenticatedJson("/api/interview-chat", "POST", input);
            expect(response.status).toBe(200);
            expect(response.body.finished).toBe(step === 9);
            expect(response.body).not.toHaveProperty("score");
            if (step === 0) {
                const replay = await requestAuthenticatedJson("/api/interview-chat", "POST", input);
                expect(replay.body.step).toBe(1);
            }
        }
        const compactPrompt = generationPrompts.find(prompt => prompt.previousQuestions?.length === 2);
        expect(compactPrompt.history).toHaveLength(2);
        expect(compactPrompt.history.map(message => message.role)).toEqual(["interviewer", "candidate"]);
        expect(compactPrompt.history.some(message => message.content === "Answer 0")).toBe(false);
        expect(compactPrompt.previousQuestions).toHaveLength(2);

        const result = await requestAuthenticatedJson("/api/interview-evaluation", "POST", {
            interviewToken: token, history: [{ role: "candidate", content: "Injected" }]
        });
        expect(result.status).toBe(200);
        const prompt = JSON.parse(provider.mock.calls.at(-1)[1].body).contents[0].parts[0].text;
        expect(prompt).toContain("Answer 9");
        expect(prompt).not.toContain("Injected");
    });

    it("caps follow-ups at two across the entire interview", async () => {
        let questionResponses = 0;
        let mainResponses = 0;
        const provider = vi.fn(async (_url, options) => {
            const body = JSON.parse(options.body);
            if (!body.generationConfig.responseSchema) return geminiText("Overall score: 8/10");
            const prompt = JSON.parse(body.contents[0].parts[0].text);
            if (prompt.instruction.includes("first of ten main questions")) {
                return geminiText(JSON.stringify({ question: "How would you solve the first problem?", followUp: false }));
            }
            if (prompt.instruction.includes("question to an empty string")) {
                return geminiText(JSON.stringify({ question: "", followUp: false }));
            }
            if (prompt.instruction.includes("Choose a relevant follow-up")) {
                questionResponses++;
                if (questionResponses <= 2) {
                    return geminiText(JSON.stringify({
                        question: "Can you explain that decision in more detail, point " + questionResponses + "?",
                        followUp: true
                    }));
                }
                return geminiText(JSON.stringify({
                    question: "How would you solve main problem " + questionResponses + "?",
                    followUp: false
                }));
            }
            mainResponses++;
            return geminiText(JSON.stringify({
                question: "How would you solve main problem " + mainResponses + "?",
                followUp: false
            }));
        });
        vi.stubEnv("GEMINI_API_KEY", "mock-key");
        stubSupabaseAndAI(provider);
        const start = await requestAuthenticatedJson("/api/interview-chat", "POST", {
            ...interviewContext, action: "start"
        });
        expect(start.status).toBe(200);
        const token = start.body.interviewToken;
        let step = 0;
        let finished = false;
        let observedFollowUps = 0;
        let mainQuestionsSeen = new Set([1]);
        while (!finished && step < 13) {
            const response = await requestAuthenticatedJson("/api/interview-chat", "POST", {
                ...interviewContext, action: "answer", interviewToken: token,
                step, answer: "Candidate answer " + step
            });
            expect(response.status).toBe(200);
            observedFollowUps = Math.max(observedFollowUps, response.body.followUpCount);
            expect(response.body.followUpCount).toBeLessThanOrEqual(2);
            if (response.body.transition === "main") mainQuestionsSeen.add(response.body.questionNumber);
            finished = response.body.finished;
            step++;
        }
        expect(finished).toBe(true);
        expect(observedFollowUps).toBe(2);
        expect(mainQuestionsSeen.size).toBe(10);
        expect(step).toBe(12);
    });

    it("rejects malformed, coaching, and multi-question AI output without advancing", async () => {
        const provider = vi.fn(async () => geminiText(JSON.stringify({
            question: "Feedback: good answer. Why? How?", followUp: false
        })));
        vi.stubEnv("GEMINI_API_KEY", "mock-key");
        stubSupabaseAndAI(provider);
        const result = await requestAuthenticatedJson("/api/interview-chat", "POST", { ...interviewContext, action: "start" });
        expect(result.status).toBe(503);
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

describe("transcription readiness", () => {
    it("accepts guest audio requests but validates that an audio file is present", async () => {
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-publishable-key");

        const response = await requestJson("/api/transcribe", "POST");

        expect(response.status).toBe(503);
        expect(response.body.error).toContain("Transcription is starting");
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

    it("keeps account data private when no verified session is present", async () => {
        const providerFetch = vi.fn();
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-publishable-key");
        vi.stubGlobal("fetch", providerFetch);

        const response = await requestJson("/api/data/sessions", "GET");

        expect(response.status).toBe(401);
        expect(providerFetch).not.toHaveBeenCalled();
    });

    it("derives the owner of cloud data from the verified account", async () => {
        const postgrestFetch = vi.fn().mockResolvedValue(new Response(
            JSON.stringify({ generation: 3, imported: ["11111111-1111-4111-8111-111111111111"], skipped: [] }),
            { status: 200, headers: { "Content-Type": "application/json" } }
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
                generation: 3,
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
        expect(response.body.imported).toHaveLength(1);
        expect(postgrestFetch).toHaveBeenCalledOnce();
        const [url, options] = postgrestFetch.mock.calls[0];
        expect(new URL(url).pathname).toBe("/rest/v1/rpc/intervai_sync_history");
        expect(options.headers.Authorization).toBe("Bearer mock-access-token");
        expect(JSON.parse(options.body).p_sessions[0]).not.toHaveProperty("user_id");
    });
});

describe("HTTP security headers", () => {
    it("serves the app with the expected browser security policy and no Express fingerprint", async () => {
        const response = await requestJson("/", "GET");
        expect(response.status).toBe(200);
        expect(response.headers["x-powered-by"]).toBeUndefined();
        expect(response.headers["x-content-type-options"]).toBe("nosniff");
        expect(response.headers["x-frame-options"]).toBe("DENY");
        expect(response.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
        expect(response.headers["permissions-policy"]).toContain("microphone=(self)");
        expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
        expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
        expect(response.headers["cache-control"]).toBe("no-cache");

        const script = await requestJson("/script.js", "GET");
        expect(script.status).toBe(200);
        expect(script.headers["cache-control"]).toBe("public, max-age=60");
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

    it("bounds active source entries and reclaims expired entries before rejecting", () => {
        let currentTime = 1_000;
        const middleware = createRateLimiter({
            limit: 5,
            windowMs: 60_000,
            maxEntries: 1,
            now: () => currentTime
        });
        const makeResponse = () => ({
            headers: {},
            setHeader(name, value) { this.headers[name] = value; },
            status(code) { this.statusCode = code; return this; },
            json(body) { this.body = body; return this; }
        });
        const makeRequest = ip => ({
            ip,
            socket: { remoteAddress: ip }
        });
        let firstNext = 0;
        middleware(makeRequest("first"), makeResponse(), () => { firstNext++; });
        const fullResponse = makeResponse();
        let secondNext = 0;
        middleware(makeRequest("second"), fullResponse, () => { secondNext++; });

        expect(firstNext).toBe(1);
        expect(secondNext).toBe(0);
        expect(fullResponse.statusCode).toBe(429);
        expect(fullResponse.headers["Retry-After"]).toBe("60");

        currentTime = 61_000;
        const retryResponse = makeResponse();
        middleware(makeRequest("second"), retryResponse, () => { secondNext++; });
        expect(secondNext).toBe(1);
        expect(retryResponse.statusCode).toBeUndefined();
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

describe("recovery and history integrity", () => {
    it("binds a single-use recovery grant to the verified account", async () => {
        const userB = { ...authenticatedUser, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
        const updates = [];
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-key");
        vi.stubGlobal("fetch", vi.fn(async (url, options) => {
            const path = new URL(url).pathname;
            if (path === "/auth/v1/verify") return new Response(JSON.stringify({ access_token: "token-a", refresh_token: "refresh-a", user: authenticatedUser }));
            const token = options.headers.Authorization;
            const user = token === "Bearer token-b" ? userB : authenticatedUser;
            if (options.method === "PUT") updates.push(user.id);
            return new Response(JSON.stringify(user));
        }));
        const callback = await requestJson("/auth/callback?token_hash=valid-recovery-hash&type=recovery", "GET");
        expect(callback.status).toBe(303);
        const grant = callback.headers["set-cookie"].find(c => /^intervai_recovery=[0-9a-f]/.test(c)).split(";")[0];
        const password = { password: "a-new-secure-password" };
        const send = (token, id) => requestJson("/api/auth/password", "POST", password, {
            Cookie: `intervai_access=${token}; ${grant}`, "X-IntervAI-Account": id
        });
        expect((await send("token-b", userB.id)).status).toBe(403);
        expect(updates).toEqual([]);
        expect((await send("token-a", authenticatedUser.id)).status).toBe(200);
        expect((await send("token-a", authenticatedUser.id)).status).toBe(403);
        expect(updates).toEqual([authenticatedUser.id]);
    });

    it("rejects stale in-flight sync after deletion and forwards only user-scoped RPCs", async () => {
        let entered, release;
        const started = new Promise(resolve => { entered = resolve; });
        const pending = new Promise(resolve => { release = resolve; });
        const calls = [];
        stubSupabaseAndAI(async (url, options) => {
            const path = new URL(url).pathname;
            calls.push([path, options]);
            if (path.endsWith("intervai_sync_history")) {
                entered(); await pending;
                return new Response(JSON.stringify({ stale: true, generation: 1 }));
            }
            return new Response("1");
        });
        const sync = requestAuthenticatedJson("/api/data/sessions/sync", "POST", { generation: 0, sessions: [] });
        await started;
        const deletion = await requestAuthenticatedJson("/api/data/sessions", "DELETE");
        expect(deletion.body.generation).toBe(1);
        release();
        expect((await sync).status).toBe(409);
        expect(calls.map(([path]) => path)).toEqual(["/rest/v1/rpc/intervai_sync_history", "/rest/v1/rpc/intervai_delete_history"]);
        expect(calls.every(([, options]) => options.headers.Authorization === "Bearer mock-access-token")).toBe(true);
    });

    it("maps legacy IDs stably per account and rejects absent IDs", () => {
        const id = legacyReportId(authenticatedUser.id, "session-123-old");
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(legacyReportId(authenticatedUser.id, "session-123-old")).toBe(id);
        expect(legacyReportId("other-user", "session-123-old")).not.toBe(id);
        expect(legacyReportId(authenticatedUser.id, null)).toBeNull();
    });

    it("skips invalid reports without blocking valid legacy imports", async () => {
        const provider = vi.fn(async (_url, options) => {
            const body = JSON.parse(options.body);
            expect(body.p_sessions).toHaveLength(1);
            return new Response(JSON.stringify({ generation: 0, imported: [body.p_sessions[0].id], skipped: [] }));
        });
        stubSupabaseAndAI(provider);
        const valid = { id: "old-id", type: "practice", category: "HR", jobRole: "Java Developer",
            experienceLevel: "Fresher", completedAt: "2026-01-01T00:00:00Z", durationSeconds: 60,
            answers: Array(5).fill({ question: "Q", answer: "A", evaluation: "E", score: 8 }), score: 8, evaluation: "E" };
        const result = await requestAuthenticatedJson("/api/data/sessions/sync", "POST", {
            generation: 0, legacy: true, sessions: [valid, { id: "broken" }]
        });
        expect(result.status).toBe(200);
        expect(result.body.imported).toHaveLength(1);
        expect(result.body.skipped[0].reason).toBe("invalid");
    });

    it("requires old tabs to reload before protected requests", async () => {
        const provider = vi.fn();
        stubSupabaseAndAI(provider);
        const result = await requestJson("/api/data/sessions", "GET", undefined, { Cookie: authenticatedCookies });
        expect(result.status).toBe(428);
        expect(result.body.error).toContain("Reload");
        expect(provider).not.toHaveBeenCalled();
    });
});

describe("guest AI access", () => {
    it("generates practice questions without account cookies or an account header", async () => {
        const provider = vi.fn().mockResolvedValue(geminiText("How would you explain encapsulation in Java?"));
        vi.stubEnv("GEMINI_API_KEY", "mock-key");
        const persistenceCalls = stubSupabaseAndAI(provider);

        const response = await requestJson("/api/ai-question", "POST", {
            category: "Java",
            difficulty: "Beginner",
            jobRole: "Java Developer",
            experienceLevel: "Fresher",
            previousQuestions: []
        });

        expect(response.status).toBe(200);
        expect(response.body.question).toContain("encapsulation");
        expect(provider).toHaveBeenCalledOnce();
        expect(persistenceCalls).toHaveLength(0);
    });

    it("keeps guest interview progress in server memory rather than Supabase", async () => {
        let questionCount = 0;
        const provider = vi.fn(async (_url, options) => {
            const body = JSON.parse(options.body);
            if (!body.generationConfig.responseSchema) return geminiText("Overall score: 8/10");
            questionCount += 1;
            return geminiText(JSON.stringify({
                question: "What is your approach to problem " + questionCount + "?",
                followUp: false
            }));
        });
        vi.stubEnv("GEMINI_API_KEY", "mock-key");
        const persistenceCalls = stubSupabaseAndAI(provider);
        const context = { category: "Technical", jobRole: "Java Developer", experienceLevel: "Fresher" };

        const start = await requestJson("/api/interview-chat", "POST", { ...context, action: "start" });
        expect(start.status).toBe(200);
        const answer = await requestJson("/api/interview-chat", "POST", {
            ...context,
            action: "answer",
            interviewToken: start.body.interviewToken,
            step: 0,
            answer: "I would first understand the requirements."
        });

        expect(answer.status).toBe(200);
        expect(answer.body.step).toBe(1);
        expect(persistenceCalls).toHaveLength(0);
    });

    it("validates guest AI requests and keeps account-data endpoints private", async () => {
        vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-key");
        const invalid = [
            ["POST", "/api/ai-question", { category: "invalid" }, 400],
            ["POST", "/api/evaluate", { category: "invalid" }, 400],
            ["POST", "/api/evaluate-stream", { category: "invalid" }, 400],
            ["POST", "/api/interview-chat", {}, 400],
            ["POST", "/api/interview-evaluation", {}, 409],
            ["POST", "/api/chat-buddy", {}, 400],
            ["POST", "/api/transcribe", undefined, 503]
        ];
        for (const [method, path, body, status] of invalid) {
            expect((await requestJson(path, method, body)).status, path).toBe(status);
        }
        expect((await requestJson("/api/data/sessions", "GET")).status).toBe(401);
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
            ["DELETE", "/api/auth/account"]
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
            expect(response.status, path).toBe(path === "/api/interview-evaluation" ? 409 : 400);
        }
        expect(upstream).not.toHaveBeenCalled();
    });
});
