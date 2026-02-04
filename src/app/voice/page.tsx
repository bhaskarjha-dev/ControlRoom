"use client";

import { useCallback, useEffect, useState } from "react";
import { DeskHeader, type PrincipalSummary } from "@/components/DeskHeader";
import { VoicePanel } from "@/components/VoicePanel";

export default function VoicePage() {
  const isReplay = process.env.NEXT_PUBLIC_BUILD_TARGET === "replay";
  const [principal, setPrincipal] = useState<PrincipalSummary | null>(null);

  const loadSession = useCallback(async () => {
    if (isReplay) return;
    const res = await fetch("/api/auth/session", { cache: "no-store" });
    const data = (await res.json()) as { principal: PrincipalSummary | null };
    setPrincipal(data.principal);
  }, [isReplay]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const handleSwitchUser = async (userId: "user_a" | "user_b") => {
    await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    await loadSession();
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <DeskHeader principal={principal} onSwitchUser={isReplay ? undefined : handleSwitchUser} />

      <main id="main-content" className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
        <div>
          <h1 className="text-xl font-bold text-slate-950">
            Post-Desk Hindi &amp; English Voice Channel
          </h1>
          <p className="text-xs text-slate-700">
            Read-only cited Q&amp;A powered by local open STT/TTS models on NVIDIA RTX 3500 Ada 12
            GB.
          </p>
        </div>

        <VoicePanel />
      </main>
    </div>
  );
}
