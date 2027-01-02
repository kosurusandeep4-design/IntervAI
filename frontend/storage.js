"use strict";

// Browser storage is scoped to the signed-in account or the local guest workspace. Legacy keys remain untouched.
(() => {
    let userId = null;
    let generation = 0;
    let controller = new AbortController();
    window.intervaiScope = {
        reset() { controller.abort(); controller = new AbortController(); generation += 1; },
        capture() {
            const current = generation;
            return { signal: controller.signal, isCurrent: () => current === generation };
        }
    };
    window.intervaiSafety = {
        async loadPages(fetchPage) {
            const all = [];
            for (let offset = 0; ;) {
                const page = await fetchPage(offset);
                if (!Array.isArray(page)) throw new Error("Invalid account history response.");
                if (!page.length) return all;
                all.push(...page);
                offset += page.length;
            }
        },
        completeEvaluation(done, text) { return done === true && typeof text === "string" && Boolean(text.trim()); },
        async readEvaluationStream(reader, onToken) {
            const decoder = new TextDecoder();
            let buffer = "", evaluation = "", finished = false;
            function event(block) {
                const lines = block.split(/\r?\n/);
                const name = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
                const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("\n");
                if (!data) return;
                if (name === "error") throw new Error("Streaming evaluation failed. Please retry.");
                if (data === "[DONE]") { finished = true; return; }
                const parsed = JSON.parse(data);
                if (parsed.error) throw new Error(parsed.error);
                if (typeof parsed.token === "string") {
                    evaluation += parsed.token;
                    if (evaluation.length > 60000) throw new Error("Evaluation exceeded the size limit.");
                    onToken(evaluation);
                }
            }
            try {
                while (!finished) {
                    const { value, done } = await reader.read();
                    if (done) { buffer += decoder.decode(); break; }
                    buffer += decoder.decode(value, { stream: true });
                    const blocks = buffer.split(/\r?\n\r?\n/);
                    buffer = blocks.pop() || "";
                    for (const block of blocks) { event(block); if (finished) break; }
                }
                if (!finished && buffer.trim()) event(buffer);
                if (!window.intervaiSafety.completeEvaluation(finished, evaluation)) throw new Error("Evaluation stream ended early or was empty. Please retry.");
                return evaluation;
            } finally {
                try { await reader.cancel(); } catch {}
                reader.releaseLock?.();
            }
        },
        escapeAttribute(text) {
            return String(text ?? "").replace(/[&<>"']/g, c => ({
                "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
            })[c]);
        },
        bindMobileNavigation(shell, button, scrim, media) {
            function close() {
                shell.classList.remove("mobile-nav-open");
                button.setAttribute("aria-expanded", "false");
                button.setAttribute("aria-label", "Open navigation");
                scrim.hidden = true;
            }
            button.addEventListener("click", () => {
                const opened = shell.classList.toggle("mobile-nav-open");
                button.setAttribute("aria-expanded", String(opened));
                button.setAttribute("aria-label", opened ? "Close navigation" : "Open navigation");
                scrim.hidden = !opened;
                if (opened) {
                    shell.querySelector(".app-sidebar [data-screen-target]")?.focus({ preventScroll: true });
                }
            });
            shell.addEventListener("keydown", event => {
                if (!shell.classList.contains("mobile-nav-open") || event.key !== "Tab") return;
                const sidebar = shell.querySelector(".app-sidebar");
                const items = [...sidebar.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')];
                if (!items.length) return;
                const first = items[0];
                const last = items[items.length - 1];
                const activeIndex = items.indexOf(event.target);
                if (event.shiftKey && (activeIndex === 0 || activeIndex === -1)) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && (activeIndex === items.length - 1 || activeIndex === -1)) {
                    event.preventDefault();
                    first.focus();
                }
            });
            scrim.addEventListener("click", () => { close(); button.focus(); });
            media.addEventListener("change", event => { if (!event.matches) close(); });
            return close;
        }
    };

    function scopedKey(key) {
        return userId ? `intervai.account.${userId}.${key}` : null;
    }

    window.intervaiStorage = {
        setUser(id) {
            userId = typeof id === "string" && /^[a-zA-Z0-9-]+$/.test(id) ? id : null;
        },
        getItem(key) {
            const scoped = scopedKey(key);
            return scoped ? window.localStorage.getItem(scoped) : null;
        },
        setItem(key, value) {
            const scoped = scopedKey(key);
            if (!scoped) throw new Error("Sign in before saving browser data.");
            window.localStorage.setItem(scoped, value);
        },
        removeItem(key) {
            const scoped = scopedKey(key);
            if (scoped) window.localStorage.removeItem(scoped);
        },
        readLegacy(key) { return window.localStorage.getItem(key); },
        removeLegacy(keys) {
            keys.forEach(key => window.localStorage.removeItem(key));
            window.localStorage.removeItem("intervai.legacy-claim.v1");
        },
        hasLegacy(keys) {
            try { return Boolean(userId) && keys.some(key => window.localStorage.getItem(key) !== null); }
            catch { return false; }
        }
    };
})();
