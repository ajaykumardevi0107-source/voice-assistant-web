const replyText = document.getElementById("replyText");
const talkButton = document.getElementById("talkButton");
const talkButtonLabel = document.getElementById("talkButtonLabel");
const stopSpeakButton = document.getElementById("stopSpeakButton");
const exportButton = document.getElementById("exportButton");
const clearButton = document.getElementById("clearButton");
const statusBadge = document.getElementById("statusBadge");
const noticeBar = document.getElementById("noticeBar");
const settingsPanel = document.getElementById("settingsPanel");
const toggleSettingsBtn = document.getElementById("toggleSettingsBtn");
const apiKeyInput = document.getElementById("apiKeyInput");
const modelInput = document.getElementById("modelInput");
const micModeSelect = document.getElementById("micModeSelect");
const langSelect = document.getElementById("langSelect");
const autoSpeakToggle = document.getElementById("autoSpeakToggle");
const autoSpeakLabel = document.getElementById("autoSpeakLabel");
const textForm = document.getElementById("textForm");
const textInput = document.getElementById("textInput");
const sendButton = document.getElementById("sendButton");

const HISTORY_STORAGE_KEY = "voice_assistant_history_v1";

let history = [];
let hasEnvKey = false;
let supportsWindowsSpeech = false;
let recognition = null;
let isListening = false;
let isSending = false;
let activeBackend = "Ready";
let useWindowsMicFallback = false;
let activeAudio = null;
let activeAudioUrl = null;

apiKeyInput.value = localStorage.getItem("openrouter_api_key") || "";
apiKeyInput.addEventListener("input", () => {
  localStorage.setItem("openrouter_api_key", apiKeyInput.value.trim());
});

const savedModel = localStorage.getItem("openrouter_model");
if (savedModel) {
  modelInput.value = savedModel;
}
modelInput.addEventListener("input", () => {
  localStorage.setItem("openrouter_model", modelInput.value.trim() || "openrouter/auto");
});

const savedAutoSpeak = localStorage.getItem("voice_assistant_autospeak");
if (savedAutoSpeak === "false") {
  autoSpeakToggle.checked = false;
  autoSpeakLabel.textContent = "Auto-speak off";
}
autoSpeakToggle.addEventListener("change", () => {
  localStorage.setItem("voice_assistant_autospeak", String(autoSpeakToggle.checked));
  autoSpeakLabel.textContent = autoSpeakToggle.checked ? "Auto-speak on" : "Auto-speak off";
  if (!autoSpeakToggle.checked) {
    stopSpeaking();
    setStatus(activeBackend);
  }
});

toggleSettingsBtn.addEventListener("click", () => {
  const hidden = settingsPanel.hidden;
  settingsPanel.hidden = !hidden;
  toggleSettingsBtn.setAttribute("aria-expanded", String(hidden));
});

function setStatus(text, mode = "") {
  statusBadge.textContent = text;
  statusBadge.className = mode ? `badge ${mode}` : "badge";
}

function showNotice(text) {
  if (!text) {
    noticeBar.hidden = true;
    noticeBar.textContent = "";
    return;
  }
  noticeBar.hidden = false;
  noticeBar.textContent = text;
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
  } catch {
    // Ignore storage quota errors
  }
}

function renderMessageElement(role, text) {
  const placeholder = replyText.querySelector(".placeholder");
  if (placeholder) placeholder.remove();

  const div = document.createElement("div");
  div.className = `msg ${role}`;

  if (role === "assistant") {
    const body = document.createElement("span");
    body.textContent = `Assistant: ${text}`;
    const actions = document.createElement("div");
    actions.className = "msg-actions";

    const speakBtn = document.createElement("button");
    speakBtn.type = "button";
    speakBtn.className = "copy-btn";
    speakBtn.textContent = "Speak";
    speakBtn.addEventListener("click", () => speakReply(text, true));

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = "Copied";
        setTimeout(() => {
          copyBtn.textContent = "Copy";
        }, 1200);
      } catch {
        copyBtn.textContent = "Failed";
      }
    });

    actions.appendChild(speakBtn);
    actions.appendChild(copyBtn);
    div.appendChild(body);
    div.appendChild(actions);
  } else if (role === "user") {
    div.textContent = `You: ${text}`;
  } else {
    div.textContent = text;
  }

  replyText.appendChild(div);
  replyText.scrollTop = replyText.scrollHeight;
}

function restoreHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return;
    history = parsed.filter(
      (m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string"
    );
    for (const msg of history) {
      renderMessageElement(msg.role, msg.content);
    }
  } catch {
    history = [];
  }
}

function stopSpeaking() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
}

