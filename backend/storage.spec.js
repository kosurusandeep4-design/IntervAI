import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function createStorage() {
    const values = new Map();
    const localStorage = {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
    };
    const window = { localStorage };
    runInNewContext(readFileSync(new URL("../frontend/storage.js", import.meta.url), "utf8"), { window, AbortController, TextDecoder });
    return { storage: window.intervaiStorage, scope: window.intervaiScope, safety: window.intervaiSafety, localStorage };
}

describe("account-scoped browser storage", () => {
    it("isolates records and invalidates pending work even when the same account returns", async () => {
        const { storage, scope } = createStorage();
        storage.setUser("user-a");
        storage.setItem("reports", "private A");
        const pending = scope.capture();
        storage.setUser("user-b");
        scope.reset();
        await Promise.resolve();
        expect(pending.signal.aborted).toBe(true);
        expect(pending.isCurrent()).toBe(false);
        expect(storage.getItem("reports")).toBeNull();
        storage.setItem("reports", "private B");
        storage.setUser("user-a");
        scope.reset();
        expect(pending.isCurrent()).toBe(false);
        expect(storage.getItem("reports")).toBe("private A");
    });

    it("preserves unscoped records and removes them only on explicit request", () => {
        const { storage, localStorage } = createStorage();
        localStorage.setItem("reports", "legacy");
        storage.setUser("user-a");
        storage.setItem("reports", "existing");
        expect(storage.readLegacy("reports")).toBe("legacy");
        storage.removeItem("reports");
        expect(storage.readLegacy("reports")).toBe("legacy");
        storage.setItem("reports", "existing");
        storage.removeLegacy(["reports"]);
        expect(storage.getItem("reports")).toBe("existing");
        expect(storage.readLegacy("reports")).toBeNull();
    });
});

describe("browser safety", () => {
    it("loads all pages even when the provider caps pages below the requested size", async () => {
        const { safety } = createStorage();
        const rows = [1, 2, 3, 4, 5];
        const offsets = [];
        const result = await safety.loadPages(async offset => {
            offsets.push(offset);
            return rows.slice(offset, offset + 2);
        });
        expect(Array.from(result)).toEqual(rows);
        expect(offsets).toEqual([0, 2, 4, 5]);
        await expect(safety.loadPages(async () => null)).rejects.toThrow();
    });

    it("rejects partial streams and escapes quoted attributes", () => {
        const { safety } = createStorage();
        expect(safety.completeEvaluation(false, "Partial")).toBe(false);
        expect(safety.completeEvaluation(true, " ")).toBe(false);
        expect(safety.completeEvaluation(true, "Complete")).toBe(true);
        expect(safety.escapeAttribute('x" onfocus="bad<&')).toBe("x&quot; onfocus=&quot;bad&lt;&amp;");
    });

    it("requires the real done event across chunk boundaries and rejects stream errors", async () => {
        const { safety } = createStorage();
        function reader(chunks) {
            return new ReadableStream({ start(controller) {
                for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
                controller.close();
            } }).getReader();
        }
        const updates = [];
        const result = await safety.readEvaluationStream(reader(['data: {"token":"Good"}\n\n', 'data: [DO', 'NE]\n\n']), t => updates.push(t));
        expect(result).toBe("Good");
        expect(updates).toEqual(["Good"]);
        await expect(safety.readEvaluationStream(reader(['data: {"token":"Partial"}\n\n']), () => {})).rejects.toThrow("ended early");
        await expect(safety.readEvaluationStream(reader(['data: {"token":"Partial"}\n\n', 'event: error\ndata: {"error":"failed"}\n\n']), () => {})).rejects.toThrow("failed");
    });

    it("closes the mobile scrim when resizing to desktop", () => {
        const { safety } = createStorage();
        function element() {
            const handlers = {};
            return { handlers, hidden: true, addEventListener: (name, fn) => handlers[name] = fn,
                setAttribute(name, value) { this[name] = value; }, focus: vi.fn() };
        }
        const classes = new Set();
        const firstNavItem = { focus: vi.fn() };
        const lastNavItem = { focus: vi.fn() };
        const sidebar = { querySelectorAll: vi.fn(() => [firstNavItem, lastNavItem]) };
        const shellHandlers = {};
        const shell = {
            querySelector: vi.fn(selector => selector === ".app-sidebar" ? sidebar : firstNavItem),
            addEventListener: (name, fn) => shellHandlers[name] = fn,
            classList: {
                toggle(name) { if (classes.has(name)) { classes.delete(name); return false; } classes.add(name); return true; },
                contains: name => classes.has(name),
                remove: name => classes.delete(name)
            }
        };
        const button = element(), scrim = element(), media = element();
        safety.bindMobileNavigation(shell, button, scrim, media);
        button.handlers.click();
        expect(scrim.hidden).toBe(false);
        expect(button["aria-expanded"]).toBe("true");
        expect(button["aria-label"]).toBe("Close navigation");
        expect(shell.querySelector).toHaveBeenCalledWith(".app-sidebar [data-screen-target]");
        expect(firstNavItem.focus).toHaveBeenCalledWith({ preventScroll: true });
        const shiftTab = { key: "Tab", shiftKey: true, target: firstNavItem, preventDefault: vi.fn() };
        shellHandlers.keydown(shiftTab);
        expect(shiftTab.preventDefault).toHaveBeenCalledOnce();
        expect(lastNavItem.focus).toHaveBeenCalledOnce();
        const tab = { key: "Tab", shiftKey: false, target: lastNavItem, preventDefault: vi.fn() };
        shellHandlers.keydown(tab);
        expect(tab.preventDefault).toHaveBeenCalledOnce();
        expect(firstNavItem.focus).toHaveBeenCalledTimes(2);
        const outsideShiftTab = { key: "Tab", shiftKey: true, target: button, preventDefault: vi.fn() };
        shellHandlers.keydown(outsideShiftTab);
        expect(outsideShiftTab.preventDefault).toHaveBeenCalledOnce();
        expect(lastNavItem.focus).toHaveBeenCalledTimes(2);
        const outsideTab = { key: "Tab", shiftKey: false, target: button, preventDefault: vi.fn() };
        shellHandlers.keydown(outsideTab);
        expect(outsideTab.preventDefault).toHaveBeenCalledOnce();
        expect(firstNavItem.focus).toHaveBeenCalledTimes(3);
        media.handlers.change({ matches: false });
        expect(scrim.hidden).toBe(true);
        expect(button["aria-expanded"]).toBe("false");
        expect(button["aria-label"]).toBe("Open navigation");
        expect(classes.size).toBe(0);
    });
});
