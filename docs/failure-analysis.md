# ControlRoom Failure Analysis & Empirically Observed Defects

This log records real defects uncovered during development, property fuzzing, dual-build verification, and local GPU evaluation, along with the structural fixes applied.

---

## 1. Native TypeScript 7 (`typescript@7.0.2`) Breaks `openapi-typescript` AST Codegen

- **Symptom:** Running `openapi-typescript@7.13.0` crashed immediately with `TypeError: Cannot read properties of undefined (reading 'createKeywordTypeNode')`.
- **Root Cause:** TypeScript 7 is the native Go compiler distribution and omits the legacy JavaScript compiler AST `ts.factory` runtime object relied upon by `openapi-typescript`.
- **Fix:** Replaced AST-dependent codegen in `scripts/gen-contracts.mjs` with a direct deterministic YAML/JSON-Schema emitter producing `src/contracts/generated.ts` and SHA-256 checksum verification (`contracts/checksums.txt`).

## 2. Citation Character-Span Offset Drift (`span.start` / `span.end`)

- **Symptom:** Initial unit tests in `tests/unit/replay.test.ts` flagged 3-to-11 character offset mismatches between declared `span.start`/`span.end` indices and `quote.slice(start, end)`.
- **Root Cause:** Hand-estimated offsets in initial fixture strings shifted after copy edits to surrounding prose.
- **Fix:** Added strict substring equality assertions (`quote.slice(span.start, span.end) === span.text`) across all committed `recordings/v1/*.jsonl` fixtures and audited `tools/mock-backends/corpus.py` programmatically.

## 3. Windows CUDA 12 Runtime Discovery for `faster-whisper` (`ctranslate2`)

- **Symptom:** `WhisperModel("small", device="cuda", compute_type="float16")` raised `RuntimeError: Library cublas64_12.dll is not found or cannot be loaded` despite CUDA 13.2 drivers installed on the NVIDIA RTX 3500 Ada 12 GB GPU.
- **Root Cause:** Windows `ctranslate2` dynamic loading checks `PATH` for CUDA 12 `cublas64_12.dll` and `cudnn_ops64_9.dll` rather than `os.add_dll_directory` alone.
- **Fix:** Pinned `nvidia-cublas-cu12<=12.9.2.10` and `nvidia-cudnn-cu12<=9.9.0.52` in `pyproject.toml` (`[project.optional-dependencies] voice`) and prepended their `bin/` directories to both `os.environ["PATH"]` and `os.add_dll_directory` inside `voice/server.py`, reducing steady-state CUDA transcription latency to ~0.5 s.

## 4. `ffmpeg` In-Place WAV Resampling Collision in Voice Pipeline

- **Symptom:** Piper TTS synthesizes 22.05 kHz WAV audio; feeding that WAV to `voice/server.py` triggered `ffmpeg` exit status `4294967274` because the fallback output path (`in_path.with_suffix(".wav")`) matched the input `.wav` filename.
- **Fix:** Implemented direct in-memory numpy/linear resampling to 16 kHz inside `_decode_audio_to_16k_float32` (avoiding subprocess overhead for WAV inputs) and appended `_16k.wav` to non-WAV fallback paths.

## 5. Bilingual Hindi Acronym Recognition in `faster-whisper-small`

- **Observation:** In local GPU voice evaluation (`voice/eval_voice.py`), English task success reached 100% (`12/12`), while Hindi Devanagari prompts scored 75% (`9/12`) because `faster-whisper-small` occasionally transliterated regulatory acronyms (such as `LODR` or `DLG`) phonetically rather than matching exact ASCII acronyms.
- **Mitigation:** Added bilingual Hindi keyword mappings in `tools/mock-backends/corpus.py` and preserved the honest 75% (`9/12`, Wilson CI `[0.4677, 0.9111]`) measurement in `results/voice/` rather than tuning against test prompts.