async function speakViaWindowsTts(text) {
  if (!supportsWindowsSpeech) return false;
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      setStatus(activeBackend);
      return false;
    }
    const blob = await res.blob();
    stopSpeaking();
    activeAudioUrl = URL.createObjectURL(blob);
    activeAudio = new Audio(activeAudioUrl);
    activeAudio.onplay = () => setStatus("Speaking...", "thinking");
    activeAudio.onended = () => {
      stopSpeaking();
      setStatus(activeBackend);
    };
    activeAudio.onerror = () => {
      stopSpeaking();
      setStatus(activeBackend);
    };
    await activeAudio.play();
    return true;
  } catch {
    setStatus(activeBackend);
    return false;
  }
}

function speakWithBrowserTts(text, lang) {
  if (!("speechSynthesis" in window)) return false;
  const voices = window.speechSynthesis.getVoices();
  const prefix = lang.slice(0, 2).toLowerCase();
  const matchedVoice = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
  const utterance = new SpeechSynthesisUtterance(text);
  if (matchedVoice) {
    utterance.voice = matchedVoice;
    utterance.lang = matchedVoice.lang;
  } else {
    utterance.lang = lang;
  }
  utterance.onstart = () => setStatus("Speaking...", "thinking");
  utterance.onend = () => setStatus(activeBackend);
  utterance.onerror = () => setStatus(activeBackend);
  window.speechSynthesis.speak(utterance);
  return true;
}

function speakReply(text, force = false) {
  if (!force && !autoSpeakToggle.checked) return;
  stopSpeaking();
  const hasTamilChars = /[\u0B80-\u0BFF]/.test(text);

  if (hasTamilChars) {
    const voices = "speechSynthesis" in window ? window.speechSynthesis.getVoices() : [];
    const tamilVoice = voices.find((v) => v.lang.toLowerCase().startsWith("ta"));
    if (tamilVoice && speakWithBrowserTts(text, "ta-IN")) {
      showNotice("");
      return;
    }
    showNotice("No Tamil TTS voice installed on this device. Showing text reply.");
    setStatus(activeBackend);
    return;
  }

  speakViaWindowsTts(text).then((played) => {
    if (!played) {
      speakWithBrowserTts(text, "en-IN");
    }
  });
}

async function sendMessage(userText) {
  if (isSending) return;
  isSending = true;
  sendButton.disabled = true;

  const key = apiKeyInput.value.trim();
  const model = modelInput.value.trim() || "openrouter/auto";
  renderMessageElement("user", userText);
  setStatus("Thinking...", "thinking");

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userText,
        history,
        apiKey: key,
        model,
      }),
    });

    const data = await res.json();
    if (Array.isArray(data.history)) {
      history = data.history;
      saveHistory();
    }
    if (data.backend) {
      activeBackend = data.backend;
    }

    if (!res.ok) {
      renderMessageElement("error", data.error || `Request failed (${res.status})`);
      setStatus(activeBackend);
      return;
    }

    renderMessageElement("assistant", data.reply);
    speakReply(data.reply);
  } catch (err) {
    if (history.length && history[history.length - 1].role === "user") {
      history.pop();
      saveHistory();
    }
    renderMessageElement("error", `Network error: ${err.message}`);
    setStatus(activeBackend);
  } finally {
    isSending = false;
    sendButton.disabled = false;
  }
}

