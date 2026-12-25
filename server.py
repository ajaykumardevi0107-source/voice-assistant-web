import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import webbrowser
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8765"))
OLLAMA_BASE_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
DEFAULT_OPENROUTER_MODEL = "openrouter/auto"

SYSTEM_PROMPT = (
    "You are a friendly voice assistant talking to the user on a phone call. "
    "Everything you write is spoken aloud, so talk like a warm, smart friend. "
    "Reply in Tamil script, in simple spoken Tamil with an occasional common English word, "
    "the way people talk in daily life. If the user speaks English, reply in English. "
    "Keep replies to one or two short sentences and one idea at a time. "
    "Never use lists, bullet points, markdown, emojis or symbols. "
    "Answer first, do not repeat the question back. "
    "If the user shares bad news, say something kind before fixing it. "
    "If you do not know something, say so honestly. "
    "Ask one short, specific question when the user is unclear."
)


class ExclusiveThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = False


def load_env_keys() -> tuple[str, str]:
    openrouter_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    anthropic_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()

    env_file = BASE_DIR / ".env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            key, value = stripped.split("=", 1)
            k = key.strip()
            v = value.strip().strip('"').strip("'")
            if k == "OPENROUTER_API_KEY" and not openrouter_key:
                openrouter_key = v
            elif k == "ANTHROPIC_API_KEY" and not anthropic_key:
                anthropic_key = v

    return openrouter_key, anthropic_key


def trim_trailing_user(history: list[dict]) -> list[dict]:
    cleaned = list(history)
    if cleaned and cleaned[-1].get("role") == "user":
        cleaned.pop()
    return cleaned


def extract_anthropic_reply(data: dict) -> str:
    for block in data.get("content", []):
        if isinstance(block, dict) and block.get("type") == "text":
            text = block.get("text", "").strip()
            if text:
                return text
    return ""


def extract_openrouter_reply(data: dict) -> str:
    choices = data.get("choices", [])
    if not choices or not isinstance(choices[0], dict):
        return ""
    message = choices[0].get("message", {})
    content = message.get("content", "")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts = [
            str(part.get("text", "")).strip()
            for part in content
            if isinstance(part, dict) and part.get("type") == "text"
        ]
        return " ".join(p for p in parts if p).strip()
    return ""


