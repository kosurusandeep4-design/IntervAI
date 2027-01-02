
const MODEL = "gemini-3.5-flash-lite";

const REQUEST_TIMEOUT = 30000;

const DEFAULT_SYSTEM_PROMPT =
    "You are IntervAI, a professional and friendly AI interview coach.";

// ==========================================
// REQUEST TIMEOUT + EXTERNAL ABORT HELPER
// ==========================================

function createRequestSignal(timeoutMs, externalSignal) {
    const controller = new AbortController();
    let timedOut = false;

    const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);

    const onExternalAbort = () => {
        controller.abort();
    };

    if (externalSignal) {
        if (externalSignal.aborted) {
            controller.abort();
        } else {
            externalSignal.addEventListener("abort", onExternalAbort, {
                once: true
            });
        }
    }

    function cleanup() {
        clearTimeout(timeout);

        if (externalSignal) {
            externalSignal.removeEventListener("abort", onExternalAbort);
        }
    }

    return {
        signal: controller.signal,
        isTimedOut: () => timedOut,
        isExternalAbort: () => Boolean(externalSignal?.aborted),
        cleanup
    };
}

function createAbortError(message) {
    const error = new Error(message);
    error.name = "AbortError";
    error.code = "REQUEST_ABORTED";
    return error;
}

function isRetryableProviderError(error) {
    return error.status === 429 ||
        error.status >= 500 ||
        error.name === "TypeError";
}

function waitBeforeRetry(signal, delayMs = 300) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(createAbortError("AI request was aborted."));
            return;
        }

        const timeout = setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve();
        }, delayMs);

        function onAbort() {
            clearTimeout(timeout);
            signal.removeEventListener("abort", onAbort);
            reject(createAbortError("AI request was aborted."));
        }

        signal.addEventListener("abort", onAbort, { once: true });
    });
}

// ==========================================
// NORMAL AI GENERATION
// ==========================================

