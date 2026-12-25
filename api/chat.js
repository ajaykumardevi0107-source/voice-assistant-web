import {
  DEFAULT_CLAUDE_MODEL,
  callAnthropic,
  callOpenRouter,
  generateOfflineReply,
  getEnvKeys,
  sanitizeHistory,
  trimTrailingUser,
} from "./_assistant.js";

export async function POST(request) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request." }, { status: 400 });
  }

  const userText = String(payload?.userText || "").trim();
  const model = String(payload?.model || DEFAULT_CLAUDE_MODEL).trim() || DEFAULT_CLAUDE_MODEL;
  const cleanHistory = trimTrailingUser(sanitizeHistory(payload?.history));

  if (!userText) {
    return Response.json({ error: "Empty message.", history: cleanHistory }, { status: 400 });
  }

  const updatedHistory = [...cleanHistory, { role: "user", content: userText }];
  const uiKey = String(payload?.apiKey || "").trim();
  const { anthropicKey, openrouterKey } = getEnvKeys();
  const effectiveKey = uiKey || anthropicKey || openrouterKey;

  try {
    if (effectiveKey && effectiveKey !== "PASTE_YOUR_API_KEY_HERE") {
      const origin = new URL(request.url).origin;
      const isOpenRouter = effectiveKey.startsWith("sk-or-");
      const targetModel = isOpenRouter && !model.includes("/") ? `anthropic/${model}` : model;

      const result = isOpenRouter
        ? await callOpenRouter(effectiveKey, targetModel, updatedHistory, origin)
        : await callAnthropic(effectiveKey, model, updatedHistory);

      if (result.error || !result.reply) {
        return Response.json(
          {
            error: result.error || "Error: Empty reply.",
            history: trimTrailingUser(updatedHistory),
          },
          { status: result.status || 502 }
        );
      }

      const finalHistory = [...updatedHistory, { role: "assistant", content: result.reply }];
      return Response.json({
        reply: result.reply,
        history: finalHistory,
        backend: isOpenRouter ? `OpenRouter (${targetModel})` : `Claude (${model})`,
      });
    }

    const reply = generateOfflineReply(userText);
    const finalHistory = [...updatedHistory, { role: "assistant", content: reply }];
    return Response.json({
      reply,
      history: finalHistory,
      backend: "Local Offline",
    });
  } catch (err) {
    console.error("Error in /api/chat:", err);
    return Response.json(
      {
        error: `Network error: ${err?.message || "Request failed"}`,
        history: trimTrailingUser(updatedHistory),
      },
      { status: 502 }
    );
  }
}
