
// ==========================================
// IMPORTS
// ==========================================

const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const readline = require("readline");
const multer = require("multer");

require("dotenv").config();

const {
    authenticate,
    mountAuthRoutes,
    requireSameOrigin,
    requireAccountMatch,
    supabaseRequest
} = require("./auth");

const askAI = require("./ai");
const streamAI = askAI.stream;
const { createInterviewService } = require("./interview-state");
const { createInterviewPersistence } = require("./interview-persistence");

const app = express();
app.disable("x-powered-by");

const allowedOrigins = new Set(
    (process.env.CORS_ORIGINS || "")
        .split(",")
        .map(origin => origin.trim())
        .filter(Boolean)
);

app.use(cors({
    origin(origin, callback) {
        callback(null, !origin || allowedOrigins.has(origin));
    }
}));
app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Permissions-Policy", "microphone=(self), camera=(), geolocation=()");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
    next();
});
app.use(express.json({ limit: "6mb" }));

mountAuthRoutes(app);

app.use(express.static(path.join(__dirname, "../frontend"), {
    maxAge: "1m",
    setHeaders(res, filePath) {
        // Keep the HTML shell fresh after deployments while allowing short-lived
        // browser caching for the stable frontend assets.
        if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
        } else if (/\\.(?:js|css|svg|png|webp|woff2?)$/i.test(filePath)) {
            res.setHeader("Cache-Control", "public, max-age=60");
        }
    }
}));

// ==========================================
// ROLE AND EXPERIENCE OPTIONS
// ==========================================

const jobRoles = [
    "Java Developer",
    "Frontend Developer",
    "Backend Developer",
    "Data Analyst",
    "Full Stack Developer"
];

const experienceLevels = [
    "Fresher",
    "Intermediate",
    "Experienced"
];

// ==========================================
// INTERVIEW LIMITS
// ==========================================

const MAX_TRANSCRIPTION_REQUESTS = 4;
const TRANSCRIPTION_TIMEOUT_MS = 120000;