async function askAI(
    prompt,
    systemPrompt = DEFAULT_SYSTEM_PROMPT,
    options = {}
) {
    const startTime = Date.now();
    const requestSignal = createRequestSignal(
        options.timeout || REQUEST_TIMEOUT,
        options.signal
    );

    try {
        const apiKey = process.env.GEMINI_API_KEY;

        if (!apiKey) {
            throw new Error("GEMINI_API_KEY is missing from .env");
        }

        const requestBody = {
            systemInstruction: {
                parts: [{ text: systemPrompt }]
            },
            contents: [{
                role: "user",
                parts: [{ text: prompt }]
            }],
            generationConfig: {
                maxOutputTokens: options.maxTokens || 900,
                ...(options.responseSchema ? { responseMimeType: "application/json", responseSchema: options.responseSchema } : {})
            }
        };

        let data;
        for (let attempt = 0; attempt < 2; attempt += 1) {
            let response;

            try {
                response = await fetch(
                    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "x-goog-api-key": apiKey
                        },
                        body: JSON.stringify(requestBody),
                        signal: requestSignal.signal
                    }
                );
            } catch (error) {
                if (
                    attempt === 0 &&
                    isRetryableProviderError(error) &&
                    !requestSignal.signal.aborted
                ) {
                    await waitBeforeRetry(requestSignal.signal);
                    continue;
                }
                throw error;
            }

            if (!response.ok) {
                let errorData = {};
                try {
                    errorData = await response.json();
                } catch {}

                const providerError = new Error(
                    errorData.error?.message || "Gemini AI request failed"
                );
                providerError.status = response.status;

                if (
                    attempt === 0 &&
                    isRetryableProviderError(providerError) &&
                    !requestSignal.signal.aborted
                ) {
                    await waitBeforeRetry(requestSignal.signal);
                    continue;
                }

                throw providerError;
            }

            data = await response.json();
            break;
        }

        const finishReason = data.candidates?.[0]?.finishReason;
        if (finishReason && finishReason !== "STOP") {
            throw new Error("Gemini could not complete the response. Please try again.");
        }

        const content = data.candidates?.[0]?.content?.parts
            ?.filter(part => !part.thought)
            .map(part => part.text || "")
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
            if (requestSignal.isExternalAbort() && !requestSignal.isTimedOut()) {
                throw createAbortError("AI request was aborted.");
            }

            console.error("Gemini request timed out.");
            throw new Error("AI request timed out. Please try again.");
        }

        console.error("Gemini AI Error:", error.message);
        throw error;

    } finally {
        requestSignal.cleanup();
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
    let reader = null;
    let streamDone = false;

    const requestSignal = createRequestSignal(
        options.timeout || REQUEST_TIMEOUT,
        options.signal
    );

    try {
        const apiKey = process.env.GEMINI_API_KEY;

        if (!apiKey) {
            throw new Error("GEMINI_API_KEY is missing from .env");
        }

        const streamRequest = {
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
            signal: requestSignal.signal
        };

        let response;
        for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
                response = await fetch(
                    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`,
                    streamRequest
                );
            } catch (error) {
                if (
                    attempt === 0 &&
                    isRetryableProviderError(error) &&
                    !requestSignal.signal.aborted
                ) {
                    await waitBeforeRetry(requestSignal.signal);
                    continue;
                }
                throw error;
            }

            if (!response.ok) {
                let errorData = {};
                try {
                    errorData = await response.json();
                } catch {}

                const providerError = new Error(
                    errorData.error?.message || "Gemini streaming request failed"
                );
                providerError.status = response.status;

                if (
                    attempt === 0 &&
                    isRetryableProviderError(providerError) &&
                    !requestSignal.signal.aborted
                ) {
                    await waitBeforeRetry(requestSignal.signal);
                    continue;
                }
                throw providerError;
            }
            break;
        }

        if (!response.body) {
            throw new Error("Streaming response is not available.");
        }

        reader = response.body.getReader();
        const decoder = new TextDecoder();

        let buffer = "";
        let fullResponse = "";
        let finishReason = null;
        let receivedDone = false;

        function processLine(line) {
            if (requestSignal.signal.aborted) return;

            const trimmed = line.trim();

            if (!trimmed.startsWith("data:")) return;

            const data = trimmed.slice(5).trim();

            if (!data) return;
            if (data === "[DONE]") {
                receivedDone = true;
                return;
            }

            let parsed;
            try {
                parsed = JSON.parse(data);
            } catch {
                throw new Error("Gemini returned an invalid streaming response.");
            }
            if (parsed.candidates?.[0]?.finishReason) {
                finishReason = parsed.candidates[0].finishReason;
            }
            if (parsed.error || parsed.promptFeedback?.blockReason) {
                throw new Error("Gemini could not complete the response. Please try again.");
            }

            {
                const parts =
                    parsed.candidates?.[0]?.content?.parts || [];

                for (const part of parts) {
                    if (requestSignal.signal.aborted) return;

                    if (part.text && !part.thought) {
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

            }
        }

        while (true) {
            const { value, done } = await reader.read();

            if (done) {
                streamDone = true;
                break;
            }

            if (requestSignal.signal.aborted) {
                throw createAbortError("AI streaming request was aborted.");
            }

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

        if ((finishReason && finishReason !== "STOP") || (!finishReason && !receivedDone)) {
            throw new Error("Gemini returned an incomplete response. Please try again.");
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
            if (requestSignal.isExternalAbort() && !requestSignal.isTimedOut()) {
                throw createAbortError("AI streaming request was aborted.");
            }

            console.error("Gemini streaming request timed out.");

            throw new Error(
                "AI streaming timed out. Please try again."
            );
        }

        console.error("Gemini Streaming Error:", error.message);
        throw error;

    } finally {
        requestSignal.cleanup();

        if (reader && !streamDone) {
            try {
                await reader.cancel();
            } catch {}
        }

        if (reader) {
            try {
                reader.releaseLock();
            } catch {}
        }
    }
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = askAI;
module.exports.stream = streamAI;
