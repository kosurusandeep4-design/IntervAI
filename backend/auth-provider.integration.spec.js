"use strict";

const express = require("express");
const crypto = require("node:crypto");
const { beforeAll, afterAll, describe, expect, it } = require("vitest");
const { mountAuthRoutes } = require("./auth");

const configured = Boolean(
    process.env.SUPABASE_URL &&
    process.env.SUPABASE_PUBLISHABLE_KEY &&
    process.env.SUPABASE_SERVICE_ROLE_KEY
);
const integration = describe.skipIf(!configured);

integration("Supabase Auth provider integration", () => {
    const supabaseUrl = process.env.SUPABASE_URL.replace(/\/+$/, "");
    const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const email = `intervai-ci-${crypto.randomUUID()}@example.test`;
    const password = `Phase3-Test!${crypto.randomBytes(16).toString("hex")}`;

    let server;
    let siteUrl;
    let userId;
    let cookieHeader;

    async function adminRequest(path, method, body) {
        return fetch(`${supabaseUrl}${path}`, {
            method,
            headers: {
                apikey: serviceRoleKey,
                Authorization: `Bearer ${serviceRoleKey}`,
                ...(body ? { "Content-Type": "application/json" } : {})
            },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
    }

    function responseCookies(response) {
        if (typeof response.headers.getSetCookie === "function") {
            return response.headers.getSetCookie();
        }
        const value = response.headers.get("set-cookie");
        return value ? [value] : [];
    }

    beforeAll(async () => {
        const app = express();
        app.use(express.json({ limit: "1mb" }));
        mountAuthRoutes(app);

        server = await new Promise((resolve, reject) => {
            const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
            instance.once("error", reject);
        });
        siteUrl = `http://127.0.0.1:${server.address().port}`;
        process.env.NODE_ENV = "test";
        process.env.SITE_URL = siteUrl;

        const created = await adminRequest("/auth/v1/admin/users", "POST", {
            email,
            password,
            email_confirm: true,
            user_metadata: { full_name: "IntervAI CI Test" }
        });
        if (!created.ok) {
            throw new Error(`Could not create disposable Supabase Auth test user (HTTP ${created.status}).`);
        }
        const user = await created.json();
        userId = user.id;
    }, 30000);

    afterAll(async () => {
        if (userId) {
            const deleted = await adminRequest(`/auth/v1/admin/users/${userId}`, "DELETE");
            if (!deleted.ok) {
                throw new Error(`Could not remove disposable Supabase Auth test user (HTTP ${deleted.status}).`);
            }
        }
        if (server) {
            await new Promise(resolve => server.close(resolve));
        }
    }, 30000);

    it("logs in, verifies the server session, and refreshes an expired access cookie", async () => {
        const login = await fetch(`${siteUrl}/api/auth/login`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Origin: siteUrl
            },
            body: JSON.stringify({ email, password, remember: false })
        });

        expect(login.status).toBe(200);
        const loginBody = await login.json();
        expect(loginBody.user.id).toBe(userId);
        expect(loginBody.user.fullName).toBe("IntervAI CI Test");

        const cookies = responseCookies(login).map(value => value.split(";")[0]);
        cookieHeader = cookies.filter(Boolean).join("; ");
        expect(cookieHeader).toContain("intervai_access=");
        expect(cookieHeader).toContain("intervai_refresh=");
        expect(responseCookies(login).every(value => /HttpOnly/i.test(value))).toBe(true);

        const session = await fetch(`${siteUrl}/api/auth/session`, {
            headers: { Cookie: cookieHeader }
        });
        expect(session.status).toBe(200);
        expect((await session.json()).user.id).toBe(userId);
        expect(session.headers.get("cache-control")).toBe("no-store");

        const refreshOnly = cookies
            .filter(value => value && !value.startsWith("intervai_access="))
            .join("; ");
        const refreshed = await fetch(`${siteUrl}/api/auth/session`, {
            headers: { Cookie: refreshOnly }
        });
        expect(refreshed.status).toBe(200);
        expect((await refreshed.json()).user.id).toBe(userId);
        expect(responseCookies(refreshed).some(value => value.startsWith("intervai_access="))).toBe(true);
    }, 30000);

    it("rejects a cross-origin login before contacting Supabase Auth", async () => {
        const response = await fetch(`${siteUrl}/api/auth/login`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Origin: "https://attacker.example"
            },
            body: JSON.stringify({ email, password })
        });
        expect(response.status).toBe(403);
    });
});