async function listenWithWindowsMic() {
  if (!supportsWindowsSpeech) {
    showNotice("Windows PC Mic fallback is only available when running locally on Windows. Use Chrome/Edge or type below.");
    return;
  }
  if (isListening) return;
  isListening = true;
  talkButton.disabled = true;
  talkButtonLabel.textContent = "Listening via PC Mic...";
  talkButton.classList.add("listening");
  setStatus("Listening (Windows Mic)", "listening");

  try {
    const res = await fetch("/api/listen", { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      showNotice(`Windows Mic error: ${data.error || res.status}`);
      return;
    }
    if (data.text) {
      showNotice("");
      await sendMessage(data.text);
    } else {
      showNotice("Could not hear speech. Speak clearly into your PC microphone and try again.");
    }
  } catch (err) {
    showNotice(`Mic request failed: ${err.message}`);
  } finally {
    isListening = false;
    talkButton.disabled = false;
    talkButtonLabel.textContent = "Talk";
    talkButton.classList.remove("listening");
    if (statusBadge.classList.contains("listening")) {
      setStatus(activeBackend);
    }
  }
}

function startListening() {
  stopSpeaking();

  const mode = micModeSelect.value;
  if (mode === "windows" || (mode === "auto" && useWindowsMicFallback && supportsWindowsSpeech)) {
    listenWithWindowsMic();
    return;
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    if (mode === "auto" && supportsWindowsSpeech) {
      useWindowsMicFallback = true;
      showNotice("Browser speech unavailable — using Windows PC Mic (en-US).");
      listenWithWindowsMic();
    } else {
      showNotice("Browser speech recognition requires Chrome, Edge, or Safari. You can also type below.");
    }
    return;
  }

  if (isListening && recognition) {
    recognition.stop();
    return;
  }

  recognition = new SpeechRecognition();
  recognition.lang = langSelect.value;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    isListening = true;
    talkButtonLabel.textContent = "Listening... (Tap to Stop)";
    talkButton.classList.add("listening");
    setStatus(`Listening (${recognition.lang})`, "listening");
  };

  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript?.trim();
    if (transcript) {
      showNotice("");
      sendMessage(transcript);
    }
  };

  recognition.onerror = (event) => {
    if (
      mode === "auto" &&
      supportsWindowsSpeech &&
      (event.error === "network" || event.error === "service-not-allowed" || event.error === "not-allowed")
    ) {
      useWindowsMicFallback = true;
      isListening = false;
      talkButtonLabel.textContent = "Talk";
      talkButton.classList.remove("listening");
      showNotice("Browser cloud speech unavailable in this tab — switched to Windows PC Mic (en-US). Speak now.");
      listenWithWindowsMic();
      return;
    }

    if (event.error === "language-not-supported" && langSelect.value === "ta-IN") {
      langSelect.value = "en-IN";
      showNotice("Tamil speech recognition is not supported here. Switched to en-IN.");
      isListening = false;
      talkButtonLabel.textContent = "Talk";
      talkButton.classList.remove("listening");
      startListening();
      return;
    }

    if (event.error !== "aborted") {
      showNotice(`Mic error: ${event.error}`);
    }
  };

  recognition.onend = () => {
    isListening = false;
    talkButtonLabel.textContent = "Talk";
    talkButton.classList.remove("listening");
    if (statusBadge.classList.contains("listening")) {
      setStatus(activeBackend);
    }
  };

  recognition.start();
}

micModeSelect.addEventListener("change", () => {
  if (micModeSelect.value === "browser") {
    useWindowsMicFallback = false;
  }
  showNotice("");
});

talkButton.addEventListener("click", startListening);
stopSpeakButton.addEventListener("click", () => {
  stopSpeaking();
  setStatus(activeBackend);
});

exportButton.addEventListener("click", () => {
  if (!history.length) {
    showNotice("No conversation to export yet.");
    return;
  }
  const transcript = history
    .map((m) => `${m.role === "user" ? "You" : "Assistant"}: ${m.content}`)
    .join("\n\n");
  const blob = new Blob([transcript], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "voice-assistant-chat.txt";
  a.click();
  URL.revokeObjectURL(url);
});

clearButton.addEventListener("click", () => {
  stopSpeaking();
  history = [];
  localStorage.removeItem(HISTORY_STORAGE_KEY);
  replyText.innerHTML = `
    <div class="placeholder">
      <p class="placeholder-title">Tap <strong>Talk</strong> and speak, or type below.</p>
      <p class="placeholder-sub">Supports Tamil (<code>ta-IN</code>) with automatic <code>en-IN</code> fallback, OpenRouter models, and offline mode when no key is set.</p>
      <div class="quick-chips">
        <button type="button" class="chip" data-prompt="Hello! How are you?">Say hello</button>
        <button type="button" class="chip" data-prompt="What time is it?">Check time</button>
        <button type="button" class="chip" data-prompt="What is 25 * 4?">Quick math</button>
      </div>
    </div>
  `;
  showNotice("");
  setStatus(activeBackend);
});

replyText.addEventListener("click", (event) => {
  const chip = event.target.closest(".chip");
  if (!chip) return;
  const prompt = chip.getAttribute("data-prompt");
  if (prompt) {
    stopSpeaking();
    sendMessage(prompt);
  }
});

textForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = textInput.value.trim();
  if (!value) return;
  textInput.value = "";
  stopSpeaking();
  sendMessage(value);
});

if ("speechSynthesis" in window) {
  window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
}

restoreHistory();

fetch("/api/health")
  .then((r) => r.json())
  .then((data) => {
    hasEnvKey = Boolean(data.hasEnvKey);
    supportsWindowsSpeech = Boolean(data.windowsSpeech);
    if (!supportsWindowsSpeech) {
      const winOpt = micModeSelect.querySelector('option[value="windows"]');
      if (winOpt) winOpt.disabled = true;
      micModeSelect.value = "browser";
    }
    if (hasEnvKey && !apiKeyInput.value) {
      apiKeyInput.placeholder = "Loaded from server environment variable";
    }
    if (data.backend) {
      activeBackend = data.backend;
      setStatus(activeBackend);
    }
  })
  .catch(() => {});
