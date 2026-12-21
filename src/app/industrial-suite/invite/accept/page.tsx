"use client";

// Industrial Suite invitation acceptance. Unlike every other /industrial-suite page this one never
// goes through the NxZenAI sign-in hop (/industrial-suite/connect): the invitation decides which
// account is onboarded, never the account this browser happens to be signed in as.
//
//   signed out, new email        -> create the NxZenAI account here (password), then accept
//   signed out, existing account -> sign in as that exact account here, then accept
//   signed in as the invited one -> accept directly
//   signed in as someone else    -> explain, offer "Sign out and continue with invitation"
//
// The token stays in this page's URL (refresh-safe; the sign-out returns here) and is only ever sent
// to the Industrial API in a POST body.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import AuthService from "@/services/auth.service";
import {
  INDUSTRIAL_BASE_PATH,
  acceptIndustrialInvitation,
  clearIndustrialSignedOut,
  previewIndustrialInvitation,
  type InvitationPreview,
} from "@/lib/industrialSuite";

type Mode = "loading" | "invalid" | "create" | "signin" | "accept" | "mismatch" | "working";

const ROLE_LABEL: Record<string, string> = {
  organization_admin: "Organization Admin",
  manager: "Manager",
  operator: "Operator",
  reviewer: "Reviewer",
  viewer: "Viewer",
};

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function inviteToken(): string {
  return new URLSearchParams(window.location.search).get("token") || "";
}

