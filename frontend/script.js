
// ==========================================
// INTERVAI - COMPLETE FRONTEND SCRIPT
// AI Question Source Indicator + Interview Follow-Up Counter
// ==========================================


// ==========================================
// GET HTML ELEMENTS
// ==========================================

function accountRequestHeaders(json = true) {
    const user = window.intervaiAuth?.getUser();
    const accountHeader = user?.id && user.id !== "guest-local"
        ? { "X-IntervAI-Account": user.id }
        : {};

    return {
        ...(json ? { "Content-Type": "application/json" } : {}),
        ...accountHeader
    };
}

const startButtons = document.querySelectorAll(".start-btn");

const interviewButtons = document.querySelectorAll(".interview-btn");
const getStartedButton = document.querySelector(".login-btn");
const categoryCards = document.querySelectorAll(".category-card");
const categoriesContainer = document.querySelector(".categories");

let selectedCategory = "";
let selectedJobRole = "Java Developer";
let selectedExperienceLevel = "Fresher";

let availableJobRoles = [
    "Java Developer",
    "Frontend Developer",
    "Backend Developer",
    "Data Analyst",
    "Full Stack Developer"
];

let availableExperienceLevels = [
    "Fresher",
    "Intermediate",
    "Experienced"
];


// ==========================================
// PRACTICE MODE VARIABLES
// ==========================================

let practiceQuestion = "";
let practiceQuestionSource = "ai";
let practiceQuestionNumber = 0;

const totalPracticeQuestions = 5;

let practiceEvaluations = [];
let practiceScores = [];
let previousPracticeQuestions = [];
let practiceAnswers = [];
let practiceSessionId = null;
let practiceSessionStartedAt = null;

let practiceModeActive = false;
let evaluationInProgress = false;


// ==========================================
// AI INTERVIEW VARIABLES
// ==========================================

let currentQuestion = 1;
let interviewHistory = [];
let interviewFinished = false;
let currentFollowUpCount = 0;
let interviewSessionId = null;
let interviewSessionStartedAt = null;
let interviewToken = null;
let interviewStep = 0;
let activeSessionMode = null;
let activeDraftAnswer = "";
let onboardingComplete = false;
let interviewClockTimer = null;

const totalQuestions = 10;
const MAX_FOLLOW_UPS = 2;
const LOCAL_DATA_VERSION = 1;
const SESSION_HISTORY_KEY = "intervai.sessions.v1";
const PREFERENCES_KEY = "intervai.preferences.v1";
const CHAT_HISTORY_KEY = "intervai.chat.v1";
const ACTIVE_SESSION_KEY = "intervai.active-session.v1";

let storedSessions = [];
let storedChat = [];
let storageDataCorrupt = false;
let storageStatusMessage = "";
let preferencesDataCorrupt = false;
let chatDataCorrupt = false;


// ==========================================
// MICROPHONE VARIABLES
// ==========================================

let mediaRecorder = null;
let microphoneStream = null;

let microphoneActive = false;
let microphoneStarting = false;

let microphoneChunks = [];

let activeMicInput = null;
let activeMicButton = null;
let activeMicStatus = null;
let activeMicCancelButton = null;

let recordingTimer = null;
let recordingStartedAt = null;
let microphoneStartPromise = Promise.resolve();
let microphoneCompletion = Promise.resolve();
let resolveMicrophoneCompletion = null;
let microphoneOperationId = 0;
let activeTranscriptionController = null;

let activeSessionId = 0;
let activeSessionController = new AbortController();
let interviewSubmissionInProgress = false;
let workspaceSetupReady = false;
let sessionRecoveryOffered = false;

function beginNewSession() {
    if (activeSessionMode) {
        const sessionName = activeSessionMode === "practice"
            ? "Practice"
            : "Interview";
        if (!window.confirm(
            `Discard this unfinished ${sessionName} session and its locally saved answers?`
        )) {
            return null;
        }
    }

    activeSessionController.abort();
    if (interviewClockTimer) {
        clearInterval(interviewClockTimer);
        interviewClockTimer = null;
    }
    activeSessionController = new AbortController();
    activeSessionId += 1;
    evaluationInProgress = false;
    interviewSubmissionInProgress = false;
    cancelMicrophone();
    activeSessionMode = null;
    activeDraftAnswer = "";
    removeActiveSession();
    return activeSessionId;
}

function isCurrentSession(sessionId) {
    return sessionId === activeSessionId;
}

function getLocalStorage() {
    try {
        return window.intervaiStorage;
    } catch (error) {
        storageStatusMessage =
            "Browser storage is unavailable. Activity will not persist after this page closes.";
        return null;
    }
}

function createRecordId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
        return window.crypto.randomUUID();
    }

    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isValidSavedAnswer(answer) {
    return Boolean(
        answer &&
        typeof answer.question === "string" &&
        answer.question.trim() &&
        answer.question.length <= 4000 &&
        typeof answer.answer === "string" &&
        answer.answer.trim() &&
        answer.answer.length <= 12000 &&
        typeof answer.evaluation === "string" &&
        answer.evaluation.length <= 12000 &&
        (answer.score === null ||
            (Number.isFinite(answer.score) &&
                answer.score >= 0 &&
                answer.score <= 10))
    );
}

function isValidSavedSession(session) {
    const minimumAnswers = session && session.type === "practice" ? 5 : 10;

    return Boolean(
        session &&
        typeof session.id === "string" &&
        session.id.length > 0 &&
        ["practice", "interview"].includes(session.type) &&
        ["HR", "Technical", "Java"].includes(session.category) &&
        availableJobRoles.includes(session.jobRole) &&
        availableExperienceLevels.includes(session.experienceLevel) &&
        typeof session.completedAt === "string" &&
        Number.isFinite(Date.parse(session.completedAt)) &&
        Number.isFinite(session.durationSeconds) &&
        session.durationSeconds >= 0 &&
        Array.isArray(session.answers) &&
        session.answers.length >= minimumAnswers &&
        session.answers.length <= 30 &&
        session.answers.every(isValidSavedAnswer) &&
        (session.type !== "practice" ||
            session.answers.every(answer => answer.evaluation.trim())) &&
        typeof session.evaluation === "string" &&
        session.evaluation.trim() &&
        session.evaluation.length <= 60000 &&
        (session.score === null ||
            (Number.isFinite(session.score) &&
                session.score >= 0 &&
                session.score <= 10))
    );
}

function readStoredSessions() {
    const storage = getLocalStorage();
    if (!storage) return [];

    try {
        const raw = storage.getItem(SESSION_HISTORY_KEY);
        if (!raw) return [];

        const parsed = JSON.parse(raw);
        if (
            !parsed ||
            parsed.version !== LOCAL_DATA_VERSION ||
            !Array.isArray(parsed.sessions) ||
            !parsed.sessions.every(isValidSavedSession)
        ) {
            storageDataCorrupt = true;
            storageStatusMessage =
                "Saved activity could not be validated. Clear local data to start a fresh history.";
            return [];
        }

        const uniqueSessions = new Map();
        parsed.sessions.forEach(session => {
            if (!uniqueSessions.has(session.id)) {
                uniqueSessions.set(session.id, session);
            }
        });
        return [...uniqueSessions.values()];
    } catch (error) {
        storageDataCorrupt = true;
        storageStatusMessage =
            "Saved activity could not be read. Clear local data to start a fresh history.";
        return [];
    }
}

function readStoredChat() {
    const storage = getLocalStorage();
    if (!storage) return [];

    try {
        const raw = storage.getItem(CHAT_HISTORY_KEY);
        if (!raw) return [];

        const parsed = JSON.parse(raw);
        if (
            !parsed ||
            parsed.version !== LOCAL_DATA_VERSION ||
            !Array.isArray(parsed.messages) ||
            parsed.messages.some(message =>
                !message ||
                !["user", "assistant"].includes(message.role) ||
                typeof message.content !== "string" ||
                !message.content.trim() ||
                message.content.length > 4000 ||
                typeof message.createdAt !== "string" ||
                !Number.isFinite(Date.parse(message.createdAt))
            )
        ) {
            chatDataCorrupt = true;
            storageStatusMessage =
                "Saved career coach messages were invalid and were not loaded.";
            return [];
        }

        return parsed.messages;
    } catch (error) {
        chatDataCorrupt = true;
        storageStatusMessage =
            "Saved career coach messages could not be read.";
        return [];
    }
}

function persistStoredChat() {
    if (chatDataCorrupt) return false;

    const storage = getLocalStorage();
    if (!storage) return false;

    try {
        storage.setItem(CHAT_HISTORY_KEY, JSON.stringify({
            version: LOCAL_DATA_VERSION,
            messages: storedChat
        }));
        return true;
    } catch (error) {
        storageStatusMessage =
            "Career coach history could not be saved in this browser.";
        renderLocalActivity();
        return false;
    }
}

function persistStoredSessions(sessions) {
    if (storageDataCorrupt) return false;

    const storage = getLocalStorage();
    if (!storage) return false;

    try {
        storage.setItem(SESSION_HISTORY_KEY, JSON.stringify({
            version: LOCAL_DATA_VERSION,
            sessions
        }));
        storageStatusMessage = "";
        return true;
    } catch (error) {
        storageStatusMessage =
            "Browser storage is full or unavailable. This activity is only available until the page closes.";
        return false;
    }
}

function loadPreferences() {
    const storage = getLocalStorage();
    if (!storage) return;

    try {
        const raw = storage.getItem(PREFERENCES_KEY);
        if (!raw) return;

        const parsed = JSON.parse(raw);
        if (
            !parsed ||
            parsed.version !== LOCAL_DATA_VERSION ||
            !["", "HR", "Technical", "Java"].includes(parsed.category) ||
            !availableJobRoles.includes(parsed.jobRole) ||
            !availableExperienceLevels.includes(parsed.experienceLevel) ||
            typeof parsed.onboardingComplete !== "boolean"
        ) {
            preferencesDataCorrupt = true;
            storageStatusMessage =
                "Saved preferences were invalid and were ignored.";
            return;
        }

        selectedCategory = parsed.category;
        selectedJobRole = parsed.jobRole;
        selectedExperienceLevel = parsed.experienceLevel;
        onboardingComplete = parsed.onboardingComplete;
    } catch (error) {
        preferencesDataCorrupt = true;
        storageStatusMessage =
            "Saved preferences could not be read and were ignored.";
    }
}

function persistPreferences() {
    if (preferencesDataCorrupt) return;

    const storage = getLocalStorage();
    if (!storage) return;

    try {
        storage.setItem(PREFERENCES_KEY, JSON.stringify({
            version: LOCAL_DATA_VERSION,
            category: selectedCategory,
            jobRole: selectedJobRole,
            experienceLevel: selectedExperienceLevel,
            onboardingComplete
        }));
    } catch (error) {
        storageStatusMessage =
            "Preferences could not be saved in this browser.";
        renderLocalActivity();
    }
}

function removeActiveSession() {
    const storage = getLocalStorage();
    if (!storage) return;

    try {
        storage.removeItem(ACTIVE_SESSION_KEY);
    } catch (error) {
        storageStatusMessage =
            "The saved draft could not be removed from this browser.";
    }
}

function isValidActiveSession(active) {
    if (
        !active ||
        active.version !== LOCAL_DATA_VERSION ||
        !["practice", "interview"].includes(active.mode) ||
        typeof active.id !== "string" ||
        !active.id ||
        !["HR", "Technical", "Java"].includes(active.category) ||
        !availableJobRoles.includes(active.jobRole) ||
        !availableExperienceLevels.includes(active.experienceLevel) ||
        !Number.isFinite(active.startedAt) ||
        active.startedAt > Date.now() ||
        Date.now() - active.startedAt > 24 * 60 * 60 * 1000 ||
        typeof active.draftAnswer !== "string" ||
        active.draftAnswer.length >
            (active.mode === "practice" ? 12000 : 4000)
    ) {
        return false;
    }

    if (active.mode === "practice") {
        return Boolean(
            Number.isInteger(active.questionNumber) &&
            active.questionNumber >= 1 &&
            active.questionNumber <= totalPracticeQuestions &&
            typeof active.question === "string" &&
            active.question.trim() &&
            active.question.length <= 1000 &&
            ["ai", "question-bank"].includes(active.questionSource) &&
            Array.isArray(active.previousQuestions) &&
            active.previousQuestions.length <= totalPracticeQuestions &&
            active.previousQuestions.every(item =>
                typeof item === "string" && item.length <= 1000
            ) &&
            Array.isArray(active.answers) &&
            active.answers.length <= totalPracticeQuestions &&
            active.answers.every(isValidSavedAnswer) &&
            Array.isArray(active.evaluations) &&
            active.evaluations.length === active.answers.length &&
            active.evaluations.every(item =>
                typeof item === "string" && item.length <= 12000
            ) &&
            Array.isArray(active.scores) &&
            active.scores.length <= totalPracticeQuestions &&
            active.scores.every(score =>
                Number.isFinite(score) && score >= 0 && score <= 10
            )
        );
    }

    return Boolean(
        Number.isInteger(active.questionNumber) &&
        active.questionNumber >= 1 &&
        active.questionNumber <= totalQuestions &&
        Number.isInteger(active.followUpCount) &&
        active.followUpCount >= 0 &&
        active.followUpCount <= MAX_FOLLOW_UPS &&
        typeof active.finished === "boolean" &&
        Array.isArray(active.history) &&
        active.history.length >= 1 &&
        active.history.length <= 64 &&
        active.history.every(message =>
            message &&
            ["interviewer", "candidate"].includes(message.role) &&
            typeof message.content === "string" &&
            message.content.trim() &&
            message.content.length <= 4000
        ) &&
        (!active.finished ||
            active.history.filter(message => message.role === "candidate").length >= totalQuestions)
    );
}

