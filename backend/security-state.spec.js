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
