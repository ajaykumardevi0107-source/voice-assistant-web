# Voice Assistant Web (OpenRouter + Tamil/English Voice)

A full-stack Voice Assistant web app supporting **OpenRouter API**, **Anthropic API**, **Ollama** (local), and an offline fallback mode, with Tamil (`ta-IN`) and English (`en-IN`) speech recognition and spoken responses.

## Features

- **OpenRouter Preferred API** (`https://openrouter.ai/api/v1/chat/completions`) with model selection (`openrouter/auto`, `anthropic/claude-sonnet-4.5`, `google/gemini-2.5-flash`, `openai/gpt-4o-mini`, or any custom model ID).
- **Zero-Secret Deployment**: Server reads `OPENROUTER_API_KEY` (or `ANTHROPIC_API_KEY`) from environment variables without exposing keys to the browser; users can also optionally supply their own key in Settings (`localStorage`).
- **Dual Runtime**:
  - **Vercel Serverless** (`api/health.js`, `api/chat.js`) for public cloud deployment.
  - **Local Python Server** (`server.py`) with Windows PC Microphone (`POST /api/listen`) and Windows SAPI TTS (`POST /api/tts`) fallback + local Ollama auto-detection.
- **Persistent Chat & Export**: Saves conversation history in `localStorage`, supports one-click **Copy**, **Speak**, **Stop Voice**, **Export (.txt)**, and **Clear**.

## Run Locally

```powershell
python server.py
```

Open `http://127.0.0.1:8765`. Optionally create `.env` from `.env.example` with `OPENROUTER_API_KEY=...`.

## Deploy to Vercel

1. Set `OPENROUTER_API_KEY` in Vercel Project Environment Variables (optional; falls back to Local Offline mode if unset).
2. Deploy with Vercel (`vercel --prod` or connected Git repository).
