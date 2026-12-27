"use strict";

const { randomBytes } = require("node:crypto");

// Ephemeral grants fail closed on restart. This deployment runs one Node process.
function createExpiringStore({ ttl = 15 * 60_000, limit = 2000, now = Date.now } = {}) {
    const entries = new Map();
    function prune() {
        for (const [key, entry] of entries) if (entry.expires <= now()) entries.delete(key);
    }
    return {
        issue(userId, value) {
            prune();
            if (entries.size >= limit) throw new Error("Too many active sessions. Please try again later.");
            const key = randomBytes(32).toString("hex");
            entries.set(key, { userId, value, expires: now() + ttl });
            return key;
        },
        get(key, userId) {
            prune();
            const entry = entries.get(key);
            return entry && entry.userId === userId ? entry.value : null;
        },
        consume(key, userId) {
            const value = this.get(key, userId);
            if (value !== null) entries.delete(key);
            return value;
        },
        remove(key) { entries.delete(key); }
    };
}

module.exports = { createExpiringStore };
