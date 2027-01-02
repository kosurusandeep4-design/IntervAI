"use strict";

const { randomBytes } = require("node:crypto");

const DEFAULT_TTL_MS = 2 * 60 * 60_000;

function createInterviewPersistence({ request, ttlMs = DEFAULT_TTL_MS, now = Date.now } = {}) {
    if (typeof request !== "function") throw new TypeError("A Supabase request function is required.");

    function endpoint(token, userId) {
        const query = new URLSearchParams({
            select: "state",
            id: `eq.${token}`,
            user_id: `eq.${userId}`,
            expires_at: `gt.${new Date(now()).toISOString()}`,
            limit: "1"
        });
        return `/rest/v1/interview_runtime_states?${query.toString()}`;
    }

    return {
        async create(userId, state, accessToken) {
            const token = randomBytes(32).toString("hex");
            const result = await request("/rest/v1/interview_runtime_states", {
                method: "POST",
                accessToken,
                body: {
                    id: token,
                    user_id: userId,
                    state,
                    expires_at: new Date(now() + ttlMs).toISOString()
                },
                prefer: "return=minimal"
            });
            if (!result.response.ok) throw new Error("Could not persist the interview session.");
            return token;
        },

        async load(token, userId, accessToken) {
            if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
            const result = await request(endpoint(token, userId), { accessToken });
            if (!result.response.ok) throw new Error("Could not load the interview session.");
            const state = result.data?.[0]?.state;
            return state && typeof state === "object" && !Array.isArray(state) ? state : null;
        },

        async save(token, userId, state, accessToken) {
            if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return false;
            const query = new URLSearchParams({
                id: `eq.${token}`,
                user_id: `eq.${userId}`,
                expires_at: `gt.${new Date(now()).toISOString()}`
            });
            const result = await request(`/rest/v1/interview_runtime_states?${query.toString()}`, {
                method: "PATCH",
                accessToken,
                body: { state },
                prefer: "return=representation"
            });
            if (!result.response.ok) throw new Error("Could not save interview progress.");
            return Array.isArray(result.data) && result.data.length === 1;
        }
    };
}

module.exports = { createInterviewPersistence, DEFAULT_TTL_MS };
