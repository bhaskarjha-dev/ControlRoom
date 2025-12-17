"use client";

import { Activity, CheckSquare, FileBarChart2, Mic, ShieldCheck, Terminal } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

export interface PrincipalSummary {
  sub: string;
  name: string;
  email: string;
  tenantId: string;
  groups: string[];
  scope: string;
}

interface DeskHeaderProps {
  principal: PrincipalSummary | null;
  onSwitchUser?: (userId: "user_a" | "user_b") => void;
  switchingUser?: boolean;
}

const NAV_ITEMS = [
  { href: "/", label: "Console", icon: Terminal },
  { href: "/approvals", label: "Approvals", icon: CheckSquare },
  { href: "/traces", label: "C6 Traces", icon: Activity },
  { href: "/evals", label: "Evals", icon: FileBarChart2 },
  { href: "/voice", label: "Voice", icon: Mic },
] as const;

export function DeskHeader({ principal, onSwitchUser, switchingUser }: DeskHeaderProps) {
  const pathname = usePathname();
  const isReplay = process.env.NEXT_PUBLIC_BUILD_TARGET === "replay";
  const lastVerified = process.env.NEXT_PUBLIC_LAST_VERIFIED ?? "2026-11-28";

  return (
    <header className="border-b border-slate-300 bg-white text-slate-900">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="flex items-center gap-2 rounded-md px-1 py-0.5 text-base font-bold tracking-tight text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800"
          >
            <ShieldCheck className="h-5 w-5 text-sky-900" aria-hidden="true" />
            <span>ControlRoom</span>
          </Link>
          <span
            className={`mono rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              isReplay
                ? "border-amber-700 bg-amber-50 text-amber-950"
                : "border-emerald-800 bg-emerald-50 text-emerald-950"
            }`}
          >
            {isReplay ? `STATIC REPLAY · verified ${lastVerified}` : "LIVE SERVER · C3/C4/C6"}
          </span>
        </div>

        <nav aria-label="Primary" className="flex flex-wrap items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800 ${
                  active ? "bg-slate-900 text-white" : "text-slate-800 hover:bg-slate-100"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          {isReplay ? (
            <span className="mono rounded border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs text-slate-800">
              zero-egress · bhaskarjha.dev
            </span>
          ) : (
            <div className="flex items-center gap-2">
              {principal ? (
                <div
                  data-testid="principal-badge"
                  className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs text-slate-900"
                >
                  <span className="font-semibold">{principal.sub}</span>
                  <span className="mx-1 text-slate-500">·</span>
                  <span className="mono">{principal.tenantId}</span>
                  <span className="mx-1 text-slate-500">·</span>
                  <span>
                    {principal.scope.includes("dutybound:approve") ? "approver" : "read-only"}
                  </span>
                </div>
              ) : (
                <span className="text-xs font-medium text-rose-800">Not signed in</span>
              )}
              {onSwitchUser && (
                <fieldset className="flex items-center gap-1 border-0 p-0">
                  <legend className="sr-only">Switch reviewer identity</legend>
                  <button
                    type="button"
                    disabled={switchingUser}
                    onClick={() => onSwitchUser("user_a")}
                    data-testid="signin-user-a"
                    className={`rounded border px-2.5 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800 ${
                      principal?.sub === "user_a"
                        ? "border-sky-900 bg-sky-900 text-white"
                        : "border-slate-400 bg-white text-slate-900 hover:bg-slate-100"
                    }`}
                  >
                    User A (Bank)
                  </button>
                  <button
                    type="button"
                    disabled={switchingUser}
                    onClick={() => onSwitchUser("user_b")}
                    data-testid="signin-user-b"
                    className={`rounded border px-2.5 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800 ${
                      principal?.sub === "user_b"
                        ? "border-sky-900 bg-sky-900 text-white"
                        : "border-slate-400 bg-white text-slate-900 hover:bg-slate-100"
                    }`}
                  >
                    User B (Broker)
                  </button>
                </fieldset>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
