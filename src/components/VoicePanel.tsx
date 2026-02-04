"use client";

import { AlertCircle, Mic, ShieldCheck, Square, Volume2 } from "lucide-react";
import { useRef, useState } from "react";
import type { Citation } from "@/translate/schema";
import { CitationHighlight } from "./CitationHighlight";

interface VoiceResult {
  session_id: string;
  language: "en" | "hi";
  transcript: string;
  answer_text: string;
  citations: Citation[];
  stt_ms: number;
  retrieval_ms: number;
  tts_ms: number;
  total_ms: number;
  budget_ms: number;
  within_budget: boolean;
  audio_base64: string;
  audio_mime: string;
  interrupted?: boolean;
}

export function VoicePanel() {
  const isReplay = process.env.NEXT_PUBLIC_BUILD_TARGET === "replay";
  const [language, setLanguage] = useState<"en" | "hi">("en");
  const [textQuery, setTextQuery] = useState(
    "What is the RBI periodic KYC updation interval for low-risk customers?",
  );
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VoiceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [interruptedBanner, setInterruptedBanner] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeSessionRef = useRef<string | null>(null);

  const runReadOnlyVoiceQuery = async (payload: { text?: string; audioBlob?: Blob }) => {
    setBusy(true);
    setError(null);
    setInterruptedBanner(null);
    const sid = `vx_${Date.now()}`;
    activeSessionRef.current = sid;

    try {
      if (isReplay) {
        const mockResp: VoiceResult = {
          session_id: sid,
          language,
          transcript:
            language === "hi"
              ? "कम जोखिम वाले ग्राहकों के लिए आरबीआई केवाईसी अपडेट अवधि क्या है?"
              : payload.text || textQuery,
          answer_text:
            language === "hi"
              ? "आरबीआई केवाईसी मास्टर डायरेक्शन खंड #38.a.ii (15 अक्टूबर 2026 तक प्रभावी) के अनुसार, कम जोखिम वाले ग्राहकों का आवधिक केवाईसी अद्यतन कम से कम हर दस वर्षों में एक बार किया जाना चाहिए [1]।"
              : "Under RBI KYC Master Direction clause #38.a.ii (as of 2026-10-15), low-risk customer periodic KYC updation must be carried out at least once every ten years [1].",
          citations: [
            {
              doc_id: "RBI-MD-KYC-2016-18",
              clause_id: "#38.a.ii",
              span: {
                start: 31,
                end: 122,
                text: "periodic updation for low-risk customers shall be carried out at least once every ten years",
              },
              asOf: "2026-10-15",
              quote:
                "Regulated Entities must ensure periodic updation for low-risk customers shall be carried out at least once every ten years with auditable consent logs.",
              link_url: "https://rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=11566",
            },
          ],
          stt_ms: 420,
          retrieval_ms: 140,
          tts_ms: 380,
          total_ms: 940,
          budget_ms: 2500,
          within_budget: true,
          audio_base64: "",
          audio_mime: "audio/wav",
        };
        setResult(mockResp);
        return;
      }

      let resp: Response;
      if (payload.audioBlob) {
        const form = new FormData();
        form.append("audio", payload.audioBlob, "query.webm");
        form.append("language", language);
        form.append("session_id", sid);
        resp = await fetch("/api/voice/v1/voice/query", {
          method: "POST",
          body: form,
        });
      } else {
        resp = await fetch("/api/voice/v1/voice/query-text", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: payload.text ?? textQuery,
            language,
            session_id: sid,
          }),
        });
      }

      const data = (await resp.json()) as VoiceResult & { detail?: string; error?: string };
      if (!resp.ok) {
        throw new Error(data.detail ?? data.error ?? `Voice error ${resp.status}`);
      }
      setResult(data);
      if (data.audio_base64 && audioRef.current) {
        audioRef.current.src = `data:${data.audio_mime};base64,${data.audio_base64}`;
        void audioRef.current.play().catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice query failed");
    } finally {
      setBusy(false);
    }
  };

  const toggleMic = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        for (const t of stream.getTracks()) t.stop();
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        void runReadOnlyVoiceQuery({ audioBlob: blob });
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setError(
        "Microphone access unavailable in this browser context; use text-to-voice simulation below.",
      );
    }
  };

  const handleInterrupt = async () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    const sid = activeSessionRef.current;
    if (sid && !isReplay) {
      await fetch(`/api/voice/v1/voice/interrupt/${encodeURIComponent(sid)}`, {
        method: "POST",
      }).catch(() => {});
    }
    setInterruptedBanner("Playback and active voice synthesis interrupted cleanly.");
    setBusy(false);
  };

  return (
    <section
      aria-label="Read-only Hindi and English Voice Channel"
      className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h2 className="text-base font-bold text-slate-950">
            Hindi &amp; English Voice Channel (Read-Only Cited Q&amp;A)
          </h2>
          <p className="text-xs text-slate-700">
            Local RTX 3500 Ada 12 GB STT/TTS · Latency budget: &le; 2,500 ms · Zero write
            permissions
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded border border-emerald-800 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-950">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Read-Only Guard Active
          </span>

          <fieldset className="inline-flex rounded-md border border-slate-400 p-0">
            <legend className="sr-only">Voice language</legend>
            <button
              type="button"
              onClick={() => {
                setLanguage("en");
                setTextQuery(
                  "What is the RBI periodic KYC updation interval for low-risk customers?",
                );
              }}
              className={`px-2.5 py-1 text-xs font-semibold ${
                language === "en" ? "bg-slate-900 text-white" : "bg-white text-slate-900"
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => {
                setLanguage("hi");
                setTextQuery("कम जोखिम वाले ग्राहकों के लिए आरबीआई केवाईसी अपडेट अवधि क्या है?");
              }}
              className={`px-2.5 py-1 text-xs font-semibold ${
                language === "hi" ? "bg-slate-900 text-white" : "bg-white text-slate-900"
              }`}
            >
              हिन्दी (Hindi)
            </button>
          </fieldset>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={toggleMic}
          disabled={isReplay || busy}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800 ${
            recording ? "bg-rose-800 hover:bg-rose-900" : "bg-sky-900 hover:bg-sky-950"
          } disabled:bg-slate-300 disabled:text-slate-600`}
        >
          <Mic className="h-4 w-4" aria-hidden="true" />
          {recording ? "Stop Recording" : "Speak Query"}
        </button>

        <input
          type="text"
          aria-label="Voice prompt text"
          value={textQuery}
          onChange={(e) => setTextQuery(e.target.value)}
          className="min-w-[260px] flex-1 rounded-md border border-slate-400 px-3 py-2 text-xs text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800"
        />

        <button
          type="button"
          onClick={() => runReadOnlyVoiceQuery({ text: textQuery })}
          disabled={busy || !textQuery.trim()}
          data-testid="voice-submit-btn"
          className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:bg-slate-300"
        >
          <Volume2 className="h-4 w-4" aria-hidden="true" />
          {busy ? "Synthesizing..." : "Ask by Voice"}
        </button>

        <button
          type="button"
          onClick={handleInterrupt}
          data-testid="voice-interrupt-btn"
          className="inline-flex items-center gap-1.5 rounded-md border border-rose-800 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-950 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-800"
        >
          <Square className="h-3.5 w-3.5" aria-hidden="true" />
          Barge-in Interrupt
        </button>
      </div>

      {interruptedBanner && (
        <div
          role="status"
          className="mt-3 rounded border border-amber-700 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
        >
          {interruptedBanner}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded border border-rose-800 bg-rose-50 px-3 py-2 text-xs text-rose-950"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              Transcript ({result.language}): {result.transcript}
            </span>
            <span
              className={`mono rounded px-2 py-0.5 font-semibold ${
                result.within_budget
                  ? "bg-emerald-100 text-emerald-950"
                  : "bg-rose-100 text-rose-950"
              }`}
            >
              total: {result.total_ms} ms / budget {result.budget_ms} ms (STT {result.stt_ms} ms ·
              TTS {result.tts_ms} ms)
            </span>
          </div>

          <p className="text-sm leading-relaxed text-slate-950">{result.answer_text}</p>

          <audio
            ref={audioRef}
            controls
            className="w-full"
            aria-label="Synthesized cited answer audio"
          >
            <track kind="captions" />
          </audio>

          {result.citations.length > 0 && (
            <div className="space-y-2">
              {result.citations.map((c, idx) => (
                <CitationHighlight
                  key={`${c.doc_id}-${c.clause_id}-${c.span.start}-${c.span.end}`}
                  citation={c}
                  index={idx}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
