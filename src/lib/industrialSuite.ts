// NxZenAI Industrial Suite (served at /industrial-suite, API at /api/industrial).
//
// The Industrial API runs inside the main NxZenAI backend. The browser always calls it on this
// site's own origin and next.config.ts forwards it, so the host-scoped session cookies belong to
// this site and the server-rendered /industrial-suite pages receive them.

export const INDUSTRIAL_BASE_PATH = "/industrial-suite";

// Set by the Industrial "Sign out" button (industrial-suite/components/suite-shell.mjs). While it is
// present, Industrial pages without a session show the Industrial sign-in page instead of silently
// exchanging the NxZenAI session; entering from the NxZenAI dashboard (/industrial-suite/connect)
// or a new NxZenAI sign-in clears it.
export const INDUSTRIAL_SIGNED_OUT_COOKIE = "nxz_industrial_signed_out";

export function clearIndustrialSignedOut(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${INDUSTRIAL_SIGNED_OUT_COOKIE}=; Max-Age=0; path=/; SameSite=Lax`;
}

/** Only same-app Industrial Suite paths are accepted as post-connect destinations. */
export function safeIndustrialPath(value: string | null | undefined): string {
  const fallback = `${INDUSTRIAL_BASE_PATH}/`;
  if (!value || !value.startsWith(`${INDUSTRIAL_BASE_PATH}/`) || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  return value;
}

export type ConnectResult = "connected" | "signed_out" | "forbidden" | "unavailable";

/**
 * Whether the /industrial-suite pages recognise the new session. Without one they redirect back to
 * the connect page, so continuing would reload forever.
 */
async function pagesSeeSession(): Promise<boolean> {
  const response = await fetch(`${INDUSTRIAL_BASE_PATH}/`, {
    method: "HEAD",
    credentials: "include",
    cache: "no-store",
    redirect: "manual",
  });
  return response.type !== "opaqueredirect";
}

/** Exchange the NxZenAI sign-in for the Industrial session (no second login). */
export async function connectIndustrialSuite(token: string): Promise<{ result: ConnectResult; detail?: string }> {
  try {
    const response = await fetch("/api/industrial/auth/nxzenai-session", {
      method: "POST",
      credentials: "include",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      if (await pagesSeeSession()) return { result: "connected" };
      return {
        result: "unavailable",
        detail: "You are signed in, but your browser did not keep the Industrial Suite session. Check that cookies are allowed for this site, then try again.",
      };
    }
    if (response.status === 401) return { result: "signed_out", detail: body.detail };
    if (response.status === 403) return { result: "forbidden", detail: body.detail };
    return { result: "unavailable", detail: body.detail };
  } catch {
    return { result: "unavailable" };
  }
}

/** Revoke the Industrial session (called when the user signs out of NxZenAI). Never throws. */
export async function revokeIndustrialSession(): Promise<void> {
  if (typeof document === "undefined") return;
  const csrf = document.cookie.match(/(?:^|; )nxzenai_csrf=([^;]+)/);
  if (!csrf) return;
  try {
    await fetch("/api/industrial/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": decodeURIComponent(csrf[1]) },
    });
  } catch {
    // The backend also revokes Industrial sessions whose NxZenAI account is no longer valid.
  }
}