function persistActiveSession() {
    if (!activeSessionMode) return;

    const storage = getLocalStorage();
    if (!storage) return;

    const base = {
        version: LOCAL_DATA_VERSION,
        mode: activeSessionMode,
        id: activeSessionMode === "practice"
            ? practiceSessionId
            : interviewSessionId,
        startedAt: activeSessionMode === "practice"
            ? practiceSessionStartedAt
            : interviewSessionStartedAt,
        category: selectedCategory,
        jobRole: selectedJobRole,
        experienceLevel: selectedExperienceLevel,
        draftAnswer: activeDraftAnswer
    };

    const active = activeSessionMode === "practice"
        ? {
            ...base,
            questionNumber: practiceQuestionNumber,
            question: practiceQuestion,
            questionSource: practiceQuestionSource,
            previousQuestions: practicePreviousQuestionsSnapshot(),
            answers: practiceAnswers,
            evaluations: practiceEvaluations,
            scores: practiceScores
        }
        : {
            ...base,
            questionNumber: currentQuestion,
            followUpCount: currentFollowUpCount,
            finished: interviewFinished,
            history: interviewHistory,
            interviewToken,
            interviewStep
        };

    if (!isValidActiveSession(active)) return;

    try {
        storage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(active));
    } catch (error) {
        storageStatusMessage =
            "Your unfinished session could not be saved because browser storage is full or unavailable.";
        renderLocalActivity();
    }
}

function practicePreviousQuestionsSnapshot() {
    return previousPracticeQuestions.slice(-totalPracticeQuestions);
}

function readActiveSession() {
    const storage = getLocalStorage();
    if (!storage) return null;

    try {
        const raw = storage.getItem(ACTIVE_SESSION_KEY);
        if (!raw) return null;

        const active = JSON.parse(raw);
        if (isValidActiveSession(active)) return active;

        storageStatusMessage =
            "An unfinished session was expired or invalid and cannot be resumed.";
        if (active && Number.isFinite(active.startedAt) &&
            Date.now() - active.startedAt > 24 * 60 * 60 * 1000) {
            storage.removeItem(ACTIVE_SESSION_KEY);
        }
        return null;
    } catch (error) {
        storageStatusMessage =
            "An unfinished session could not be read and was not restored.";
        return null;
    }
}

function updateCategorySelection() {
    categoryCards.forEach(card => {
        const category = card.dataset.category || "";
        const heading = card.querySelector("h3, strong");
        const text = heading ? heading.textContent : "";
        const selected = category
            ? category === selectedCategory
            : (selectedCategory === "HR" && text.includes("HR")) ||
                (selectedCategory === "Technical" && text.includes("Technical")) ||
                (selectedCategory === "Java" && text.includes("Java"));

        card.setAttribute("aria-pressed", String(Boolean(selected)));
        card.style.borderColor = selected ? "#6558d3" : "#e6e9f1";
    });
}

function showOnboarding() {
    if (onboardingComplete || document.getElementById("intervai-onboarding")) {
        return;
    }

    const dialog = document.createElement("dialog");
    dialog.id = "intervai-onboarding";
    dialog.setAttribute("aria-labelledby", "intervai-onboarding-title");
    dialog.style.cssText =
        "max-width:min(540px,92vw);padding:26px;border:1px solid #dbe1ef;border-radius:16px;background:#fff;color:#111a3a;";
    dialog.innerHTML = `
        <h2 id="intervai-onboarding-title">Welcome to <span class="onboarding-brand-accent">IntervAI</span></h2>
        <p><strong class="onboarding-mode-label onboarding-practice-label">Practice Mode</strong> gives feedback after each answer. <strong class="onboarding-mode-label onboarding-interview-label">Interview Mode</strong> is a ten-question mock interview with feedback only after it ends.</p>
        <p>You can type or record answers. Audio is sent to this app's server for Whisper transcription; interview answers and career coach messages are sent to Gemini when you request AI responses or evaluation.</p>
        <p>Completed reports and preferences sync to your account when available. Drafts and chat stay in this browser.</p>
        <label for="onboarding-category">Interview track</label>
        <select id="onboarding-category">
            <option value="HR">HR</option>
            <option value="Technical">Technical</option>
            <option value="Java">Java</option>
        </select>
        <label for="onboarding-role">Target role</label>
        <select id="onboarding-role"></select>
        <label for="onboarding-experience">Experience level</label>
        <select id="onboarding-experience"></select>
        <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px;">
            <button type="button" class="btn btn-outline" data-onboarding-skip>Skip</button>
            <button type="button" class="btn btn-primary" data-onboarding-start>Start first practice</button>
        </div>
    `;

    const roleSelect = dialog.querySelector("#onboarding-role");
    const experienceSelect = dialog.querySelector("#onboarding-experience");
    roleSelect.innerHTML = availableJobRoles.map(role =>
        `<option value="${escapeHTML(role)}">${escapeHTML(role)}</option>`
    ).join("");
    experienceSelect.innerHTML = availableExperienceLevels.map(level =>
        `<option value="${escapeHTML(level)}">${escapeHTML(level)}</option>`
    ).join("");
    dialog.querySelector("#onboarding-category").value =
        selectedCategory || "Technical";
    roleSelect.value = selectedJobRole;
    experienceSelect.value = selectedExperienceLevel;

    function completeOnboarding(startPractice) {
        if (startPractice) {
            selectedCategory =
                dialog.querySelector("#onboarding-category").value;
            selectedJobRole = roleSelect.value;
            selectedExperienceLevel = experienceSelect.value;
        }
        onboardingComplete = true;
        persistPreferences();

        const targetRole = document.getElementById("job-role");
        const targetExperience =
            document.getElementById("experience-level");
        if (startPractice) {
            updateCategorySelection();
            if (targetRole) targetRole.value = selectedJobRole;
            if (targetExperience) {
                targetExperience.value = selectedExperienceLevel;
            }
        }

        dialog.close();
        dialog.remove();

        if (startPractice && startButtons.length) {
            startButtons[0].click();
        }
    }

    dialog.querySelector("[data-onboarding-skip]")
        .addEventListener("click", () => completeOnboarding(false));
    dialog.querySelector("[data-onboarding-start]")
        .addEventListener("click", () => completeOnboarding(true));
    document.body.appendChild(dialog);

    if (typeof dialog.showModal === "function") {
        dialog.showModal();
    } else {
        onboardingComplete = true;
        persistPreferences();
        dialog.remove();
    }
}

function resumeStoredSession(active) {
    activeSessionController.abort();
    activeSessionController = new AbortController();
    activeSessionId += 1;
    cancelMicrophone();

    selectedCategory = active.category;
    selectedJobRole = active.jobRole;
    selectedExperienceLevel = active.experienceLevel;
    activeSessionMode = active.mode;
    activeDraftAnswer = active.draftAnswer;
    onboardingComplete = true;
    persistPreferences();
    updateCategorySelection();

    const roleSelect = document.getElementById("job-role");
    const experienceSelect = document.getElementById("experience-level");
    if (roleSelect) roleSelect.value = selectedJobRole;
    if (experienceSelect) experienceSelect.value = selectedExperienceLevel;

    if (active.mode === "practice") {
        const stage = document.getElementById("practice-stage");
        const placeholder = stage?.querySelector(".stage-placeholder");
        if (placeholder) placeholder.hidden = true;
        if (stage && questionBox.parentElement !== stage) stage.appendChild(questionBox);
        if (window.intervaiShowScreen) window.intervaiShowScreen("practice");
        practiceSessionId = active.id;
        practiceSessionStartedAt = active.startedAt;
        practiceQuestionNumber = active.questionNumber;
        practiceQuestion = active.question;
        practiceQuestionSource = active.questionSource;
        previousPracticeQuestions = active.previousQuestions;
        practiceAnswers = active.answers;
        practiceEvaluations = active.evaluations;
        practiceScores = active.scores;
        practiceModeActive = true;
        displayPracticeQuestion();
    } else {
        interviewSessionId = active.id;
        interviewSessionStartedAt = active.startedAt;
        currentQuestion = active.questionNumber;
        currentFollowUpCount = active.followUpCount;
        interviewFinished = active.finished;
        interviewHistory = active.history;
        interviewToken = active.interviewToken || null;
        interviewStep = Number.isInteger(active.interviewStep) ? active.interviewStep : 0;
        if (!interviewToken) {
            const stage = document.getElementById("interview-stage");
            const placeholder = stage?.querySelector(".stage-placeholder");
            if (placeholder) placeholder.hidden = true;
            if (stage && questionBox.parentElement !== stage) stage.appendChild(questionBox);
            questionBox.style.display = "block";
            window.intervaiShowScreen?.("interview");
            questionBox.textContent = "This older interview cannot be verified. Your saved draft remains in browser storage. Copy it before starting a new interview.";
            const draft = document.createElement("textarea");
            draft.value = active.draftAnswer || "";
            draft.readOnly = true;
            const restart = document.createElement("button");
            restart.type = "button";
            restart.textContent = "Start a new interview";
            restart.addEventListener("click", () => interviewButtons[0]?.click());
            questionBox.append(draft, restart);
            return;
        }
        const lastMessage = interviewHistory[interviewHistory.length - 1];
        displayInterviewerMessage(lastMessage.content);

        if (interviewFinished) {
            evaluateCompletedInterview(activeSessionId);
        }
    }

    questionBox.scrollIntoView({ behavior: "smooth", block: "center" });
}

function offerSessionRecovery() {
    const active = readActiveSession();
    if (!active) {
        showOnboarding();
        renderLocalActivity();
        return;
    }

    const dialog = document.createElement("dialog");
    dialog.id = "intervai-session-recovery";
    dialog.setAttribute("aria-labelledby", "intervai-recovery-title");
    dialog.style.cssText =
        "max-width:min(480px,92vw);padding:24px;border:1px solid #dbe1ef;border-radius:16px;background:#fff;color:#111a3a;";
    dialog.innerHTML = `
        <h2 id="intervai-recovery-title">Resume your unfinished session?</h2>
        <p>Your ${active.mode === "practice" ? "Practice" : "Interview"} session was saved in this browser. It will be resumed with its saved question and conversation context.</p>
        <p>Saved text may contain personal information. It is not synced to other devices.</p>
        <div style="display:flex;gap:10px;justify-content:flex-end;">
            <button type="button" class="btn btn-outline" data-recovery-discard>Discard</button>
            <button type="button" class="btn btn-primary" data-recovery-resume>Resume session</button>
        </div>
    `;
    dialog.querySelector("[data-recovery-resume]")
        .addEventListener("click", () => {
            dialog.close();
            dialog.remove();
            resumeStoredSession(active);
        });
    dialog.querySelector("[data-recovery-discard]")
        .addEventListener("click", () => {
            if (!window.confirm("Discard this unfinished session and its saved answers?")) {
                return;
            }
            removeActiveSession();
            dialog.close();
            dialog.remove();
            if (!onboardingComplete) showOnboarding();
        });
    document.body.appendChild(dialog);

    if (typeof dialog.showModal === "function") {
        dialog.showModal();
    } else {
        dialog.remove();
        storageStatusMessage =
            "This browser does not support session recovery dialogs.";
        renderLocalActivity();
    }
}

