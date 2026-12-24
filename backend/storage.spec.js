import { describe, expect, it } from "vitest";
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
    runInNewContext(readFileSync(new URL("../frontend/storage.js", import.meta.url), "utf8"), { window });
    return { storage: window.intervaiStorage, localStorage };
}

describe("account-scoped browser storage", () => {
    it("isolates records between accounts and while signed out", () => {
        const { storage } = createStorage();
        storage.setUser("user-a");
        storage.setItem("reports", "private A");
        storage.setUser("user-b");
        expect(storage.getItem("reports")).toBeNull();
        storage.setItem("reports", "private B");
        storage.setUser(null);
        expect(storage.getItem("reports")).toBeNull();
        expect(() => storage.setItem("reports", "x")).toThrow();
        storage.setUser("user-a");
        expect(storage.getItem("reports")).toBe("private A");
    });

    it("copies legacy data only after a claim and preserves existing copies", () => {
        const { storage, localStorage } = createStorage();
        localStorage.setItem("reports", "legacy");
        localStorage.setItem("chat", "old chat");
        storage.setUser("user-a");
        storage.setItem("reports", "existing");
        expect(storage.getItem("chat")).toBeNull();
        storage.claimLegacy(["reports", "chat"]);
        expect(storage.getItem("reports")).toBe("existing");
        expect(storage.getItem("chat")).toBe("old chat");
        expect(localStorage.getItem("reports")).toBe("legacy");
        storage.setUser("user-b");
        expect(storage.canClaimLegacy(["reports", "chat"])).toBe(false);
        expect(() => storage.claimLegacy(["reports"])).toThrow();
    });
});
