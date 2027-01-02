"use strict";

const { createExpiringStore } = require("./security-state");
const { createHash } = require("node:crypto");
const recoveryGrants = createExpiringStore({ ttl: 10 * 60_000 });
const RECOVERY_COOKIE = "intervai_recovery";

function legacyReportId(userId, id) {
    if (typeof id !== "string" || !id || id.length > 256) return null;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return id;
    const hex = createHash("sha256").update(JSON.stringify(["intervai-legacy-v1", userId, id])).digest("hex").slice(0, 32).split("");
    hex[12] = "8";
    hex[16] = "8";
    const h = hex.join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const SESSION_COOKIE = "intervai_access";
const REFRESH_COOKIE = "intervai_refresh";
const SESSION_MAX_AGE_MS = 60 * 60 * 1000;
const REFRESH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SAVED_SESSIONS = 50;

const allowedCategories = new Set(["HR", "Technical", "Java"]);
const allowedRoles = new Set([
    "Java Developer",
    "Frontend Developer",
    "Backend Developer",
    "Data Analyst",
    "Full Stack Developer"
]);
const allowedExperienceLevels = new Set([
    "Fresher",
    "Intermediate",
    "Experienced"
]);

function getSupabaseConfig() {
    const rawUrl = process.env.SUPABASE_URL;
    const publishableKey =
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY;

    if (!rawUrl || !publishableKey) return null;

    let url;
    try {
        url = new URL(rawUrl);
    } catch (error) {
        throw new Error("SUPABASE_URL must be a valid URL.");
    }

    if (
        url.protocol !== "https:" &&
        !["localhost", "127.0.0.1"].includes(url.hostname)
    ) {
        throw new Error("SUPABASE_URL must use HTTPS.");
    }

    return {
        url: url.origin,
        publishableKey
    };
}

function cookieOptions() {
    return {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production" || /^https:\/\//i.test(process.env.SITE_URL || ""),
        sameSite: "lax",
        path: "/"
    };
}

function readCookie(req, name) {
    const cookieHeader = req.headers.cookie || "";
    const prefix = `${name}=`;
    const cookie = cookieHeader
        .split(";")
        .map(part => part.trim())
        .find(part => part.startsWith(prefix));

    if (!cookie) return "";

    try {
        return decodeURIComponent(cookie.slice(prefix.length));
    } catch (error) {
        return "";
    }
}

function setSessionCookies(res, session, remember = true) {
    if (
        !session ||
        typeof session.access_token !== "string" ||
        typeof session.refresh_token !== "string"
    ) {
        throw new Error("The authentication provider returned an invalid session.");
    }

    const options = cookieOptions();
    const expiresIn = Number(session.expires_in);
    const accessAge = Number.isFinite(expiresIn)
        ? Math.max(60_000, Math.min(expiresIn * 1000, SESSION_MAX_AGE_MS))
        : SESSION_MAX_AGE_MS;

    res.cookie(SESSION_COOKIE, session.access_token, {
        ...options,
        ...(remember ? { maxAge: accessAge } : {})
    });
    res.cookie(REFRESH_COOKIE, session.refresh_token, {
        ...options,
        ...(remember ? { maxAge: REFRESH_MAX_AGE_MS } : {})
    });
    res.cookie("intervai_remember", remember ? "1" : "0", {
        ...options,
        ...(remember ? { maxAge: REFRESH_MAX_AGE_MS } : {})
    });
}

function clearSessionCookies(res) {
    const options = cookieOptions();
    res.clearCookie(SESSION_COOKIE, options);
    res.clearCookie(REFRESH_COOKIE, options);
    res.clearCookie("intervai_remember", options);
    res.clearCookie(RECOVERY_COOKIE, options);
}

function clearRecoveryCookie(res) {
    res.clearCookie(RECOVERY_COOKIE, cookieOptions());
}

function getSiteUrl(req) {
    const configuredSiteUrl = process.env.SITE_URL;
    if (configuredSiteUrl) {
        let parsed;
        try {
            parsed = new URL(configuredSiteUrl);
        } catch (error) {
            throw new Error("SITE_URL must be a valid URL.");
        }

        if (
            parsed.protocol !== "https:" &&
            !["localhost", "127.0.0.1"].includes(parsed.hostname)
        ) {
            throw new Error("SITE_URL must use HTTPS.");
        }

        return parsed.origin;
    }

    if (process.env.NODE_ENV === "production") {
        throw new Error("SITE_URL must be configured for production authentication.");
    }

    const host = req.get("host") || "";
    if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host)) {
        throw new Error("Set SITE_URL to the local application origin.");
    }
    return `http://${host}`;
}

