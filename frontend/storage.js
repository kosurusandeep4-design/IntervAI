"use strict";

// Browser storage is scoped to the signed-in account. Legacy keys remain untouched.
(() => {
    const claimKey = "intervai.legacy-claim.v1";
    let userId = null;

    function scopedKey(key) {
        return userId ? `intervai.account.${userId}.${key}` : null;
    }

    function readClaim() {
        try {
            return JSON.parse(window.localStorage.getItem(claimKey) || "null");
        } catch {
            return null;
        }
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
        canClaimLegacy(keys) {
            if (!userId) return false;
            try {
                const claim = readClaim();
                if (claim && (claim.id !== userId || claim.complete)) return false;
                return keys.some(key => window.localStorage.getItem(key) !== null);
            } catch {
                return false;
            }
        },
        claimLegacy(keys) {
            if (!this.canClaimLegacy(keys)) throw new Error("Older records are unavailable for import.");
            // Claim first so a partial copy cannot be imported by a different account.
            window.localStorage.setItem(claimKey, JSON.stringify({ id: userId, complete: false }));
            for (const key of keys) {
                const value = window.localStorage.getItem(key);
                const scoped = scopedKey(key);
                if (value !== null && window.localStorage.getItem(scoped) === null) {
                    window.localStorage.setItem(scoped, value);
                }
            }
            window.localStorage.setItem(claimKey, JSON.stringify({ id: userId, complete: true }));
        }
    };
})();
