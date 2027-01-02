import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
"use strict";

const { createAuthRateLimiter } = require("./auth");

function makeResponse() {
    return {
        headers: {},
        statusCode: 200,
        body: null,
        setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; }
    };
}

function request(limiter, ip) {
    const response = makeResponse();
    let continued = false;
    limiter({ ip, socket: { remoteAddress: ip } }, response, () => {
        continued = true;
    });
    return { response, continued };
}

describe("authentication rate limiter", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2027-01-02T12:00:00Z"));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("limits repeated requests from one IP and sets Retry-After", () => {
        const limiter = createAuthRateLimiter({ limit: 2, windowMs: 60_000 });
        expect(request(limiter, "192.0.2.1").continued).toBe(true);
        expect(request(limiter, "192.0.2.1").continued).toBe(true);

        const blocked = request(limiter, "192.0.2.1");
        expect(blocked.continued).toBe(false);
        expect(blocked.response.statusCode).toBe(429);
        expect(blocked.response.headers["retry-after"]).toBe("60");
    });

    it("bounds tracked IPs and reclaims expired entries", () => {
        const limiter = createAuthRateLimiter({
            limit: 2,
            windowMs: 60_000,
            maxEntries: 2
        });

        expect(request(limiter, "192.0.2.1").continued).toBe(true);
        expect(request(limiter, "192.0.2.2").continued).toBe(true);

        const capacityBlocked = request(limiter, "192.0.2.3");
        expect(capacityBlocked.continued).toBe(false);
        expect(capacityBlocked.response.statusCode).toBe(429);
        expect(capacityBlocked.response.headers["retry-after"]).toBe("60");

        vi.advanceTimersByTime(60_000);
        expect(request(limiter, "192.0.2.3").continued).toBe(true);
    });
});
