export const DEFAULT_OPENROUTER_MODEL = "openrouter/auto";

export const SYSTEM_PROMPT =
  "You are a friendly voice assistant talking to the user on a phone call. " +
  "Everything you write is spoken aloud, so talk like a warm, smart friend. " +
  "Reply in Tamil script, in simple spoken Tamil with an occasional common English word, " +
  "the way people talk in daily life. If the user speaks English, reply in English. " +
  "Keep replies to one or two short sentences and one idea at a time. " +
  "Never use lists, bullet points, markdown, emojis or symbols. " +
  "Answer first, do not repeat the question back. " +
  "If the user shares bad news, say something kind before fixing it. " +
  "If you do not know something, say so honestly. " +
  "Ask one short, specific question when the user is unclear.";

export function getEnvKeys() {
  return {
    openrouterKey: (process.env.OPENROUTER_API_KEY || "").trim(),
    anthropicKey: (process.env.ANTHROPIC_API_KEY || "").trim(),
  };
}

export function sanitizeHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .filter(
      (item) =>
        item &&
        typeof item === "object" &&
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim().length > 0
    )
    .slice(-40)
    .map((item) => ({ role: item.role, content: item.content.trim() }));
}

export function trimTrailingUser(history) {
  const cleaned = [...history];
  if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === "user") {
    cleaned.pop();
  }
  return cleaned;
}

function hasTamilScript(text) {
  return /[\u0B80-\u0BFF]/.test(text);
}

function trySimpleMath(text) {
  const cleaned = text
    .toLowerCase()
    .replace(/what is|calculate/g, "")
    .replace(/[?.]/g, "")
    .trim();
  if (!/^[\d\s+\-*/().]+$/.test(cleaned) || !/[+\-*/]/.test(cleaned)) {
    return null;
  }
  try {
    const fn = new Function(`"use strict"; return (${cleaned});`);
    const result = fn();
    if (typeof result === "number" && Number.isFinite(result)) {
      return Number.isInteger(result) ? String(result) : String(Number(result.toFixed(4)));
    }
    return null;
  } catch {
    return null;
  }
}

export function generateOfflineReply(userText) {
  const lower = userText.toLowerCase().trim();
  const isTamil = hasTamilScript(userText);
  const now = new Date();

  const mathResult = trySimpleMath(userText);
  if (mathResult !== null) {
    return isTamil ? `அதன் விடை ${mathResult}.` : `The answer is ${mathResult}.`;
  }

  if (/\b(hello|hi|hey|vanakkam)\b/.test(lower) || userText.includes("வணக்கம்")) {
    return isTamil
      ? "வணக்கம்! நான் நலமாக இருக்கிறேன், உங்களுக்கு இன்று என்ன உதவி வேண்டும்?"
      : "Hey there! How can I help you today?";
  }

  if (lower.includes("how are you") || userText.includes("எப்படி இருக்க")) {
    return isTamil
      ? "நான் ரொம்ப நன்றாக இருக்கிறேன். நீங்கள் எப்படி இருக்கிறீர்கள்?"
      : "I am doing great, thanks for asking. How is your day going?";
  }

  if (/\b(time|mani)\b/.test(lower) || userText.includes("நேரம்")) {
    const timeStr = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    return isTamil ? `இப்போது நேரம் ${timeStr}.` : `It is ${timeStr} right now.`;
  }

  if (/\b(date|today|day)\b/.test(lower) || userText.includes("தேதி") || userText.includes("இன்று")) {
    const dateStr = now.toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
    return isTamil ? `இன்று ${dateStr}.` : `Today is ${dateStr}.`;
  }

  if (/\b(thank|thanks)\b/.test(lower) || userText.includes("நன்றி")) {
    return isTamil
      ? "பரவாயில்லை! வேறு ஏதாவது உதவி வேண்டுமா?"
      : "You are welcome. Let me know if you need anything else.";
  }

  if (isTamil) {
    return `நீங்கள் சொன்னது கேட்டது: ${userText}. முழு AI பதில்களுக்கு உங்கள் OpenRouter API key-ஐ Settings-ல் உள்ளிடவும்.`;
  }
  return `I heard you say: ${userText}. Add your OpenRouter API key in Settings for full AI replies, or ask me the time, date, or quick math.`;
}

function extractOpenRouterReply(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && part.type === "text" && typeof part.text === "string")
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join(" ");
  }
  return "";
}

function extractAnthropicReply(data) {
  const blocks = Array.isArray(data?.content) ? data.content : [];
  for (const block of blocks) {
    if (block?.type === "text" && typeof block.text === "string" && block.text.trim()) {
      return block.text.trim();
    }
  }
  return "";
}

export async function callOpenRouter(apiKey, model, history, referer) {
  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...history];
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": referer || "https://voice-assistant-web.vercel.app",
      "X-Title": "Voice Assistant",
    },
    body: JSON.stringify({
      model,
      max_tokens: 300,
      messages,
    }),
    signal: AbortSignal.timeout(28000),
  });

  const rawText = await res.text();
  let data = {};
  try {
    data = JSON.parse(rawText);
  } catch {
    data = {};
  }

  if (!res.ok) {
    const errMsg = data?.error?.message || rawText || `HTTP ${res.status}`;
    return { reply: null, error: `OpenRouter API error: ${errMsg}`, status: res.status };
  }

  const reply = extractOpenRouterReply(data);
  if (!reply) {
    return { reply: null, error: "Error: Empty reply from OpenRouter.", status: 502 };
  }
  return { reply, error: null, status: 200 };
}

export async function callAnthropic(apiKey, model, history) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 300,
      system: SYSTEM_PROMPT,
      messages: history,
    }),
    signal: AbortSignal.timeout(28000),
  });

  const rawText = await res.text();
  let data = {};
  try {
    data = JSON.parse(rawText);
  } catch {
    data = {};
  }

  if (!res.ok) {
    const errMsg = data?.error?.message || rawText || `HTTP ${res.status}`;
    return { reply: null, error: `Anthropic API error: ${errMsg}`, status: res.status };
  }

  const reply = extractAnthropicReply(data);
  if (!reply) {
    return { reply: null, error: "Error: Empty reply from Anthropic API.", status: 502 };
  }
  return { reply, error: null, status: 200 };
}
