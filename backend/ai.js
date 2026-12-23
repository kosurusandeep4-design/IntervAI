
const MODEL = "gemini-3.5-flash-lite";

const REQUEST_TIMEOUT = 30000;

const DEFAULT_SYSTEM_PROMPT =
    "You are IntervAI, a professional and friendly AI interview coach.";

// ==========================================
// NORMAL AI GENERATION
// ==========================================

async function askAI(
    prompt,
    systemPrompt = DEFAULT_SYSTEM_PROMPT,
    options = {}
) {
    const startTime = Date.now();
    const controller = new AbortController();

    const timeout = setTimeout(
        () => controller.abort(),
        options.timeout || REQUEST_TIMEOUT
    );

    try {
        const apiKey = process.env.GEMINI_API_KEY;

        if (!apiKey) {
            throw new Error("GEMINI_API_KEY is missing from .env");
        }

        const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-goog-api-key": apiKey
                },
                body: JSON.stringify({
                    systemInstruction: {
                        parts: [{ text: systemPrompt }]
                    },
                    contents: [{
                        role: "user",
                        parts: [{ text: prompt }]
                    }],
                    generationConfig: {
                        maxOutputTokens: options.maxTokens || 900
                    }
                }),
                signal: controller.signal
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.error?.message || "Gemini AI request failed"
            );
        }

        const content = data.candidates?.[0]?.content?.parts
            ?.map(part => part.text || "")
            .join("");

        if (!content) {
            throw new Error("Gemini returned an empty response.");
        }

        console.log("--------------------------------");
        console.log("AI Model:", MODEL);
        console.log("AI Response Time:", Date.now() - startTime, "ms");
        console.log("--------------------------------");

        return content;

    } catch (error) {
        if (error.name === "AbortError") {
            console.error("Gemini request timed out.");
            throw new Error("AI request timed out. Please try again.");
        }

        console.error("Gemini AI Error:", error.message);
        throw error;

    } finally {
        clearTimeout(timeout);
    }
}

// ==========================================
// STREAMING AI GENERATION
// ==========================================

async function streamAI(
    prompt,
    systemPrompt = DEFAULT_SYSTEM_PROMPT,
    onToken,
    options = {}
) {
    const startTime = Date.now();
    let firstTokenTime = null;

    const controller = new AbortController();

    const timeout = setTimeout(
        () => controller.abort(),
        options.timeout || REQUEST_TIMEOUT
    );

    try {
        const apiKey = process.env.GEMINI_API_KEY;

        if (!apiKey) {
            throw new Error("GEMINI_API_KEY is missing from .env");
        }

        const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-goog-api-key": apiKey
                },
                body: JSON.stringify({
                    systemInstruction: {
                        parts: [{ text: systemPrompt }]
                    },
                    contents: [{
                        role: "user",
                        parts: [{ text: prompt }]
                    }],
                    generationConfig: {
                        maxOutputTokens: options.maxTokens || 450
                    }
                }),
                signal: controller.signal
            }
        );

        if (!response.ok) {
            const errorData = await response.json();

            throw new Error(
                errorData.error?.message ||
                "Gemini streaming request failed"
            );
        }

        if (!response.body) {
            throw new Error("Streaming response is not available.");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        let buffer = "";
        let fullResponse = "";

        function processLine(line) {
            const trimmed = line.trim();

            if (!trimmed.startsWith("data:")) return;

            const data = trimmed.slice(5).trim();

            if (!data || data === "[DONE]") return;

            try {
                const parsed = JSON.parse(data);

                const parts =
                    parsed.candidates?.[0]?.content?.parts || [];

                for (const part of parts) {
                    if (part.text) {
                        if (firstTokenTime === null) {
                            firstTokenTime = Date.now() - startTime;

                            console.log(
                                "AI First Token Time:",
                                firstTokenTime,
                                "ms"
                            );
                        }

                        fullResponse += part.text;

                        if (typeof onToken === "function") {
                            onToken(part.text);
                        }
                    }
                }

            } catch (error) {
                console.error(
                    "Gemini stream parsing error:",
                    error.message
                );
            }
        }

        while (true) {
            const { value, done } = await reader.read();

            if (done) break;

            buffer += decoder.decode(value, { stream: true });

            const lines = buffer.split("\n");

            buffer = lines.pop() || "";

            for (const line of lines) {
                processLine(line);
            }
        }

        buffer += decoder.decode();

        if (buffer.trim()) {
            processLine(buffer);
        }

        if (!fullResponse) {
            throw new Error(
                "Gemini returned an empty streaming response."
            );
        }

        console.log("--------------------------------");
        console.log("AI Model:", MODEL);
        console.log(
            "Streaming Total Time:",
            Date.now() - startTime,
            "ms"
        );
        console.log("--------------------------------");

        return fullResponse;

    } catch (error) {
        if (error.name === "AbortError") {
            console.error("Gemini streaming request timed out.");

            throw new Error(
                "AI streaming timed out. Please try again."
            );
        }

        console.error("Gemini Streaming Error:", error.message);
        throw error;

    } finally {
        clearTimeout(timeout);
    }
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = askAI;
module.exports.stream = streamAI;