function mountWorkspaceNavigation() {
    const navigation = document.querySelector(".nav-links");
    if (!navigation) return;

    [
        { label: "History", href: "#activity" },
        { label: "Career Coach", href: "#intervai-chat-buddy" }
    ].forEach(item => {
        if (navigation.querySelector(`a[href="${item.href}"]`)) return;
        const link = document.createElement("a");
        link.href = item.href;
        link.textContent = item.label;
        navigation.appendChild(link);
    });
}

window.addEventListener("beforeunload", event => {
    if (!activeSessionMode) return;
    event.preventDefault();
    event.returnValue = "";
});


function parseEvaluationScore(evaluation) {
    const scoreMatch = String(evaluation || "")
        .replace(/\*/g, "")
        .match(/(?:Overall\s+)?Score:\s*(\d+(?:\.\d+)?)\s*\/\s*10/i);

    if (!scoreMatch) return null;

    const score = Number(scoreMatch[1]);
    return Number.isFinite(score) && score >= 0 && score <= 10
        ? score
        : null;
}

function saveCompletedSession(session) {
    if (!isValidSavedSession(session)) {
        console.error("Refusing to save an incomplete or invalid session.");
        return false;
    }

    if (storedSessions.some(item => item.id === session.id)) {
        return true;
    }

    const nextSessions = [session, ...storedSessions];

    storedSessions = nextSessions;
    const localHistory = readStoredSessions();
    const locallySaved = persistStoredSessions([session, ...localHistory.filter(item => item.id !== session.id)]);
    renderLocalActivity();
    window.dispatchEvent(new CustomEvent("intervai:session-completed", {
        detail: { session, locallySaved }
    }));
    return true;
}

function formatSessionDate(value) {
    try {
        return new Intl.DateTimeFormat(undefined, {
            dateStyle: "medium",
            timeStyle: "short"
        }).format(new Date(value));
    } catch (error) {
        return value;
    }
}

function buildSessionReport(session) {
    const lines = [
        "IntervAI - Interview Practice Report",
        `Date: ${formatSessionDate(session.completedAt)}`,
        `Session: ${session.type === "practice" ? "Practice Mode" : "Interview Mode"}`,
        `Role: ${session.jobRole}`,
        `Experience: ${session.experienceLevel}`,
        `Category: ${session.category}`,
        `Duration: ${Math.floor(session.durationSeconds / 60)}m ${session.durationSeconds % 60}s`,
        `Overall score: ${session.score === null ? "Not available" : `${session.score.toFixed(1)} / 10`}`,
        "",
        "Final evaluation",
        session.evaluation,
        "",
        "Question and answer review"
    ];

    session.answers.forEach((item, index) => {
        lines.push(
            "",
            `${index + 1}. Question`,
            item.question,
            "Answer",
            item.answer,
            item.score === null
                ? "Answer score: Not available"
                : `Answer score: ${item.score.toFixed(1)} / 10`,
            "Feedback",
            item.evaluation || "See the final evaluation above."
        );
    });

    lines.push(
        "",
        "Practice guidance only: AI-generated feedback is not an objective measure of ability."
    );

    return lines.join("\n");
}

function collectInterviewAnswerPairs(history) {
    let currentQuestionText = "";
    const answers = [];

    history.forEach(message => {
        if (message.role === "interviewer") {
            currentQuestionText = message.content;
        } else if (message.role === "candidate") {
            answers.push({
                question: currentQuestionText || "Interview question",
                answer: message.content,
                evaluation: "",
                score: null
            });
        }
    });

    return answers;
}