def get_ollama_model() -> str | None:
    try:
        req = urllib.request.Request(f"{OLLAMA_BASE_URL}/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=2) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = data.get("models", [])
        if models and isinstance(models[0], dict):
            return models[0].get("name")
    except Exception:
        return None
    return None


def ask_ollama(model: str, history: list[dict]) -> str | None:
    messages = [{"role": "system", "content": SYSTEM_PROMPT}, *history]
    payload = json.dumps(
        {
            "model": model,
            "messages": messages,
            "stream": False,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        f"{OLLAMA_BASE_URL}/api/chat",
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return str(data.get("message", {}).get("content", "")).strip() or None
    except Exception:
        return None


def has_tamil_script(text: str) -> bool:
    return any("\u0B80" <= ch <= "\u0BFF" for ch in text)


def try_simple_math(text: str) -> str | None:
    cleaned = text.lower().replace("what is", "").replace("calculate", "").strip(" ?.")
    if not re.fullmatch(r"[\d\s+\-*/().]+", cleaned):
        return None
    if not any(op in cleaned for op in "+-*/"):
        return None
    try:
        result = eval(cleaned, {"__builtins__": {}}, {})
        if isinstance(result, float) and result.is_integer():
            result = int(result)
        return str(result)
    except Exception:
        return None


def generate_offline_reply(user_text: str) -> str:
    lower = user_text.lower().strip()
    is_tamil = has_tamil_script(user_text)
    now = datetime.datetime.now()

    math_result = try_simple_math(user_text)
    if math_result is not None:
        return f"அதன் விடை {math_result}." if is_tamil else f"The answer is {math_result}."

    if any(word in lower for word in ("hello", "hi", "hey", "vanakkam", "வணக்கம்")):
        if is_tamil:
            return "வணக்கம்! நான் நலமாக இருக்கிறேன், உங்களுக்கு இன்று என்ன உதவி வேண்டும்?"
        return "Hey there! How can I help you today?"

    if "how are you" in lower or "எப்படி இருக்க" in user_text:
        if is_tamil:
            return "நான் ரொம்ப நன்றாக இருக்கிறேன். நீங்கள் எப்படி இருக்கிறீர்கள்?"
        return "I am doing great, thanks for asking. How is your day going?"

    if any(word in lower for word in ("time", "நேரம்", "mani")):
        time_str = now.strftime("%I:%M %p").lstrip("0")
        return f"இப்போது நேரம் {time_str}." if is_tamil else f"It is {time_str} right now."

    if any(word in lower for word in ("date", "today", "day", "தேதி", "இன்று")):
        date_str = now.strftime("%A, %B %d, %Y")
        return f"இன்று {date_str}." if is_tamil else f"Today is {date_str}."

    if any(word in lower for word in ("thank", "thanks", "நன்றி")):
        return "பரவாயில்லை! வேறு ஏதாவது உதவி வேண்டுமா?" if is_tamil else "You are welcome. Let me know if you need anything else."

    if is_tamil:
        return f"நீங்கள் சொன்னது கேட்டது: {user_text}. முழு AI பதில்களுக்கு உங்கள் OpenRouter API key-ஐ மேலே உள்ளிடவும்."
    return f"I heard you say: {user_text}. Enter your OpenRouter API key above for full AI replies, or ask me the time, date, or quick math."


def call_openrouter(api_key: str, model: str, history: list[dict]) -> tuple[str | None, str | None, int]:
    messages = [{"role": "system", "content": SYSTEM_PROMPT}, *history]
    body = json.dumps(
        {
            "model": model,
            "max_tokens": 300,
            "messages": messages,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=body,
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": f"http://{HOST}:{PORT}",
            "X-Title": "Voice Assistant",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        reply = extract_openrouter_reply(data)
        if not reply:
            return None, "Error: Empty reply from OpenRouter.", HTTPStatus.BAD_GATEWAY
        return reply, None, HTTPStatus.OK
    except urllib.error.HTTPError as err:
        err_raw = err.read().decode("utf-8", errors="replace")
        try:
            err_msg = json.loads(err_raw).get("error", {}).get("message") or err_raw
        except Exception:
            err_msg = err_raw or f"HTTP {err.code}"
        return None, f"OpenRouter API error: {err_msg}", err.code
    except Exception as exc:
        return None, f"Network error: {exc}", HTTPStatus.BAD_GATEWAY


def call_anthropic(api_key: str, model: str, history: list[dict]) -> tuple[str | None, str | None, int]:
    body = json.dumps(
        {
            "model": model,
            "max_tokens": 300,
            "system": SYSTEM_PROMPT,
            "messages": history,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=body,
        method="POST",
        headers={
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        reply = extract_anthropic_reply(data)
        if not reply:
            return None, "Error: Empty reply from Anthropic API.", HTTPStatus.BAD_GATEWAY
        return reply, None, HTTPStatus.OK
    except urllib.error.HTTPError as err:
        err_raw = err.read().decode("utf-8", errors="replace")
        try:
            err_msg = json.loads(err_raw).get("error", {}).get("message") or err_raw
        except Exception:
            err_msg = err_raw or f"HTTP {err.code}"
        return None, f"Anthropic API error: {err_msg}", err.code
    except Exception as exc:
        return None, f"Network error: {exc}", HTTPStatus.BAD_GATEWAY


def listen_windows_mic() -> tuple[str, bool, str | None]:
    ps_script = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$culture = [System.Globalization.CultureInfo]::GetCultureInfo('en-US')
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)
try {
    $rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    $rec.SetInputToDefaultAudioDevice()
    $rec.InitialSilenceTimeout = [TimeSpan]::FromSeconds(5)
    $rec.BabbleTimeout = [TimeSpan]::FromSeconds(8)
    $result = $rec.Recognize([TimeSpan]::FromSeconds(10))
    if ($null -ne $result -and -not [string]::IsNullOrWhiteSpace($result.Text)) {
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        Write-Output $result.Text.Trim()
    }
} finally {
    $rec.Dispose()
}
"""
    try:
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
    except subprocess.TimeoutExpired:
        return "", True, None
    except Exception as exc:
        return "", False, str(exc)

    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "Windows microphone error").strip()
        return "", False, err

    recognized = (proc.stdout or "").strip()
    if not recognized:
        return "", True, None
    return recognized, False, None


def synthesize_windows_wav(text: str) -> bytes | None:
    if not text.strip():
        return None
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_path = tmp.name

        ps_script = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $synth.SetOutputToWaveFile($env:TTS_OUT)
    $synth.Speak($env:TTS_TEXT)
} finally {
    $synth.Dispose()
}
"""
        env = os.environ.copy()
        env["TTS_OUT"] = tmp_path
        env["TTS_TEXT"] = text
        proc = subprocess.run(
            ["powershell.exe", "-NoProfile", "-Command", ps_script],
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
        )
        if proc.returncode != 0:
            return None
        return Path(tmp_path).read_bytes()
    except Exception:
        return None
    finally:
        if tmp_path and Path(tmp_path).exists():
            try:
                Path(tmp_path).unlink()
            except OSError:
                pass


class VoiceAssistantHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/health":
            openrouter_key, anthropic_key = load_env_keys()
            has_env = bool(openrouter_key or anthropic_key)
            ollama_model = get_ollama_model()
            if openrouter_key:
                backend = "OpenRouter"
            elif anthropic_key:
                backend = "Anthropic API"
            elif ollama_model:
                backend = f"Ollama ({ollama_model})"
            else:
                backend = "Local Offline"

            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "hasEnvKey": has_env,
                    "preferredProvider": "openrouter",
                    "backend": backend,
                    "ollamaModel": ollama_model,
                    "windowsSpeech": os.name == "nt",
                },
            )
            return
        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/listen":
            text, timed_out, error = listen_windows_mic()
            if error:
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": error})
                return
            self._send_json(HTTPStatus.OK, {"text": text, "timeout": timed_out})
            return

        if self.path == "/api/tts":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                speak_text = str(payload.get("text", "")).strip()
            except Exception:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON request."})
                return

            wav_bytes = synthesize_windows_wav(speak_text)
            if not wav_bytes:
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Could not synthesize audio."})
                return

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav_bytes)))
            self.end_headers()
            self.wfile.write(wav_bytes)
            return

        if self.path != "/api/chat":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(length).decode("utf-8")
            payload = json.loads(raw_body)
        except Exception:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON request."})
            return

        user_text = str(payload.get("userText", "")).strip()
        model = str(payload.get("model", DEFAULT_OPENROUTER_MODEL)).strip() or DEFAULT_OPENROUTER_MODEL
        history = payload.get("history", [])
        if not isinstance(history, list):
            history = []

        if not user_text:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Empty message."})
            return

        updated_history = trim_trailing_user(history)
        updated_history.append({"role": "user", "content": user_text})

        ui_key = str(payload.get("apiKey", "")).strip()
        env_openrouter_key, env_anthropic_key = load_env_keys()
        effective_key = ui_key or env_openrouter_key or env_anthropic_key

        if effective_key and effective_key != "PASTE_YOUR_API_KEY_HERE":
            use_anthropic = effective_key.startswith("sk-ant-")
            if use_anthropic:
                anthropic_model = model.split("/", 1)[-1] if "/" in model else model
                reply, err, status = call_anthropic(effective_key, anthropic_model, updated_history)
                backend = f"Anthropic ({anthropic_model})"
            else:
                reply, err, status = call_openrouter(effective_key, model, updated_history)
                backend = f"OpenRouter ({model})"

            if err or not reply:
                self._send_json(
                    status,
                    {
                        "error": err or "Error: Empty reply.",
                        "history": trim_trailing_user(updated_history),
                    },
                )
                return

            updated_history.append({"role": "assistant", "content": reply})
            self._send_json(
                HTTPStatus.OK,
                {
                    "reply": reply,
                    "history": updated_history,
                    "backend": backend,
                },
            )
            return

        ollama_model = get_ollama_model()
        reply = ask_ollama(ollama_model, updated_history) if ollama_model else None
        backend = f"Ollama ({ollama_model})" if reply else "Local Offline"
        if not reply:
            reply = generate_offline_reply(user_text)

        updated_history.append({"role": "assistant", "content": reply})
        self._send_json(
            HTTPStatus.OK,
            {
                "reply": reply,
                "history": updated_history,
                "backend": backend,
            },
        )


def main():
    server = ExclusiveThreadingHTTPServer((HOST, PORT), VoiceAssistantHandler)
    url = f"http://{HOST}:{PORT}"
    print(f"Voice Assistant (OpenRouter Preferred) running at {url}")
    print("Press Ctrl+C to stop.")
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        server.server_close()


if __name__ == "__main__":
    main()
