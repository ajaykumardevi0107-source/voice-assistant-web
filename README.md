# Voice Assistant Web (Claude API + Tamil/English Voice)

A full-stack Voice Assistant web app built to match the **Android Voice Assistant with Claude** specification, supporting **Anthropic Claude API** (`claude-sonnet-5-6` default), **OpenRouter API** (when an `sk-or-...` key is used), local **Ollama**, and an offline fallback mode, with Tamil (`ta-IN`) and English (`en-IN`) speech recognition and spoken responses.

## Run Locally

```powershell
python server.py
```

Open `http://127.0.0.1:8765`. Optionally create `.env` from `.env.example` with `ANTHROPIC_API_KEY=...`.

## Deploy to Vercel

1. Set `ANTHROPIC_API_KEY` in Vercel Project Environment Variables (optional; falls back to Local Offline mode if unset).
2. Deploy with Vercel (`vercel --prod` or connected Git repository).
