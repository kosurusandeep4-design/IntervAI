"use strict";

const { describe, expect, it, vi } = require("vitest");
const { createInterviewPersistence, DEFAULT_TTL_MS } = require("./interview-persistence");

describe("durable interview persistence", () => {
    it("creates, loads, and updates an authenticated interview state", async () => {
        const rows = new Map();
        const request = vi.fn(async (path, options = {}) => {
            const url = new URL(path, "https://supabase.example.test");
            if (options.method === "POST") {
                rows.set(options.body.id, options.body);
                return { response: { ok: true }, data: null };
            }
            if (options.method === "PATCH") {
                const id = url.searchParams.get("id").slice(3);
                const userId = url.searchParams.get("user_id").slice(3);
                const row = rows.get(id);
                if (!row || row.user_id !== userId) return { response: { ok: true }, data: [] };
                row.state = options.body.state;
                return { response: { ok: true }, data: [{ id }] };
            }
            const id = url.searchParams.get("id").slice(3);
            const userId = url.searchParams.get("user_id").slice(3);
            const row = rows.get(id);
            return {
                response: { ok: true },
                data: row && row.user_id === userId ? [{ state: row.state }] : []
            };
        });
        const now = 1_800_000_000_000;
        const persistence = createInterviewPersistence({ request, now: () => now });
        const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        const accessToken = "user-access-token";
        const initialState = { number: 1, followUps: 0, step: 0, finished: false, history: [] };

        const token = await persistence.create(userId, initialState, accessToken);
        expect(token).toMatch(/^[0-9a-f]{64}$/);
        expect(rows.get(token).expires_at).toBe(new Date(now + DEFAULT_TTL_MS).toISOString());
        expect(request.mock.calls[0][1].accessToken).toBe(accessToken);

        expect(await persistence.load(token, userId, accessToken)).toEqual(initialState);
        const nextState = { ...initialState, number: 2, step: 1 };
        expect(await persistence.save(token, userId, nextState, accessToken)).toBe(true);
        expect(await persistence.load(token, userId, accessToken)).toEqual(nextState);
        expect(await persistence.load(token, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", accessToken)).toBeNull();
    });

    it("rejects malformed tokens without making a database request", async () => {
        const request = vi.fn();
        const persistence = createInterviewPersistence({ request });
        expect(await persistence.load("../other-user", "user", "token")).toBeNull();
        expect(await persistence.save("bad-token", "user", {}, "token")).toBe(false);
        expect(request).not.toHaveBeenCalled();
    });

    it("fails closed when Supabase cannot persist state", async () => {
        const request = vi.fn().mockResolvedValue({ response: { ok: false }, data: null });
        const persistence = createInterviewPersistence({ request });
        await expect(persistence.create("user", {}, "token")).rejects.toThrow("Could not persist");
        await expect(persistence.load("a".repeat(64), "user", "token")).rejects.toThrow("Could not load");
        await expect(persistence.save("a".repeat(64), "user", {}, "token")).rejects.toThrow("Could not save");
    });
});
