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
    let historyGeneration = null;
    let historyViewGeneration = 0;
    const scope = () => window.intervaiScope.capture();
    const stale = () => new DOMException("Account changed.", "AbortError");
    const changeKey = "intervai.account-event.v1";
    function announceChange() {
        try { localStorage.setItem(changeKey, String(Date.now()) + Math.random()); } catch {}
    }
    function observeAccount(id) {
        try {
            const key = "intervai.account-observed.v1";
            const value = id || "signed-out";
            const previous = localStorage.getItem(key);
            if (previous !== value) {
                localStorage.setItem(key, value);
                if (previous) announceChange();
            }
        } catch {}
    }
    window.addEventListener("storage", event => {
        if (event.key === changeKey) {
            showLogin();
            setFormStatus("login-status", "Account state changed in another tab. Sign in again to continue.", true);
        }
    });
    function assertCurrent(ticket) { if (!ticket.isCurrent()) throw stale(); }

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
        const ticket = scope();
        let response;
        try {
            response = await fetch(path, {
                credentials: "same-origin",
                signal: ticket.signal,
                ...options,
                headers: {
                    ...(options.body ? { "Content-Type": "application/json" } : {}),
                    ...(activeUser ? { "X-IntervAI-Account": activeUser.id } : {}),
                    ...(options.headers || {})
                }
            });
        } catch (error) {
            assertCurrent(ticket);
            if (error.name === "AbortError") throw error;
            throw new Error("Network unavailable. Check your connection and try again.");
        }
        assertCurrent(ticket);
        if (response.status === 204) return null;
        let data;
        try {
            data = await response.json();
        } catch (_error) {
            throw new Error("The server returned an unreadable response.");
        }
        assertCurrent(ticket);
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

    function readLegacyIdMap() {
        try {
            const pairs = JSON.parse(window.intervaiStorage.getItem("intervai.legacy-id-map.v1") || "[]");
            return new Map(Array.isArray(pairs) ? pairs : []);
        } catch { return new Map(); }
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

    function clearWorkspace() {
        window.intervaiScope.reset();
        const review = byId("legacy-review-dialog");
        if (review?.open) review.close();
        review?.remove();
        byId("app-shell").hidden = true;
        window.intervaiAccountReady = false;
        activeUser = null;
        window.intervaiStorage.setUser(null);
        sessions = [];
        accountPreferences = {};
        historyGeneration = null;
        historyViewGeneration += 1;
        window.intervaiRemoteSessions = [];
        window.dispatchEvent(new CustomEvent("intervai:signed-out"));
        window.dispatchEvent(new CustomEvent("intervai:sessions-loaded", { detail: { sessions: [], remoteSessions: [] } }));
        for (const id of ["sidebar-user-name", "sidebar-user-email", "sidebar-avatar", "dashboard-user-name", "topbar-account-email"]) {
            byId(id).textContent = "";
        }
        byId("history-search").value = "";
        byId("history-mode-filter").value = "all";
        renderDashboard();
        renderAnalytics();
        renderAchievements();
        byId("settings-full-name").value = "";
        byId("settings-email").value = "";
        byId("app-notice").textContent = "";
        byId("app-notice").hidden = true;
        for (const id of ["profile-status", "preferences-status", "sync-status"]) byId(id).textContent = "";
        document.documentElement.dataset.theme = "light";
    }

    function showApp(user) {
        clearWorkspace();
        window.intervaiStorage.setUser(user.id);
        byId("import-legacy-data").hidden = !(window.intervaiStorage.hasLegacy(LOCAL_KEYS) || localSessions().length);
        setUser(user);
        byId("auth-shell").hidden = true;
        document.body.classList.add("is-authenticated");
        window.dispatchEvent(new CustomEvent("intervai:authenticated", { detail: { user } }));
    }

    function showLogin() {
        clearWorkspace();
        byId("auth-shell").hidden = false;
        document.body.classList.remove("is-authenticated");
        showAuthView("login");
    }

    function markAccountReady() {
        if (!activeUser) return;
        window.intervaiAccountReady = true;
        byId("app-shell").hidden = false;
        window.dispatchEvent(new CustomEvent("intervai:account-ready"));
    }

    async function openAccount(user) {
        observeAccount(user.id);
        showApp(user);
        const ticket = scope();
        try {
            showScreen("dashboard", false);
            await loadAccountData();
            assertCurrent(ticket);
            markAccountReady();
        } catch (error) {
            if (!ticket.isCurrent()) return;
            showLogin();
            setFormStatus("login-status", "Account data could not be loaded. Please sign in again. " + error.message, true);
        }
    }

    async function loadRemoteSessions() {
        return window.intervaiSafety.loadPages(async offset => {
            const data = await request(`/api/data/sessions?offset=${offset}`);
            return data.sessions;
        });
    }

    async function loadAccountData() {
        const ticket = scope();
        const viewGeneration = historyViewGeneration;
        if (!activeUser) throw stale();
        byId("sync-status").textContent = "Loading account data…";
        const [remote, prefs, state] = await Promise.all([
            loadRemoteSessions(), request("/api/data/preferences"), request("/api/data/history-state")
        ]);
        assertCurrent(ticket);
        if (viewGeneration !== historyViewGeneration) throw stale();
        if (!Number.isSafeInteger(state.generation)) throw new Error("Invalid history state.");
        historyGeneration = state.generation;
        accountPreferences = prefs.preferences || {};
        const remoteSessions = remote.filter(isSessionShape);
        const seen = new Set(remoteSessions.map(item => item.id));
        const mappedIds = readLegacyIdMap();
        sessions = [...remoteSessions, ...localSessions().filter(item => !seen.has(item.id) && !seen.has(mappedIds.get(item.id)))]
            .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
        window.intervaiRemoteSessions = remoteSessions;
        window.dispatchEvent(new CustomEvent("intervai:sessions-loaded", {
            detail: { sessions: sessions.slice(), remoteSessions: remoteSessions.slice() }
        }));
        applyPreferences();
        renderDashboard();
        renderAnalytics();
        renderAchievements();
        byId("sync-status").textContent = "Account data loaded";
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
        const xp = sessions.reduce((sum, item) => sum + item.answers.length * 10 + (item.type === "interview" ? 25 : 0), 0);
        byId("achievement-xp").textContent = `${xp} XP`;
        byId("achievement-milestones").textContent = `${earnedCount} / ${achievementDefinitions.length} milestones earned`;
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

    function showScreen(name, updateHash = true, moveFocus = false) {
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
        const screenTitle = byId("screen-title");
        screenTitle.textContent = screenTitles[name];
        if (moveFocus) screenTitle.focus({ preventScroll: true });
        byId("app-shell").classList.remove("mobile-nav-open");
        byId("mobile-menu-button").setAttribute("aria-expanded", "false");
        byId("mobile-nav-scrim").hidden = true;
        if (updateHash && location.hash !== `#${name}`) history.pushState(null, "", `#${name}`);
    }

    function bindNavigation() {
        document.querySelectorAll("[data-screen-target]").forEach(button => {
            button.addEventListener("click", () => showScreen(button.dataset.screenTarget, true, true));
        });
        window.intervaiSafety.bindMobileNavigation(byId("app-shell"), byId("mobile-menu-button"),
            byId("mobile-nav-scrim"), window.matchMedia("(max-width: 760px)"));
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
            const ticket = scope();
            try {
                const data = await request(endpoint, {
                    method: "POST",
                    body: JSON.stringify(getBody(new FormData(form)))
                });
                assertCurrent(ticket);
                await onSuccess(data);
            } catch (error) {
                if (!ticket.isCurrent()) return;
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
            await openAccount(data.user);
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
                    await openAccount(session.user);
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
            const ticket = scope();
            try {
                await request("/api/auth/password", {
                    method: "POST",
                    body: JSON.stringify({ password })
                });
                assertCurrent(ticket);
                let logoutWarning = "";
                try {
                    await request("/api/auth/logout", { method: "POST" });
                } catch {
                    logoutWarning = " Sign out of any remaining session before continuing.";
                }
                assertCurrent(ticket);
                history.replaceState(null, "", "/");
                observeAccount(null);
                showLogin();
                setFormStatus("login-status", "Password updated. You can now sign in." + logoutWarning);
            } catch (error) {
                if (!ticket.isCurrent()) return;
                setFormStatus("reset-status", error.message, true);
            } finally {
                button.disabled = false;
            }
        });

        const params = new URLSearchParams(location.search);
        const authMessage = params.get("auth");
        if (location.pathname === "/reset-password") {
            showAuthView("login");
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
            const ticket = scope();
            try {
                const data = await request("/api/auth/profile", {
                    method: "PUT",
                    body: JSON.stringify({ fullName: byId("settings-full-name").value })
                });
                assertCurrent(ticket);
                setUser(data.user);
                setFormStatus("profile-status", "Profile updated.");
            } catch (error) {
                if (!ticket.isCurrent()) return;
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
            const ticket = scope();
            saveLocalPreferences(prefs);
            try {
                await request("/api/data/preferences", {
                    method: "PUT",
                    body: JSON.stringify({ preferences: prefs })
                });
                assertCurrent(ticket);
                accountPreferences = prefs;
                byId("preferences-status").textContent = "Preferences saved to your account and this browser.";
                document.documentElement.dataset.theme = prefs.theme;
            } catch (error) {
                if (!ticket.isCurrent()) return;
                setFormStatus("preferences-status", `${error.message} Preferences remain in this browser.`, true);
            }
        });

        byId("import-legacy-data").addEventListener("click", reviewLegacyData);

        byId("delete-cloud-history").addEventListener("click", async () => {
            if (!window.confirm("Delete all account reports across devices? Local copies remain and deleted reports cannot be automatically restored.")) return;
            const ticket = scope();
            historyViewGeneration += 1;
            try {
                const result = await request("/api/data/sessions", { method: "DELETE" });
                assertCurrent(ticket);
                historyGeneration = result.generation;
                await loadAccountData();
                assertCurrent(ticket);
                notify("Account history deleted. Browser-local copies remain.");
            } catch (error) {
                if (ticket.isCurrent()) notify(error.message, true);
            }
        });

        byId("clear-local-data-settings").addEventListener("click", clearBrowserData);
        byId("clear-legacy-data").addEventListener("click", () => {
            if (!window.confirm("Permanently delete all unscoped legacy records from this browser? They may belong to other accounts. This cannot be undone.")) return;
            try {
                announceChange();
                window.intervaiStorage.removeLegacy(LOCAL_KEYS);
                byId("import-legacy-data").hidden = !localSessions().length;
                notify("Legacy browser records removed. Account data remains unchanged.");
            } catch { notify("Some legacy records could not be removed.", true); }
        });

        function clearBrowserData() {
            if (!window.confirm("Clear browser-local reports, preferences, chat, and unfinished drafts? Account data will not be deleted.")) return;
            try {
                announceChange();
                LOCAL_KEYS.forEach(key => window.intervaiStorage.removeItem(key));
                window.intervaiStorage.removeItem("intervai.legacy-id-map.v1");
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
        }

        byId("delete-account").addEventListener("click", async () => {
            if (window.prompt("Type DELETE to permanently delete your account and account-stored data.") !== "DELETE") return;
            const ticket = scope();
            try {
                await request("/api/auth/account", { method: "DELETE" });
                assertCurrent(ticket);
                observeAccount(null);
                showLogin();
                notify("Account deletion was requested successfully.");
            } catch (error) {
                if (!ticket.isCurrent()) return;
                notify(error.message, true);
            }
        });

        byId("logout-button").addEventListener("click", async () => {
            const ticket = scope();
            try {
                await request("/api/auth/logout", { method: "POST" });
                assertCurrent(ticket);
                observeAccount(null);
                showLogin();
            } catch (error) {
                if (!ticket.isCurrent()) return;
                notify(error.message, true);
                if (error.message.includes("cookies were cleared")) { observeAccount(null); showLogin(); }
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
        const ticket = scope();
        try {
            const result = await request("/api/data/sessions/sync", {
                method: "POST",
                body: JSON.stringify({ generation: historyGeneration, sessions: [session] })
            });
            assertCurrent(ticket);
            await loadAccountData();
            assertCurrent(ticket);
            notify(result.imported.length ? "Completed report saved to your account." :
                "Report was not imported. It remains in this browser.");
        } catch (error) {
            if (!ticket.isCurrent() || error.name === "AbortError") return;
            notify("Account save failed. Your local report remains available for review and retry. " + error.message, true);
            byId("import-legacy-data").hidden = false;
        }
    }

    async function reviewLegacyData() {
        const ticket = scope();
        if (!activeUser) return;
        const dialog = document.createElement("dialog");
        dialog.id = "legacy-review-dialog";
        const heading = document.createElement("h2");
        heading.textContent = "Review browser records";
        const help = document.createElement("p");
        help.textContent = "Shared browser records may belong to someone else. Select only records you own. Originals are never changed.";
        dialog.append(heading, help);
        const entries = [];
        function read(raw) { try { return JSON.parse(raw || "null"); } catch { return null; } }
        function add(label, value, kind, source) {
            const row = document.createElement("div");
            const labelEl = document.createElement("label");
            const check = document.createElement("input");
            check.type = "checkbox";
            labelEl.append(check, document.createTextNode(" " + label));
            const details = document.createElement("details");
            const summary = document.createElement("summary");
            summary.textContent = "Review contents";
            const preview = document.createElement("pre");
            preview.style.whiteSpace = "pre-wrap";
            preview.textContent = JSON.stringify(value, null, 2);
            details.append(summary, preview);
            row.append(labelEl, details);
            dialog.append(row);
            entries.push({ check, value, kind, source, label });
        }
        const legacy = read(window.intervaiStorage.readLegacy("intervai.sessions.v1"));
        const scoped = localSessions();
        for (const [source, reports] of [["Legacy", legacy?.sessions], ["Account browser", scoped]]) {
            if (Array.isArray(reports)) reports.forEach((report, index) => add(source + " report " + (index + 1), report, "report", source));
        }
        const chat = read(window.intervaiStorage.readLegacy("intervai.chat.v1"));
        if (Array.isArray(chat?.messages)) chat.messages.forEach((message, index) => add("Legacy chat message " + (index + 1), message, "chat"));
        for (const [key, label] of [["intervai.preferences.v1", "preferences"], ["intervai.active-session.v1", "unfinished draft"]]) {
            const value = read(window.intervaiStorage.readLegacy(key));
            if (value) add("Legacy " + label, value, key);
        }
        const status = document.createElement("p");
        status.setAttribute("role", "status");
        const submit = document.createElement("button");
        submit.type = "button";
        submit.textContent = "Import selected records";
        const close = document.createElement("button");
        close.type = "button";
        close.textContent = "Close";
        close.onclick = () => dialog.close();
        dialog.addEventListener("close", () => dialog.remove(), { once: true });
        submit.onclick = async () => {
            if (!ticket.isCurrent()) return dialog.close();
            submit.disabled = true;
            const results = [];
            for (const entry of entries.filter(e => e.check.checked)) {
                if (!ticket.isCurrent()) break;
                try {
                    if (entry.kind === "report") {
                        const result = await request("/api/data/sessions/sync", { method: "POST",
                            body: JSON.stringify({ generation: historyGeneration, legacy: true, sessions: [entry.value] }) });
                        assertCurrent(ticket);
                        const mappedId = result.imported[0] || (result.skipped[0]?.reason === "exists" ? result.skipped[0].id : null);
                        if (entry.source === "Account browser" && typeof entry.value?.id === "string" && mappedId) {
                            const ids = readLegacyIdMap();
                            ids.set(entry.value.id, mappedId);
                            try { window.intervaiStorage.setItem("intervai.legacy-id-map.v1", JSON.stringify([...ids])); } catch {}
                        }
                        results.push(entry.label + (result.imported.length ? " imported" : " skipped (" + (result.skipped[0]?.reason || "invalid") + ")"));
                    } else if (entry.kind === "chat") {
                        const key = "intervai.chat.v1";
                        const existing = read(window.intervaiStorage.getItem(key)) || { version: 1, messages: [] };
                        const m = entry.value;
                        if (!m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string" ||
                            !m.content.trim() || m.content.length > 4000 || !Number.isFinite(Date.parse(m.createdAt)) ||
                            !Array.isArray(existing.messages) || existing.messages.some(x => JSON.stringify(x) === JSON.stringify(m))) {
                            results.push(entry.label + " skipped");
                        } else {
                            existing.messages.push(m);
                            window.intervaiStorage.setItem(key, JSON.stringify(existing));
                            results.push(entry.label + " imported locally");
                        }
                    } else if (window.intervaiStorage.getItem(entry.kind) !== null) {
                        results.push(entry.label + " skipped because an account copy exists");
                    } else if (entry.kind === "intervai.active-session.v1" && !window.isValidActiveSession?.(entry.value)) {
                        results.push(entry.label + " needs review because the draft is invalid");
                    } else if (entry.kind === "intervai.preferences.v1" && !validLegacyPreferences(entry.value)) {
                        results.push(entry.label + " needs review because the preferences are invalid");
                    } else {
                        window.intervaiStorage.setItem(entry.kind, JSON.stringify(entry.value));
                        results.push(entry.label + " copied locally for validation");
                    }
                } catch (error) { results.push(entry.label + " needs review: " + error.message); }
            }
            if (!ticket.isCurrent()) return dialog.close();
            status.textContent = results.join("\n") || "No records selected.";
            status.style.whiteSpace = "pre-wrap";
            submit.disabled = false;
            await loadAccountData().catch(() => {});
            if (ticket.isCurrent()) window.dispatchEvent(new CustomEvent("intervai:authenticated", { detail: { user: activeUser } }));
        };
        dialog.append(status, submit, close);
        document.body.append(dialog);
        dialog.showModal();
    }

    function validLegacyPreferences(p) {
        return p?.version === 1 && typeof p.onboardingComplete === "boolean" &&
            ["", "HR", "Technical", "Java"].includes(p.category) &&
            ["Java Developer", "Frontend Developer", "Backend Developer", "Data Analyst", "Full Stack Developer"].includes(p.jobRole) &&
            ["Fresher", "Intermediate", "Experienced"].includes(p.experienceLevel) &&
            (p.theme === undefined || ["light", "dark", "system"].includes(p.theme)) &&
            (p.language === undefined || ["en", "en-IN"].includes(p.language));
    }

    async function initialize() {
        bindNavigation();
        bindAuthentication();
        bindSettings();
        bindHistoryFilters();
        window.addEventListener("intervai:session-completed", saveCompletedSessionToAccount);

        const ticket = scope();
        try {
            const result = await request("/api/auth/session");
            assertCurrent(ticket);
            if (!result?.user) throw new Error("Sign in to continue.");
            if (location.pathname === "/reset-password") {
                const recovery = await request("/api/auth/recovery-state");
                assertCurrent(ticket);
                observeAccount(recovery.user.id);
                activeUser = recovery.user;
                showAuthView("reset");
                return;
            }
            await openAccount(result.user);
        } catch (error) {
            if (!ticket.isCurrent()) return;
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
        reloadAccountData: loadAccountData,
        clearBrowserData: () => byId("clear-local-data-settings").click()
    };
    window.intervaiShowScreen = showScreen;
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
})();