export default function IndustrialInvitationPage() {
  const [mode, setMode] = useState<Mode>("loading");
  const [invite, setInvite] = useState<InvitationPreview | null>(null);
  const [currentEmail, setCurrentEmail] = useState("");
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const token = inviteToken();
    if (!token) {
      setProblem("This invitation link is incomplete. Check that you copied the whole link.");
      setMode("invalid");
      return;
    }
    const preview = await previewIndustrialInvitation(token);
    if (!preview.ok) {
      setProblem(preview.detail);
      setMode("invalid");
      return;
    }
    setInvite(preview.invitation);
    if (AuthService.getToken()) {
      try {
        const me = await AuthService.me();
        setCurrentEmail(me.email);
        setMode(sameEmail(me.email, preview.invitation.email) ? "accept" : "mismatch");
        return;
      } catch {
        // Stale or unusable NxZenAI sign-in: continue as signed out.
      }
    }
    setMode(preview.invitation.nxzenai_account ? "signin" : "create");
  }, []);

  useEffect(() => {
    // Deferred: the page state is set once the invitation has been checked, never during the effect.
    void Promise.resolve().then(load);
  }, [load]);

  async function accept(body: { password?: string; full_name?: string }, bearer: string | null) {
    setError("");
    setMode("working");
    const result = await acceptIndustrialInvitation(inviteToken(), body, bearer);
    if (result.ok) {
      if (result.access_token) {
        localStorage.setItem("token", result.access_token);
        if (result.is_first_login) localStorage.setItem("first_login_token", result.access_token);
        else localStorage.removeItem("first_login_token");
      }
      clearIndustrialSignedOut();
      window.location.replace(result.redirect || `${INDUSTRIAL_BASE_PATH}/`);
      return;
    }
    if (result.code === "account_mismatch") return void load();
    if (result.code === "sign_in_required") {
      setMode("signin");
      setError(result.detail);
      return;
    }
    if (["invalid", "used", "expired"].includes(result.code)) {
      setProblem(result.detail);
      setMode("invalid");
      return;
    }
    setError(result.detail);
    setMode(bearer ? "accept" : body.password ? "create" : "signin");
  }

  async function createAccount(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") || "");
    if (password !== String(form.get("confirm") || "")) {
      setError("Passwords do not match");
      return;
    }
    await accept({ password, full_name: String(form.get("full_name") || "") }, null);
  }

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invite) return;
    setError("");
    setMode("working");
    try {
      // The normal NxZenAI sign-in (same checks and audit), as exactly the invited account.
      await AuthService.login({ email: invite.email, password: String(new FormData(event.currentTarget).get("password") || "") });
    } catch (e: unknown) {
      const detail = (e as { response?: { data?: { message?: string; detail?: string } } })?.response?.data;
      setError(detail?.message || detail?.detail || "Sign-in failed");
      setMode("signin");
      return;
    }
    await accept({}, AuthService.getToken());
  }

  function signOutAndContinue() {
    setMode("working");
    // Ends the NxZenAI and Industrial sessions, then returns to this same invitation URL.
    AuthService.logout(window.location.pathname + window.location.search);
  }

  const input = "mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none";
  const button = "mt-5 w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#020617] p-6 text-slate-200">
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/60 p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">NxZenAI Industrial Suite</p>
        {mode === "loading" && <p className="mt-4 text-sm text-slate-400" role="status">Checking your invitation…</p>}

        {mode === "invalid" && (
          <>
            <h1 className="mt-2 text-xl font-semibold text-white">Invitation unavailable</h1>
            <p className="mt-3 text-sm text-slate-400" role="alert">{problem}</p>
            <Link href="/login" className="mt-6 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500">
              Go to sign in
            </Link>
          </>
        )}

        {invite && mode !== "invalid" && mode !== "loading" && (
          <>
            <h1 className="mt-2 text-xl font-semibold text-white">You have been invited</h1>
            <dl className="mt-4 grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
              <dt className="text-slate-400">Email</dt>
              <dd className="break-all text-white">{invite.email}</dd>
              <dt className="text-slate-400">Organization</dt>
              <dd className="text-white">{invite.organization.name}</dd>
              <dt className="text-slate-400">Role</dt>
              <dd className="text-white">{ROLE_LABEL[invite.role] || invite.role}</dd>
              <dt className="text-slate-400">Products</dt>
              <dd className="text-white">{invite.products.map((p) => p.name).join(", ")}</dd>
              <dt className="text-slate-400">Expires</dt>
              <dd className="text-white">{new Date(invite.expires_at * 1000).toLocaleString()}</dd>
            </dl>
          </>
        )}

        {invite && mode === "mismatch" && (
          <div className="mt-6 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm" role="alert">
            <p className="text-amber-200">
              This invitation is for <strong className="break-all">{invite.email}</strong>, but you are currently signed in as another account
              {currentEmail ? <> (<span className="break-all">{currentEmail}</span>)</> : null}.
            </p>
            <button type="button" className={button} onClick={signOutAndContinue}>
              Sign out and continue with invitation
            </button>
            <Link href="/dashboard" className="mt-3 block text-center text-sm text-slate-400 hover:text-slate-200">
              Keep me signed in and go to my dashboard
            </Link>
          </div>
        )}

        {invite && mode === "accept" && (
          <div className="mt-6">
            <p className="text-sm text-slate-400">You are signed in as {invite.email}.</p>
            <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>
            <button type="button" className={button} onClick={() => accept({}, AuthService.getToken())}>
              Accept invitation
            </button>
          </div>
        )}

        {invite && mode === "create" && (
          <form className="mt-6" onSubmit={createAccount}>
            <p className="text-sm text-slate-400">Create your NxZenAI account to accept. You will sign in with this email and password.</p>
            <label className="mt-4 block text-sm">
              Full name
              <input name="full_name" className={input} autoComplete="name" maxLength={120} />
            </label>
            <label className="mt-3 block text-sm">
              Password
              <input name="password" type="password" className={input} autoComplete="new-password" minLength={14} maxLength={200} required />
            </label>
            <label className="mt-3 block text-sm">
              Confirm password
              <input name="confirm" type="password" className={input} autoComplete="new-password" minLength={14} maxLength={200} required />
            </label>
            <p className="mt-2 text-xs text-slate-500">At least 14 characters with uppercase, lowercase and a number.</p>
            <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>
            <button className={button}>Create account and accept</button>
          </form>
        )}

        {invite && mode === "signin" && (
          <form className="mt-6" onSubmit={signIn}>
            <p className="text-sm text-slate-400">An NxZenAI account already exists for this email. Sign in to accept the invitation.</p>
            <label className="mt-4 block text-sm">
              Email
              <input value={invite.email} readOnly className={`${input} text-slate-400`} autoComplete="username" />
            </label>
            <label className="mt-3 block text-sm">
              Password
              <input name="password" type="password" className={input} autoComplete="current-password" required />
            </label>
            <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>
            <button className={button}>Sign in and accept</button>
          </form>
        )}

        {mode === "working" && <p className="mt-6 text-sm text-slate-400" role="status">Please wait…</p>}
      </div>
    </main>
  );
}
