import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const html = readFileSync(join(frontend, "index.html"), "utf8");

describe("frontend assets", () => {
    it("preconnects to Google Fonts origins before loading the font stylesheet", () => {
        const googleFonts = html.indexOf('href="https://fonts.googleapis.com/css2?');
        const apiPreconnect = html.indexOf('rel="preconnect" href="https://fonts.googleapis.com"');
        const staticPreconnect = html.indexOf('rel="preconnect" href="https://fonts.gstatic.com" crossorigin');
        expect(apiPreconnect).toBeGreaterThan(-1);
        expect(staticPreconnect).toBeGreaterThan(apiPreconnect);
        expect(googleFonts).toBeGreaterThan(staticPreconnect);
    });

    it("references existing local scripts and styles", () => {
        const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(match => match[1]);
        expect(assets.length).toBeGreaterThan(0);
        for (const asset of assets) expect(existsSync(join(frontend, asset))).toBe(true);
        expect(assets.indexOf("storage.js")).toBeLessThan(assets.indexOf("auth.js"));
    });

    it("does not send an account header for the local guest identity", () => {
        const script = readFileSync(join(frontend, "script.js"), "utf8");
        expect(script).toContain('user.id !== "guest-local"');
        expect(script).toContain('...accountHeader');
    });

    it("falls back to standard evaluation when streaming is interrupted", () => {
        const script = readFileSync(join(frontend, "script.js"), "utf8");
        expect(script).toContain('Streaming was interrupted. Retrying with standard evaluation...');
        expect(script).toContain('fetch("/api/evaluate"');
        expect(script).toContain('fallbackData.evaluation');
    });

    it("clears a submitted interview answer before rendering the next question", () => {
        const script = readFileSync(join(frontend, "script.js"), "utf8");
        const acceptedAnswer = script.indexOf('content: answer,');
        const clearDraft = script.indexOf('activeDraftAnswer = "";', acceptedAnswer);
        const nextQuestion = script.indexOf('displayInterviewerMessage(data.reply);', acceptedAnswer);
        expect(acceptedAnswer).toBeGreaterThan(-1);
        expect(clearDraft).toBeGreaterThan(acceptedAnswer);
        expect(nextQuestion).toBeGreaterThan(clearDraft);
    });

    it("moves keyboard focus into the mobile navigation when it opens", () => {
        const storage = readFileSync(join(frontend, "storage.js"), "utf8");
        expect(storage).toContain('shell.querySelector(".app-sidebar [data-screen-target]")?.focus({ preventScroll: true })');
        expect(storage).toContain('button.focus();');
        expect(storage).toContain('button.setAttribute("aria-expanded", String(opened))');
    });

    it("gives every static form control an associated label or accessible name", () => {
        const controls = [...html.matchAll(/<(input|select|textarea)\\b([^>]*)>/g)];
        const labels = [...html.matchAll(/<label\\b([^>]*)>([\\s\\S]*?)<\\/label>/g)];
        for (const [, tag, attributes] of controls) {
            const id = (attributes.match(/\\bid="([^"]+)"/) || [])[1];
            const explicitlyNamed = /\\baria-label=|\\baria-labelledby=/.test(attributes);
            const hasLabel = id && labels.some(([, labelAttributes, contents]) =>
                (labelAttributes.match(/\\bfor="([^"]+)"/) || [])[1] === id ||
                new RegExp('<' + tag + '\\\\b[^>]*\\\\bid="' + id + '"').test(contents)
            );
            expect(explicitlyNamed || hasLabel, id || tag).toBe(true);
        }
        const buttons = [...html.matchAll(/<button\\b([^>]*)>([\\s\\S]*?)<\\/button>/g)];
        for (const [, attributes, contents] of buttons) {
            const text = contents.replace(/<[^>]*>/g, "").trim();
            expect(Boolean(text) || /\\baria-label=|\\baria-labelledby=/.test(attributes)).toBe(true);
        }
    });

    it("uses unique document IDs", () => {
        const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
        expect(new Set(ids).size).toBe(ids.length);
    });
});
