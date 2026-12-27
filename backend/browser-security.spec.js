import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function browser(fetch) {
    class Element {
        constructor(tag = "div") {
            this.tag = tag;
            this.children = [];
            this.dataset = {};
            this.style = {};
            this.hidden = false;
            this.value = "";
            this.handlers = {};
            const classes = new Set();
            this.classList = {
                add: name => classes.add(name), remove: name => classes.delete(name),
                toggle: (name, force) => { if (force ?? !classes.has(name)) classes.add(name); else classes.delete(name); }
            };
        }
        append(...children) { this.children.push(...children); }
        appendChild(child) { this.children.push(child); }
        replaceChildren(...children) { this.children = children; }
        setAttribute(key, value) { this[key] = value; }
        addEventListener(key, fn) { this.handlers[key] = fn; }
        showModal() { this.open = true; }
        close() { this.open = false; this.handlers.close?.(); }
        remove() { this.removed = true; }
    }
    const nodes = new Map(), values = new Map(), events = [];
    const localStorage = {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
    };
    const document = {
        body: new Element("body"), documentElement: new Element("html"),
        getElementById(id) { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); },
        createElement: tag => new Element(tag),
        createTextNode: text => ({ textContent: text }),
        querySelectorAll: () => [], querySelector: () => null, addEventListener() {}
    };
    const window = { localStorage, dispatchEvent: event => events.push(event), addEventListener() {} };
    const context = { window, document, localStorage, fetch, AbortController, DOMException, TextDecoder,
        CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
        location: { hash: "", pathname: "/", search: "" }, history: { pushState() {}, replaceState() {} } };
    const read = name => readFileSync(new URL("../frontend/" + name, import.meta.url), "utf8");
    runInNewContext(read("storage.js"), context);
    // Expose the real closure functions only in this isolated test context.
    const auth = read("auth.js").replace(
        'document.addEventListener("DOMContentLoaded", initialize, { once: true });',
        'window.testApi = { openAccount, showLogin, reviewLegacyData };'
    );
    runInNewContext(auth, context);
    return { window, document, localStorage, events };
}

function response(data) { return { status: 200, ok: true, json: async () => data }; }
function emptyAccount(path) {
    if (path.startsWith("/api/data/sessions?")) return response({ sessions: [] });
    if (path === "/api/data/preferences") return response({ preferences: {} });
    if (path === "/api/data/history-state") return response({ generation: 0 });
    throw new Error("Unexpected request " + path);
}

describe("account UI isolation", () => {
    it("retains XP alongside milestones for completed reports", async () => {
        const report = { id: "r", type: "interview", category: "HR", jobRole: "Java Developer",
            experienceLevel: "Fresher", completedAt: "2026-01-01T00:00:00Z", durationSeconds: 10,
            answers: Array(10).fill({ question: "Q", answer: "A", evaluation: "", score: null }), score: 8, evaluation: "E" };
        const b = browser(async path => path === "/api/data/sessions?offset=0"
            ? response({ sessions: [report] }) : emptyAccount(path));
        await b.window.testApi.openAccount({ id: "a", fullName: "Account A" });
        expect(b.document.getElementById("achievement-xp").textContent).toBe("125 XP");
        expect(b.document.getElementById("achievement-milestones").textContent).toContain("milestones earned");
    });

    it("keeps the workspace hidden and ignores a pending response after switching accounts", async () => {
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        const b = browser(async (path, options) => {
            if (options.headers["X-IntervAI-Account"] === "a") {
                await pending;
                if (path.startsWith("/api/data/sessions?")) return response({ sessions: [{
                    id: "private-a", type: "practice", category: "HR", jobRole: "Java Developer",
                    experienceLevel: "Fresher", completedAt: "2026-01-01T00:00:00Z", durationSeconds: 10,
                    answers: Array(5).fill({ question: "Q", answer: "A", evaluation: "E", score: 8 }),
                    score: 8, evaluation: "Private A"
                }] });
            }
            return emptyAccount(path);
        });
        const first = b.window.testApi.openAccount({ id: "a", fullName: "Account A" });
        expect(b.document.getElementById("app-shell").hidden).toBe(true);
        b.window.testApi.showLogin();
        await b.window.testApi.openAccount({ id: "b", fullName: "Account B" });
        expect(b.document.getElementById("app-shell").hidden).toBe(false);
        release();
        await first;
        expect(b.document.getElementById("sidebar-user-name").textContent).toBe("Account B");
        expect(b.events.filter(e => e.type === "intervai:sessions-loaded")
            .some(e => e.detail.sessions.some(s => s.id === "private-a"))).toBe(false);
    });

    it("imports only explicitly selected legacy records and preserves the source", async () => {
        const uploads = [];
        const b = browser(async (path, options) => {
            if (path === "/api/data/sessions/sync") {
                uploads.push(JSON.parse(options.body));
                return response({ imported: ["id"], skipped: [] });
            }
            return emptyAccount(path);
        });
        const legacy = JSON.stringify({ version: 1, sessions: [{ id: "a" }, { id: "b" }] });
        b.localStorage.setItem("intervai.sessions.v1", legacy);
        await b.window.testApi.openAccount({ id: "a", fullName: "Account A" });
        expect(uploads).toHaveLength(0);
        await b.window.testApi.reviewLegacyData();
        const dialog = b.document.body.children.at(-1);
        const rows = dialog.children.filter(e => e.tag === "div");
        expect(rows).toHaveLength(2);
        rows[1].children[0].children[0].checked = true;
        const submit = dialog.children.find(e => e.textContent === "Import selected records");
        await submit.onclick();
        expect(uploads).toHaveLength(1);
        expect(uploads[0].legacy).toBe(true);
        expect(uploads[0].sessions).toEqual([{ id: "b" }]);
        expect(b.localStorage.getItem("intervai.sessions.v1")).toBe(legacy);
    });
});
