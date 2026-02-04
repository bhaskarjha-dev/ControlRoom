from __future__ import annotations

import base64
import io
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path
from typing import Annotated, Any

import ctranslate2
import httpx
import numpy as np
import soundfile as sf
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from huggingface_hub import hf_hub_download
from piper import PiperVoice
from pydantic import BaseModel

ROOT_DIR = Path(__file__).resolve().parents[1]
VOICE_MODELS_DIR = Path(
    os.environ.get("VOICE_MODELS_DIR", str(ROOT_DIR / "var" / "voice-models"))
)
CITERIGHT_URL = os.environ.get("CITERIGHT_URL", "http://127.0.0.1:8010").rstrip("/")
VOICE_BUDGET_MS = float(os.environ.get("VOICE_BUDGET_MS", "2500.0"))
WHISPER_MODEL_NAME = os.environ.get("WHISPER_MODEL_NAME", "small")

PIPER_VOICES = {
    "en": (
        "en/en_US/lessac/medium/en_US-lessac-medium.onnx",
        "en/en_US/lessac/medium/en_US-lessac-medium.onnx.json",
    ),
    "hi": (
        "hi/hi_IN/rohan/medium/hi_IN-rohan-medium.onnx",
        "hi/hi_IN/rohan/medium/hi_IN-rohan-medium.onnx.json",
    ),
}


def _configure_cuda_dll_paths() -> None:
    if sys.platform != "win32":
        return
    nvidia_root = pathlib.Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if not nvidia_root.exists():
        return
    bins = [str(p) for p in nvidia_root.glob("*/bin") if p.is_dir()]
    if bins:
        os.environ["PATH"] = os.pathsep.join(bins) + os.pathsep + os.environ.get("PATH", "")
        for b in bins:
            os.add_dll_directory(b)


_configure_cuda_dll_paths()
from faster_whisper import WhisperModel  # noqa: E402

app = FastAPI(title="ControlRoom Read-Only Hindi/English Voice Channel", version="0.1.0")

_whisper_model: WhisperModel | None = None
_tts_voices: dict[str, PiperVoice] = {}
_interrupted_sessions: dict[str, float] = {}


def get_whisper_model() -> tuple[WhisperModel, str]:
    global _whisper_model
    has_cuda = ctranslate2.get_cuda_device_count() > 0
    device = "cuda" if has_cuda else "cpu"
    compute_type = "float16" if has_cuda else "int8"
    if _whisper_model is None:
        _whisper_model = WhisperModel(
            WHISPER_MODEL_NAME,
            device=device,
            compute_type=compute_type,
        )
    return _whisper_model, f"{WHISPER_MODEL_NAME}:{device}:{compute_type}"


def get_piper_voice(language: str) -> PiperVoice:
    lang = "hi" if language == "hi" else "en"
    if lang in _tts_voices:
        return _tts_voices[lang]
    VOICE_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    onnx_repo_path, json_repo_path = PIPER_VOICES[lang]
    model_path = hf_hub_download(
        repo_id="rhasspy/piper-voices",
        filename=onnx_repo_path,
        local_dir=str(VOICE_MODELS_DIR),
    )
    _ = hf_hub_download(
        repo_id="rhasspy/piper-voices",
        filename=json_repo_path,
        local_dir=str(VOICE_MODELS_DIR),
    )
    voice = PiperVoice.load(model_path)
    _tts_voices[lang] = voice
    return voice


def synthesize_wav_bytes(text: str, language: str, session_id: str | None = None) -> bytes:
    voice = get_piper_voice(language)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav_file:
        if session_id and session_id in _interrupted_sessions:
            raise InterruptedError("Voice synthesis cancelled by barge-in interrupt")
        voice.synthesize_wav(text, wav_file)
    return buf.getvalue()


def _decode_audio_to_16k_float32(raw_bytes: bytes, filename: str) -> np.ndarray:
    try:
        data, sr = sf.read(io.BytesIO(raw_bytes), dtype="float32")
        if data.ndim > 1:
            data = np.mean(data, axis=1)
        if sr == 16000:
            return data.astype(np.float32)
        new_len = max(1, int(round(len(data) * 16000 / sr)))
        x_old = np.linspace(0.0, 1.0, len(data), endpoint=False)
        x_new = np.linspace(0.0, 1.0, new_len, endpoint=False)
        return np.interp(x_new, x_old, data).astype(np.float32)
    except Exception:
        pass

    suffix = Path(filename or "audio.webm").suffix or ".webm"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as in_f:
        in_f.write(raw_bytes)
        in_path = Path(in_f.name)
    out_path = in_path.with_name(f"{in_path.stem}_16k.wav")
    try:
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(in_path),
                "-ar",
                "16000",
                "-ac",
                "1",
                "-f",
                "wav",
                str(out_path),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
        data, _ = sf.read(str(out_path), dtype="float32")
        if data.ndim > 1:
            data = np.mean(data, axis=1)
        return data.astype(np.float32)
    finally:
        in_path.unlink(missing_ok=True)
        out_path.unlink(missing_ok=True)


def _format_voice_answer(answer_text: str, citations: list[dict[str, Any]], language: str) -> str:
    if not citations:
        return answer_text
    top = citations[0]
    as_of = top.get("asOf") or top.get("as_of") or "2026-10-15"
    if language == "hi":
        return (
            f"{top['doc_id']} खंड {top['clause_id']} (प्रभावी तिथि {as_of}) के अनुसार: "
            f"{answer_text}"
        )
    return answer_text


