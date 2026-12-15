"use client";

// Silent hop from the NxZenAI sign-in into the Industrial Suite: no second login screen.
// Signed-in NxZenAI users are exchanged for the Industrial session and sent on; everyone else goes
// to the normal NxZenAI login.

import Link from "next/link";
import { useEffect, useState } from "react";

import AuthService from "@/services/auth.service";
import { clearIndustrialSignedOut, connectIndustrialSuite, safeIndustrialPath } from "@/lib/industrialSuite";

export default function IndustrialSuiteConnectPage() {
  const [problem, setProblem] = useState<{ title: string; detail: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const next = safeIndustrialPath(new URLSearchParams(window.location.search).get("next"));
    const token = AuthService.getToken();
    if (!token) {
      window.location.replace("/login");
      return;
    }
    // Entering from the NxZenAI dashboard is an explicit request for the NxZenAI sign-in hop.
    clearIndustrialSignedOut();
    connectIndustrialSuite(token).then(({ result, detail }) => {
      if (cancelled) return;
      if (result === "connected") window.location.replace(next);
      else if (result === "signed_out") window.location.replace("/login");
      else if (result === "forbidden")
        setProblem({ title: "No Industrial Suite access", detail: detail || "Your NxZenAI account is not enabled for Industrial Suite." });
      else setProblem({ title: "Industrial Suite is unavailable", detail: detail || "Please try again shortly." });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#020617] p-6 text-slate-200">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center" role="status">
        {problem ? (
          <>
            <h1 className="text-xl font-semibold text-white">{problem.title}</h1>
            <p className="mt-3 text-sm text-slate-400">{problem.detail}</p>
            <Link href="/dashboard" className="mt-6 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500">
              Back to dashboard
            </Link>
          </>
        ) : (
          <p className="text-sm text-slate-400">Opening Industrial Suite…</p>
        )}
      </div>
    </main>
  );
}
