import { getEnvKeys } from "./_assistant.js";

export async function GET() {
  const { anthropicKey, openrouterKey } = getEnvKeys();
  const hasEnvKey = Boolean(anthropicKey || openrouterKey);
  const backend = anthropicKey
    ? "Claude API"
    : openrouterKey
      ? "OpenRouter"
      : "Local Offline";

  return Response.json({
    ok: true,
    hasEnvKey,
    preferredProvider: "anthropic",
    backend,
    ollamaModel: null,
    windowsSpeech: false,
    runtime: "vercel",
  });
}
