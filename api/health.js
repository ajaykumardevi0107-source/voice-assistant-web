import { getEnvKeys } from "./_assistant.js";

export async function GET() {
  const { openrouterKey, anthropicKey } = getEnvKeys();
  const hasEnvKey = Boolean(openrouterKey || anthropicKey);
  const backend = openrouterKey
    ? "OpenRouter"
    : anthropicKey
      ? "Anthropic API"
      : "Local Offline";

  return Response.json({
    ok: true,
    hasEnvKey,
    preferredProvider: "openrouter",
    backend,
    ollamaModel: null,
    windowsSpeech: false,
    runtime: "vercel",
  });
}