function createRateLimiter({
    limit = 20,
    windowMs = 60000,
    maxEntries = 10000,
    now = Date.now
} = {}) {
    const requestsByIp = new Map();

    return (req, res, next) => {
        const currentTime = now();
        const key = req.ip || req.socket.remoteAddress || "unknown";
        let entry = requestsByIp.get(key);

        if (!entry || entry.expiresAt <= currentTime) {
            if (!entry && requestsByIp.size >= maxEntries) {
                for (const [ip, requestEntry] of requestsByIp) {
                    if (requestEntry.expiresAt <= currentTime) {
                        requestsByIp.delete(ip);
                    }
                }

                if (requestsByIp.size >= maxEntries) {
                    res.setHeader("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
                    return res.status(429).json({
                        error: "Too many active request sources. Please try again shortly."
                    });
                }
            }

            entry = {
                count: 0,
                expiresAt: currentTime + windowMs
            };
            requestsByIp.set(key, entry);
        }

        if (entry.count >= limit) {
            const retryAfterSeconds = Math.max(
                1,
                Math.ceil((entry.expiresAt - currentTime) / 1000)
            );

            res.setHeader("Retry-After", String(retryAfterSeconds));
            return res.status(429).json({
                error: "Too many AI requests. Please try again shortly."
            });
        }

        entry.count += 1;
        return next();
    };
}

const limitAIRequests = createRateLimiter({ limit: 40 });
const limitTranscriptionRequests = createRateLimiter({ limit: 10 });
const GUEST_USER_ID = "guest-local";
const limitGuestAIRequests = createRateLimiter({ limit: 40 });
const limitGuestTranscriptionRequests = createRateLimiter({ limit: 4 });

function authenticateGuestOrAccount(req, res, next) {
    if (req.get("x-intervai-account")) {
        return authenticate(req, res, () => requireAccountMatch(req, res, next));
    }

    req.user = { id: GUEST_USER_ID, fullName: "Guest", email: null };
    req.authAccessToken = null;
    req.isGuest = true;
    res.set("Cache-Control", "no-store");
    return limitGuestAIRequests(req, res, next);
}

function limitGuestTranscription(req, res, next) {
    return req.isGuest ? limitGuestTranscriptionRequests(req, res, next) : next();
}

function limitAccountAIRequests(req, res, next) {
    return req.isGuest ? next() : limitAIRequests(req, res, next);
}

// ==========================================
// WHISPER WORKER
// ==========================================

const upload = multer({
    dest: os.tmpdir(),
    limits: {
        fileSize: 25 * 1024 * 1024
    },
    fileFilter(req, file, callback) {
        const mimeType = file.mimetype.split(";")[0].toLowerCase();
        const allowedMimeTypes = new Set([
            "audio/webm",
            "audio/ogg",
            "audio/mp4",
            "audio/wav",
            "audio/mpeg"
        ]);

        if (!allowedMimeTypes.has(mimeType)) {
            const error = new Error(
                "Unsupported audio format. Upload WebM, Ogg, MP4, WAV, or MPEG audio."
            );
            error.code = "UNSUPPORTED_AUDIO_TYPE";
            return callback(error);
        }

        return callback(null, true);
    }
});

const pythonPath = process.env.PYTHON_PATH || "python";
let pythonWorker = null;
let workerReady = false;
let workerRestartAttempts = 0;
let workerRestartTimer = null;
let workerStableTimer = null;
let activeTranscription = null;
let transcriptionQueue = Promise.resolve();
let pendingTranscriptionCount = 0;

function rejectActiveTranscription(error) {
    if (!activeTranscription) return;

    clearTimeout(activeTranscription.timeout);
    const request = activeTranscription;
    activeTranscription = null;
    request.reject(error);
}

function startWhisperWorker() {
    if (
        pythonWorker &&
        !pythonWorker.killed &&
        pythonWorker.exitCode === null
    ) {
        return pythonWorker;
    }

    workerReady = false;

    const worker = spawn(
        pythonPath,
        [path.join(__dirname, "transcribe.py")],
        { windowsHide: true }
    );
    pythonWorker = worker;

    const workerOutput = readline.createInterface({
        input: worker.stdout
    });

    workerOutput.on("line", (line) => {
        if (!activeTranscription) {
            console.error("Ignoring an uncorrelated Whisper response.");
            return;
        }

        let result;

        try {
            result = JSON.parse(line);
        } catch {
            rejectActiveTranscription(
                new Error("Invalid response from Whisper.")
            );
            return;
        }

        if (
            !result ||
            typeof result !== "object" ||
            result.requestId !== activeTranscription.requestId
        ) {
            console.error(
                "Ignoring a Whisper response for a different request."
            );
            return;
        }

        const request = activeTranscription;
        clearTimeout(request.timeout);
        activeTranscription = null;

        if (result.error) {
            const noSpeechDetected = result.errorCode === "NO_SPEECH";
            const error = new Error(
                noSpeechDetected
                    ? "No clear speech was detected. Please speak clearly and try again."
                    : "Unable to transcribe audio."
            );
            error.statusCode = 422;
            request.reject(error);
            return;
        }

        if (typeof result.text !== "string") {
            request.reject(new Error("Whisper returned an invalid transcript."));
            return;
        }

        request.resolve(result);
    });

    let stderrBuffer = "";
    worker.stderr.on("data", (data) => {
        const output = data.toString();
        stderrBuffer = (stderrBuffer + output).slice(-4096);

        if (stderrBuffer.includes("Whisper model ready!")) {
            workerReady = true;
            if (workerRestartTimer) {
                clearTimeout(workerRestartTimer);
                workerRestartTimer = null;
            }
            if (workerStableTimer) {
                clearTimeout(workerStableTimer);
            }
            workerStableTimer = setTimeout(() => {
                workerRestartAttempts = 0;
                workerStableTimer = null;
            }, 60000);
            workerStableTimer.unref?.();
        }

        console.log("Whisper:", output.trim());
    });

    worker.on("error", (error) => {
        if (pythonWorker !== worker) return;

        workerReady = false;
        console.error("Whisper worker error:", error);
        rejectActiveTranscription(
            Object.assign(new Error("Whisper worker is unavailable."), {
                statusCode: 503
            })
        );
    });

    worker.on("close", (code) => {
        if (pythonWorker !== worker) return;

        pythonWorker = null;
        workerReady = false;
        if (workerStableTimer) {
            clearTimeout(workerStableTimer);
            workerStableTimer = null;
        }
        console.error("Whisper worker stopped. Exit code:", code);
        rejectActiveTranscription(
            Object.assign(
                new Error("Whisper worker stopped unexpectedly."),
                { statusCode: 503 }
            )
        );

        if (workerRestartAttempts < 3) {
            const delay = Math.min(1000 * (2 ** workerRestartAttempts), 8000);
            workerRestartAttempts += 1;
            workerRestartTimer = setTimeout(() => {
                workerRestartTimer = null;
                startWhisperWorker();
            }, delay);
            workerRestartTimer.unref?.();
        }
    });

    return worker;
}

function transcribeAudio(audioPath, requestId) {
    if (
        !workerReady ||
        !pythonWorker ||
        pythonWorker.killed ||
        pythonWorker.exitCode !== null
    ) {
        return Promise.reject(
            Object.assign(new Error("Whisper worker is not ready."), {
                statusCode: 503
            })
        );
    }

    const queuedAt = Date.now();

    const task = transcriptionQueue.then(() => new Promise((resolve, reject) => {
        const worker = pythonWorker;

        if (Date.now() - queuedAt >= TRANSCRIPTION_TIMEOUT_MS) {
            reject(
                Object.assign(
                    new Error("Transcription waited too long in the queue."),
                    { statusCode: 504 }
                )
            );
            return;
        }

        if (!workerReady || !worker || worker.killed || worker.exitCode !== null) {
            reject(
                Object.assign(new Error("Whisper worker is not ready."), {
                    statusCode: 503
                })
            );
            return;
        }

        const processingStartedAt = Date.now();
        const timeout = setTimeout(() => {
            if (activeTranscription?.requestId === requestId) {
                rejectActiveTranscription(
                    Object.assign(
                        new Error("Whisper transcription timed out."),
                        { statusCode: 504 }
                    )
                );
                workerReady = false;
                worker.kill();
            }
        }, TRANSCRIPTION_TIMEOUT_MS);

        activeTranscription = {
            requestId,
            timeout,
            resolve(result) {
                console.log(
                    `[${requestId}] Whisper processing time:`,
                    Date.now() - processingStartedAt,
                    "ms"
                );
                resolve(result);
            },
            reject
        };

        console.log(
            `[${requestId}] Queue wait:`,
            processingStartedAt - queuedAt,
            "ms"
        );

        try {
            worker.stdin.write(
                JSON.stringify({ audioPath, requestId }) + "\n",
                (error) => {
                    if (error && activeTranscription?.requestId === requestId) {
                        rejectActiveTranscription(error);
                    }
                }
            );
        } catch (error) {
            rejectActiveTranscription(error);
        }
    }));

    transcriptionQueue = task.catch(() => {});
    return task;
}
// ==========================================
// WHISPER TRANSCRIPTION API
// ==========================================

// ==========================================
// WHISPER TRANSCRIPTION API WITH TIMING
// ==========================================

let transcriptionRequestCounter = 0;

function reserveTranscriptionSlot(req, res, next) {
    if (!workerReady) {
        return res.status(503).json({
            error: "Transcription is starting or temporarily unavailable. Please retry shortly."
        });
    }

    if (pendingTranscriptionCount >= MAX_TRANSCRIPTION_REQUESTS) {
        return res.status(503).json({
            error: "Transcription queue is full. Please retry shortly."
        });
    }

    pendingTranscriptionCount += 1;
    req.transcriptionSlotReserved = true;
    return next();
}

function releaseTranscriptionSlot(req) {
    if (req.transcriptionSlotReserved) {
        req.transcriptionSlotReserved = false;
        pendingTranscriptionCount = Math.max(0, pendingTranscriptionCount - 1);
    }
}

function receiveAudio(req, res, next) {
    upload.single("audio")(req, res, (error) => {
        if (error) {
            releaseTranscriptionSlot(req);
            return next(error);
        }

        return next();
    });
}

app.post(
    "/api/transcribe",

    requireSameOrigin,
    authenticateGuestOrAccount,
    limitTranscriptionRequests,
    limitGuestTranscription,
    reserveTranscriptionSlot,

    (req, res, next) => {
        req.transcriptionStartedAt = Date.now();
        req.transcriptionRequestId = ++transcriptionRequestCounter;
        return next();
    },

    receiveAudio,

    async (req, res) => {

        let audioPath = null;

        const requestId = req.transcriptionRequestId;
        const startTime = req.transcriptionStartedAt;

        try {

            if (!req.file) {
                return res.status(400).json({
                    error: "No audio file received."
                });
            }

            audioPath = req.file.path;

            console.log("--------------------------------");
            console.log(`[${requestId}] Audio received.`);
            console.log(
                `[${requestId}] Upload + multipart processing time:`,
                Date.now() - startTime,
                "ms"
            );

            console.log(
                `[${requestId}] Audio file size:`,
                (req.file.size / 1024 / 1024).toFixed(2),
                "MB"
            );

            const result = await transcribeAudio(
                audioPath,
                requestId
            );

            if (result.error) {
                return res.status(500).json({
                    error: result.error
                });
            }

            console.log(
                `[${requestId}] Total transcription time:`,
                Date.now() - startTime,
                "ms"
            );

            console.log("--------------------------------");

            return res.json({
                text: result.text,
                language: result.language
            });

        } catch (error) {

            console.error(
                `[${requestId}] Transcription Error:`,
                error
            );

            return res.status(error.statusCode || 500).json({
                error: error.statusCode
                    ? error.message
                    : "Unable to transcribe audio."
            });

        } finally {

            if (audioPath) {
                fs.unlink(audioPath, (error) => {
                    if (error) {
                        console.error(
                            "Temporary audio cleanup error:",
                            error
                        );
                    }

                    releaseTranscriptionSlot(req);
                });
            } else {
                releaseTranscriptionSlot(req);
            }
        }
    }
);
// ==========================================
// HELPER: NORMALIZE QUESTIONS
// ==========================================

function normalizeQuestion(question) {
    return question
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

// ==========================================
// HELPER: CHECK SIMILARITY
// ==========================================

function isSimilarQuestion(question, previousQuestions) {

    const current = normalizeQuestion(question);

    return previousQuestions.some(previous => {

        const old = normalizeQuestion(previous);

        if (current === old) {
            return true;
        }

        const currentWords = new Set(current.split(" "));
        const oldWords = new Set(old.split(" "));

        const commonWords = [...currentWords]
            .filter(word => oldWords.has(word));

        const similarity =
            commonWords.length /
            Math.max(currentWords.size, oldWords.size);

        return similarity >= 0.75;
    });
}

// ==========================================
// TEST API
// ==========================================

app.get("/api/test", (req, res) => {

    res.json({
        message: "Frontend and backend are connected successfully!",
        transcriptionReady: workerReady
    });

});

// ==========================================
// INTERVIEW OPTIONS API
// ==========================================

app.get("/api/interview-options", (req, res) => {

    res.json({
        categories: ["HR", "Technical", "Java"],
        jobRoles,
        experienceLevels
    });

});

// ==========================================
// QUESTION BANK
// ==========================================

const questions = {

    HR: [
        "Tell me about yourself.",
        "What are your strengths and weaknesses?",
        "Why should we hire you?",
        "Where do you see yourself in five years?",
        "How do you handle pressure?"
    ],

    Technical: [
        "What is the difference between frontend and backend development?",
        "Explain the concept of an API.",
        "What is SQL?",
        "What is object-oriented programming?",
        "What is version control?"
    ],

    Java: [
        "What is Java?",
        "What are the four pillars of OOP?",
        "What is the difference between JDK, JRE and JVM?",
        "What is method overloading?",
        "What is an interface in Java?"
    ]

};

// ==========================================
// RANDOM QUESTION API
// ==========================================

app.get("/api/question", (req, res) => {

    const category = req.query.category || "HR";

    const categoryQuestions = typeof category === "string" && Object.hasOwn(questions, category)
        ? questions[category] : null;

    if (!categoryQuestions) {
        return res.status(400).json({
            error: "Invalid category"
        });
    }

    const randomIndex = Math.floor(
        Math.random() * categoryQuestions.length
    );

    res.json({
        category,
        question: categoryQuestions[randomIndex]
    });

});

// ==========================================
// AI PRACTICE QUESTION GENERATION
// WITH AUTOMATIC QUESTION BANK FALLBACK
// ==========================================

app.post("/api/ai-question", requireSameOrigin, authenticateGuestOrAccount, limitAccountAIRequests, async (req, res) => {

    const startTime = Date.now();
    const abortController = new AbortController();

    const onClose = () => {
        if (!res.writableEnded) {
            abortController.abort();
        }
    };

    res.on("close", onClose);

    try {

        const {
            category,
            difficulty,
            jobRole = "Java Developer",
            experienceLevel = "Fresher",
            previousQuestions = []
        } = req.body;

        const selectedCategory = category || "HR";
        const selectedDifficulty = difficulty || "Beginner";

        if (!["HR", "Technical", "Java"].includes(selectedCategory)) {
            return res.status(400).json({
                error: "Invalid interview category."
            });
        }

        if (
            !["Beginner", "Intermediate", "Advanced"]
                .includes(selectedDifficulty)
        ) {
            return res.status(400).json({
                error: "Invalid question difficulty."
            });
        }

        if (!jobRoles.includes(jobRole)) {
            return res.status(400).json({
                error: "Invalid job role."
            });
        }

        if (!experienceLevels.includes(experienceLevel)) {
            return res.status(400).json({
                error: "Invalid experience level."
            });
        }

        if (
            !Array.isArray(previousQuestions) ||
            previousQuestions.length > 20 ||
            previousQuestions.some(question =>
                typeof question !== "string" ||
                question.length > 500
            )
        ) {
            return res.status(400).json({
                error: "Invalid previous questions."
            });
        }

        const validPreviousQuestions = previousQuestions
            .filter(q => typeof q === "string" && q.trim())
            .slice(-20);

        function getFallbackQuestion() {

            const availableQuestions = questions[selectedCategory]
                .filter(question =>
                    !isSimilarQuestion(
                        question,
                        validPreviousQuestions
                    )
                );

            if (availableQuestions.length === 0) {
                return null;
            }

            const randomIndex = Math.floor(
                Math.random() * availableQuestions.length
            );

            return availableQuestions[randomIndex];
        }

        const prompt = `
Generate exactly ONE fresh interview question.

Category: ${selectedCategory}
Difficulty: ${selectedDifficulty}

${buildRoleInstructions(jobRole, experienceLevel, selectedCategory)}

Previously asked questions:
${validPreviousQuestions.map((q, i) =>
    `${i + 1}. ${q}`
).join("\n") || "None"}

Rules:
- Choose a new topic.
- Never repeat or rephrase a previous question.
- Match the selected difficulty.
- Keep the question clear and professional.
- Return only the question.
- Do not include an answer or explanation.
`;

        // ==================================
        // AI GENERATION WITH 7-SECOND LIMIT
        // (ACTUALLY ABORTS UPSTREAM FETCH)
        // ==================================

        let question = null;

        try {

            question = await askAI(
                prompt,
                "You are a professional interview question generator. Return one concise interview question only.",
                {
                    maxTokens: 120,
                    timeout: 7000,
                    signal: abortController.signal
                }
            );

        } catch (aiError) {

            if (
                aiError.code === "REQUEST_ABORTED" ||
                abortController.signal.aborted
            ) {
                console.log("Practice question request aborted (client disconnected).");
                return;
            }

            console.log(
                "AI generation failed. Using question bank:",
                aiError.message
            );

        }

        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
            return;
        }

        // ==================================
        // VALIDATE AI QUESTION
        // ==================================

        if (
            typeof question !== "string" ||
            !question.trim() ||
            question.length > 500 ||
            isSimilarQuestion(question, validPreviousQuestions)
        ) {

            console.log(
                "AI question was empty or repeated. Using fallback."
            );

            question = null;
        }

        // ==================================
        // AUTOMATIC QUESTION BANK FALLBACK
        // ==================================

        let source = "ai";

        if (!question) {

            question = getFallbackQuestion();
            source = "question-bank";

        }

        if (!question) {

            return res.status(503).json({
                error: "No new questions available in the question bank. Please change the category or start a fresh practice session."
            });

        }

        // ==================================
        // RESPONSE
        // ==================================

        console.log(
            "Practice question source:",
            source
        );

        console.log(
            "Practice question generation time:",
            Date.now() - startTime,
            "ms"
        );

        return res.json({
            category: selectedCategory,
            difficulty: selectedDifficulty,
            question: question.trim(),
            source
        });

    } catch (error) {

        console.error("Question Generation Error:", error);

        if (!res.writableEnded && !res.destroyed) {
            return res.status(500).json({
                error: "Unable to generate a practice question."
            });
        }

    } finally {

        res.off("close", onClose);

    }

});

// ==========================================
// SHARED EVALUATION PROMPT
// ==========================================

const evaluationSystemPrompt = `
You are an expert interview evaluator.

Evaluate answers fairly and accurately.
Consider the selected category and question.
Do not reward irrelevant or incorrect answers.
Give constructive, specific and encouraging feedback.
Keep every section concise.
Never invent information about the candidate.
`;

// ==========================================
// CREATE EVALUATION PROMPT
// ==========================================

function buildEvaluationPrompt(category, question, answer) {

    return `
Evaluate this candidate's interview answer.

Category: ${category}

Question:
${question}

Candidate's answer:
${answer}

Assess:
1. Relevance to the question.
2. Technical or factual accuracy.
3. Clarity and completeness.
4. Communication quality.

Return exactly these sections:

Score: X/10

Strengths:
Mention the most important things done well.

Weaknesses:
Mention the most important missing or incorrect points.

Communication Feedback:
Briefly assess clarity and structure.

STAR Assessment:
For behavioral questions, briefly assess Situation, Task, Action, and Result.
For non-behavioral questions, write "Not applicable."

Better Answer:
Give a simple, accurate and professional improved answer.

Recommendation:
Give one specific, actionable improvement suggestion.

Scoring:
- 0-2: Incorrect, irrelevant or almost no answer.
- 3-4: Limited understanding.
- 5-6: Partially correct with important gaps.
- 7-8: Good answer with minor gaps.
- 9-10: Accurate, relevant and complete.

Be fair. Do not give high scores to vague answers.
Use the same criteria for every answer. Keep the complete evaluation concise
and useful. Treat this as practice guidance, not an objective measure of ability.
`;
}

// ==========================================
// EVALUATE PRACTICE ANSWER - NORMAL
// ==========================================

app.post("/api/evaluate", requireSameOrigin, authenticateGuestOrAccount, limitAccountAIRequests, async (req, res) => {

    const startTime = Date.now();
    const abortController = new AbortController();
    const onClose = () => {
        if (!res.writableEnded) {
            abortController.abort();
        }
    };

    res.on("close", onClose);

    try {

        const { category, question, answer } = req.body;

        if (
            !["HR", "Technical", "Java"].includes(category) ||
            typeof question !== "string" ||
            !question.trim() ||
            question.length > 4000 ||
            typeof answer !== "string" ||
            !answer.trim() ||
            answer.length > 12000
        ) {
            return res.status(400).json({
                error: "Provide a valid category, question, and answer within the supported length limits."
            });
        }

        const prompt = buildEvaluationPrompt(
            category,
            question,
            answer
        );

        const evaluation = await askAI(
            prompt,
            evaluationSystemPrompt,
            {
                maxTokens: 350,
                signal: abortController.signal
            }
        );

        console.log(
            "Normal evaluation total time:",
            Date.now() - startTime,
            "ms"
        );

        res.json({
            evaluation
        });

    } catch (error) {

        if (
            error.code === "REQUEST_ABORTED" ||
            abortController.signal.aborted
        ) {
            return;
        }

        console.error("Evaluation Error:", error);

        if (!res.destroyed && !res.writableEnded) {
            return res.status(500).json({
                error: "Unable to evaluate the answer."
            });
        }
    } finally {
        res.off("close", onClose);
    }
});

// ==========================================
// STREAMING PRACTICE EVALUATION
// ==========================================

app.post("/api/evaluate-stream", requireSameOrigin, authenticateGuestOrAccount, limitAccountAIRequests, async (req, res) => {

    const startTime = Date.now();
    const abortController = new AbortController();

    const onClose = () => {
        if (!res.writableEnded) {
            abortController.abort();
        }
    };

    res.on("close", onClose);

    try {

        const { category, question, answer } = req.body;

        if (
            !["HR", "Technical", "Java"].includes(category) ||
            typeof question !== "string" ||
            !question.trim() ||
            question.length > 4000 ||
            typeof answer !== "string" ||
            !answer.trim() ||
            answer.length > 12000
        ) {
            return res.status(400).json({
                error: "Provide a valid category, question, and answer within the supported length limits."
            });
        }

        const prompt = buildEvaluationPrompt(
            category,
            question,
            answer
        );

        res.setHeader(
            "Content-Type",
            "text/event-stream; charset=utf-8"
        );

        res.setHeader(
            "Cache-Control",
            "no-cache, no-transform"
        );

        res.setHeader(
            "Connection",
            "keep-alive"
        );

        res.flushHeaders?.();

        console.log("--------------------------------");
        console.log("Starting streaming evaluation...");
        console.log("Evaluation category:", category);

        await streamAI(
            prompt,
            evaluationSystemPrompt,

            (token) => {

                if (!res.destroyed && !res.writableEnded) {

                    res.write(
                        `data: ${JSON.stringify({ token })}\n\n`
                    );

                }

            },

            {
                maxTokens: 350,
                signal: abortController.signal
            }
        );

        if (!res.destroyed && !res.writableEnded) {

            res.write("data: [DONE]\n\n");
            res.end();

        }

        console.log(
            "Evaluation endpoint total time:",
            Date.now() - startTime,
            "ms"
        );

        console.log("--------------------------------");

    } catch (error) {

        if (
            error.code === "REQUEST_ABORTED" ||
            abortController.signal.aborted
        ) {
            console.log("Streaming evaluation aborted (client disconnected).");
            return;
        }

        console.error("Streaming Evaluation Error:", error);

        if (!res.destroyed && !res.writableEnded) {

            if (res.headersSent) {

                res.write(
                    `event: error\ndata: ${JSON.stringify({
                        error: "Evaluation is temporarily unavailable. Please try again."
                    })}\n\n`
                );

                res.end();

            } else {

                res.status(500).json({
                    error: "Unable to evaluate the answer."
                });

            }

        }

    } finally {

        res.off("close", onClose);

    }

});

// ==========================================
// ROLE-BASED INTERVIEW HELPERS
// ==========================================

const ROLE_GUIDELINES = {
    "Java Developer": `- Focus on Java fundamentals, OOP, collections, exception handling,
  multithreading, JVM and practical Java development.
- Include coding concepts and real development scenarios.`,
    "Frontend Developer": `- Focus on HTML, CSS, JavaScript, responsive design,
  browser behaviour, accessibility and frontend development.
- Ask practical UI and debugging questions.`,
    "Backend Developer": `- Focus on server-side development, APIs, databases,
  authentication, application architecture and performance.
- Ask practical backend development scenarios.`,
    "Data Analyst": `- Focus on SQL, data cleaning, spreadsheets,
  statistics, data interpretation and visualization.
- Include practical analytical scenarios.`,
    "Full Stack Developer": `- Focus on frontend, backend, APIs, databases,
  application architecture and integration.
- Explore how different application layers work together.`
};

const EXPERIENCE_GUIDELINES = {
    Fresher: `- Focus on fundamentals and academic knowledge.
- Explore college projects, personal projects and internships.
- Ask beginner-friendly practical questions.
- Do not assume professional work experience.`,
    Intermediate: `- Expect practical development knowledge.
- Explore project responsibilities and implementation decisions.
- Ask moderate technical and problem-solving questions.`,
    Experienced: `- Explore architecture, complex technical decisions,
  debugging, performance and real-world responsibilities.
- Ask advanced practical and design questions.
- Do not assume a particular number of years of experience.`
};

const CATEGORY_GUIDELINES = {
    HR: `- Focus on communication, teamwork, motivation,
  career goals and professional behaviour.
- Connect HR questions to the selected job role when natural.`,
    Technical: `- Focus on the technical skills required for the selected job role.`,
    Java: `- Focus on Java-related knowledge while considering the selected job role.
- If Java is not central to the role, explore relevant Java knowledge
  without making the entire interview unrelated to the selected position.`
};

function buildRoleInstructions(jobRole, experienceLevel, category) {

    const roleGuide = ROLE_GUIDELINES[jobRole] || "";
    const experienceGuide = EXPERIENCE_GUIDELINES[experienceLevel] || "";
    const categoryGuide = CATEGORY_GUIDELINES[category] || "";

    return `
JOB ROLE: ${jobRole}
EXPERIENCE LEVEL: ${experienceLevel}
INTERVIEW CATEGORY: ${category}

ROLE GUIDELINES:
${roleGuide}

EXPERIENCE GUIDELINES:
${experienceGuide}

CATEGORY GUIDELINES:
${categoryGuide}

IMPORTANT:
- Every question must be relevant to the selected role and level.
- Do not ask advanced questions to a Fresher unnecessarily.
- Do not ask only basic questions to an Experienced candidate.
- Use the candidate's actual answers to guide follow-ups.
- Never invent candidate experience or qualifications.
`;
}

function buildInterviewEvaluationPrompt(
    category,
    jobRole,
    experienceLevel,
    history
) {
    const transcript = history
        .map(message => {
            const speaker = message.role === "interviewer"
                ? "Interviewer"
                : "Candidate";
            return `${speaker}: ${message.content}`;
        })
        .join("\n");

    return `
Evaluate the candidate's completed interview.

${buildRoleInstructions(jobRole, experienceLevel, category)}

Review the full transcript below. Assess only what the candidate actually
said. Do not invent experience, qualifications, or answers.

TRANSCRIPT:
${transcript}

Return these sections:

Overall Score: X/10

Communication: X/10

Role Knowledge: X/10

Answer Quality: X/10

Confidence Signals: X/10
Score only observable evidence of clear, composed communication in the text
transcript. Do not claim to measure the candidate's internal confidence.

Summary:
Give a concise overall assessment.

Strengths:
List specific strengths supported by the candidate's answers.

Areas to Improve:
List the most important gaps or inaccuracies supported by the answers.

Communication:
Assess clarity, structure, and relevance.

Question Review:
For each main question and follow-up, give a concise evidence-based note on
the candidate's answer. Do not grade follow-up answers as separate main topics.

Next Steps:
Give up to three concrete actions for future interview preparation.

Suggested Next Practice:
Suggest one relevant track or topic based on gaps actually present in the
transcript.

Score fairly based on relevance, accuracy, completeness, role knowledge, and
communication. Confidence Signals are only an estimate from written wording.
Do not treat the interviewer's words as candidate evidence.
`;
}

const interviewPersistence = createInterviewPersistence({ request: supabaseRequest });
const interviewService = createInterviewService({
    askAI,
    buildEvaluationPrompt: buildInterviewEvaluationPrompt,
    roles: jobRoles,
    levels: experienceLevels,
    persistence: interviewPersistence
});
app.post("/api/interview-evaluation", requireSameOrigin, authenticateGuestOrAccount, limitAccountAIRequests, interviewService.evaluate);

app.post("/api/chat-buddy", requireSameOrigin, authenticateGuestOrAccount, limitAccountAIRequests, async (req, res) => {
    const abortController = new AbortController();
    const onClose = () => {
        if (!res.writableEnded) {
            abortController.abort();
        }
    };

    res.on("close", onClose);

    try {
        const {
            message,
            history = [],
            jobRole = "Java Developer",
            experienceLevel = "Fresher"
        } = req.body;

        if (
            typeof message !== "string" ||
            !message.trim() ||
            message.length > 4000
        ) {
            return res.status(400).json({
                error: "Enter a message of 1 to 4,000 characters."
            });
        }

        if (!jobRoles.includes(jobRole)) {
            return res.status(400).json({
                error: "Invalid job role."
            });
        }

        if (!experienceLevels.includes(experienceLevel)) {
            return res.status(400).json({
                error: "Invalid experience level."
            });
        }

        if (
            !Array.isArray(history) ||
            history.length > 20 ||
            history.some(item =>
                !item ||
                !["user", "assistant"].includes(item.role) ||
                typeof item.content !== "string" ||
                !item.content.trim() ||
                item.content.length > 2000
            )
        ) {
            return res.status(400).json({
                error: "Invalid career coach conversation."
            });
        }

        if (!process.env.GEMINI_API_KEY) {
            return res.status(503).json({
                error: "The career coach is not configured on the server."
            });
        }

        const conversation = history
            .slice(-8)
            .map(item =>
                `${item.role === "assistant" ? "Career coach" : "User"}: ${item.content}`
            )
            .join("\n");

        const reply = await askAI(
            `You are IntervAI's practical, supportive career coach.

Help the user prepare for interviews and make career decisions. Tailor advice
to the role (${jobRole}) and experience level (${experienceLevel}). Be clear,
professional, and concise. Ask a clarifying question when needed. Do not claim
to know facts about the user that are not in the conversation. Do not present
practice scores as objective measures of ability. If a request is outside
career or interview preparation, briefly redirect to supported topics.

Recent conversation:
${conversation || "No previous messages."}

Latest user message:
${message.trim()}

Reply directly to the user; do not include a role label.`,
            "You are a career coach. Provide practical, honest guidance without inventing user facts.",
            {
                maxTokens: 700,
                timeout: 30000,
                signal: abortController.signal
            }
        );

        if (!reply || !reply.trim()) {
            throw new Error("Empty career coach response.");
        }

        if (!res.destroyed && !res.writableEnded) {
            return res.json({ reply: reply.trim() });
        }
    } catch (error) {
        if (
            error.code === "REQUEST_ABORTED" ||
            abortController.signal.aborted
        ) {
            return;
        }

        console.error("Career Coach Error:", error);

        if (!res.destroyed && !res.writableEnded) {
            return res.status(503).json({
                error: "The career coach is temporarily unavailable. Please try again."
            });
        }
    } finally {
        res.off("close", onClose);
    }
});

// ==========================================
// OPTIMIZED REALISTIC AI INTERVIEW
// ==========================================

app.post("/api/interview-chat", requireSameOrigin, authenticateGuestOrAccount, limitAccountAIRequests, interviewService.chat);

app.use((error, req, res, next) => {

    if (res.headersSent) {
        return next(error);
    }

    if (error instanceof multer.MulterError) {

        if (error.code === "LIMIT_FILE_SIZE") {

            return res.status(413).json({
                error: "Audio file is too large. Maximum size is 25 MB."
            });

        }

        return res.status(400).json({
            error: error.message
        });
    }

    if (error.code === "UNSUPPORTED_AUDIO_TYPE") {
        return res.status(415).json({
            error: error.message
        });
    }

    if (error.type === "entity.too.large") {
        return res.status(413).json({
            error: "Request body is too large."
        });
    }

    if (error instanceof SyntaxError && error.status === 400) {
        return res.status(400).json({
            error: "Request body contains invalid JSON."
        });
    }

    console.error(error);

    return res.status(500).json({
        error: "Something went wrong."
    });

});

// ==========================================
// START SERVER
// ==========================================

const PORT = process.env.PORT || 3000;

if (require.main === module) {
    startWhisperWorker();

    app.listen(PORT, () => {
        console.log(`IntervAI server running on port ${PORT}`);
    });
}

module.exports = {
    app,
    createRateLimiter,
    startWhisperWorker,
    transcribeAudio
};
