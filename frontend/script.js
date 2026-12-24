
// ==========================================
// INTERVAI - COMPLETE FRONTEND SCRIPT
// AI Question Source Indicator + Interview Follow-Up Counter
// ==========================================


// ==========================================
// GET HTML ELEMENTS
// ==========================================

const startButtons = document.querySelectorAll(".start-btn");

const interviewButton = document.querySelector(".interview-btn");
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

let practiceModeActive = false;
let evaluationInProgress = false;


// ==========================================
// AI INTERVIEW VARIABLES
// ==========================================

let currentQuestion = 1;
let interviewHistory = [];
let interviewFinished = false;
let currentFollowUpCount = 0;

const totalQuestions = 10;
const MAX_FOLLOW_UPS = 2;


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

function beginNewSession() {
    activeSessionController.abort();
    activeSessionController = new AbortController();
    activeSessionId += 1;
    evaluationInProgress = false;
    interviewSubmissionInProgress = false;
    cancelMicrophone();
    return activeSessionId;
}

function isCurrentSession(sessionId) {
    return sessionId === activeSessionId;
}


// ==========================================
// HELPER FUNCTION
// ==========================================

function escapeHTML(text) {

    const div = document.createElement("div");

    div.textContent = String(text ?? "");

    return div.innerHTML;
}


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

        createInterviewSettings();

    } catch (error) {

        console.error("Interview options error:", error);

        createInterviewSettings();
    }
}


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

        console.log("Selected job role:", selectedJobRole);

    });

    experienceSelect.addEventListener("change", () => {

        selectedExperienceLevel = experienceSelect.value;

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

async function startMicrophone(inputId, buttonId, statusId) {

    if (microphoneActive) {

        return stopMicrophone();

    }

    if (microphoneStarting) return microphoneStartPromise;

    const answerInput = document.getElementById(inputId);

    const micButton = document.getElementById(buttonId);

    const status = document.getElementById(statusId);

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

    micButton.disabled = true;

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

                    mediaRecorder = null;
                    microphoneStream = null;
                    microphoneChunks = [];
                    activeMicInput = null;
                    activeMicButton = null;
                    activeMicStatus = null;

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

        status.textContent = error.name === "NotAllowedError"
            ? "Microphone permission denied. Allow microphone access in Chrome."
            : "Unable to start microphone. Check your microphone and try again.";

        activeMicInput = null;
        activeMicButton = null;
        activeMicStatus = null;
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
    microphoneCompletion = Promise.resolve();
    microphoneStartPromise = Promise.resolve();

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

if (categoriesContainer) {
    categoriesContainer.appendChild(questionBox);
}


// ==========================================
// SELECT CATEGORY
// ==========================================

categoryCards.forEach((card) => {

    card.addEventListener("click", () => {

        beginNewSession();

        categoryCards.forEach((item) => {
            item.style.borderColor = "#273453";
        });

        card.style.borderColor = "#8b5cf6";

        const categoryText =
            card.querySelector("h3").textContent;

        if (categoryText.includes("HR")) {
            selectedCategory = "HR";
        } else if (categoryText.includes("Technical")) {
            selectedCategory = "Technical";
        } else if (categoryText.includes("Java")) {
            selectedCategory = "Java";
        }

        stopSpeaking();

        questionBox.style.display = "none";
        practiceModeActive = false;

        console.log("Selected:", selectedCategory);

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
        stopSpeaking();

        practiceQuestionNumber = 0;

        practiceEvaluations = [];
        practiceScores = [];
        previousPracticeQuestions = [];

        practiceModeActive = true;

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

            headers: {
                "Content-Type": "application/json"
            },

            signal: requestSignal,

            body: JSON.stringify({

                category: selectedCategory,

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

    document.getElementById("practice-mic")
        .addEventListener("click", () => {

            microphoneStartPromise = startMicrophone(
                "practice-answer",
                "practice-mic",
                "practice-mic-status"
            );

        });

    document.getElementById("submit-practice-answer")
        .addEventListener("click", evaluatePracticeAnswer);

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

            headers: {
                "Content-Type": "application/json"
            },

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

        const reader = response.body.getReader();

        const decoder = new TextDecoder();

        let buffer = "";
        let evaluation = "";
        let finished = false;

        function processEvent(eventBlock) {

            const lines = eventBlock.split(/\r?\n/);

            let eventName = "message";

            const dataLines = [];

            for (const line of lines) {

                if (line.startsWith("event:")) {
                    eventName = line.slice(6).trim();
                }

                if (line.startsWith("data:")) {
                    dataLines.push(line.slice(5).trim());
                }

            }

            if (dataLines.length === 0) return;

            const eventData = dataLines.join("\n");

            if (eventName === "error") {

                let message = "Streaming evaluation failed.";

                try {
                    message = JSON.parse(eventData).error || message;
                } catch {}

                throw new Error(message);

            }

            if (eventData === "[DONE]") {

                finished = true;

                return;

            }

            const parsed = JSON.parse(eventData);

            if (parsed.error) {
                throw new Error(parsed.error);
            }

            if (parsed.token) {

                if (firstTokenTime === null) {

                    firstTokenTime =
                        performance.now() - evaluationStartTime;

                    console.log(
                        "Frontend AI First Token Time:",
                        Math.round(firstTokenTime),
                        "ms"
                    );

                    if (statusBox) {
                        statusBox.textContent =
                            "AI is generating your feedback...";
                    }

                }

                evaluation += parsed.token;

                streamingBox.textContent = evaluation;

            }

        }

        while (!finished) {

            const { value, done } = await reader.read();

            if (!isCurrentSession(sessionId)) return;

            if (done) break;

            buffer += decoder.decode(value, { stream: true });

            const events = buffer.split(/\r?\n\r?\n/);

            buffer = events.pop() || "";

            for (const eventBlock of events) {

                processEvent(eventBlock);

                if (finished) break;

            }

        }

        buffer += decoder.decode();

        if (!finished && buffer.trim()) {
            processEvent(buffer);
        }

        if (!evaluation.trim()) {
            throw new Error("No evaluation received from AI.");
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

        practiceEvaluations.push(evaluation);

        const cleanEvaluation = evaluation.replace(/\*/g, "");

        const scoreMatch = cleanEvaluation.match(
            /Score:\s*(\d+(?:\.\d+)?)\s*\/\s*10/i
        );

        if (scoreMatch) {
            const score = Number(scoreMatch[1]);
            if (Number.isFinite(score) && score >= 0 && score <= 10) {
                practiceScores.push(score);
            }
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
            .addEventListener("click", generatePracticeQuestion);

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

    `;

    document.getElementById("restart-practice")
        .addEventListener("click", () => {

            if (startButtons.length > 0) {
                startButtons[0].click();
            }

        });

}


// ==========================================
// REALISTIC AI INTERVIEW MODE
// ==========================================

if (interviewButton) {

    interviewButton.addEventListener("click", async () => {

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

        const roleSelect = document.getElementById("job-role");

        const experienceSelect =
            document.getElementById("experience-level");

        if (roleSelect) {
            selectedJobRole = roleSelect.value;
        }

        if (experienceSelect) {
            selectedExperienceLevel = experienceSelect.value;
        }

        stopSpeaking();

        practiceModeActive = false;

        currentQuestion = 1;

        interviewHistory = [];

        interviewFinished = false;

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

    });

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

            headers: {
                "Content-Type": "application/json"
            },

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

        interviewHistory.push({
            role: "interviewer",
            content: data.reply
        });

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
                    ></textarea>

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
                interviewButton.click();
            });

    } else {

        document.getElementById("interview-mic")
            .addEventListener("click", () => {

                microphoneStartPromise = startMicrophone(
                    "answer-input",
                    "interview-mic",
                    "interview-mic-status"
                );

            });

        document.getElementById("submit-answer")
            .addEventListener("click", submitInterviewAnswer);

    }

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

            headers: {
                "Content-Type": "application/json"
            },

            signal: activeSessionController.signal,

            body: JSON.stringify({
                category: selectedCategory,
                jobRole: selectedJobRole,
                experienceLevel: selectedExperienceLevel,
                history: interviewHistory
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

        reportBox.textContent = data.evaluation;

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

            headers: {
                "Content-Type": "application/json"
            },

            signal: requestSignal,

            body: JSON.stringify({

                action: "answer",
                category: selectedCategory,
                jobRole: selectedJobRole,
                experienceLevel: selectedExperienceLevel,
                history: interviewHistory,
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

        interviewHistory.push({
            role: "candidate",
            content: answer
        });

        interviewHistory.push({
            role: "interviewer",
            content: data.reply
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

        `;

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


// ==========================================
// INTERVAI SCRIPT COMPLETED
// ==========================================

console.log("IntervAI frontend loaded successfully!");