function downloadSessionReport(session) {
    const report = buildSessionReport(session);
    const blob = new Blob([report], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const datePart = session.completedAt.slice(0, 10);

    anchor.href = url;
    anchor.download = `intervai-${session.type}-report-${datePart}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openSessionReport(session) {
    let dialog = document.getElementById("intervai-session-report-dialog");

    if (!dialog) {
        dialog = document.createElement("dialog");
        dialog.id = "intervai-session-report-dialog";
        dialog.setAttribute("aria-labelledby", "intervai-session-report-title");
        dialog.style.cssText =
            "max-width:min(760px,92vw);max-height:85vh;padding:24px;border:1px solid #dbe1ef;border-radius:16px;background:#fff;color:#111a3a;";
        dialog.innerHTML = `
            <header style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
                <h2 id="intervai-session-report-title">Session report</h2>
                <button type="button" class="btn btn-outline" data-report-close>Close</button>
            </header>
            <pre data-report-content style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:60vh;overflow:auto;font:inherit;"></pre>
            <button type="button" class="btn btn-primary" data-report-download>Download report</button>
        `;
        dialog.addEventListener("click", event => {
            if (event.target === dialog ||
                event.target.closest("[data-report-close]")) {
                dialog.close();
            }
        });
        dialog.addEventListener("click", event => {
            if (event.target.closest("[data-report-download]")) {
                const sessionId = dialog.dataset.sessionId;
                const reportSession = storedSessions.find(
                    item => item.id === sessionId
                );
                if (reportSession) downloadSessionReport(reportSession);
            }
        });
        document.body.appendChild(dialog);
    }

    dialog.dataset.sessionId = session.id;
    dialog.querySelector("#intervai-session-report-title").textContent =
        `${session.type === "practice" ? "Practice" : "Interview"} report`;
    dialog.querySelector("[data-report-content]").textContent =
        buildSessionReport(session);

    if (typeof dialog.showModal === "function") {
        dialog.showModal();
    } else {
        window.alert(buildSessionReport(session));
    }
}

function renderLocalInsights() {
    const activityCard = document.getElementById("intervai-analytics-content");
    if (!activityCard) return;

    let insights = document.getElementById("intervai-local-insights");
    if (!insights) {
        insights = document.createElement("div");
        insights.id = "intervai-local-insights";
        insights.className = "activity-list";
        activityCard.appendChild(insights);
    }

    const selectedRange = insights.querySelector("#local-analytics-range")?.value || "30";
    const rangeDays = selectedRange === "7" ? 7 : 30;
    const rangeStart = Date.now() - rangeDays * 24 * 60 * 60 * 1000;
    const periodSessions = storedSessions.filter(
        session => Date.parse(session.completedAt) >= rangeStart
    );
    const scoredSessions = periodSessions
        .filter(session => session.score !== null);
    const averageScore = scoredSessions.length
        ? scoredSessions.reduce((sum, item) => sum + item.score, 0) /
            scoredSessions.length
        : null;
    const completedAnswers = storedSessions.reduce(
        (sum, item) => sum + item.answers.length,
        0
    );
    const experiencePoints = storedSessions.reduce((sum, item) =>
        sum + item.answers.length * 10 + (item.type === "interview" ? 25 : 0), 0);
    const completedDays = new Set(storedSessions.map(session =>
        new Date(session.completedAt).toDateString()
    ));
    const today = new Date();
    const todayKey = today.toDateString();
    const todaySessions = storedSessions.filter(
        session => new Date(session.completedAt).toDateString() === todayKey
    ).length;
    let streakDay = new Date(today);
    if (!completedDays.has(streakDay.toDateString())) {
        streakDay.setDate(streakDay.getDate() - 1);
    }
    let streak = 0;
    while (completedDays.has(streakDay.toDateString())) {
        streak += 1;
        streakDay.setDate(streakDay.getDate() - 1);
    }
    const trackAverages = new Map();
    scoredSessions.forEach(session => {
        const values = trackAverages.get(session.category) || [];
        values.push(session.score);
        trackAverages.set(session.category, values);
    });
    const trackBreakdown = [...trackAverages.entries()].map(
        ([category, scores]) =>
            `${category}: ${(scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(1)} / 10`
    );
    const scoreHistory = scoredSessions.slice(0, 7).map(session =>
        `${formatSessionDate(session.completedAt)} — ${session.score.toFixed(1)} / 10`
    );

    insights.innerHTML = `
        <div class="activity-header">
            <div>
                <span class="section-label">YOUR PROGRESS</span>
                <h2>Analytics from saved activity</h2>
            </div>
        </div>
        <label for="local-analytics-range">Performance window</label>
        <select id="local-analytics-range">
            <option value="7" ${rangeDays === 7 ? "selected" : ""}>Last 7 days</option>
            <option value="30" ${rangeDays === 30 ? "selected" : ""}>Last 30 days</option>
        </select>
        <p>${storedSessions.length} completed sessions · ${completedAnswers} reviewed answers · ${experiencePoints} XP</p>
        <p>Daily goal: ${todaySessions ? "1 / 1 session completed today" : "0 / 1 sessions today"} · Current streak: ${streak} ${streak === 1 ? "day" : "days"}</p>
        <p>${averageScore === null
            ? `No scored sessions in the last ${rangeDays} days. Complete an evaluated session to see a trend.`
            : `Average recorded score: ${averageScore.toFixed(1)} / 10 across ${scoredSessions.length} scored sessions in the last ${rangeDays} days.`}</p>
        <h3>Recent score history</h3>
        <ul>${scoreHistory.length
            ? scoreHistory.map(item => `<li>${escapeHTML(item)}</li>`).join("")
            : "<li>No score history in this period.</li>"}</ul>
        <h3>Category score breakdown</h3>
        <p>${trackBreakdown.length
            ? trackBreakdown.map(escapeHTML).join(" · ")
            : "More completed evaluations are needed for a category breakdown."}</p>
    `;

    if (!insights.dataset.analyticsBound) {
        insights.addEventListener("change", event => {
            if (event.target.id === "local-analytics-range") {
                renderLocalInsights();
            }
        });
        insights.dataset.analyticsBound = "true";
    }
}

window.intervaiRenderInsights = renderLocalInsights;

function renderLocalActivity() {
    const activityList = document.getElementById("recent-activity-list");
    const activityMeta = document.querySelector(".activity-meta");

    if (!activityList) return;

    if (activityMeta) {
        const accountUser = window.intervaiAuth &&
            window.intervaiAuth.getUser();
        const accountSessions = window.intervaiRemoteSessions;
        if (accountUser && Array.isArray(accountSessions)) {
            const remoteIds = new Set(accountSessions.map(item => item.id));
            const browserOnlyCount = storedSessions.filter(
                item => !remoteIds.has(item.id)
            ).length;
            activityMeta.textContent = browserOnlyCount
                ? `${accountSessions.length} account reports · ${browserOnlyCount} browser-only reports`
                : `${accountSessions.length} reports linked to your account`;
        } else {
            activityMeta.textContent =
                "Browser-local records remain until you choose to clear them.";
        }
    }

    let status = document.getElementById("intervai-storage-status");
    if (!status) {
        status = document.createElement("p");
        status.id = "intervai-storage-status";
        status.setAttribute("role", "status");
        status.setAttribute("aria-live", "polite");
        activityList.parentElement.insertBefore(status, activityList);
    }
    status.textContent = storageStatusMessage;

    let clearButton = document.getElementById("intervai-clear-local-data");
    const activityHeader = document.querySelector(".activity-header");
    if (activityHeader && !clearButton) {
        clearButton = document.createElement("button");
        clearButton.id = "intervai-clear-local-data";
        clearButton.type = "button";
        clearButton.className = "btn btn-outline";
        clearButton.textContent = "Clear local data";
        clearButton.setAttribute(
            "aria-label",
            "Clear saved history, preferences, drafts, and chat from this browser"
        );
        clearButton.addEventListener("click", clearLocalData);
        activityHeader.appendChild(clearButton);
    }

    if (!storedSessions.length) {
        activityList.innerHTML = `
            <div class="activity-empty">
                <div>
                    <strong>No completed sessions yet</strong>
                    <p>Complete a Practice or Interview session to see real activity here.</p>
                </div>
            </div>
        `;
    } else {
        activityList.innerHTML = storedSessions.map(session => `
            <article class="activity-row" style="display:flex;justify-content:space-between;align-items:center;gap:16px;padding:14px 0;border-bottom:1px solid #e8ebf3;">
                <div>
                    <strong>${session.type === "practice" ? "Practice Mode" : "Interview Mode"} · ${escapeHTML(session.category)}</strong>
                    <p>${escapeHTML(session.jobRole)} · ${escapeHTML(session.experienceLevel)} · ${formatSessionDate(session.completedAt)}</p>
                    <p>${session.score === null
                        ? "Score unavailable"
                        : `Score: ${session.score.toFixed(1)} / 10`} · ${session.answers.length} answers</p>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    <button class="btn btn-outline" type="button" data-session-action="view" data-session-id="${escapeAttribute(session.id)}" aria-label="View ${session.type} report from ${escapeAttribute(formatSessionDate(session.completedAt))}">View report</button>
                    <button class="btn btn-outline" type="button" data-session-action="download" data-session-id="${escapeAttribute(session.id)}">Download</button>
                </div>
            </article>
        `).join("");
    }

    if (!activityList.dataset.bound) {
        activityList.addEventListener("click", event => {
            const button = event.target.closest("[data-session-action]");
            if (!button) return;

            const session = storedSessions.find(
                item => item.id === button.dataset.sessionId
            );
            if (!session) return;

            if (button.dataset.sessionAction === "view") {
                openSessionReport(session);
            } else if (button.dataset.sessionAction === "download") {
                downloadSessionReport(session);
            }
        });
        activityList.dataset.bound = "true";
    }

    renderLocalInsights();
}

function clearLocalData() {
    window.intervaiAuth?.clearBrowserData();
}

function renderChatMessages() {
    const messageList = document.getElementById("intervai-chat-messages");
    if (!messageList) return;

    if (!storedChat.length) {
        messageList.innerHTML = `
            <p class="activity-empty">
                Ask for interview preparation or career guidance. Replies come from the configured AI backend.
            </p>
        `;
        return;
    }

    messageList.innerHTML = storedChat.map(message => `
        <article style="margin:10px 0;padding:12px 14px;border-radius:12px;max-width:90%;${message.role === "user" ? "margin-left:auto;background:#eef0ff;" : "background:#f6f7fc;"}">
            <strong>${message.role === "user" ? "You" : "AI Career Coach"}</strong>
            <p style="white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0;">${escapeHTML(message.content)}</p>
        </article>
    `).join("");
    messageList.scrollTop = messageList.scrollHeight;
}

function mountChatBuddy() {
    if (document.getElementById("intervai-chat-buddy")) return;

    const section = document.createElement("section");
    section.className = "features";
    section.id = "intervai-chat-buddy";
    section.setAttribute("aria-labelledby", "intervai-chat-title");
    section.innerHTML = `
        <div class="container">
            <div class="section-heading">
                <span class="section-label">AI CAREER COACH</span>
                <h2 id="intervai-chat-title">Ask your Chat Buddy</h2>
                <p>Get practical interview and career guidance from the configured AI service. Responses are not simulated.</p>
            </div>
            <div class="feature-card" style="max-width:760px;margin:0 auto;">
                <div id="intervai-chat-messages" role="log" aria-live="polite" aria-label="Career coach conversation" style="min-height:120px;max-height:320px;overflow:auto;"></div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0;">
                    <button class="btn btn-outline" type="button" data-chat-starter="How can I structure a strong behavioral interview answer?">Practice a behavioral answer</button>
                    <button class="btn btn-outline" type="button" data-chat-starter="Help me prepare for an interview for my selected role.">Prepare for my role</button>
                </div>
                <label for="intervai-chat-input">Message your career coach</label>
                <textarea id="intervai-chat-input" maxlength="4000" rows="3" aria-describedby="intervai-chat-status" placeholder="Ask a career or interview question..."></textarea>
                <div style="display:flex;gap:10px;align-items:center;margin-top:12px;">
                    <button id="intervai-chat-send" type="button" class="btn btn-primary">Send message</button>
                    <button id="intervai-chat-clear" type="button" class="btn btn-outline">Clear conversation</button>
                </div>
                <p id="intervai-chat-status" role="status" aria-live="polite"></p>
                <p>Chat text is saved only in this browser and sent to Gemini when you request a response.</p>
            </div>
        </div>
    `;

    const chatMount = document.getElementById("chat-screen-mount");
    const featureSection = document.getElementById("features");
    if (chatMount) {
        chatMount.appendChild(section);
    } else if (featureSection && featureSection.parentElement) {
        featureSection.insertAdjacentElement("afterend", section);
    } else {
        document.querySelector("main")?.appendChild(section);
    }

    const input = document.getElementById("intervai-chat-input");
    const sendButton = document.getElementById("intervai-chat-send");
    const status = document.getElementById("intervai-chat-status");
    let sending = false;
    let chatOperationId = 0;
    let chatAbortController = null;

    async function sendChatMessage(messageOverride) {
        if (sending) return;

        const message = (messageOverride || input.value).trim();
        if (!message) {
            status.textContent = "Enter a message before sending.";
            input.focus();
            return;
        }
        if (message.length > 4000) {
            status.textContent = "Keep your message under 4,000 characters.";
            return;
        }

        sending = true;
        const operationId = ++chatOperationId;
        chatAbortController = new AbortController();
        sendButton.disabled = true;
        status.textContent = "The career coach is responding...";

        try {
            const response = await fetch("/api/chat-buddy", {
                method: "POST",
                headers: accountRequestHeaders(),
                signal: chatAbortController.signal,
                body: JSON.stringify({
                    message,
                    history: storedChat.slice(-20).map(item => ({
                        role: item.role,
                        content: item.content
                    })),
                    jobRole: selectedJobRole,
                    experienceLevel: selectedExperienceLevel
                })
            });
            if (operationId !== chatOperationId) return;
            let data;
            try {
                data = await response.json();
            } catch (error) {
                throw new Error("The career coach returned an unreadable response.");
            }
            if (operationId !== chatOperationId) return;

            if (!response.ok) {
                throw new Error(
                    data.error || "The career coach is unavailable right now."
                );
            }
            if (
                typeof data.reply !== "string" ||
                !data.reply.trim() ||
                data.reply.length > 4000
            ) {
                throw new Error("The career coach returned an invalid response.");
            }

            const createdAt = new Date().toISOString();
            storedChat = [
                ...storedChat,
                { role: "user", content: message, createdAt },
                { role: "assistant", content: data.reply.trim(), createdAt }
            ];
            persistStoredChat();
            input.value = "";
            renderChatMessages();
            status.textContent = storageStatusMessage ||
                "Career coach response received.";
        } catch (error) {
            if (operationId === chatOperationId &&
                error.name !== "AbortError") {
                status.textContent = error.message ||
                    "Network unavailable. Your message is still in the text box; try again.";
            }
        } finally {
            if (operationId === chatOperationId) {
                sending = false;
                chatAbortController = null;
                sendButton.disabled = false;
            }
        }
    }

    function resetChatView() {
        chatOperationId += 1;
        chatAbortController?.abort();
        chatAbortController = null;
        sending = false;
        sendButton.disabled = false;
        input.value = "";
        storedChat = [];
        status.textContent = "";
        renderChatMessages();
    }
    window.addEventListener("intervai:signed-out", resetChatView);
    window.addEventListener("intervai:local-data-cleared", resetChatView);

    sendButton.addEventListener("click", () => sendChatMessage());
    input.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            sendChatMessage();
        }
    });

    section.querySelectorAll("[data-chat-starter]").forEach(button => {
        button.addEventListener("click", () => {
            input.value = button.dataset.chatStarter;
            sendChatMessage();
        });
    });

    document.getElementById("intervai-chat-clear")
        .addEventListener("click", () => {
            if (!storedChat.length && !sending) return;
            if (!window.confirm("Clear the saved career coach conversation?")) {
                return;
            }
            chatOperationId += 1;
            if (chatAbortController) chatAbortController.abort();
            chatAbortController = null;
            sending = false;
            sendButton.disabled = false;
            storedChat = [];
            chatDataCorrupt = false;
            persistStoredChat();
            renderChatMessages();
            status.textContent = "Career coach conversation cleared.";
        });

    renderChatMessages();
}


// ==========================================
// HELPER FUNCTION
// ==========================================

function escapeAttribute(text) {
    return window.intervaiSafety.escapeAttribute(text);
}

function escapeHTML(text) {

    const div = document.createElement("div");

    div.textContent = String(text ?? "");

    return div.innerHTML;
}

storedSessions = readStoredSessions();
storedChat = readStoredChat();
loadPreferences();

// ==========================================
// LOAD INTERVIEW OPTIONS FROM BACKEND
// ==========================================

async function loadInterviewOptions() {

    try {

        const response = await fetch("/api/interview-options");

        if (!response.ok) {
            throw new Error("Unable to load interview options.");
        }

        const data = await response.json();

        if (Array.isArray(data.jobRoles) && data.jobRoles.length) {
            availableJobRoles = data.jobRoles;
        }

        if (
            Array.isArray(data.experienceLevels) &&
            data.experienceLevels.length
        ) {
            availableExperienceLevels = data.experienceLevels;
        }

        if (!availableJobRoles.includes(selectedJobRole)) {
            selectedJobRole = availableJobRoles[0];
        }

        if (!availableExperienceLevels.includes(selectedExperienceLevel)) {
            selectedExperienceLevel = availableExperienceLevels[0];
        }

        finishWorkspaceSetup();

    } catch (error) {

        console.error("Interview options error:", error);

        finishWorkspaceSetup();
    }
}

function finishWorkspaceSetup() {
    createInterviewSettings();
    updateCategorySelection();
    renderLocalActivity();
    workspaceSetupReady = true;
    if (window.intervaiAccountReady &&
        window.intervaiAuth && window.intervaiAuth.getUser()) {
        initializeAuthenticatedWorkspace();
    }
}

function initializeAuthenticatedWorkspace() {
    if (!workspaceSetupReady || sessionRecoveryOffered ||
        !window.intervaiAuth || !window.intervaiAuth.getUser()) {
        return;
    }
    sessionRecoveryOffered = true;
    offerSessionRecovery();
}

window.addEventListener("intervai:authenticated", () => {
    storageDataCorrupt = false;
    chatDataCorrupt = false;
    preferencesDataCorrupt = false;
    storageStatusMessage = "";
    storedSessions = readStoredSessions();
    storedChat = readStoredChat();
    loadPreferences();
    renderChatMessages();
});
window.addEventListener("intervai:signed-out", () => {
    activeSessionController.abort();
    activeSessionId += 1;
    cancelMicrophone();
    stopSpeaking();
    if (interviewClockTimer) clearInterval(interviewClockTimer);
    interviewClockTimer = null;
    activeSessionMode = null;
    activeDraftAnswer = "";
    interviewHistory = [];
    practiceAnswers = [];
    practiceEvaluations = [];
    practiceScores = [];
    storedSessions = [];
    storedChat = [];
    selectedCategory = "";
    selectedJobRole = "Java Developer";
    selectedExperienceLevel = "Fresher";
    onboardingComplete = false;
    for (const id of ["intervai-onboarding", "intervai-session-recovery"]) {
        const dialog = document.getElementById(id);
        if (dialog?.open) dialog.close();
        dialog?.remove();
    }
    const reportDialog = document.getElementById("intervai-session-report-dialog");
    if (reportDialog?.open) reportDialog.close();
    reportDialog?.remove();
    questionBox.replaceChildren();
    questionBox.style.display = "none";
    const chatInput = document.getElementById("intervai-chat-input");
    if (chatInput) chatInput.value = "";
    sessionRecoveryOffered = false;
    renderChatMessages();
});
window.addEventListener("intervai:local-data-cleared", () => {
    activeSessionController.abort();
    activeSessionId += 1;
    cancelMicrophone();
    stopSpeaking();
    if (interviewClockTimer) clearInterval(interviewClockTimer);
    interviewClockTimer = null;
    activeSessionMode = null;
    activeDraftAnswer = "";
    interviewHistory = [];
    practiceAnswers = [];
    practiceEvaluations = [];
    practiceScores = [];
    questionBox.replaceChildren();
    questionBox.style.display = "none";
    document.querySelectorAll(".stage-placeholder").forEach(element => { element.hidden = false; });
});
window.addEventListener("intervai:account-ready", initializeAuthenticatedWorkspace);
window.addEventListener("intervai:sessions-loaded", event => {
    const accountSessions = event.detail && event.detail.sessions;
    if (!Array.isArray(accountSessions)) return;
    const unique = new Map(accountSessions.map(session => [session.id, session]));
    storedSessions = [...unique.values()];
    renderLocalActivity();
});
window.addEventListener("intervai:preferences-loaded", event => {
    const prefs = event.detail || {};
    if (prefs.category) onboardingComplete = true;
    if (["", "HR", "Technical", "Java"].includes(prefs.category)) {
        selectedCategory = prefs.category;
    }
    if (availableJobRoles.includes(prefs.jobRole)) {
        selectedJobRole = prefs.jobRole;
    }
    if (availableExperienceLevels.includes(prefs.experienceLevel)) {
        selectedExperienceLevel = prefs.experienceLevel;
    }
    const roleSelect = document.getElementById("job-role");
    const experienceSelect = document.getElementById("experience-level");
    if (roleSelect && availableJobRoles.includes(selectedJobRole)) {
        roleSelect.value = selectedJobRole;
    }
    if (experienceSelect &&
        availableExperienceLevels.includes(selectedExperienceLevel)) {
        experienceSelect.value = selectedExperienceLevel;
    }
    updateCategorySelection();
});


// ==========================================
// CREATE PROFESSIONAL INTERVIEW SETTINGS
// ==========================================

function createInterviewSettings() {

    if (!categoriesContainer) return;

    let settingsPanel = document.getElementById("interview-settings");

    if (!settingsPanel) {

        settingsPanel = document.createElement("div");

        settingsPanel.id = "interview-settings";

        if (questionBox.parentElement === categoriesContainer) {

            categoriesContainer.insertBefore(
                settingsPanel,
                questionBox
            );

        } else {

            categoriesContainer.appendChild(settingsPanel);

        }
    }

    settingsPanel.innerHTML = `

        <div class="settings-header">

            <div>

                <p class="settings-eyebrow">
                    INTERVIEW SETUP
                </p>

                <h2>
                    Personalise your interview
                </h2>

                <p class="settings-description">
                    Tell us what opportunity you're preparing for.
                    We'll tailor the interview to your goals.
                </p>

            </div>

        </div>

        <div class="settings-fields">

            <div class="settings-field">

                <label for="job-role">
                    Target job role
                </label>

                <select id="job-role">

                    ${availableJobRoles.map(role => `

                        <option
                            value="${escapeHTML(role)}"
                            ${role === selectedJobRole ? "selected" : ""}
                        >
                            ${escapeHTML(role)}
                        </option>

                    `).join("")}

                </select>

            </div>

            <div class="settings-field">

                <label for="experience-level">
                    Experience level
                </label>

                <select id="experience-level">

                    ${availableExperienceLevels.map(level => `

                        <option
                            value="${escapeHTML(level)}"
                            ${level === selectedExperienceLevel ? "selected" : ""}
                        >
                            ${escapeHTML(level)}
                        </option>

                    `).join("")}

                </select>

            </div>

        </div>

        <div class="settings-footer">

            <span class="settings-indicator"></span>

            <p>
                Your selections will guide your AI interview questions.
            </p>

        </div>

    `;

    const roleSelect = document.getElementById("job-role");

    const experienceSelect =
        document.getElementById("experience-level");

    roleSelect.addEventListener("change", () => {

        selectedJobRole = roleSelect.value;
        persistPreferences();

        console.log("Selected job role:", selectedJobRole);

    });

    experienceSelect.addEventListener("change", () => {

        selectedExperienceLevel = experienceSelect.value;
        persistPreferences();

        console.log("Selected experience:", selectedExperienceLevel);

    });

}


// ==========================================
// RECORDING TIMER
// ==========================================

function formatRecordingTime(milliseconds) {

    const totalSeconds = Math.floor(milliseconds / 1000);

    const minutes = Math.floor(totalSeconds / 60);

    const seconds = totalSeconds % 60;

    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}


function updateRecordingTimer() {

    if (!recordingStartedAt || !activeMicStatus) return;

    const elapsed = Date.now() - recordingStartedAt;

    activeMicStatus.textContent =
        `🎤 Recording... ${formatRecordingTime(elapsed)} | Press Stop & Transcribe when finished.`;

}


function startRecordingTimer() {

    stopRecordingTimer();

    recordingStartedAt = Date.now();

    updateRecordingTimer();

    recordingTimer = setInterval(updateRecordingTimer, 1000);

}


function stopRecordingTimer() {

    if (recordingTimer) {

        clearInterval(recordingTimer);

        recordingTimer = null;

    }

    recordingStartedAt = null;

}

function updateInterviewClock() {
    const timer = document.getElementById("interview-timer");
    if (!timer || !interviewSessionStartedAt) return;
    const seconds = Math.max(
        0,
        Math.floor((Date.now() - interviewSessionStartedAt) / 1000)
    );
    timer.textContent =
        `${String(Math.floor(seconds / 60)).padStart(2, "0")}:` +
        `${String(seconds % 60).padStart(2, "0")}`;
}


// ==========================================
// STOP AI VOICE
// ==========================================

function stopSpeaking() {

    if ("speechSynthesis" in window) {

        window.speechSynthesis.cancel();

    }

}


// ==========================================
// AI VOICE
// ==========================================

function speakQuestion(question) {

    if (!("speechSynthesis" in window)) return;

    stopSpeaking();

    const speech = new SpeechSynthesisUtterance(question);

    speech.lang = "en-IN";

    speech.rate = 0.9;

    speech.pitch = 1;

    window.speechSynthesis.speak(speech);

}


// ==========================================
// START MICROPHONE - WHISPER
// ==========================================

async function startMicrophone(inputId, buttonId, statusId, cancelButtonId) {

    if (microphoneActive) {

        return stopMicrophone();

    }

    if (microphoneStarting) return microphoneStartPromise;

    const answerInput = document.getElementById(inputId);

    const micButton = document.getElementById(buttonId);

    const status = document.getElementById(statusId);
    const cancelButton = document.getElementById(cancelButtonId);

    if (!answerInput || !micButton || !status) return;

    if (
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia ||
        !window.MediaRecorder
    ) {

        status.textContent =
            "Audio recording is not supported. Please use Chrome.";

        return;

    }

    if (!window.isSecureContext) {

        status.textContent =
            "Microphone requires localhost or HTTPS.";

        return;

    }

    stopSpeaking();

    microphoneStarting = true;
    const operationId = ++microphoneOperationId;
    const sessionId = activeSessionId;

    activeMicInput = answerInput;

    activeMicButton = micButton;

    activeMicStatus = status;
    activeMicCancelButton = cancelButton;

    micButton.disabled = true;
    if (cancelButton) cancelButton.disabled = false;

    micButton.textContent = "Starting microphone...";

    status.textContent = "Please allow microphone access.";

    try {

        const stream =
            await navigator.mediaDevices.getUserMedia({

                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }

            });

        if (
            operationId !== microphoneOperationId ||
            !isCurrentSession(sessionId)
        ) {
            stream.getTracks().forEach(track => track.stop());
            return;
        }

        microphoneStream = stream;

        const mimeTypes = [

            "audio/webm;codecs=opus",
            "audio/webm",
            "audio/ogg;codecs=opus"

        ];

        const supportedMimeType = mimeTypes.find(type =>
            MediaRecorder.isTypeSupported(type)
        );

        const recorder = supportedMimeType

            ? new MediaRecorder(stream, {
                mimeType: supportedMimeType
            })

            : new MediaRecorder(stream);

        mediaRecorder = recorder;
        const chunks = [];
        microphoneChunks = chunks;

        let resolveOperation;
        const operationCompletion = new Promise(resolve => {
            resolveOperation = resolve;
        });
        microphoneCompletion = operationCompletion;
        resolveMicrophoneCompletion = resolveOperation;

        recorder.ondataavailable = (event) => {

            if (event.data && event.data.size > 0) {
                chunks.push(event.data);
            }

        };

        recorder.onerror = (event) => {

            console.error("Recording error:", event.error || event);

            if (operationId === microphoneOperationId && activeMicStatus) {
                activeMicStatus.textContent =
                    "Recording error. Please try again.";
            }

        };

        recorder.onstop = async () => {

            const targetInput = activeMicInput;
            const targetButton = activeMicButton;
            const targetStatus = activeMicStatus;

            if (
                operationId !== microphoneOperationId ||
                !isCurrentSession(sessionId)
            ) {
                stream.getTracks().forEach(track => track.stop());
                resolveOperation();
                return;
            }

            stopRecordingTimer();

            microphoneActive = false;

            stream.getTracks().forEach(track => track.stop());

            const audioBlob = new Blob(chunks, {
                type: recorder.mimeType
                    ? recorder.mimeType
                    : "audio/webm"
            });

            if (!audioBlob.size) {

                if (targetStatus) {
                    targetStatus.textContent =
                        "No audio recorded. Please try again.";
                }

                if (targetButton) {
                    targetButton.disabled = false;
                    targetButton.textContent = "🎤 Start Speaking";
                    targetButton.style.background = "#2563eb";
                }

                mediaRecorder = null;
                microphoneStream = null;
                microphoneChunks = [];
                activeMicInput = null;
                activeMicButton = null;
                activeMicStatus = null;
                if (activeMicCancelButton) {
                    activeMicCancelButton.disabled = true;
                }
                activeMicCancelButton = null;
                resolveOperation();
                resolveMicrophoneCompletion = null;
                microphoneCompletion = Promise.resolve();

                return;

            }

            if (targetButton) {
                targetButton.disabled = true;
                targetButton.textContent = "⏳ Transcribing...";
            }

            if (targetStatus) {
                targetStatus.textContent =
                    "⏳ Recording complete. Sending audio to Whisper...";
            }

            try {

                const formData = new FormData();

                const extension = audioBlob.type.includes("ogg")
                    ? "ogg"
                    : "webm";

                formData.append(
                    "audio",
                    audioBlob,
                    `answer.${extension}`
                );

                const transcriptionController = new AbortController();
                activeTranscriptionController = transcriptionController;

                const response = await fetch("/api/transcribe", {
                    method: "POST",
                    body: formData,
                    headers: accountRequestHeaders(false),
                    signal: transcriptionController.signal
                });

                const data = await response.json();

                if (
                    operationId !== microphoneOperationId ||
                    !isCurrentSession(sessionId)
                ) {
                    return;
                }

                if (!response.ok) {
                    throw new Error(
                        data.error || "Transcription failed."
                    );
                }

                const transcript = (data.text || "").trim();

                if (!transcript) {

                    if (targetStatus) {
                        targetStatus.textContent =
                            "Whisper could not detect speech. Please try again.";
                    }

                } else if (targetInput) {

                    const existingText = targetInput.value.trim();

                    targetInput.value = existingText
                        ? `${existingText} ${transcript}`
                        : transcript;
                    targetInput.dispatchEvent(
                        new Event("input", { bubbles: true })
                    );

                    if (targetStatus) {
                        targetStatus.textContent =
                            `✓ Transcription complete (${data.language || "English"}). Review your answer before submitting.`;
                    }

                }

            } catch (error) {

                if (
                    operationId !== microphoneOperationId ||
                    !isCurrentSession(sessionId) ||
                    error.name === "AbortError"
                ) {
                    return;
                }

                console.error("Whisper error:", error);

                if (targetStatus) {
                    targetStatus.textContent =
                        error.message || "Unable to transcribe audio.";
                }

            } finally {

                if (operationId === microphoneOperationId) {
                    if (targetButton) {
                        targetButton.disabled = false;
                        targetButton.textContent = "🎤 Start Speaking";
                        targetButton.style.background = "#2563eb";
                    }
                    if (activeMicCancelButton) {
                        activeMicCancelButton.disabled = true;
                    }

                    mediaRecorder = null;
                    microphoneStream = null;
                    microphoneChunks = [];
                    activeMicInput = null;
                    activeMicButton = null;
                    activeMicStatus = null;
                    activeMicCancelButton = null;

                    if (activeTranscriptionController) {
                        activeTranscriptionController = null;
                    }

                    resolveMicrophoneCompletion = null;
                    microphoneCompletion = Promise.resolve();
                }

                resolveOperation();

            }

        };

        microphoneActive = true;
        microphoneStarting = false;

        micButton.disabled = false;
        if (cancelButton) cancelButton.disabled = false;
        micButton.textContent = "⏹ Stop & Transcribe";
        micButton.style.background = "#dc2626";

        startRecordingTimer();

        recorder.start(1000);

    } catch (error) {

        if (
            operationId !== microphoneOperationId ||
            !isCurrentSession(sessionId)
        ) {
            return;
        }

        console.error("Microphone startup error:", error);

        microphoneStarting = false;
        microphoneActive = false;

        stopRecordingTimer();

        if (microphoneStream) {
            microphoneStream.getTracks().forEach(track => track.stop());
            microphoneStream = null;
        }

        micButton.disabled = false;
        micButton.textContent = "🎤 Start Speaking";
        micButton.style.background = "#2563eb";
        if (cancelButton) cancelButton.disabled = true;

        status.textContent = error.name === "NotAllowedError"
            ? "Microphone permission denied. Allow microphone access in Chrome."
            : "Unable to start microphone. Check your microphone and try again.";

        activeMicInput = null;
        activeMicButton = null;
        activeMicStatus = null;
        activeMicCancelButton = null;
        if (resolveMicrophoneCompletion) {
            resolveMicrophoneCompletion();
            resolveMicrophoneCompletion = null;
        }
        microphoneCompletion = Promise.resolve();

    }

}


// ==========================================
// STOP MICROPHONE
// ==========================================

function stopMicrophone() {

    if (microphoneStarting && !mediaRecorder) {
        return microphoneStartPromise.then(() => microphoneCompletion);
    }

    if (mediaRecorder && mediaRecorder.state !== "inactive") {

        stopRecordingTimer();

        if (activeMicStatus) {
            activeMicStatus.textContent =
                "⏳ Recording stopped. Preparing your audio...";
        }

        mediaRecorder.stop();

    }

    return microphoneCompletion;

}


function cancelMicrophone() {

    const wasActive =
        microphoneActive ||
        microphoneStarting ||
        Boolean(activeTranscriptionController);
    const cancelStatus = activeMicStatus;
    const cancelButton = activeMicCancelButton;
    const micButton = activeMicButton;

    microphoneOperationId += 1;

    if (activeTranscriptionController) {
        activeTranscriptionController.abort();
        activeTranscriptionController = null;
    }

    if (mediaRecorder && mediaRecorder.state !== "inactive") {
        mediaRecorder.stop();
    }

    if (microphoneStream) {
        microphoneStream.getTracks().forEach(track => track.stop());
    }

    if (resolveMicrophoneCompletion) {
        resolveMicrophoneCompletion();
        resolveMicrophoneCompletion = null;
    }

    stopRecordingTimer();
    mediaRecorder = null;
    microphoneStream = null;
    microphoneChunks = [];
    microphoneActive = false;
    microphoneStarting = false;
    activeMicInput = null;
    activeMicButton = null;
    activeMicStatus = null;
    activeMicCancelButton = null;
    microphoneCompletion = Promise.resolve();
    microphoneStartPromise = Promise.resolve();

    if (micButton) {
        micButton.disabled = false;
        micButton.textContent = "🎤 Start Speaking";
        micButton.style.background = "#2563eb";
    }
    if (cancelButton) cancelButton.disabled = true;
    if (wasActive && cancelStatus) {
        cancelStatus.textContent =
            "Recording or transcription cancelled. Your typed answer is unchanged.";
    }

}


// ==========================================
// CREATE QUESTION DISPLAY AREA
// ==========================================

const questionBox = document.createElement("div");

questionBox.id = "question-box";

questionBox.style.cssText = `

    display: none;
    background: #111a30;
    border: 1px solid #8b5cf6;
    padding: 30px;
    border-radius: 15px;
    max-width: 700px;
    margin: 30px auto;
    text-align: center;
    color: white;

`;

const practiceStage = document.getElementById("practice-stage");
if (practiceStage) {
    practiceStage.appendChild(questionBox);
} else if (categoriesContainer) {
    categoriesContainer.appendChild(questionBox);
}


// ==========================================
// SELECT CATEGORY
// ==========================================

categoryCards.forEach((card) => {

    card.addEventListener("click", () => {

        const sessionId = beginNewSession();
        if (sessionId === null) return;

        categoryCards.forEach((item) => {
            item.style.borderColor = "#e6e9f1";
            item.setAttribute("aria-pressed", "false");
        });

        card.style.borderColor = "#6558d3";

        const categoryText = card.dataset.category ||
            card.querySelector("h3, strong")?.textContent ||
            "";

        if (categoryText === "HR" || categoryText.includes("HR")) {
            selectedCategory = "HR";
        } else if (categoryText === "Technical" ||
            categoryText.includes("Technical")) {
            selectedCategory = "Technical";
        } else if (categoryText === "Java" || categoryText.includes("Java")) {
            selectedCategory = "Java";
        }

        card.setAttribute("aria-pressed", "true");
        persistPreferences();

        stopSpeaking();

        questionBox.style.display = "none";
        practiceModeActive = false;

        console.log("Selected:", selectedCategory);

    });

    card.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            card.click();
        }
    });

});


// ==========================================
// PRACTICE MODE
// BOTH START BUTTONS WORK
// ==========================================

startButtons.forEach((button) => {

    button.addEventListener("click", () => {

        if (!selectedCategory) {

            alert("Please select an interview category first!");

            if (categoriesContainer) {
                categoriesContainer.scrollIntoView({
                    behavior: "smooth",
                    block: "start"
                });
            }

            return;

        }

        const sessionId = beginNewSession();
        if (sessionId === null) return;

        const roleSelect = document.getElementById("job-role");
        const experienceSelect =
            document.getElementById("experience-level");
        if (roleSelect) selectedJobRole = roleSelect.value;
        if (experienceSelect) {
            selectedExperienceLevel = experienceSelect.value;
        }
        persistPreferences();

        stopSpeaking();

        practiceQuestionNumber = 0;

        practiceEvaluations = [];
        practiceScores = [];
        previousPracticeQuestions = [];
        practiceAnswers = [];
        practiceSessionId = createRecordId();
        practiceSessionStartedAt = Date.now();
        activeSessionMode = "practice";
        activeDraftAnswer = "";

        practiceModeActive = true;

        const stage = document.getElementById("practice-stage");
        const placeholder = stage?.querySelector(".stage-placeholder");
        if (placeholder) placeholder.hidden = true;
        if (stage && questionBox.parentElement !== stage) {
            stage.appendChild(questionBox);
        }
        if (window.intervaiShowScreen) window.intervaiShowScreen("practice");
        generatePracticeQuestion(sessionId);

        questionBox.scrollIntoView({
            behavior: "smooth",
            block: "center"
        });

    });

});


// ==========================================
// GENERATE PRACTICE QUESTION
// ==========================================

async function generatePracticeQuestion(sessionId = activeSessionId) {

    if (!isCurrentSession(sessionId)) return;

    stopMicrophone();
    const requestSignal = activeSessionController.signal;

    questionBox.style.display = "block";

    questionBox.innerHTML = `

        <h2>Preparing Your Practice Question...</h2>

        <br>

        <p>
            Please wait while IntervAI prepares your question.
        </p>

    `;

    try {

        const response = await fetch("/api/ai-question", {

            method: "POST",

            headers: accountRequestHeaders(),

            signal: requestSignal,

            body: JSON.stringify({

                category: selectedCategory,
                jobRole: selectedJobRole,
                experienceLevel: selectedExperienceLevel,

                difficulty: practiceQuestionNumber < 2
                    ? "Beginner"
                    : practiceQuestionNumber < 4
                        ? "Intermediate"
                        : "Advanced",

                previousQuestions: previousPracticeQuestions

            })

        });

        if (!response.ok) {

            const errorData = await response.json();

            throw new Error(
                errorData.error || "Could not generate question."
            );

        }

        const data = await response.json();

        if (!isCurrentSession(sessionId)) return;

        practiceQuestion = data.question;

        practiceQuestionSource =
            data.source === "question-bank"
                ? "question-bank"
                : "ai";

        if (!practiceQuestion) {
            throw new Error("No question was returned by the server.");
        }

        previousPracticeQuestions.push(practiceQuestion);

        practiceQuestionNumber++;

        console.log("Practice question source:", practiceQuestionSource);

        displayPracticeQuestion();

    } catch (error) {

        if (!isCurrentSession(sessionId) || error.name === "AbortError") {
            return;
        }

        questionBox.innerHTML = `

            <h2>Something went wrong!</h2>

            <br>

            <p>${escapeHTML(error.message)}</p>

            <br>

            <button id="retry-practice-question">
                Try Again
            </button>

        `;

        document.getElementById("retry-practice-question")
            .addEventListener("click", () => {
                generatePracticeQuestion(sessionId);
            });

        console.error(error);

    }

}


// ==========================================
// DISPLAY PRACTICE QUESTION
// ==========================================

function displayPracticeQuestion() {

    stopMicrophone();
    questionBox.style.display = "block";
    const stage = document.getElementById("practice-stage");
    if (stage && questionBox.parentElement !== stage) {
        stage.appendChild(questionBox);
    }
    const placeholder = stage?.querySelector(".stage-placeholder");
    if (placeholder) placeholder.hidden = true;
    if (window.intervaiShowScreen) window.intervaiShowScreen("practice");

    const sourceLabel =
        practiceQuestionSource === "question-bank"
            ? "BACKUP QUESTION"
            : "AI GENERATED QUESTION";

    const sourceColor =
        practiceQuestionSource === "question-bank"
            ? "#f59e0b"
            : "#34d399";

    questionBox.innerHTML = `

        <p style="color:#a78bfa;">
            PRACTICE QUESTIONS
        </p>

        <br>

        <h3>${escapeHTML(selectedCategory)} Practice</h3>

        <p>
            Question ${practiceQuestionNumber}
            of ${totalPracticeQuestions}
        </p>

        <br>

        <p style="
            display:inline-block;
            background:#080d1b;
            color:${sourceColor};
            border:1px solid ${sourceColor};
            padding:7px 14px;
            border-radius:20px;
            font-size:12px;
            font-weight:bold;
            letter-spacing:0.5px;
        ">
            ${sourceLabel}
        </p>

        <br><br>

        <div style="
            background:#080d1b;
            padding:25px;
            border-radius:12px;
            text-align:left;
            line-height:1.8;
        ">

            <h3>${escapeHTML(practiceQuestion)}</h3>

        </div>

        <br>

        <textarea
            id="practice-answer"
            maxlength="12000"
            aria-label="Your answer to the practice interview question"
            placeholder="Type your answer or use the microphone..."
            rows="6"
            style="
                width:100%;
                padding:15px;
                border-radius:8px;
                background:#080d1b;
                color:white;
                border:1px solid #273453;
                font-size:16px;
                resize:vertical;
            "
        ></textarea>

        <br><br>

        <button id="practice-mic" style="
            background:#2563eb;
            color:white;
            padding:12px 20px;
            border:none;
            border-radius:8px;
            cursor:pointer;
            margin-bottom:10px;
        ">
            🎤 Start Speaking
        </button>

        <button id="practice-mic-cancel" type="button" class="btn btn-outline" disabled>
            Cancel recording
        </button>

        <p id="practice-mic-status" style="
            color:#a78bfa;
            margin-bottom:15px;
        "></p>

        <button id="submit-practice-answer" style="
            background:#7c3aed;
            color:white;
            padding:12px 25px;
            border:none;
            border-radius:8px;
            cursor:pointer;
        ">
            Submit Answer →
        </button>

    `;

    const practiceInput = document.getElementById("practice-answer");
    practiceInput.value = activeDraftAnswer;
    practiceInput.addEventListener("input", () => {
        activeDraftAnswer = practiceInput.value;
        persistActiveSession();
    });

    document.getElementById("practice-mic")
        .addEventListener("click", () => {

            microphoneStartPromise = startMicrophone(
                "practice-answer",
                "practice-mic",
                "practice-mic-status",
                "practice-mic-cancel"

            );

        });

    document.getElementById("practice-mic-cancel")
        .addEventListener("click", cancelMicrophone);

    document.getElementById("submit-practice-answer")
        .addEventListener("click", evaluatePracticeAnswer);

    persistActiveSession();
    speakQuestion(practiceQuestion);

}


// ==========================================
// EVALUATE PRACTICE ANSWER - OPTIMIZED STREAM
// ==========================================

async function evaluatePracticeAnswer() {

    if (evaluationInProgress) return;

    const answerInput =
        document.getElementById("practice-answer");

    if (!answerInput) return;

    const sessionId = activeSessionId;
    const requestSignal = activeSessionController.signal;
    evaluationInProgress = true;
    let answer = "";

    try {

        await microphoneStartPromise;
        if (!isCurrentSession(sessionId)) return;

        await stopMicrophone();

        if (!isCurrentSession(sessionId)) return;

        answer = answerInput.value.trim();
        activeDraftAnswer = answer;
        persistActiveSession();

        if (!answer) {
            alert("Please enter or speak your answer first!");
            return;
        }

        stopSpeaking();

        const evaluationStartTime = performance.now();

        let firstTokenTime = null;

        questionBox.innerHTML = `

            <p style="color:#a78bfa;">
                INTERVAI AI EVALUATION
            </p>

            <br>

            <h2>Evaluating Your Answer...</h2>

            <p id="evaluation-status">
                Connecting to AI...
            </p>

            <br>

            <div style="
                background:#080d1b;
                padding:20px;
                border-radius:12px;
                text-align:left;
                line-height:1.8;
                min-height:100px;
            ">

                <pre id="streaming-evaluation" style="
                    white-space:pre-wrap;
                    overflow-wrap:anywhere;
                    font-family:inherit;
                    margin:0;
                ">Waiting for AI feedback...</pre>

            </div>

            <br>

            <p id="evaluation-timing" style="
                color:#a78bfa;
                font-size:13px;
            ">
                Measuring response time...
            </p>

        `;

        const streamingBox =
            document.getElementById("streaming-evaluation");

        const statusBox =
            document.getElementById("evaluation-status");

        const timingBox =
            document.getElementById("evaluation-timing");

        const response = await fetch("/api/evaluate-stream", {

            method: "POST",

            headers: accountRequestHeaders(),

            signal: requestSignal,

            body: JSON.stringify({

                category: selectedCategory,
                question: practiceQuestion,
                answer: answer

            })

        });

        if (!response.ok) {

            let errorMessage = "Evaluation failed.";

            try {
                const errorData = await response.json();
                errorMessage = errorData.error || errorMessage;
            } catch {}

            throw new Error(errorMessage);

        }

        if (!response.body) {
            throw new Error(
                "Streaming is not supported by this browser."
            );
        }

        if (statusBox) {
            statusBox.textContent =
                "Connected. Waiting for the first AI response...";
        }

        let evaluation;

        try {
            evaluation = await window.intervaiSafety.readEvaluationStream(response.body.getReader(), text => {
                if (!isCurrentSession(sessionId)) throw new DOMException("Session changed.", "AbortError");
                if (firstTokenTime === null) {
                    firstTokenTime = performance.now() - evaluationStartTime;
                    if (statusBox) statusBox.textContent = "AI is generating your feedback...";
                }
                streamingBox.textContent = text;
            });
        } catch (streamError) {
            if (streamError.name === "AbortError") throw streamError;
            if (!isCurrentSession(sessionId)) throw streamError;

            if (statusBox) {
                statusBox.textContent = "Streaming was interrupted. Retrying with standard evaluation...";
            }

            const fallbackResponse = await fetch("/api/evaluate", {
                method: "POST",
                headers: accountRequestHeaders(),
                signal: requestSignal,
                body: JSON.stringify({
                    category: selectedCategory,
                    question: practiceQuestion,
                    answer
                })
            });

            if (!fallbackResponse.ok) {
                let fallbackError = "Standard evaluation also failed.";
                try {
                    const errorData = await fallbackResponse.json();
                    fallbackError = errorData.error || fallbackError;
                } catch {}
                throw new Error(fallbackError);
            }

            const fallbackData = await fallbackResponse.json();
            if (typeof fallbackData.evaluation !== "string" || !fallbackData.evaluation.trim()) {
                throw new Error("The AI returned an empty evaluation. Please try again.");
            }

            evaluation = fallbackData.evaluation;
            if (streamingBox) streamingBox.textContent = evaluation;
            if (statusBox) statusBox.textContent = "✓ Evaluation completed using the backup response method.";
        }

        if (!isCurrentSession(sessionId)) return;

        const totalEvaluationTime =
            performance.now() - evaluationStartTime;

        console.log(
            "Frontend Total Evaluation Time:",
            Math.round(totalEvaluationTime),
            "ms"
        );

        if (statusBox) {
            statusBox.textContent = "✓ Evaluation completed!";
        }

        if (timingBox) {

            timingBox.textContent =
                `First token: ${firstTokenTime === null
                    ? "Not recorded"
                    : Math.round(firstTokenTime) + " ms"
                } | Total: ${Math.round(totalEvaluationTime)} ms`;

        }

        const score = parseEvaluationScore(evaluation);
        practiceEvaluations.push(evaluation);
        if (score !== null) practiceScores.push(score);
        practiceAnswers.push({
            question: practiceQuestion,
            answer,
            evaluation,
            score
        });
        activeDraftAnswer = "";

        if (practiceQuestionNumber === totalPracticeQuestions) {
            const durationSeconds = Math.max(
                0,
                Math.floor((Date.now() - practiceSessionStartedAt) / 1000)
            );
            const averageScore = practiceScores.length
                ? practiceScores.reduce((sum, item) => sum + item, 0) /
                    practiceScores.length
                : null;

            saveCompletedSession({
                id: practiceSessionId,
                type: "practice",
                category: selectedCategory,
                jobRole: selectedJobRole,
                experienceLevel: selectedExperienceLevel,
                completedAt: new Date().toISOString(),
                durationSeconds,
                answers: practiceAnswers,
                score: averageScore,
                evaluation: practiceEvaluations.join("\n\n").slice(0, 60000)
            });
            activeSessionMode = null;
            practiceModeActive = false;
            removeActiveSession();
        } else {
            persistActiveSession();
        }

        displayPracticeEvaluation(evaluation);

    } catch (error) {

        if (!isCurrentSession(sessionId) || error.name === "AbortError") {
            return;
        }

        console.error("Streaming Evaluation Error:", error);

        questionBox.innerHTML = `

            <h2>Evaluation Failed</h2>

            <p>${escapeHTML(error.message)}</p>

            <br>

            <button id="retry-evaluation">
                Try Again
            </button>

        `;

        document.getElementById("retry-evaluation")
            .addEventListener("click", () => {

                displayPracticeQuestion();

                document.getElementById("practice-answer").value =
                    answer;

            });

    } finally {

        if (isCurrentSession(sessionId)) {
            evaluationInProgress = false;
        }

    }

}


// ==========================================
// DISPLAY PRACTICE EVALUATION
// ==========================================

function displayPracticeEvaluation(evaluation) {

    questionBox.innerHTML = `

        <p style="color:#a78bfa;">
            PRACTICE EVALUATION
        </p>

        <br>

        <h2>Your Answer Evaluation</h2>

        <br>

        <div style="
            background:#080d1b;
            padding:25px;
            border-radius:12px;
            text-align:left;
            line-height:1.8;
            white-space:pre-wrap;
        ">

            ${escapeHTML(evaluation)}

        </div>

        <br>

        ${

            practiceQuestionNumber < totalPracticeQuestions

                ? `

                    <button id="next-practice-question" style="
                        background:#7c3aed;
                        color:white;
                        padding:12px 25px;
                        border:none;
                        border-radius:8px;
                        cursor:pointer;
                    ">
                        Next Question →
                    </button>

                `

                : `

                    <button id="show-practice-report" style="
                        background:#7c3aed;
                        color:white;
                        padding:12px 25px;
                        border:none;
                        border-radius:8px;
                        cursor:pointer;
                    ">
                        View Final Report
                    </button>

                `

        }

    `;

    if (practiceQuestionNumber < totalPracticeQuestions) {

        document.getElementById("next-practice-question")
            .addEventListener("click", () => generatePracticeQuestion());

    } else {

        document.getElementById("show-practice-report")
            .addEventListener("click", displayPracticeReport);

    }

}


// ==========================================
// FINAL PRACTICE REPORT
// ==========================================

function displayPracticeReport() {

    const totalScore = practiceScores.reduce(
        (total, score) => total + score,
        0
    );

    const averageScore = practiceScores.length
        ? `${(totalScore / practiceScores.length).toFixed(1)} / 10`
        : "Not available";

    const strengths = [];
    const weaknesses = [];

    practiceEvaluations.forEach((evaluation) => {

        const strengthMatch = evaluation.match(
            /Strengths:\s*([\s\S]*?)(?=\nWeaknesses:|$)/i
        );

        const weaknessMatch = evaluation.match(
            /Weaknesses:\s*([\s\S]*?)(?=\nCommunication Feedback:|$)/i
        );

        if (strengthMatch) {
            strengths.push(strengthMatch[1].trim());
        }

        if (weaknessMatch) {
            weaknesses.push(weaknessMatch[1].trim());
        }

    });

    questionBox.innerHTML = `

        <p style="color:#a78bfa;">
            PRACTICE SESSION COMPLETED
        </p>

        <br>

        <h2>Your Final Practice Report</h2>

        <br>

        <div style="
            background:#080d1b;
            padding:25px;
            border-radius:12px;
            line-height:1.8;
        ">

            <h2>${averageScore}</h2>

            <p>Average Score</p>

            <br>

            <p>Scores available: ${practiceScores.length} / ${practiceEvaluations.length}</p>

            <br>

            <h3>${practiceEvaluations.length} / ${totalPracticeQuestions}</h3>

            <p>Questions Completed</p>

        </div>

        <br>

        <div style="
            background:#080d1b;
            padding:20px;
            border-radius:12px;
            text-align:left;
            line-height:1.8;
        ">

            <h3>Strongest Areas</h3>

            <p>
                ${strengths.map(escapeHTML).join("<br><br>") || "No strengths recorded."}
            </p>

            <br>

            <h3>Areas to Improve</h3>

            <p>
                ${weaknesses.map(escapeHTML).join("<br><br>") || "No weaknesses recorded."}
            </p>

            <br>

            <h3>Improvement Roadmap</h3>

            <p>
                1. Review your weak areas.<br>
                2. Practise explaining answers clearly.<br>
                3. Improve your technical knowledge.<br>
                4. Practise interview questions regularly.
            </p>

        </div>

        <br>

        <button id="restart-practice" style="
            background:#7c3aed;
            color:white;
            padding:12px 25px;
            border:none;
            border-radius:8px;
            cursor:pointer;
        ">
            Practise Again
        </button>

        <button id="download-practice-report" type="button" class="btn btn-outline">
            Download report
        </button>

    `;

    document.getElementById("restart-practice")
        .addEventListener("click", () => {

            if (startButtons.length > 0) {
                startButtons[0].click();
            }

        });

    document.getElementById("download-practice-report")
        .addEventListener("click", () => {
            const session = storedSessions.find(
                item => item.id === practiceSessionId
            );
            if (session) downloadSessionReport(session);
        });

}


// ==========================================
// REALISTIC AI INTERVIEW MODE
// ==========================================

if (interviewButtons.length) {

    interviewButtons.forEach(interviewButton => interviewButton.addEventListener("click", async () => {

        if (!selectedCategory) {

            alert("Please select an interview category first!");

            if (categoriesContainer) {
                categoriesContainer.scrollIntoView({
                    behavior: "smooth",
                    block: "start"
                });
            }

            return;

        }

        const sessionId = beginNewSession();
        if (sessionId === null) return;

        const roleSelect = document.getElementById("job-role");

        const experienceSelect =
            document.getElementById("experience-level");

        if (roleSelect) {
            selectedJobRole = roleSelect.value;
        }

        if (experienceSelect) {
            selectedExperienceLevel = experienceSelect.value;
        }
        persistPreferences();

        stopSpeaking();

        practiceModeActive = false;

        currentQuestion = 1;

        interviewHistory = [];
        interviewToken = null;
        interviewStep = 0;

        interviewFinished = false;
        interviewSessionId = createRecordId();
        interviewSessionStartedAt = Date.now();
        if (interviewClockTimer) clearInterval(interviewClockTimer);
        interviewClockTimer = setInterval(updateInterviewClock, 1000);
        updateInterviewClock();
        activeSessionMode = "interview";
        activeDraftAnswer = "";

        const stage = document.getElementById("interview-stage");
        const placeholder = stage?.querySelector(".stage-placeholder");
        if (placeholder) placeholder.hidden = true;
        if (stage && questionBox.parentElement !== stage) {
            stage.appendChild(questionBox);
        }
        if (window.intervaiShowScreen) window.intervaiShowScreen("interview");

        // RESET FOLLOW-UP COUNTER FOR NEW INTERVIEW
        currentFollowUpCount = 0;

        questionBox.style.display = "block";

        questionBox.innerHTML = `

            <h2>Preparing Your Interview...</h2>

            <br>

            <p>Your AI interviewer is getting ready.</p>

            <br>

            <p>Role: ${escapeHTML(selectedJobRole)}</p>

            <p>Experience: ${escapeHTML(selectedExperienceLevel)}</p>

        `;

        await startAIInterview(sessionId);

    }));

}


// ==========================================
// START AI INTERVIEW
// ==========================================

async function startAIInterview(sessionId = activeSessionId) {

    if (!isCurrentSession(sessionId)) return;
    const requestSignal = activeSessionController.signal;

    try {

        const response = await fetch("/api/interview-chat", {

            method: "POST",

            headers: accountRequestHeaders(),

            signal: requestSignal,

            body: JSON.stringify({

                action: "start",
                category: selectedCategory,
                jobRole: selectedJobRole,
                experienceLevel: selectedExperienceLevel

            })

        });

        if (!response.ok) {

            const errorData = await response.json();

            throw new Error(
                errorData.error || "Unable to start interview."
            );

        }

        const data = await response.json();

        if (!isCurrentSession(sessionId)) return;

        if (!data.reply) {
            throw new Error("No interview question received.");
        }

        // INITIALISE QUESTION AND FOLLOW-UP COUNTER FROM BACKEND
        currentQuestion = data.questionNumber ?? 1;
        currentFollowUpCount = data.followUpCount ?? 0;
        interviewToken = data.interviewToken;
        interviewStep = data.step;
        activeDraftAnswer = "";

        interviewHistory.push({
            role: "interviewer",
            content: data.reply,
            kind: data.transition || "main",
            questionNumber: currentQuestion
        });
        activeDraftAnswer = "";

        displayInterviewerMessage(data.reply);

    } catch (error) {

        if (!isCurrentSession(sessionId) || error.name === "AbortError") {
            return;
        }

        questionBox.innerHTML = `

            <h2>Unable to start interview!</h2>

            <p>${escapeHTML(error.message)}</p>

            <br>

            <button id="retry-start-interview">
                Try Again
            </button>

        `;

        document.getElementById("retry-start-interview")
            .addEventListener("click", () => {
                startAIInterview(sessionId);
            });

        console.error(error);

    }

}


// ==========================================
// DISPLAY AI INTERVIEWER MESSAGE
// ==========================================

function displayInterviewerMessage(message) {

    stopMicrophone();
    questionBox.style.display = "block";
    const stage = document.getElementById("interview-stage");
    if (stage && questionBox.parentElement !== stage) {
        stage.appendChild(questionBox);
    }
    if (window.intervaiShowScreen) window.intervaiShowScreen("interview");
    if (!interviewFinished && interviewSessionStartedAt && !interviewClockTimer) {
        interviewClockTimer = setInterval(updateInterviewClock, 1000);
    }
    const progress = document.getElementById("interview-progress");
    if (progress) {
        progress.textContent = interviewFinished
            ? "Interview complete"
            : `Main question ${Math.min(currentQuestion, totalQuestions)} of ${totalQuestions}`;
    }
    if (interviewFinished && interviewClockTimer) {
        clearInterval(interviewClockTimer);
        interviewClockTimer = null;
    }

    questionBox.innerHTML = `

        <p style="color:#a78bfa;">
            LIVE AI INTERVIEW
        </p>

        <br>

        <h3>${escapeHTML(selectedCategory)} Interview</h3>

        <p style="color:#a78bfa;">

            ${escapeHTML(selectedJobRole)} |

            ${escapeHTML(selectedExperienceLevel)}

        </p>

        <br>

        <p>
            Question ${currentQuestion} of ${totalQuestions}
        </p>

        <br>

        <div style="
            background:#080d1b;
            padding:25px;
            border-radius:12px;
            text-align:left;
            line-height:1.8;
        ">

            <p style="color:#a78bfa;">
                AI INTERVIEWER
            </p>

            <h3>${escapeHTML(message)}</h3>

        </div>

        <br>

        ${

            interviewFinished

                ? `

                    <h2>Interview Completed!</h2>

                    <p>
                        Thank you for participating in this interview.
                    </p>

                    <br>

                    <div id="interview-evaluation-report" style="
                        background:#080d1b;
                        padding:20px;
                        border-radius:12px;
                        text-align:left;
                        line-height:1.8;
                        white-space:pre-wrap;
                    ">Preparing your final evaluation...</div>

                    <br>

                    <button id="restart-interview">
                        Start Another Interview
                    </button>

                `

                : `

                    <textarea
                        id="answer-input"
                        maxlength="4000"
                        aria-label="Your answer to the interview question"
                        placeholder="Type your answer or use the microphone..."
                        rows="5"
                        style="
                            width:100%;
                            padding:15px;
                            border-radius:8px;
                            background:#080d1b;
                            color:white;
                            border:1px solid #273453;
                            font-size:16px;
                            resize:vertical;
                        "
                    >${escapeHTML(activeDraftAnswer)}</textarea>

                    <br><br>

                    <button id="interview-mic" style="
                        background:#2563eb;
                        color:white;
                        padding:12px 20px;
                        border:none;
                        border-radius:8px;
                        cursor:pointer;
                        margin-bottom:10px;
                    ">
                        🎤 Start Speaking
                    </button>

                    <button id="interview-mic-cancel" type="button" class="btn btn-outline" disabled>
                        Cancel recording
                    </button>

                    <p id="interview-mic-status" style="
                        color:#a78bfa;
                        margin-bottom:15px;
                    "></p>

                    <button id="submit-answer" style="
                        background:#7c3aed;
                        color:white;
                        padding:12px 25px;
                        border:none;
                        border-radius:8px;
                        cursor:pointer;
                    ">
                        Submit Answer →
                    </button>

                `

        }

    `;

    if (interviewFinished) {

        document.getElementById("restart-interview")
            .addEventListener("click", () => {
                interviewButtons[0]?.click();
            });

    } else {

        const answerInput = document.getElementById("answer-input");
        answerInput.addEventListener("input", () => {
            activeDraftAnswer = answerInput.value;
            persistActiveSession();
        });

        document.getElementById("interview-mic")
            .addEventListener("click", () => {

                microphoneStartPromise = startMicrophone(
                    "answer-input",
                    "interview-mic",
                    "interview-mic-status",
                    "interview-mic-cancel"

                );

            });

        document.getElementById("interview-mic-cancel")
            .addEventListener("click", cancelMicrophone);

        document.getElementById("submit-answer")
            .addEventListener("click", submitInterviewAnswer);

    }

    persistActiveSession();
    speakQuestion(message);

}


// ==========================================
// FINAL INTERVIEW EVALUATION
// ==========================================

async function evaluateCompletedInterview(sessionId = activeSessionId) {

    if (!isCurrentSession(sessionId) || !interviewFinished) return;

    const reportBox =
        document.getElementById("interview-evaluation-report");

    if (!reportBox) return;

    reportBox.textContent = "Preparing your final evaluation...";

    try {

        const response = await fetch("/api/interview-evaluation", {

            method: "POST",

            headers: accountRequestHeaders(),

            signal: activeSessionController.signal,

            body: JSON.stringify({
                category: selectedCategory,
                jobRole: selectedJobRole,
                experienceLevel: selectedExperienceLevel,
                interviewToken
            })

        });

        if (!isCurrentSession(sessionId)) return;

        const data = await response.json();

        if (!isCurrentSession(sessionId)) return;

        if (!response.ok) {
            throw new Error(
                data.error || "Unable to evaluate the completed interview."
            );
        }

        if (typeof data.evaluation !== "string" || !data.evaluation.trim()) {
            throw new Error("The final evaluation was empty.");
        }

        const answers = collectInterviewAnswerPairs(interviewHistory);
        if (answers.length < totalQuestions) {
            throw new Error("The completed interview transcript is incomplete.");
        }

        reportBox.textContent = data.evaluation;
        reportBox.style.whiteSpace = "pre-wrap";

        const durationSeconds = Math.max(
            0,
            Math.floor((Date.now() - interviewSessionStartedAt) / 1000)
        );
        saveCompletedSession({
            id: interviewSessionId,
            type: "interview",
            category: selectedCategory,
            jobRole: selectedJobRole,
            experienceLevel: selectedExperienceLevel,
            completedAt: new Date().toISOString(),
            durationSeconds,
            answers,
            score: parseEvaluationScore(data.evaluation),
            evaluation: data.evaluation.slice(0, 60000)
        });
        activeSessionMode = null;
        removeActiveSession();

        if (!document.getElementById("download-interview-report")) {
            const downloadButton = document.createElement("button");
            downloadButton.id = "download-interview-report";
            downloadButton.type = "button";
            downloadButton.className = "btn btn-outline";
            downloadButton.textContent = "Download interview report";
            downloadButton.addEventListener("click", () => {
                const session = storedSessions.find(
                    item => item.id === interviewSessionId
                );
                if (session) downloadSessionReport(session);
            });
            reportBox.after(downloadButton);
        }

    } catch (error) {

        if (!isCurrentSession(sessionId) || error.name === "AbortError") {
            return;
        }

        reportBox.innerHTML = `
            <p>${escapeHTML(error.message)}</p>
            <button id="retry-final-interview-evaluation" type="button">
                Retry evaluation
            </button>
        `;

        document
            .getElementById("retry-final-interview-evaluation")
            .addEventListener("click", () => {
                evaluateCompletedInterview(sessionId);
            });

    }

}


// ==========================================
// SUBMIT INTERVIEW ANSWER
// ==========================================

async function submitInterviewAnswer() {

    if (interviewSubmissionInProgress) return;

    const answerInput =
        document.getElementById("answer-input");

    if (!answerInput) return;

    const sessionId = activeSessionId;
    const requestSignal = activeSessionController.signal;
    const submitButton = document.getElementById("submit-answer");
    interviewSubmissionInProgress = true;
    let answer = "";

    if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Preparing your answer...";
    }

    try {

        await microphoneStartPromise;
        if (!isCurrentSession(sessionId)) return;

        await stopMicrophone();

        if (!isCurrentSession(sessionId)) return;

        answer = answerInput.value.trim();

        if (!answer) {
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = "Submit Answer →";
            }
            alert("Please enter or speak your answer first!");
            return;
        }

        stopSpeaking();

        questionBox.innerHTML = `

            <h2>Thank you for your response.</h2>

            <br>

            <p>
                Your interviewer is considering your answer...
            </p>

        `;

        const response = await fetch("/api/interview-chat", {

            method: "POST",

            headers: accountRequestHeaders(),

            signal: requestSignal,

            body: JSON.stringify({

                action: "answer",
                category: selectedCategory,
                jobRole: selectedJobRole,
                experienceLevel: selectedExperienceLevel,
                interviewToken,
                step: interviewStep,
                answer: answer,
                questionNumber: currentQuestion,

                // SEND CURRENT FOLLOW-UP COUNT TO BACKEND
                followUpCount: currentFollowUpCount

            })

        });

        if (!response.ok) {

            const errorData = await response.json();

            throw new Error(
                errorData.error || "Unable to process your answer."
            );

        }

        const data = await response.json();

        if (!isCurrentSession(sessionId)) return;

        if (!data.reply) {
            throw new Error("No interviewer response received.");
        }

        interviewToken = data.interviewToken;
        interviewStep = data.step;

        interviewHistory.push({
            role: "candidate",
            content: answer,
            questionNumber: currentQuestion
        });

        // The server accepted this answer; do not carry it into the next question.
        activeDraftAnswer = "";

        interviewHistory.push({
            role: "interviewer",
            content: data.reply,
            kind: data.transition ||
                (data.finished ? "complete" : "main"),
            questionNumber: data.questionNumber
        });

        // RECEIVE UPDATED QUESTION NUMBER FROM BACKEND
        currentQuestion = data.questionNumber;

        // RECEIVE UPDATED FOLLOW-UP COUNT FROM BACKEND
        currentFollowUpCount = data.followUpCount ?? 0;

        interviewFinished = data.finished;

        displayInterviewerMessage(data.reply);

        if (interviewFinished) {
            await evaluateCompletedInterview(sessionId);
        }

    } catch (error) {

        if (!isCurrentSession(sessionId) || error.name === "AbortError") {
            return;
        }

        questionBox.innerHTML = `

            <h2>Something went wrong!</h2>

            <p>${escapeHTML(error.message)}</p>

            <br>

            <button id="retry-interview">
                Try Again
            </button>
            <p>Copy your answer before starting a new interview if this session has expired.</p>
            <textarea id="interview-retry-draft" readonly aria-label="Your saved answer"></textarea>
            <button id="restart-expired-interview" type="button">Start a new interview</button>

        `;

        document.getElementById("interview-retry-draft").value = answer;
        document.getElementById("restart-expired-interview").addEventListener("click", () => interviewButtons[0]?.click());

        document.getElementById("retry-interview")
            .addEventListener("click", () => {

                const lastMessage =
                    interviewHistory[interviewHistory.length - 1];

                if (lastMessage) {
                    displayInterviewerMessage(lastMessage.content);
                }

                const input =
                    document.getElementById("answer-input");

                if (input) {
                    input.value = answer;
                }

            });

        console.error("Interview Error:", error);

    } finally {

        if (isCurrentSession(sessionId)) {
            interviewSubmissionInProgress = false;
        }

    }

}


// ==========================================
// GET STARTED BUTTON
// ==========================================

if (getStartedButton) {

    getStartedButton.addEventListener("click", () => {

        if (categoriesContainer) {

            categoriesContainer.scrollIntoView({
                behavior: "smooth"
            });

        }

    });

}


// ==========================================
// INITIALISE INTERVIEW OPTIONS
// ==========================================

loadInterviewOptions();
mountChatBuddy();
mountWorkspaceNavigation();


// ==========================================
// INTERVAI SCRIPT COMPLETED
// ==========================================

console.log("IntervAI frontend loaded successfully!");
