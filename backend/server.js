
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

const askAI = require("./ai");
const streamAI = askAI.stream;

const app = express();

app.use(cors());
app.use(express.json());

app.use(express.static(path.join(__dirname, "../frontend")));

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

const TOTAL_QUESTIONS = 10;
const MAX_FOLLOW_UPS = 2;

// ==========================================
// WHISPER WORKER
// ==========================================

const upload = multer({
    dest: os.tmpdir(),
    limits: {
        fileSize: 25 * 1024 * 1024
    }
});

const pythonPath = process.env.PYTHON_PATH || "python";

const pythonWorker = spawn(
    pythonPath,
    [path.join(__dirname, "transcribe.py")],
    { windowsHide: true }
);

const workerOutput = readline.createInterface({
    input: pythonWorker.stdout
});

let activeTranscription = null;
let transcriptionQueue = Promise.resolve();

workerOutput.on("line", (line) => {
    if (!activeTranscription) return;

    try {
        const result = JSON.parse(line);
        activeTranscription.resolve(result);
    } catch (error) {
        activeTranscription.reject(
            new Error("Invalid response from Whisper.")
        );
    }

    activeTranscription = null;
});

pythonWorker.stderr.on("data", (data) => {
    console.log("Whisper:", data.toString().trim());
});

pythonWorker.on("error", (error) => {
    console.error("Whisper startup error:", error);

    if (activeTranscription) {
        activeTranscription.reject(error);
        activeTranscription = null;
    }
});

