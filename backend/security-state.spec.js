import { describe, expect, it } from "vitest";
const { createExpiringStore } = require("./security-state");
const { parseQuestion, createInterviewService } = require("./interview-state");

describe("server security state", () => {
    it("expires grants, prevents cross-account access and consumes once", () => {
        let now = 0;
        const store = createExpiringStore({ ttl: 10, now: () => now });
        const token = store.issue("a", true);
        expect(store.consume(token, "b")).toBeNull();
        expect(store.consume(token, "a")).toBe(true);
        expect(store.consume(token, "a")).toBeNull();
        const expired = store.issue("a", true);
        now = 10;
        expect(store.get(expired, "a")).toBeNull();
    });

    it("rejects unstructured, coaching and repeated interviewer questions", () => {
        expect(() => parseQuestion("not JSON")).toThrow();
        expect(() => parseQuestion('{"question":"Feedback: strong answer. Why?","followUp":false}')).toThrow();
        expect(() => parseQuestion('{"question":"Why? How?","followUp":false}')).toThrow();
        expect(() => parseQuestion('{"question":"Great answer. What would you change?","followUp":false}')).toThrow();
        expect(() => parseQuestion('{"question":"Why?","followUp":false}', ["Why?"])).toThrow();
        expect(() => parseQuestion('{"question":"Why?","followUp":true}', [], false)).toThrow();
        expect(parseQuestion('{"question":"","followUp":false}', [], false, true).question).toBe("");
    });


    it("aborts interview question generation when the client disconnects", async () => {
        let closeHandler;
        let capturedSignal;
        const service = createInterviewService({
            roles: ["Developer"],
            levels: ["Fresher"],
            buildEvaluationPrompt: () => "evaluation",
            askAI: (_prompt, _system, options) => {
                capturedSignal = options.signal;
                return new Promise((_resolve, reject) => {
                    options.signal.addEventListener("abort", () => {
                        reject(Object.assign(new Error("Aborted"), { code: "REQUEST_ABORTED" }));
                    }, { once: true });
                });
            }
        });
        const result = {};
        const res = {
            destroyed: false,
            writableEnded: false,
            on(event, handler) { if (event === "close") closeHandler = handler; return this; },
            off(event, handler) { if (event === "close" && closeHandler === handler) closeHandler = null; return this; },
            status(code) { result.status = code; return this; },
            json(body) { result.body = body; this.writableEnded = true; return this; }
        };
        const pending = service.chat({
            user: { id: "guest-local" },
            body: { action: "start", category: "Technical", jobRole: "Developer", experienceLevel: "Fresher" }
        }, res);

        expect(capturedSignal).toBeInstanceOf(AbortSignal);
        res.destroyed = true;
        closeHandler?.();
        await pending;
        expect(capturedSignal.aborted).toBe(true);
        expect(result.body).toBeUndefined();
    });

    it("aborts completed interview evaluation when the client disconnects", async () => {
        let evaluationSignal;
        let closeHandler;
        let questionNumber = 0;
        const service = createInterviewService({
            roles: ["Developer"],
            levels: ["Fresher"],
            buildEvaluationPrompt: () => "evaluation",
            askAI: (_prompt, _system, options) => {
                if (!options.responseSchema) {
                    evaluationSignal = options.signal;
                    return new Promise((_resolve, reject) => {
                        options.signal.addEventListener("abort", () => {
                            reject(Object.assign(new Error("Aborted"), { code: "REQUEST_ABORTED" }));
                        }, { once: true });
                    });
                }
                questionNumber += 1;
                return JSON.stringify({ question: "How would you solve problem " + questionNumber + "?", followUp: false });
            }
        });
        const context = { category: "Technical", jobRole: "Developer", experienceLevel: "Fresher" };
        const call = async (method, body, res = {}) => {
            const result = {};
            const response = Object.assign({
                destroyed: false,
                writableEnded: false,
                on(event, handler) { if (event === "close") closeHandler = handler; return this; },
                off(event, handler) { if (event === "close" && closeHandler === handler) closeHandler = null; return this; },
                status(code) { result.status = code; return this; },
                json(data) { result.body = data; this.writableEnded = true; return this; }
            }, res);
            await service[method]({ user: { id: "guest-local" }, body }, response);
            return result;
        };

        const start = await call("chat", { ...context, action: "start" });
        for (let step = 0; step < 9; step += 1) {
            await call("chat", { ...context, action: "answer", interviewToken: start.body.interviewToken, step, answer: "Candidate answer" });
        }
        const last = await call("chat", { ...context, action: "answer", interviewToken: start.body.interviewToken, step: 9, answer: "Final answer" });
        expect(last.body.finished).toBe(true);

        const result = {};
        const response = {
            destroyed: false,
            writableEnded: false,
            on(event, handler) { if (event === "close") closeHandler = handler; return this; },
            off(event, handler) { if (event === "close" && closeHandler === handler) closeHandler = null; return this; },
            status(code) { result.status = code; return this; },
            json(data) { result.body = data; this.writableEnded = true; return this; }
        };
        const pending = service.evaluate({ user: { id: "guest-local" }, body: { interviewToken: start.body.interviewToken } }, response);
        for (let attempt = 0; attempt < 10 && !evaluationSignal; attempt += 1) await Promise.resolve();
        expect(evaluationSignal).toBeInstanceOf(AbortSignal);
        response.destroyed = true;
        closeHandler?.();
        await pending;
        expect(evaluationSignal.aborted).toBe(true);
        expect(result.body).toBeUndefined();
    });

    it("binds interview progress to its owner and permits a final follow-up", async () => {
        let questions = 0;
        const service = createInterviewService({
            roles: ["Developer"], levels: ["Fresher"], buildEvaluationPrompt: () => "evaluation",
            askAI: async (prompt, _system, options) => {
                if (!options.responseSchema) return "Evaluation";
                const data = JSON.parse(prompt);
                if (data.instruction.includes("follow-up if needed") && questions === 10) {
                    questions++;
                    return JSON.stringify({ question: "What detail would you add?", followUp: true });
                }
                if (data.instruction.includes("follow-up if needed")) return JSON.stringify({ question: "", followUp: false });
                questions++;
                return JSON.stringify({ question: "How would you solve problem " + questions + "?", followUp: false });
            }
        });
        const context = { category: "Technical", jobRole: "Developer", experienceLevel: "Fresher" };
        const call = async (method, user, body) => {
            const result = {};
            const res = { status(code) { result.status = code; return this; }, json(data) { result.body = data; return this; } };
            await service[method]({ user: { id: user }, body }, res);
            return result;
        };
        const start = await call("chat", "a", { ...context, action: "start" });
        const token = start.body.interviewToken;
        expect((await call("chat", "b", { ...context, action: "answer", interviewToken: token, step: 0, answer: "B" })).status).toBe(409);
        for (let step = 0; step < 10; step++) {
            const result = await call("chat", "a", { ...context, action: "answer", interviewToken: token, step, answer: "A" });
            expect(result.body.finished).toBe(false);
        }
        const done = await call("chat", "a", { ...context, action: "answer", interviewToken: token, step: 10, answer: "Detail" });
        expect(done.body.finished).toBe(true);
        expect((await call("evaluate", "b", { interviewToken: token })).status).toBe(409);
        expect((await call("evaluate", "a", { interviewToken: token })).body.evaluation).toBe("Evaluation");
    });
});
