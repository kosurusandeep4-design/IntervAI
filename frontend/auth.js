"use strict";

(() => {
    const LOCAL_KEYS = [
        "intervai.sessions.v1",
        "intervai.preferences.v1",
        "intervai.chat.v1",
        "intervai.active-session.v1",
        "intervai.cloud-excluded.v1"
    ];
    const screenTitles = {
        dashboard: "Dashboard",
        practice: "Practice Mode",
        interview: "Interview Mode",
        analytics: "Analytics",
        history: "History",
        achievements: "Achievements",
        chat: "AI Coach",
        settings: "Settings"
    };
    const achievementDefinitions = [
        ["first-session", "First steps", "Complete your first evaluated practice or interview.", sessions => sessions.length >= 1],
        ["five-practices", "Practice routine", "Complete a five-question Practice Mode session.", sessions => sessions.some(item => item.type === "practice")],
        ["first-interview", "Interview ready", "Complete a ten-question Interview Mode session.", sessions => sessions.some(item => item.type === "interview")],
        ["three-sessions", "Building momentum", "Complete three sessions.", sessions => sessions.length >= 3],
        ["score-eight", "Strong performance", "Average at least 8 / 10 across three scored sessions.", sessions => {
            const scored = sessions.filter(item => Number.isFinite(item.score));
            return scored.length >= 3 && scored.reduce((sum, item) => sum + item.score, 0) / scored.length >= 8;
        }],
        ["three-day-streak", "Consistent practice", "Complete sessions on three consecutive days.", sessions => hasThreeDayStreak(sessions)]
    ];
    let activeUser = null;
    let accountPreferences = {};
    let sessions = [];
    let currentScreen = "dashboard";

    function byId(id) {
        return document.getElementById(id);
    }

    function showAuthView(view) {
        document.querySelectorAll("[data-auth-view]").forEach(section => {
            section.hidden = section.dataset.authView !== view;
        });
    }

    function setFormStatus(id, message, isError = false) {
        const element = byId(id);
        if (!element) return;
        element.textContent = message || "";
        element.classList.toggle("is-error", isError);
    }

    function notify(message, error = false) {
        const notice = byId("app-notice");
        if (!notice) return;
        notice.hidden = !message;
        notice.textContent = message || "";
        notice.classList.toggle("is-error", Boolean(error));
    }

    async function request(path, options = {}) {
        let response;
        try {
            response = await fetch(path, {
                credentials: "same-origin",
                ...options,
                headers: {
                    ...(options.body ? { "Content-Type": "application/json" } : {}),
                    ...(activeUser ? { "X-IntervAI-Account": activeUser.id } : {}),
                    ...(options.headers || {})
                }
            });
        } catch (_error) {
            throw new Error("Network unavailable. Check your connection and try again.");
        }

        if (response.status === 204) return null;
        let data;
        try {
            data = await response.json();
        } catch (_error) {
            throw new Error("The server returned an unreadable response.");
        }
        if (!response.ok) {
            if (response.status === 401) {
                throw new Error(data.error || "Your session has expired. Please sign in again.");
            }
            throw new Error(data.error || "The request could not be completed.");
        }
        return data;
    }

    function localSessions() {
        try {
            const saved = JSON.parse(window.intervaiStorage.getItem("intervai.sessions.v1") || "null");
            if (!saved || saved.version !== 1 || !Array.isArray(saved.sessions)) return [];
            return saved.sessions.filter(isSessionShape);
        } catch (_error) {
            return [];
        }
    }

    async function syncLocalSessions(local, userId) {
        let imported = 0;
        const batchSize = 10;
        for (let offset = 0; offset < local.length; offset += batchSize) {
            if (activeUser?.id !== userId) throw new Error("The signed-in account has changed.");
            const result = await request("/api/data/sessions/sync", {
                method: "POST",
                body: JSON.stringify({
                    sessions: local.slice(offset, offset + batchSize)
                })
            });
            imported += Number(result?.imported) || 0;
        }
        return imported;
    }

    function isSessionShape(session) {
        return Boolean(
            session &&
            typeof session.id === "string" &&
            ["practice", "interview"].includes(session.type) &&
            ["HR", "Technical", "Java"].includes(session.category) &&
            typeof session.jobRole === "string" &&
            typeof session.experienceLevel === "string" &&
            typeof session.completedAt === "string" &&
            Number.isFinite(Date.parse(session.completedAt)) &&
            Number.isFinite(session.durationSeconds) &&
            Array.isArray(session.answers) &&
            session.answers.length >= (session.type === "practice" ? 5 : 10) &&
            session.answers.every(answer =>
                answer &&
                typeof answer.question === "string" &&
                typeof answer.answer === "string" &&
                typeof answer.evaluation === "string" &&
                (answer.score === null ||
                    (Number.isFinite(answer.score) && answer.score >= 0 && answer.score <= 10))
            ) &&
            typeof session.evaluation === "string" &&
            session.evaluation.trim() &&
            (session.score === null ||
                (Number.isFinite(session.score) && session.score >= 0 && session.score <= 10))
        );
    }

    function setUser(user) {
        activeUser = user;
        const fullName = user.fullName || user.email?.split("@")[0] || "Candidate";
        const shortName = fullName.trim().split(/\s+/)[0] || "Candidate";
        byId("sidebar-user-name").textContent = fullName;
        byId("sidebar-user-email").textContent = user.email || "";
        byId("sidebar-avatar").textContent = shortName.slice(0, 1).toUpperCase();
        byId("dashboard-user-name").textContent = shortName;
        byId("topbar-account-email").textContent = user.email || "";
        byId("settings-full-name").value = user.fullName || "";
        byId("settings-email").value = user.email || "";
    }

    function showApp(user) {
        window.intervaiStorage.setUser(user.id);
        byId("import-legacy-data").hidden = !window.intervaiStorage.canClaimLegacy(LOCAL_KEYS);
        setUser(user);
        byId("auth-shell").hidden = true;
        byId("app-shell").hidden = false;
        window.intervaiAccountReady = false;
        document.body.classList.add("is-authenticated");
        window.dispatchEvent(new CustomEvent("intervai:authenticated", { detail: { user } }));
    }

    function showLogin() {
        activeUser = null;
        window.intervaiStorage.setUser(null);
        sessions = [];
        accountPreferences = {};
        window.intervaiRemoteSessions = [];
        window.dispatchEvent(new CustomEvent("intervai:signed-out"));
        window.intervaiAccountReady = false;
        byId("app-shell").hidden = true;
        byId("auth-shell").hidden = false;
        document.body.classList.remove("is-authenticated");
        showAuthView("login");
    }

    function markAccountReady() {
        if (!activeUser) return;
        window.intervaiAccountReady = true;
        window.dispatchEvent(new CustomEvent("intervai:account-ready"));
    }

    async function loadRemoteSessions() {
        const all = [];
        for (let offset = 0; ; offset += 50) {
            const data = await request(`/api/data/sessions?offset=${offset}`);
            if (!Array.isArray(data.sessions)) throw new Error("Invalid account history response.");
            all.push(...data.sessions);
            if (data.sessions.length < 50) return all;
        }
    }

    function readCloudExclusions() {
        try {
            const ids = JSON.parse(window.intervaiStorage.getItem("intervai.cloud-excluded.v1") || "[]");
            return new Set(Array.isArray(ids) ? ids : []);
        } catch {
            return new Set();
        }
    }

    async function loadAccountData({ migrateLocal = true } = {}) {
        const loadingUserId = activeUser?.id;
        byId("sync-status").textContent = "Loading account data…";
        let remoteSessions = Array.isArray(window.intervaiRemoteSessions) ? window.intervaiRemoteSessions.slice() : [];
        let accountDataLoaded = false;
        try {
            const results = await Promise.all([
                loadRemoteSessions(),
                request("/api/data/preferences")
            ]);
            if (activeUser?.id !== loadingUserId) return;
            remoteSessions = results[0].filter(isSessionShape);
            accountPreferences = results[1].preferences || {};
            accountDataLoaded = true;
        } catch (error) {
            if (activeUser?.id !== loadingUserId) return;
            if (error.message.includes("session has expired") ||
                error.message.includes("Sign in to continue")) {
                showLogin();
                setFormStatus("login-status", error.message, true);
                return;
            }
            byId("sync-status").textContent = "Account sync unavailable";
            notify(`${error.message} Your browser-local records have not been removed.`, true);
        }

        if (activeUser?.id !== loadingUserId) return;
        const local = localSessions();
        const localPrefs = readLocalPreferences();
        const migratePreferences = {};
        ["category", "jobRole", "experienceLevel", "theme", "language"]
            .forEach(key => {
                if (accountPreferences[key] === undefined &&
                    localPrefs[key] !== undefined) {
                    migratePreferences[key] = localPrefs[key];
                }
            });
        if (accountDataLoaded && Object.keys(migratePreferences).length) {
            try {
                const result = await request("/api/data/preferences", {
                    method: "PUT",
                    body: JSON.stringify({
                        preferences: { ...accountPreferences, ...migratePreferences }
                    })
                });
                if (activeUser?.id !== loadingUserId) return;
                accountPreferences = result.preferences || {
                    ...accountPreferences,
                    ...migratePreferences
                };
            } catch (error) {
                notify(`${error.message} Your browser preferences remain unchanged.`, true);
            }
        }
        const seen = new Set(remoteSessions.map(item => item.id));
        const merged = [...remoteSessions];
        local.forEach(item => {
            if (!seen.has(item.id)) merged.push(item);
        });
        merged.sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt));
        sessions = merged;
        window.intervaiRemoteSessions = remoteSessions;
        window.dispatchEvent(new CustomEvent("intervai:sessions-loaded", {
            detail: { sessions: sessions.slice(), remoteSessions: remoteSessions.slice() }
        }));
        applyPreferences();
        renderDashboard();
        renderAnalytics();
        renderAchievements();

        if (accountDataLoaded) {
            if (remoteSessions.length || !local.length) {
                byId("sync-status").textContent = "Account data synced";
            } else {
                byId("sync-status").textContent = "Local records ready to migrate";
            }
        }

        const excluded = readCloudExclusions();
        const remoteIds = new Set(remoteSessions.map(item => item.id));
        const eligibleLocal = local.filter(item => !excluded.has(item.id) && !remoteIds.has(item.id));
        if (eligibleLocal.length && migrateLocal && accountDataLoaded) {
            let imported = 0;
            try {
                imported = await syncLocalSessions(eligibleLocal, loadingUserId);
                if (activeUser?.id !== loadingUserId) return;
                const syncedIds = new Set(remoteSessions.map(item => item.id));
                const synchronizedSessions = [...remoteSessions];
                eligibleLocal.forEach(item => {
                    if (!syncedIds.has(item.id)) synchronizedSessions.push(item);
                });
                window.intervaiRemoteSessions = synchronizedSessions;
                sessions = [...synchronizedSessions, ...local.filter(item => !synchronizedSessions.some(remote => remote.id === item.id))]
                    .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
                window.dispatchEvent(new CustomEvent("intervai:sessions-loaded", {
                    detail: {
                        sessions: sessions.slice(),
                        remoteSessions: synchronizedSessions.slice()
                    }
                }));
                renderDashboard();
                renderAnalytics();
                renderAchievements();
                byId("sync-status").textContent = imported
                    ? `${imported} local ${imported === 1 ? "report" : "reports"} copied to account`
                    : "Account data synced";
                notify(imported
                    ? "Browser-local reports were copied to your account. The original browser records remain here."
                    : "Your browser-local reports were already synchronized.");
            } catch (error) {
                byId("sync-status").textContent = imported
                    ? `${imported} reports copied; migration incomplete`
                    : "Local reports not migrated";
                notify(`${error.message} ${imported} report(s) may already be in the account; all original browser records remain available.`, true);
            }
        }
    }

    function applyPreferences() {
        const local = readLocalPreferences();
        const prefs = { ...local, ...accountPreferences };
        if (prefs.category) {
            document.querySelectorAll("[data-category]").forEach(card => {
                card.setAttribute("aria-pressed", String(card.dataset.category === prefs.category));
            });
        }
        if (prefs.jobRole) byId("job-role").value = prefs.jobRole;
        if (prefs.experienceLevel) byId("experience-level").value = prefs.experienceLevel;
        if (prefs.theme) byId("theme-preference").value = prefs.theme;
        if (prefs.language) byId("language-preference").value = prefs.language;
        document.documentElement.dataset.theme = prefs.theme || "light";
        window.dispatchEvent(new CustomEvent("intervai:preferences-loaded", { detail: prefs }));
    }

    function readLocalPreferences() {
        try {
            const parsed = JSON.parse(window.intervaiStorage.getItem("intervai.preferences.v1") || "null");
            if (!parsed) return {};
            if (
                parsed.version !== 1 ||
                !["", "HR", "Technical", "Java"].includes(parsed.category) ||
                !["Java Developer", "Frontend Developer", "Backend Developer", "Data Analyst", "Full Stack Developer"]
                    .includes(parsed.jobRole) ||
                !["Fresher", "Intermediate", "Experienced"]
                    .includes(parsed.experienceLevel) ||
                typeof parsed.onboardingComplete !== "boolean" ||
                (parsed.theme !== undefined &&
                    !["light", "dark", "system"].includes(parsed.theme)) ||
                (parsed.language !== undefined &&
                    !["en", "en-IN"].includes(parsed.language))
            ) {
                return {};
            }
            return parsed;
        } catch (_error) {
            return {};
        }
    }

    function saveLocalPreferences(prefs) {
        try {
            const existing = readLocalPreferences();
            window.intervaiStorage.setItem("intervai.preferences.v1", JSON.stringify({
                ...existing,
                version: 1,
                ...prefs
            }));
        } catch (_error) {
            setFormStatus("preferences-status", "Browser storage is unavailable; these preferences were not saved locally.", true);
        }
    }

    function formatDate(value) {
        return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(value));
    }

    function renderDashboard() {
        const scored = sessions.filter(item => Number.isFinite(item.score));
        const average = scored.length
            ? scored.reduce((sum, item) => sum + item.score, 0) / scored.length
            : null;
        const answers = sessions.reduce((sum, item) => sum + item.answers.length, 0);
        byId("dashboard-session-count").textContent = String(sessions.length);
        byId("dashboard-average-score").textContent = average === null ? "—" : `${average.toFixed(1)}`;
        byId("dashboard-score-context").textContent = average === null
            ? "No scored sessions yet"
            : `Out of 10 across ${scored.length} evaluated sessions`;
        byId("dashboard-answer-count").textContent = String(answers);
        byId("dashboard-streak").textContent = `${calculateStreak(sessions)}d`;
        const recent = byId("dashboard-recent-sessions");
        recent.replaceChildren();
        if (!sessions.length) {
            const empty = document.createElement("p");
            empty.className = "compact-session-empty";
            empty.textContent = "Your completed reports will appear here.";
            recent.appendChild(empty);
        } else {
            sessions.slice(0, 4).forEach(item => {
                const row = document.createElement("div");
                row.className = "compact-session-row";
                const copy = document.createElement("span");
                const title = document.createElement("strong");
                title.textContent = `${item.type === "practice" ? "Practice" : "Interview"} · ${item.jobRole}`;
                const detail = document.createElement("small");
                detail.textContent = `${item.category} · ${formatDate(item.completedAt)}`;
                copy.append(title, detail);
                const score = document.createElement("span");
                score.className = "compact-session-score";
                score.textContent = item.score === null ? "No score" : `${item.score.toFixed(1)} / 10`;
                row.append(copy, score);
                recent.appendChild(row);
            });
        }
        renderScoreChart();
        const recommendation = sessions.find(item => item.evaluation);
        byId("coach-focus-copy").textContent = recommendation
            ? recommendation.evaluation.slice(0, 210)
            : "Complete an evaluated session to receive a recommendation based on your real feedback.";
    }

    function renderScoreChart() {
        const chart = byId("dashboard-score-chart");
        const empty = byId("dashboard-chart-empty");
        chart.replaceChildren();
        const recent = sessions.filter(item => Number.isFinite(item.score)).slice(0, 7).reverse();
        empty.hidden = recent.length > 0;
        chart.hidden = recent.length === 0;
        recent.forEach(item => {
            const bar = document.createElement("div");
            bar.className = "score-chart-bar";
            const fill = document.createElement("span");
            fill.style.height = `${Math.max(4, item.score * 10)}%`;
            fill.setAttribute("aria-label", `${item.score.toFixed(1)} out of 10`);
            const label = document.createElement("small");
            label.textContent = formatDate(item.completedAt);
            bar.append(fill, label);
            chart.appendChild(bar);
        });
    }

    function calculateStreak(items) {
        const daySet = new Set(items.map(item => new Date(item.completedAt).toDateString()));
        const cursor = new Date();
        if (!daySet.has(cursor.toDateString())) cursor.setDate(cursor.getDate() - 1);
        let count = 0;
        while (daySet.has(cursor.toDateString())) {
            count += 1;
            cursor.setDate(cursor.getDate() - 1);
        }
        return count;
    }

    function hasThreeDayStreak(items) {
        const days = new Set(items.map(item => new Date(item.completedAt).toDateString()));
        return items.some(item => {
            const day = new Date(item.completedAt);
            day.setDate(day.getDate() - 1);
            if (!days.has(day.toDateString())) return false;
            day.setDate(day.getDate() - 1);
            return days.has(day.toDateString());
        });
    }

    function renderAnalytics() {
        const root = byId("intervai-analytics-content");
        if (!root) return;
        root.replaceChildren();
        const scored = sessions.filter(item => Number.isFinite(item.score));
        const practiceCount = sessions.filter(item => item.type === "practice").length;
        const interviewCount = sessions.filter(item => item.type === "interview").length;
        const average = scored.length
            ? (scored.reduce((sum, item) => sum + item.score, 0) / scored.length).toFixed(1)
            : "Not available";
        const summary = document.createElement("div");
        summary.className = "dashboard-kpis";
        [
            ["Completed sessions", String(sessions.length)],
            ["Evaluated average", average === "Not available" ? average : `${average} / 10`],
            ["Practice sessions", String(practiceCount)],
            ["Mock interviews", String(interviewCount)]
        ].forEach(([label, value]) => {
            const card = document.createElement("article");
            card.className = "kpi-card";
            const name = document.createElement("span");
            name.textContent = label;
            const number = document.createElement("strong");
            number.textContent = value;
            card.append(name, number);
            summary.appendChild(card);
        });
        const detail = document.createElement("section");
        detail.className = "panel";
        const heading = document.createElement("h3");
        heading.textContent = "Score history";
        const list = document.createElement("div");
        list.className = "compact-session-list";
        scored.slice(0, 10).forEach(item => {
            const row = document.createElement("div");
            row.className = "compact-session-row";
            const label = document.createElement("span");
            label.textContent = `${item.type === "practice" ? "Practice" : "Interview"} · ${item.jobRole} · ${formatDate(item.completedAt)}`;
            const value = document.createElement("strong");
            value.textContent = `${item.score.toFixed(1)} / 10`;
            row.append(label, value);
            list.appendChild(row);
        });
        if (!scored.length) {
            const empty = document.createElement("p");
            empty.className = "compact-session-empty";
            empty.textContent = "No completed scored sessions are saved yet.";
            list.appendChild(empty);
        }
        detail.append(heading, list);
        root.append(summary, detail);
        if (typeof window.intervaiRenderInsights === "function") window.intervaiRenderInsights();
    }

    function renderAchievements() {
        const list = byId("achievements-list");
        if (!list) return;
        list.replaceChildren();
        const earnedCount = achievementDefinitions.filter(([, , , predicate]) => predicate(sessions)).length;
        byId("achievement-xp").textContent = `${earnedCount} / ${achievementDefinitions.length}`;
        const streak = calculateStreak(sessions);
        byId("achievement-streak").textContent = `${streak}-day active streak`;
        achievementDefinitions.forEach(([id, title, description, predicate]) => {
            const earned = predicate(sessions);
            const card = document.createElement("article");
            card.className = `achievement-card${earned ? " is-earned" : ""}`;
            card.dataset.achievementId = id;
            const status = document.createElement("span");
            status.className = "achievement-status";
            status.textContent = earned ? "Earned" : "In progress";
            const heading = document.createElement("strong");
            heading.textContent = title;
            const copy = document.createElement("p");
            copy.textContent = description;
            card.append(status, heading, copy);
            list.appendChild(card);
        });
    }

    function showScreen(name, updateHash = true) {
        if (!screenTitles[name]) return;
        currentScreen = name;
        document.querySelectorAll("[data-app-screen]").forEach(screen => {
            const active = screen.dataset.appScreen === name;
            screen.hidden = !active;
            screen.classList.toggle("is-visible", active);
        });
        document.querySelectorAll("[data-screen-target]").forEach(button => {
            const active = button.dataset.screenTarget === name;
            button.classList.toggle("is-active", active);
            if (button.classList.contains("nav-item")) {
                if (active) button.setAttribute("aria-current", "page");
                else button.removeAttribute("aria-current");
            }
        });
        byId("screen-title").textContent = screenTitles[name];
        byId("app-shell").classList.remove("mobile-nav-open");
        byId("mobile-menu-button").setAttribute("aria-expanded", "false");
        byId("mobile-nav-scrim").hidden = true;
        if (updateHash && location.hash !== `#${name}`) history.pushState(null, "", `#${name}`);
    }

    function bindNavigation() {
        document.querySelectorAll("[data-screen-target]").forEach(button => {
            button.addEventListener("click", () => showScreen(button.dataset.screenTarget));
        });
        byId("mobile-menu-button").addEventListener("click", () => {
            const shell = byId("app-shell");
            const opened = shell.classList.toggle("mobile-nav-open");
            byId("mobile-menu-button").setAttribute("aria-expanded", String(opened));
            byId("mobile-nav-scrim").hidden = !opened;
            if (opened) document.querySelector(".app-nav .nav-item")?.focus();
        });
        byId("mobile-nav-scrim").addEventListener("click", () => {
            byId("app-shell").classList.remove("mobile-nav-open");
            byId("mobile-menu-button").setAttribute("aria-expanded", "false");
            byId("mobile-nav-scrim").hidden = true;
            byId("mobile-menu-button").focus();
        });
        document.addEventListener("keydown", event => {
            if (event.key === "Escape" && byId("app-shell").classList.contains("mobile-nav-open")) {
                byId("mobile-nav-scrim").click();
            }
        });
        window.addEventListener("popstate", () => {
            const name = location.hash.slice(1);
            showScreen(screenTitles[name] ? name : "dashboard", false);
        });
        const requested = location.hash.slice(1);
        if (screenTitles[requested]) showScreen(requested, false);
    }

    async function handleAuthForm(formId, statusId, endpoint, getBody, onSuccess) {
        const form = byId(formId);
        form.addEventListener("submit", async event => {
            event.preventDefault();
            setFormStatus(statusId, "");
            const submit = form.querySelector('[type="submit"]');
            submit.disabled = true;
            try {
                const data = await request(endpoint, {
                    method: "POST",
                    body: JSON.stringify(getBody(new FormData(form)))
                });
                await onSuccess(data);
            } catch (error) {
                setFormStatus(statusId, error.message, true);
            } finally {
                submit.disabled = false;
            }
        });
    }

    function bindAuthentication() {
        document.querySelectorAll("[data-auth-show]").forEach(button => {
            button.addEventListener("click", () => showAuthView(button.dataset.authShow));
        });
        document.querySelectorAll("[data-toggle-password]").forEach(button => {
            button.addEventListener("click", () => {
                const input = byId(button.dataset.togglePassword);
                const reveal = input.type === "password";
                input.type = reveal ? "text" : "password";
                button.textContent = reveal ? "Hide" : "Show";
                button.setAttribute("aria-label", `${reveal ? "Hide" : "Show"} password`);
            });
        });
        handleAuthForm("login-form", "login-status", "/api/auth/login", form => ({
            email: form.get("email"),
            password: form.get("password"),
            remember: byId("remember-session").checked
        }), async data => {
            showApp(data.user);
            showScreen("dashboard");
            await loadAccountData();
            markAccountReady();
        });
        handleAuthForm("signup-form", "signup-status", "/api/auth/signup", form => {
            if (form.get("password") !== form.get("confirmPassword")) {
                throw new Error("Passwords do not match.");
            }
            return {
                fullName: form.get("fullName"),
                email: form.get("email"),
                password: form.get("password")
            };
        }, async data => {
            if (!data.requiresEmailVerification) {
                const session = await request("/api/auth/session");
                if (session?.user) {
                    showApp(session.user);
                    await loadAccountData();
                    markAccountReady();
                    return;
                }
            }
            byId("auth-message-title").textContent = "Check your email";
            byId("auth-message-copy").textContent = data.message || "If this address can be registered, check your inbox for a verification link.";
            showAuthView("message");
        });
        handleAuthForm("recovery-form", "recovery-status", "/api/auth/recovery", form => ({
            email: form.get("email")
        }), async data => {
            byId("auth-message-title").textContent = "Check your email";
            byId("auth-message-copy").textContent = data.message;
            showAuthView("message");
        });

        byId("reset-form").addEventListener("submit", async event => {
            event.preventDefault();
            const form = event.currentTarget;
            setFormStatus("reset-status", "");
            const password = form.elements.password.value;
            if (password !== form.elements.confirmPassword.value) {
                setFormStatus("reset-status", "Passwords do not match.", true);
                return;
            }
            const button = form.querySelector('[type="submit"]');
            button.disabled = true;
            try {
                await request("/api/auth/password", {
                    method: "POST",
                    body: JSON.stringify({ password })
                });
                let logoutWarning = "";
                try {
                    await request("/api/auth/logout", { method: "POST" });
                } catch {
                    logoutWarning = " Sign out of any remaining session before continuing.";
                }
                history.replaceState(null, "", "/");
                showLogin();
                setFormStatus("login-status", "Password updated. You can now sign in." + logoutWarning);
            } catch (error) {
                setFormStatus("reset-status", error.message, true);
            } finally {
                button.disabled = false;
            }
        });

        const params = new URLSearchParams(location.search);
        const authMessage = params.get("auth");
        if (location.pathname === "/reset-password") {
            showAuthView("reset");
        } else if (authMessage === "verification-error") {
            setFormStatus("login-status", "The verification link is invalid or expired. Request a new one and try again.", true);
            history.replaceState(null, "", "/");
        } else if (authMessage === "verified") {
            setFormStatus("login-status", "Email verified. Sign in to continue.");
            history.replaceState(null, "", "/");
        }
    }

    function bindSettings() {
        byId("profile-form").addEventListener("submit", async event => {
            event.preventDefault();
            setFormStatus("profile-status", "");
            try {
                const data = await request("/api/auth/profile", {
                    method: "PUT",
                    body: JSON.stringify({ fullName: byId("settings-full-name").value })
                });
                setUser(data.user);
                setFormStatus("profile-status", "Profile updated.");
            } catch (error) {
                setFormStatus("profile-status", error.message, true);
            }
        });

        byId("save-preferences").addEventListener("click", async () => {
            const prefs = {
                category: document.querySelector('[data-category][aria-pressed="true"]')?.dataset.category || "",
                jobRole: byId("job-role").value,
                experienceLevel: byId("experience-level").value,
                theme: byId("theme-preference").value,
                language: byId("language-preference").value
            };
            saveLocalPreferences(prefs);
            try {
                await request("/api/data/preferences", {
                    method: "PUT",
                    body: JSON.stringify({ preferences: prefs })
                });
                accountPreferences = prefs;
                byId("preferences-status").textContent = "Preferences saved to your account and this browser.";
                document.documentElement.dataset.theme = prefs.theme;
            } catch (error) {
                setFormStatus("preferences-status", `${error.message} Preferences remain in this browser.`, true);
            }
        });

        byId("import-legacy-data").addEventListener("click", async () => {
            if (!window.confirm("Import older records from this browser into this account? Only continue if these records belong to you.")) return;
            try {
                window.intervaiStorage.claimLegacy(LOCAL_KEYS);
                byId("import-legacy-data").hidden = true;
                window.dispatchEvent(new CustomEvent("intervai:authenticated", { detail: { user: activeUser } }));
                await loadAccountData();
                notify("Older browser records were copied where no account-specific copy existed. Original records remain in this browser.");
            } catch (error) {
                notify(error.message || "Browser records could not be imported.", true);
            }
        });

        byId("delete-cloud-history").addEventListener("click", async () => {
            if (!window.confirm("Delete all interview reports from your account? Browser-local copies are not removed.")) return;
            try {
                // Record exclusions before deletion so a later sign-in cannot re-import these copies.
                const local = localSessions();
                const excluded = readCloudExclusions();
                local.forEach(item => excluded.add(item.id));
                window.intervaiStorage.setItem("intervai.cloud-excluded.v1", JSON.stringify([...excluded]));
                try {
                    await request("/api/data/sessions", { method: "DELETE" });
                } catch (error) {
                    throw new Error(`${error.message} Deletion could not be confirmed. Local copies remain excluded from automatic sync.`);
                }
                sessions = local;
                window.intervaiRemoteSessions = [];
                window.dispatchEvent(new CustomEvent("intervai:sessions-loaded", {
                    detail: { sessions: sessions.slice(), remoteSessions: [] }
                }));
                renderDashboard();
                renderAnalytics();
                renderAchievements();
                notify("Account interview history deleted. Browser-local copies remain.");
            } catch (error) {
                notify(error.message, true);
            }
        });

        byId("clear-local-data-settings").addEventListener("click", () => {
            if (!window.confirm("Clear browser-local reports, preferences, chat, and unfinished drafts? Account data will not be deleted.")) return;
            try {
                LOCAL_KEYS.forEach(key => window.intervaiStorage.removeItem(key));
                window.dispatchEvent(new CustomEvent("intervai:local-data-cleared"));
                sessions = window.intervaiRemoteSessions || [];
                window.dispatchEvent(new CustomEvent("intervai:sessions-loaded", {
                    detail: { sessions: sessions.slice(), remoteSessions: sessions.slice() }
                }));
                renderDashboard();
                renderAnalytics();
                renderAchievements();
                notify("Browser-local data cleared. Account data remains unchanged.");
            } catch (_error) {
                notify("Browser storage could not be cleared.", true);
            }
        });

        byId("delete-account").addEventListener("click", async () => {
            if (window.prompt("Type DELETE to permanently delete your account and account-stored data.") !== "DELETE") return;
            try {
                await request("/api/auth/account", { method: "DELETE" });
                showLogin();
                notify("Account deletion was requested successfully.");
            } catch (error) {
                notify(error.message, true);
            }
        });

        byId("logout-button").addEventListener("click", async () => {
            try {
                await request("/api/auth/logout", { method: "POST" });
                showLogin();
            } catch (error) {
                notify(error.message, true);
                if (error.message.includes("cookies were cleared")) showLogin();
            }
        });
    }

    function bindHistoryFilters() {
        const apply = () => {
            const search = byId("history-search").value.trim().toLowerCase();
            const mode = byId("history-mode-filter").value;
            document.querySelectorAll("#recent-activity-list .activity-row").forEach(row => {
                const textMatches = !search || row.textContent.toLowerCase().includes(search);
                const modeMatches = mode === "all" || row.textContent.toLowerCase().includes(mode);
                row.hidden = !textMatches || !modeMatches;
            });
        };
        byId("history-search").addEventListener("input", apply);
        byId("history-mode-filter").addEventListener("change", apply);
    }

    async function saveCompletedSessionToAccount(event) {
        const session = event.detail?.session;
        if (!activeUser || !isSessionShape(session)) return;

        try {
            const result = await request("/api/data/sessions/sync", {
                method: "POST",
                body: JSON.stringify({ sessions: [session] })
            });
            await loadAccountData({ migrateLocal: false });
            notify(result?.imported
                ? "Completed report saved to your account."
                : "This completed report is already saved to your account.");
        } catch (error) {
            const locallySaved = event.detail?.locallySaved ||
                localSessions().some(item => item.id === session.id);
            notify(locallySaved
                ? `The report could not be saved to your account: ${error.message} Browser-local data remains available.`
                : `The report could not be saved to your account or this browser: ${error.message}`, true);
        }
    }

    async function initialize() {
        bindNavigation();
        bindAuthentication();
        bindSettings();
        bindHistoryFilters();
        window.addEventListener("intervai:session-completed", saveCompletedSessionToAccount);

        try {
            const result = await request("/api/auth/session");
            if (!result?.user) throw new Error("Sign in to continue.");
            if (location.pathname === "/reset-password") {
                showAuthView("reset");
                return;
            }
            showApp(result.user);
            showScreen(screenTitles[currentScreen] ? currentScreen : "dashboard", false);
            await loadAccountData();
            markAccountReady();
        } catch (error) {
            showLogin();
            if (location.pathname === "/reset-password") {
                history.replaceState(null, "", "/");
                setFormStatus("login-status", "This reset link is invalid or expired. Request a new one.", true);
                return;
            }
            if (error.message.includes("not configured")) {
                const notice = byId("auth-configuration-notice");
                notice.hidden = false;
                notice.textContent = "Account access is not configured on this server yet. A project administrator must configure Supabase before sign-up or sign-in can work.";
            } else if (!error.message.includes("Sign in to continue") &&
                !error.message.includes("session is invalid") &&
                !error.message.includes("session has expired")) {
                setFormStatus("login-status", error.message, true);
            }
        }
    }

    window.intervaiAuth = {
        request,
        showScreen,
        getUser: () => activeUser,
        getSessions: () => sessions.slice(),
        reloadAccountData: loadAccountData
    };
    window.intervaiShowScreen = showScreen;
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
})();