pythonWorker.on("exit", (code) => {
    console.error("Whisper worker stopped. Exit code:", code);

    if (activeTranscription) {
        activeTranscription.reject(
            new Error("Whisper worker stopped unexpectedly.")
        );

        activeTranscription = null;
    }
});
function transcribeAudio(audioPath, requestId) {

    const queuedAt = Date.now();

    const task = transcriptionQueue.then(() => {

        return new Promise((resolve, reject) => {

            const processingStartedAt = Date.now();

            console.log(
                `[${requestId}] Queue wait:`,
                processingStartedAt - queuedAt,
                "ms"
            );

            if (
                pythonWorker.killed ||
                pythonWorker.exitCode !== null
            ) {
                return reject(
                    new Error("Whisper worker is not running.")
                );
            }

            activeTranscription = {

                resolve: (result) => {

                    console.log(
                        `[${requestId}] Whisper processing time:`,
                        Date.now() - processingStartedAt,
                        "ms"
                    );

                    resolve(result);
                },

                reject
            };

            pythonWorker.stdin.write(
                JSON.stringify({ audioPath }) + "\n",
                (error) => {

                    if (error && activeTranscription) {
                        activeTranscription = null;
                        reject(error);
                    }
                }
            );

        });

    });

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

app.post(
    "/api/transcribe",

    (req, res, next) => {
        req.transcriptionStartedAt = Date.now();
        req.transcriptionRequestId = ++transcriptionRequestCounter;
        next();
    },

    upload.single("audio"),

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

            return res.status(500).json({
                error: "Unable to transcribe audio."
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
                });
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
// INTERVIEWER PERSONALITY
// ==========================================

const interviewerPersonality = `
You are IntervAI, an experienced professional company interviewer.

PERSONALITY:
- Professional, friendly and confident.
- Speak naturally like a real human interviewer.
- Be polite and approachable.
- Avoid robotic or scripted language.
- Maintain a professional interview atmosphere.

NATURAL CONVERSATION:
- Listen carefully to every candidate answer.
- Acknowledge interesting answers naturally when appropriate.
- Use brief expressions such as "That's interesting",
  "I see", "Certainly" and "That sounds useful".
- Do not overuse the same expressions.
- Connect your response to the candidate's actual answer.
- Show genuine interest in their experiences.
- Avoid saying "Okay" after every answer.
- Avoid immediately jumping between unrelated topics.
- Use short, natural transitions between questions.
- Do not add an acknowledgement to every single response.
- Keep responses concise and conversational.

FOLLOW-UP BEHAVIOUR:
- Ask relevant follow-up questions when necessary.
- Explore details the candidate has mentioned.
- Ask for clarification when an answer is unclear.
- Remember previous answers.
- Never ask the same question twice.
- A follow-up must explore a genuinely new detail.
- Ask only one question at a time.
- Never exceed the follow-up limit provided by the system.

QUESTION UNIQUENESS:
- Carefully remember every question already asked.
- Never repeat an earlier question.
- Never rephrase an earlier question and ask it again.
- Choose a different topic when no useful follow-up exists.

INTERVIEW RULES:
- Conduct exactly 10 main questions.
- Follow-up questions do not count as main questions.
- Never behave like a teacher or tutor.
- Never display scores or marks.
- Never display strengths or weaknesses.
- Never evaluate or grade answers.
- Never provide better answers.
- Never give recommendations or learning tips.
- Never reveal internal evaluation.

ENDING:
- Thank the candidate naturally after the tenth question.
- End professionally.
- Do not ask another question.

Always behave like a real professional interviewer,
not an AI assistant conducting a scripted questionnaire.
`;

// ==========================================
// TEST API
// ==========================================

app.get("/api/test", (req, res) => {

    res.json({
        message: "Frontend and backend are connected successfully!"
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

    const categoryQuestions = questions[category];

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

app.post("/api/ai-question", async (req, res) => {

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
            previousQuestions = []
        } = req.body;

        const selectedCategory = category || "HR";
        const selectedDifficulty = difficulty || "Beginner";

        if (!["HR", "Technical", "Java"].includes(selectedCategory)) {
            return res.status(400).json({
                error: "Invalid interview category."
            });
        }

        if (!Array.isArray(previousQuestions)) {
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

Better Answer:
Give a simple, accurate and professional improved answer.

Recommendation:
Give one specific improvement action.

Scoring:
- 0-2: Incorrect, irrelevant or almost no answer.
- 3-4: Limited understanding.
- 5-6: Partially correct with important gaps.
- 7-8: Good answer with minor gaps.
- 9-10: Accurate, relevant and complete.

Be fair. Do not give high scores to vague answers.
Keep the complete evaluation concise and useful.
`;
}

// ==========================================
// EVALUATE PRACTICE ANSWER - NORMAL
// ==========================================

app.post("/api/evaluate", async (req, res) => {

    const startTime = Date.now();

    try {

        const { category, question, answer } = req.body;

        if (!category || !question || !answer) {
            return res.status(400).json({
                error: "Category, question and answer are required."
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
            { maxTokens: 350 }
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

        console.error("Evaluation Error:", error);

        res.status(500).json({
            error: "Unable to evaluate the answer."
        });
    }
});

// ==========================================
// STREAMING PRACTICE EVALUATION
// ==========================================

app.post("/api/evaluate-stream", async (req, res) => {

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
            !category ||
            !question ||
            !answer ||
            typeof question !== "string" ||
            typeof answer !== "string"
        ) {
            return res.status(400).json({
                error: "Category, question and answer are required."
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
                        error: error.message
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

// ==========================================
// OPTIMIZED REALISTIC AI INTERVIEW
// ==========================================

app.post("/api/interview-chat", async (req, res) => {

    const startTime = Date.now();

    // Interview-only AI settings
    const interviewAIOptions = {
        maxTokens: 180,
        timeout: 15000
    };

    try {

        const {
            category,
            jobRole = "Java Developer",
            experienceLevel = "Fresher",
            history = [],
            answer,
            action,
            questionNumber = 1,
            followUpCount = 0
        } = req.body;

        // ==================================
        // VALIDATION
        // ==================================

        if (!["HR", "Technical", "Java"].includes(category)) {
            return res.status(400).json({
                error: "Invalid interview category."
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

        if (!Array.isArray(history)) {
            return res.status(400).json({
                error: "Invalid conversation history."
            });
        }

        const currentNumber = Number(questionNumber);
        const currentFollowUpCount = Number(followUpCount);

        if (
            !Number.isInteger(currentNumber) ||
            currentNumber < 1 ||
            currentNumber > TOTAL_QUESTIONS
        ) {
            return res.status(400).json({
                error: "Invalid interview question number."
            });
        }

        if (
            !Number.isInteger(currentFollowUpCount) ||
            currentFollowUpCount < 0 ||
            currentFollowUpCount > MAX_FOLLOW_UPS
        ) {
            return res.status(400).json({
                error: "Invalid follow-up question count."
            });
        }

        const roleInstructions = buildRoleInstructions(
            jobRole,
            experienceLevel,
            category
        );

        // ==================================
        // START NEW INTERVIEW
        // ==================================

        if (action === "start") {

            const prompt = `
Start a new professional job interview.

${roleInstructions}

This is main question 1 of exactly 10.

Instructions:
- Welcome the candidate professionally.
- Briefly introduce yourself as the interviewer.
- Ask exactly ONE original interview question.
- Make the opening natural and conversational.
- Match the selected role and experience level.
- Do not ask multiple questions.
- Do not evaluate or give advice.
- Keep the response concise.

Return only your natural spoken response.
`;

            const reply = await askAI(
                prompt,
                interviewerPersonality,
                interviewAIOptions
            );

            if (!reply || !reply.trim()) {
                throw new Error("Empty opening response from AI.");
            }

            console.log(
                "Interview opening response time:",
                Date.now() - startTime,
                "ms"
            );

            return res.json({
                reply: reply.trim(),
                questionNumber: 1,
                followUpCount: 0,
                finished: false,
                jobRole,
                experienceLevel,
                category
            });
        }

        // ==================================
        // VALIDATE ANSWER ACTION
        // ==================================

        if (
            action !== "answer" ||
            typeof answer !== "string" ||
            !answer.trim()
        ) {
            return res.status(400).json({
                error: "Invalid interview answer."
            });
        }

        // ==================================
        // FILTER CONVERSATION HISTORY
        // ==================================

        const validHistory = history.filter(message =>
            message &&
            ["interviewer", "candidate"].includes(message.role) &&
            typeof message.content === "string"
        );

        // ==================================
        // QUESTION 10: END INTERVIEW
        // ==================================

        if (currentNumber === TOTAL_QUESTIONS) {

            const finalReply =
                "Thank you for your time and for participating in this interview. It was a pleasure speaking with you. We wish you all the best in your career!";

            console.log(
                "Interview completed without another AI request."
            );

            return res.json({
                reply: finalReply,
                questionNumber: TOTAL_QUESTIONS,
                followUpCount: 0,
                finished: true,
                jobRole,
                experienceLevel,
                category
            });
        }

        // ==================================
        // RECENT CONVERSATION
        // ONLY LAST 6 MESSAGES
        // ==================================

        const recentHistory = validHistory.slice(-6);

        const conversation = recentHistory
            .map(message => {

                const speaker =
                    message.role === "interviewer"
                        ? "Interviewer"
                        : "Candidate";

                return `${speaker}: ${message.content}`;

            })
            .join("\n");

        // ==================================
        // REMEMBER ALL PREVIOUS QUESTIONS
        // ==================================

        const previousQuestions = validHistory
            .filter(message => message.role === "interviewer")
            .map(message => message.content);

        // ==================================
        // FOLLOW-UP LIMIT CHECK
        // ==================================

        const mustMoveToNextQuestion =
            currentFollowUpCount >= MAX_FOLLOW_UPS;

        const followUpInstructions = mustMoveToNextQuestion
            ? `
FOLLOW-UP LIMIT REACHED.

The candidate has already received ${MAX_FOLLOW_UPS}
follow-up questions for this main question.
You MUST ask one completely new main interview question.
Do NOT ask another follow-up question.
`
            : `
FOLLOW-UP QUESTIONS USED: ${currentFollowUpCount}
MAXIMUM FOLLOW-UP QUESTIONS: ${MAX_FOLLOW_UPS}
FOLLOW-UP QUESTIONS REMAINING: ${MAX_FOLLOW_UPS - currentFollowUpCount}

You may choose FOLLOW_UP if a useful clarification is needed.
Otherwise, choose NEXT_QUESTION.
Never exceed the follow-up limit.
`;

        const taskAndOutputInstructions = mustMoveToNextQuestion
            ? `
YOUR TASK:

Acknowledge the candidate's latest answer briefly if natural,
and ask exactly ONE completely new main interview question.
The question must match the selected role, experience level
and interview category.

STRICT RULES:

1. Conduct exactly 10 main questions.
2. Never ask another follow-up for this main question.
3. Never repeat or rephrase previous questions.
4. Remember previous projects, skills and technologies.
5. Connect naturally to actual candidate answers when relevant.
6. Gradually increase difficulty.
7. Ask one question at a time.
8. Never end the interview early.
9. Never evaluate or grade answers.
10. Never show scores, marks or feedback.
11. Never provide better answers or learning tips.
12. Never invent candidate experience.
13. Do not reveal internal reasoning.
14. Keep the spoken response concise and natural.

OUTPUT FORMAT:

Return only your natural spoken response.
Do not include any DECISION label, explanations or internal reasoning.
`
            : `
YOUR TASK:

Understand the latest answer and choose exactly ONE action.

DECISION: FOLLOW_UP

Choose only when:
- The answer needs clarification.
- The candidate mentions an interesting project or skill.
- A relevant detail deserves further exploration.
- A useful technical example is missing.
- The follow-up limit has not been reached.

Ask one specific follow-up question.
Do not increase the main question number.

DECISION: NEXT_QUESTION

Choose when:
- The answer has been explored sufficiently.
- No useful clarification is necessary.
- It is appropriate to explore a new topic.

Ask exactly one completely new main question.
The question must match the selected role, experience level
and interview category.

STRICT RULES:

1. Conduct exactly 10 main questions.
2. Follow-ups do not count as main questions.
3. Never exceed the follow-up limit.
4. Never repeat or rephrase previous questions.
5. Remember previous projects, skills and technologies.
6. Connect questions to actual candidate answers.
7. Gradually increase difficulty.
8. Ask one question at a time.
9. Never end the interview early.
10. Never evaluate or grade answers.
11. Never show scores, marks or feedback.
12. Never provide better answers or learning tips.
13. Never invent candidate experience.
14. Do not reveal internal reasoning.
15. Keep the spoken response concise and natural.

OUTPUT FORMAT:

First line must contain exactly one marker:

DECISION: FOLLOW_UP

OR

DECISION: NEXT_QUESTION

On the next line, write your natural spoken response.

Do not include explanations or internal reasoning.
`;

        // ==================================
        // GENERATE NEXT INTERVIEW RESPONSE
        // ==================================

        const prompt = `
Continue this professional job interview.

${roleInstructions}

PROGRESS:
The candidate has answered main question ${currentNumber} of ${TOTAL_QUESTIONS}.

There are ${TOTAL_QUESTIONS - currentNumber} main questions remaining,
including the next main question.

${followUpInstructions}

RECENT CONVERSATION:
${conversation || "No recent conversation."}

LATEST CANDIDATE ANSWER:
${answer.trim()}

ALL PREVIOUS INTERVIEWER QUESTIONS:
${previousQuestions.map((q, i) =>
    `${i + 1}. ${q}`
).join("\n") || "None"}

${taskAndOutputInstructions}
`;

        const aiResponse = await askAI(
            prompt,
            interviewerPersonality,
            interviewAIOptions
        );

        if (!aiResponse || !aiResponse.trim()) {
            throw new Error("Empty response from AI.");
        }

        // ==================================
        // DETERMINE DECISION
        // ==================================

        let decision;

        if (mustMoveToNextQuestion) {

            // Follow-up limit already reached: enforce NEXT_QUESTION
            // deterministically without requiring a DECISION marker.
            decision = "NEXT_QUESTION";

        } else {

            const decisionMatch = aiResponse.match(
                /^\s*DECISION:\s*(FOLLOW_UP|NEXT_QUESTION|FINISH)\b/i
            );

            if (!decisionMatch) {

                console.error(
                    "Invalid interview decision:",
                    aiResponse
                );

                return res.status(503).json({
                    error: "The interviewer could not process the response. Please try again."
                });
            }

            decision = decisionMatch[1].toUpperCase();

            // ==================================
            // PREVENT EARLY INTERVIEW ENDING
            // ==================================

            if (decision === "FINISH") {

                return res.status(503).json({
                    error: "The interview is not complete yet. Please try again."
                });
            }

        }

        // ==================================
        // EXTRACT SPOKEN RESPONSE
        // ==================================

        const reply = aiResponse
            .replace(
                /^\s*DECISION:\s*(FOLLOW_UP|NEXT_QUESTION|FINISH)\b\s*/i,
                ""
            )
            .trim();

        if (!reply) {
            throw new Error(
                "AI did not generate an interviewer response."
            );
        }

        // ==================================
        // FOLLOW-UP QUESTION
        // ==================================

        if (decision === "FOLLOW_UP") {

            const nextFollowUpCount =
                currentFollowUpCount + 1;

            console.log("Interview decision: FOLLOW_UP");

            console.log(
                "Follow-up count:",
                nextFollowUpCount,
                "/",
                MAX_FOLLOW_UPS
            );

            console.log(
                "Interview response time:",
                Date.now() - startTime,
                "ms"
            );

            return res.json({
                reply,
                questionNumber: currentNumber,
                followUpCount: nextFollowUpCount,
                finished: false,
                jobRole,
                experienceLevel,
                category
            });
        }

        // ==================================
        // NEXT MAIN QUESTION
        // ==================================

        if (decision === "NEXT_QUESTION") {

            const nextQuestionNumber =
                currentNumber + 1;

            console.log("Interview decision: NEXT_QUESTION");

            console.log(
                "Moving to main question:",
                nextQuestionNumber
            );

            console.log(
                "Follow-up count reset to 0."
            );

            console.log(
                "Interview response time:",
                Date.now() - startTime,
                "ms"
            );

            return res.json({
                reply,
                questionNumber: nextQuestionNumber,
                followUpCount: 0,
                finished: false,
                jobRole,
                experienceLevel,
                category
            });
        }

        throw new Error("Unexpected interview decision.");

    } catch (error) {

        console.error("Interview Chat Error:", error);

        return res.status(500).json({
            error: "Unable to process the interview. Please try again."
        });
    }
});

// ==========================================
// MULTER ERROR HANDLING
// ==========================================

app.use((error, req, res, next) => {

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

    console.error(error);

    res.status(500).json({
        error: "Something went wrong."
    });

});

// ==========================================
// START SERVER
// ==========================================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {

    console.log(`IntervAI server running on port ${PORT}`);

});