function requireSameOrigin(req, res, next) {
    const origin = req.get("origin");
    if (!origin) {
        if (["cross-site", "same-site"].includes(req.get("sec-fetch-site"))) {
            return res.status(403).json({ error: "Cross-origin requests are not allowed." });
        }
        return next();
    }

    try {
        if (new URL(origin).origin !== getSiteUrl(req)) {
            return res.status(403).json({
                error: "Cross-origin requests are not allowed."
            });
        }
    } catch (error) {
        return res.status(403).json({
            error: "The request origin could not be verified."
        });
    }

    return next();
}

async function supabaseRequest(path, {
    method = "GET",
    body,
    accessToken,
    serviceRole = false,
    prefer
} = {}) {
    const config = getSupabaseConfig();
    if (!config) {
        throw new Error("Authentication is not configured on this server.");
    }

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (serviceRole && !serviceRoleKey) {
        throw new Error(
            "Account deletion requires a server-side SUPABASE_SERVICE_ROLE_KEY."
        );
    }

    const apiKey = serviceRole ? serviceRoleKey : config.publishableKey;
    const headers = {
        apikey: apiKey
    };

    if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
    } else if (serviceRole) {
        headers.Authorization = `Bearer ${serviceRoleKey}`;
    }
    if (body !== undefined) {
        headers["Content-Type"] = "application/json";
    }
    if (prefer) headers.Prefer = prefer;

    const response = await fetch(`${config.url}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000)
    });

    const responseText = await response.text();
    let data = null;
    if (responseText) {
        try {
            data = JSON.parse(responseText);
        } catch (error) {
            throw new Error("The authentication provider returned invalid JSON.");
        }
    }

    return { response, data };
}

function authFailure(res, error, fallbackMessage) {
    if (error.message.includes("not configured")) {
        return res.status(503).json({ error: error.message });
    }

    console.error("Authentication provider request failed:", error.message);
    return res.status(503).json({ error: fallbackMessage });
}

function createAuthRateLimiter({
    limit = 12,
    windowMs = 60_000,
    maxEntries = 10_000
} = {}) {
    const requestsByIp = new Map();

    return (req, res, next) => {
        const now = Date.now();
        const key = req.ip || req.socket.remoteAddress || "unknown";
        const current = requestsByIp.get(key);

        if (!current || current.resetAt <= now) {
            if (!current && requestsByIp.size >= maxEntries) {
                for (const [ip, entry] of requestsByIp) {
                    if (entry.resetAt <= now) requestsByIp.delete(ip);
                }
            }

            if (!current && requestsByIp.size >= maxEntries) {
                const earliestReset = Math.min(
                    ...Array.from(requestsByIp.values(), entry => entry.resetAt)
                );
                res.setHeader(
                    "Retry-After",
                    String(Math.max(1, Math.ceil((earliestReset - now) / 1000)))
                );
                return res.status(429).json({
                    error: "Too many authentication requests. Please try again shortly."
                });
            }

            requestsByIp.set(key, {
                count: 1,
                resetAt: now + windowMs
            });
            return next();
        }

        if (current.count >= limit) {
            res.setHeader(
                "Retry-After",
                String(Math.max(1, Math.ceil((current.resetAt - now) / 1000)))
            );
            return res.status(429).json({
                error: "Too many authentication requests. Please try again shortly."
            });
        }

        current.count += 1;
        return next();
    };
}

const limitAuthRequests = createAuthRateLimiter();

function getAuthRedirect(req, nextPath) {
    const siteUrl = getSiteUrl(req);
    return `${siteUrl}/auth/callback?next=${encodeURIComponent(nextPath)}`;
}

function safeCallbackPath(value, type) {
    if (type === "recovery") return "/reset-password";
    return value === "/" ? "/" : "/";
}

function publicUser(user) {
    return {
        id: user.id,
        email: user.email,
        fullName: user.user_metadata?.full_name || ""
    };
}

function isValidSavedAnswer(answer) {
    return Boolean(
        answer &&
        typeof answer.question === "string" &&
        answer.question.trim() &&
        answer.question.length <= 4000 &&
        typeof answer.answer === "string" &&
        answer.answer.trim() &&
        answer.answer.length <= 12000 &&
        typeof answer.evaluation === "string" &&
        answer.evaluation.length <= 12000 &&
        (answer.score === null ||
            (Number.isFinite(answer.score) &&
                answer.score >= 0 &&
                answer.score <= 10))
    );
}

function isValidSavedSession(session) {
    const minAnswers = session?.type === "practice" ? 5 : 10;

    return Boolean(
        session &&
        typeof session.id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(session.id) &&
        ["practice", "interview"].includes(session.type) &&
        allowedCategories.has(session.category) &&
        allowedRoles.has(session.jobRole) &&
        allowedExperienceLevels.has(session.experienceLevel) &&
        typeof session.completedAt === "string" &&
        Number.isFinite(Date.parse(session.completedAt)) &&
        Number.isFinite(session.durationSeconds) &&
        session.durationSeconds >= 0 &&
        Array.isArray(session.answers) &&
        session.answers.length >= minAnswers &&
        session.answers.length <= 30 &&
        session.answers.every(isValidSavedAnswer) &&
        typeof session.evaluation === "string" &&
        session.evaluation.trim() &&
        session.evaluation.length <= 60_000 &&
        (session.score === null ||
            (Number.isFinite(session.score) &&
                session.score >= 0 &&
                session.score <= 10))
    );
}

async function authenticate(req, res, next) {
    res.set("Cache-Control", "no-store");
    let config;
    try {
        config = getSupabaseConfig();
    } catch (error) {
        return authFailure(
            res,
            error,
            "Authentication is temporarily unavailable."
        );
    }
    if (!config) {
        return res.status(503).json({
            error: "Authentication is not configured on this server."
        });
    }

    let accessToken = readCookie(req, SESSION_COOKIE);
    const refreshToken = readCookie(req, REFRESH_COOKIE);
    if (!accessToken && !refreshToken) {
        return res.status(401).json({
            error: "Sign in to continue."
        });
    }

    try {
        if (!accessToken && refreshToken) {
            const refreshed = await supabaseRequest(
                "/auth/v1/token?grant_type=refresh_token",
                {
                    method: "POST",
                    body: { refresh_token: refreshToken }
                }
            );
            if (!refreshed.response.ok) {
                clearSessionCookies(res);
                return res.status(401).json({
                    error: "Your session has expired. Please sign in again."
                });
            }
            setSessionCookies(res, refreshed.data, readCookie(req, "intervai_remember") !== "0");
            accessToken = refreshed.data.access_token;
        }

        let verified = await supabaseRequest("/auth/v1/user", {
            accessToken
        });

        if (verified.response.status === 401 && refreshToken) {
            const refreshed = await supabaseRequest(
                "/auth/v1/token?grant_type=refresh_token",
                {
                    method: "POST",
                    body: { refresh_token: refreshToken }
                }
            );
            if (!refreshed.response.ok) {
                clearSessionCookies(res);
                return res.status(401).json({
                    error: "Your session has expired. Please sign in again."
                });
            }
            setSessionCookies(res, refreshed.data, readCookie(req, "intervai_remember") !== "0");
            accessToken = refreshed.data.access_token;
            verified = await supabaseRequest("/auth/v1/user", {
                accessToken
            });
        }

        if (
            !verified.response.ok ||
            !verified.data ||
            typeof verified.data.id !== "string"
        ) {
            clearSessionCookies(res);
            return res.status(401).json({
                error: "Your session is invalid. Please sign in again."
            });
        }

        req.user = publicUser(verified.data);
        req.authAccessToken = accessToken;
        return next();
    } catch (error) {
        return authFailure(
            res,
            error,
            "We could not verify your session. Please try again."
        );
    }
}

function requireAccountMatch(req, res, next) {
    if (!req.get("x-intervai-account")) {
        return res.status(428).json({ error: "This page is outdated. Reload it to continue safely." });
    }
    if (req.get("x-intervai-account") !== req.user.id) {
        return res.status(409).json({
            error: "The signed-in account has changed. Reload the page before continuing."
        });
    }
    return next();
}

function mountAuthRoutes(app) {
    app.post("/api/auth/signup", requireSameOrigin, limitAuthRequests, async (req, res) => {
        const { fullName, email, password } = req.body || {};
        if (
            typeof fullName !== "string" ||
            !fullName.trim() ||
            fullName.trim().length > 80 ||
            typeof email !== "string" ||
            email.length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            typeof password !== "string" ||
            password.length < 12 ||
            password.length > 128
        ) {
            return res.status(400).json({
                error: "Enter a valid name and email, and use a password between 12 and 128 characters."
            });
        }

        try {
            const response = await supabaseRequest(
                `/auth/v1/signup?redirect_to=${encodeURIComponent(getAuthRedirect(req, "/"))}`,
                {
                    method: "POST",
                    body: {
                        email: email.trim().toLowerCase(),
                        password,
                        data: { full_name: fullName.trim() }
                    }
                }
            );

            if (!response.response.ok) {
                const status = response.response.status === 429 ? 429 : 400;
                return res.status(status).json({
                    error: status === 429
                        ? "Too many sign-up attempts. Please try again later."
                        : "We could not create that account. Check the details or try signing in."
                });
            }

            const session = response.data?.session ||
                (response.data?.access_token && response.data?.refresh_token ? response.data : null);
            if (session) setSessionCookies(res, session);
            return res.status(202).json({
                requiresEmailVerification: !session,
                message: session
                    ? "Account created."
                    : "If this address can be registered, check your inbox for a verification link."
            });
        } catch (error) {
            return authFailure(
                res,
                error,
                "We could not create your account right now."
            );
        }
    });

    app.post("/api/auth/login", requireSameOrigin, limitAuthRequests, async (req, res) => {
        const { email, password } = req.body || {};
        if (
            typeof email !== "string" ||
            typeof password !== "string" ||
            email.length > 254 ||
            password.length > 128
        ) {
            return res.status(400).json({
                error: "Enter your email and password."
            });
        }

        try {
            const result = await supabaseRequest(
                "/auth/v1/token?grant_type=password",
                {
                    method: "POST",
                    body: {
                        email: email.trim().toLowerCase(),
                        password
                    }
                }
            );
            if (!result.response.ok || !result.data?.user) {
                return res.status(result.response.status === 429 ? 429 : 401).json({
                    error: result.response.status === 429
                        ? "Too many sign-in attempts. Please try again shortly."
                        : "Email or password is incorrect, or the email is not verified."
                });
            }

            clearRecoveryCookie(res);
            setSessionCookies(res, result.data, req.body?.remember === true);
            return res.json({ user: publicUser(result.data.user) });
        } catch (error) {
            return authFailure(res, error, "Sign-in is temporarily unavailable.");
        }
    });

    app.post("/api/auth/recovery", requireSameOrigin, limitAuthRequests, async (req, res) => {
        const { email } = req.body || {};
        if (
            typeof email !== "string" ||
            email.length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ) {
            return res.status(400).json({
                error: "Enter a valid email address."
            });
        }

        try {
            const result = await supabaseRequest(
                `/auth/v1/recover?redirect_to=${encodeURIComponent(getAuthRedirect(req, "/reset-password"))}`,
                {
                    method: "POST",
                    body: { email: email.trim().toLowerCase() }
                }
            );
            if (!result.response.ok) {
                return res.status(result.response.status === 429 ? 429 : 503).json({
                    error: result.response.status === 429
                        ? "Too many recovery requests. Please try again later."
                        : "Password recovery is temporarily unavailable."
                });
            }
            return res.status(202).json({
                message: "If an account exists for that address, password recovery instructions will be sent."
            });
        } catch (error) {
            return authFailure(
                res,
                error,
                "Password recovery is temporarily unavailable."
            );
        }
    });

    app.get("/auth/callback", async (req, res) => {
        res.setHeader("Referrer-Policy", "no-referrer");
        const tokenHash = req.query.token_hash;
        const type = req.query.type;
        if (
            typeof tokenHash !== "string" ||
            tokenHash.length < 10 ||
            tokenHash.length > 512 ||
            !["signup", "email", "recovery"].includes(type)
        ) {
            return res.redirect("/?auth=verification-error");
        }

        try {
            const result = await supabaseRequest("/auth/v1/verify", {
                method: "POST",
                body: { token_hash: tokenHash, type }
            });
            if (!result.response.ok) {
                return res.redirect("/?auth=verification-error");
            }

            if (result.data?.access_token && result.data?.refresh_token) {
                setSessionCookies(res, result.data);
                clearRecoveryCookie(res);
                if (type === "recovery") {
                    const verified = await supabaseRequest("/auth/v1/user", {
                        accessToken: result.data.access_token
                    });
                    if (!verified.response.ok || !verified.data?.id) {
                        clearSessionCookies(res);
                        return res.redirect("/?auth=verification-error");
                    }
                    const grant = recoveryGrants.issue(verified.data.id, true);
                    res.cookie(RECOVERY_COOKIE, grant, { ...cookieOptions(), maxAge: 10 * 60_000 });
                }
            } else if (type === "recovery") {
                return res.redirect("/?auth=verification-error");
            }

            const nextPath = safeCallbackPath(req.query.next, type);
            const destination = type === "recovery"
                ? "/reset-password"
                : `${nextPath}?auth=verified`;
            return res.redirect(303, destination);
        } catch (error) {
            return authFailure(
                res,
                error,
                "We could not verify this email link."
            );
        }
    });

    app.get("/reset-password", (_req, res) => {
        res.sendFile(require("node:path").join(__dirname, "../frontend/index.html"));
    });

    app.get("/api/auth/session", authenticate, (req, res) => {
        res.json({ user: req.user });
    });

    app.get("/api/auth/recovery-state", authenticate, (req, res) => {
        if (!recoveryGrants.get(readCookie(req, RECOVERY_COOKIE), req.user.id)) {
            return res.status(403).json({ error: "This recovery link is no longer valid. Request a new one." });
        }
        return res.json({ user: req.user });
    });

    app.put(
        "/api/auth/profile",
        requireSameOrigin,
        authenticate,
        requireAccountMatch,
        async (req, res) => {
            const fullName = req.body?.fullName;
            if (
                typeof fullName !== "string" ||
                !fullName.trim() ||
                fullName.trim().length > 80
            ) {
                return res.status(400).json({
                    error: "Enter a name between 1 and 80 characters."
                });
            }

            try {
                const result = await supabaseRequest("/auth/v1/user", {
                    method: "PUT",
                    accessToken: req.authAccessToken,
                    body: { data: { full_name: fullName.trim() } }
                });
                if (!result.response.ok || !result.data?.id) {
                    return res.status(400).json({
                        error: "The profile could not be updated."
                    });
                }
                return res.json({ user: publicUser(result.data) });
            } catch (error) {
                return authFailure(res, error, "The profile could not be updated.");
            }
        }
    );

    app.post(
        "/api/auth/password",
        requireSameOrigin,
        authenticate,
        requireAccountMatch,
        async (req, res) => {
            const password = req.body?.password;
            if (
                typeof password !== "string" ||
                password.length < 12 ||
                password.length > 128
            ) {
                return res.status(400).json({
                    error: "Use a password between 12 and 128 characters."
                });
            }

            const grant = readCookie(req, RECOVERY_COOKIE);
            if (!recoveryGrants.consume(grant, req.user.id)) {
                clearRecoveryCookie(res);
                return res.status(403).json({ error: "This recovery authorization expired or belongs to another account. Request a new reset link." });
            }
            clearRecoveryCookie(res);
            try {
                const result = await supabaseRequest("/auth/v1/user", {
                    method: "PUT",
                    accessToken: req.authAccessToken,
                    body: { password }
                });
                if (!result.response.ok) {
                    return res.status(400).json({
                        error: "The password could not be updated. The reset link may have expired."
                    });
                }
                return res.json({ message: "Password updated." });
            } catch (error) {
                return authFailure(
                    res,
                    error,
                    "Password update is temporarily unavailable."
                );
            }
        }
    );

    app.post("/api/auth/logout", requireSameOrigin, authenticate, requireAccountMatch, async (req, res) => {
        const accessToken = req.authAccessToken;
        let providerError = null;

        if (accessToken) {
            try {
                const result = await supabaseRequest("/auth/v1/logout", {
                    method: "POST",
                    accessToken
                });
                if (!result.response.ok) {
                    providerError = "The provider did not revoke the remote session.";
                }
            } catch (error) {
                providerError = "The provider could not be reached to revoke the remote session.";
            }
        }

        clearSessionCookies(res);
        if (providerError) {
            return res.status(503).json({
                error: `${providerError} This browser's session cookies were cleared.`
            });
        }
        return res.status(204).end();
    });

    app.get("/api/data/sessions", authenticate, requireAccountMatch, async (req, res) => {
        const offset = Number(req.query.offset || 0);
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) {
            return res.status(400).json({ error: "Invalid session offset." });
        }
        try {
            const result = await supabaseRequest(
                "/rest/v1/interview_sessions?select=id,mode,category,job_role,experience_level,completed_at,duration_seconds,answers,score,evaluation&order=completed_at.desc,id.desc&limit=50&offset=" + offset,
                { accessToken: req.authAccessToken }
            );
            if (!result.response.ok) {
                return res.status(503).json({
                    error: "Saved sessions could not be loaded."
                });
            }
            return res.json({
                sessions: (result.data || []).map(row => ({
                    id: row.id,
                    type: row.mode,
                    category: row.category,
                    jobRole: row.job_role,
                    experienceLevel: row.experience_level,
                    completedAt: row.completed_at,
                    durationSeconds: row.duration_seconds,
                    answers: row.answers,
                    score: row.score === null ? null : Number(row.score),
                    evaluation: row.evaluation
                }))
            });
        } catch (error) {
            return authFailure(res, error, "Saved sessions could not be loaded.");
        }
    });

    app.post(
        "/api/data/sessions/sync",
        requireSameOrigin,
        authenticate,
        requireAccountMatch,
        async (req, res) => {
            const sessions = req.body?.sessions;
            if (
                !Array.isArray(sessions) ||
                sessions.length > MAX_SAVED_SESSIONS ||
                !Number.isSafeInteger(req.body?.generation) || req.body.generation < 0
            ) {
                return res.status(400).json({ error: "A valid history generation and report batch are required. Reload the page." });
            }
            const normalized = sessions.map(s => req.body.legacy === true && s && typeof s === "object"
                ? { ...s, id: legacyReportId(req.user.id, s.id) } : s);
            const accepted = normalized.filter(isValidSavedSession).filter(s => Number.isSafeInteger(s.durationSeconds));
            const valid = accepted.map(({ id, type, category, jobRole, experienceLevel, completedAt, durationSeconds, answers, score, evaluation }) =>
                ({ id, type, category, jobRole, experienceLevel, completedAt, durationSeconds, answers, score, evaluation }));
            const invalid = normalized.filter(s => !accepted.includes(s)).map(s => ({ id: typeof s?.id === "string" ? s.id : null, reason: "invalid" }));

            try {
                const result = await supabaseRequest(
                    "/rest/v1/rpc/intervai_sync_history",
                    {
                        method: "POST",
                        accessToken: req.authAccessToken,
                        body: { p_generation: req.body.generation, p_sessions: valid }
                    }
                );
                if (!result.response.ok) {
                    return res.status(503).json({
                        error: "Local records were preserved, but cloud migration did not complete."
                    });
                }
                if (result.data?.stale) return res.status(409).json({ error: "Account history changed. Reload before importing.", generation: result.data.generation });
                return res.json({ generation: result.data.generation, imported: result.data.imported || [], skipped: [...invalid, ...(result.data.skipped || [])] });
            } catch (error) {
                return authFailure(
                    res,
                    error,
                    "Local records were preserved, but cloud migration did not complete."
                );
            }
        }
    );

    app.get("/api/data/history-state", authenticate, requireAccountMatch, async (req, res) => {
        try {
            const result = await supabaseRequest("/rest/v1/rpc/intervai_history_state", {
                method: "POST", accessToken: req.authAccessToken, body: {}
            });
            if (!result.response.ok || !Number.isSafeInteger(result.data)) return res.status(503).json({ error: "History coordination is unavailable. Apply the history integrity migration to the test project." });
            return res.json({ generation: result.data });
        } catch (error) { return authFailure(res, error, "History coordination is unavailable."); }
    });

    app.delete(
        "/api/data/sessions",
        requireSameOrigin,
        authenticate,
        requireAccountMatch,
        async (req, res) => {
            try {
                const result = await supabaseRequest(
                    "/rest/v1/rpc/intervai_delete_history",
                    {
                        method: "POST",
                        accessToken: req.authAccessToken,
                        body: {}
                    }
                );
                if (!result.response.ok) {
                    return res.status(503).json({
                        error: "Cloud interview history could not be deleted."
                    });
                }
                return res.json({ generation: result.data });
            } catch (error) {
                return authFailure(res, error, "Cloud interview history could not be deleted.");
            }
        }
    );

    app.get("/api/data/preferences", authenticate, requireAccountMatch, async (req, res) => {
        try {
            const result = await supabaseRequest(
                `/rest/v1/user_preferences?select=preferences&user_id=eq.${encodeURIComponent(req.user.id)}&limit=1`,
                { accessToken: req.authAccessToken }
            );
            if (!result.response.ok) {
                return res.status(503).json({
                    error: "Account preferences could not be loaded."
                });
            }
            return res.json({
                preferences: result.data?.[0]?.preferences || null
            });
        } catch (error) {
            return authFailure(res, error, "Account preferences could not be loaded.");
        }
    });

    app.put(
        "/api/data/preferences",
        requireSameOrigin,
        authenticate,
        requireAccountMatch,
        async (req, res) => {
            const preferences = req.body?.preferences;
            const valid =
                preferences &&
                typeof preferences === "object" &&
                !Array.isArray(preferences) &&
                Object.keys(preferences).every(key =>
                    ["category", "jobRole", "experienceLevel", "theme", "language"]
                        .includes(key)
                ) &&
                (!("category" in preferences) ||
                    ["", ...allowedCategories].includes(preferences.category)) &&
                (!("jobRole" in preferences) ||
                    allowedRoles.has(preferences.jobRole)) &&
                (!("experienceLevel" in preferences) ||
                    allowedExperienceLevels.has(preferences.experienceLevel)) &&
                (!("theme" in preferences) ||
                    ["light", "dark", "system"].includes(preferences.theme)) &&
                (!("language" in preferences) ||
                    ["en", "en-IN"].includes(preferences.language));

            if (!valid) {
                return res.status(400).json({
                    error: "Account preferences are invalid."
                });
            }

            try {
                const result = await supabaseRequest(
                    "/rest/v1/user_preferences?on_conflict=user_id",
                    {
                        method: "POST",
                        accessToken: req.authAccessToken,
                        body: {
                            user_id: req.user.id,
                            preferences
                        },
                        prefer: "resolution=merge-duplicates,return=representation"
                    }
                );
                if (!result.response.ok) {
                    return res.status(503).json({
                        error: "Account preferences could not be saved."
                    });
                }
                return res.json({ preferences });
            } catch (error) {
                return authFailure(res, error, "Account preferences could not be saved.");
            }
        }
    );

    app.delete(
        "/api/auth/account",
        requireSameOrigin,
        authenticate,
        requireAccountMatch,
        async (req, res) => {
            try {
                const result = await supabaseRequest(
                    `/auth/v1/admin/users/${encodeURIComponent(req.user.id)}`,
                    {
                        method: "DELETE",
                        serviceRole: true
                    }
                );
                if (!result.response.ok) {
                    return res.status(503).json({
                        error: "The account could not be deleted. Its saved data was not intentionally changed."
                    });
                }
                clearSessionCookies(res);
                return res.status(204).end();
            } catch (error) {
                return authFailure(
                    res,
                    error,
                    "Account deletion is unavailable. No account data was intentionally changed."
                );
            }
        }
    );
}

module.exports = {
    authenticate,
    createAuthRateLimiter,
    legacyReportId,
    mountAuthRoutes,
    requireSameOrigin,
    requireAccountMatch,
    supabaseRequest
};