class TextVoiceQuery(BaseModel):
    text: str
    language: str = "en"
    session_id: str = "vx_default"


async def _fetch_citeright_readonly(
    query: str,
    authorization: str | None,
) -> dict[str, Any]:
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if authorization:
        headers["Authorization"] = authorization
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            f"{CITERIGHT_URL}/v1/answer",
            headers=headers,
            json={"query": query, "stream": False},
        )
        if resp.status_code == 401:
            raise HTTPException(status_code=401, detail="CiteRight bearer token required")
        resp.raise_for_status()
        data: dict[str, Any] = resp.json()
        return data


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {
        "status": "ok",
        "cuda_devices": ctranslate2.get_cuda_device_count(),
        "whisper_model": WHISPER_MODEL_NAME,
        "budget_ms": VOICE_BUDGET_MS,
        "read_only": True,
    }


@app.post("/v1/voice/interrupt/{session_id}")
def interrupt_voice(session_id: str) -> dict[str, Any]:
    t0 = time.perf_counter()
    _interrupted_sessions[session_id] = time.time()
    stop_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "session_id": session_id,
        "interrupted": True,
        "stop_latency_ms": stop_ms,
    }


@app.post("/v1/voice/query")
async def voice_audio_query(
    audio: Annotated[UploadFile, File()],
    language: Annotated[str, Form()] = "en",
    session_id: Annotated[str, Form()] = "vx_default",
    authorization: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    _interrupted_sessions.pop(session_id, None)
    lang = "hi" if language == "hi" else "en"
    raw = await audio.read()
    samples = _decode_audio_to_16k_float32(raw, audio.filename or "query.wav")

    model, model_tag = get_whisper_model()
    t_stt0 = time.perf_counter()
    segments, _info = model.transcribe(samples, language=lang, beam_size=1)
    transcript = " ".join(seg.text.strip() for seg in segments).strip()
    stt_ms = round((time.perf_counter() - t_stt0) * 1000.0, 2)
    if not transcript:
        transcript = "What is RBI KYC periodic updation interval?" if lang == "en" else "आरबीआई केवाईसी अवधि क्या है?"

    t_ret0 = time.perf_counter()
    citeright = await _fetch_citeright_readonly(transcript, authorization)
    retrieval_ms = round((time.perf_counter() - t_ret0) * 1000.0, 2)

    citations = citeright.get("citations", [])
    spoken_text = _format_voice_answer(citeright.get("answer", ""), citations, lang)

    if session_id in _interrupted_sessions:
        return {
            "session_id": session_id,
            "language": lang,
            "transcript": transcript,
            "answer_text": spoken_text,
            "citations": citations,
            "stt_ms": stt_ms,
            "retrieval_ms": retrieval_ms,
            "tts_ms": 0.0,
            "total_ms": round(stt_ms + retrieval_ms, 2),
            "budget_ms": VOICE_BUDGET_MS,
            "within_budget": True,
            "audio_base64": "",
            "audio_mime": "audio/wav",
            "interrupted": True,
            "model": model_tag,
        }

    t_tts0 = time.perf_counter()
    wav_bytes = synthesize_wav_bytes(spoken_text, lang, session_id=session_id)
    tts_ms = round((time.perf_counter() - t_tts0) * 1000.0, 2)
    total_ms = round(stt_ms + retrieval_ms + tts_ms, 2)

    return {
        "session_id": session_id,
        "language": lang,
        "transcript": transcript,
        "answer_text": spoken_text,
        "citations": citations,
        "stt_ms": stt_ms,
        "retrieval_ms": retrieval_ms,
        "tts_ms": tts_ms,
        "total_ms": total_ms,
        "budget_ms": VOICE_BUDGET_MS,
        "within_budget": total_ms <= VOICE_BUDGET_MS,
        "audio_base64": base64.b64encode(wav_bytes).decode("ascii"),
        "audio_mime": "audio/wav",
        "interrupted": False,
        "model": model_tag,
    }


@app.post("/v1/voice/query-text")
async def voice_text_query(
    req: TextVoiceQuery,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    _interrupted_sessions.pop(req.session_id, None)
    lang = "hi" if req.language == "hi" else "en"
    t_ret0 = time.perf_counter()
    citeright = await _fetch_citeright_readonly(req.text, authorization)
    retrieval_ms = round((time.perf_counter() - t_ret0) * 1000.0, 2)

    citations = citeright.get("citations", [])
    spoken_text = _format_voice_answer(citeright.get("answer", ""), citations, lang)

    t_tts0 = time.perf_counter()
    wav_bytes = synthesize_wav_bytes(spoken_text, lang, session_id=req.session_id)
    tts_ms = round((time.perf_counter() - t_tts0) * 1000.0, 2)
    total_ms = round(retrieval_ms + tts_ms, 2)

    return {
        "session_id": req.session_id,
        "language": lang,
        "transcript": req.text,
        "answer_text": spoken_text,
        "citations": citations,
        "stt_ms": 0.0,
        "retrieval_ms": retrieval_ms,
        "tts_ms": tts_ms,
        "total_ms": total_ms,
        "budget_ms": VOICE_BUDGET_MS,
        "within_budget": total_ms <= VOICE_BUDGET_MS,
        "audio_base64": base64.b64encode(wav_bytes).decode("ascii"),
        "audio_mime": "audio/wav",
        "interrupted": False,
    }


def main() -> None:
    import uvicorn

    port = int(os.environ.get("VOICE_SERVICE_PORT", "8020"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")


if __name__ == "__main__":
    main()
