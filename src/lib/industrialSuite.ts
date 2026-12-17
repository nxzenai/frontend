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

// --- Invitation onboarding (/industrial-suite/invite/accept) -----------------------------------
// The invitation token is only ever sent in a POST body, never in an API URL.

export type InvitationPreview = {
  email: string;
  organization: { id: string; name: string };
  role: string;
  products: { id: string; name: string }[];
  expires_at: number;
  nxzenai_account: boolean;
};

type Failure = { ok: false; code: string; detail: string };

async function invitationCall(path: string, body: object, bearer: string | null = null): Promise<{ ok: true; data: any } | Failure> { // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    const response = await fetch(`/api/industrial/auth/invitations/${path}`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) return { ok: true, data };
    return { ok: false, code: data.code || "unavailable", detail: data.detail || "The invitation could not be processed. Please try again." };
  } catch {
    return { ok: false, code: "unavailable", detail: "Industrial Suite is unavailable. Please try again shortly." };
  }
}

export async function previewIndustrialInvitation(token: string): Promise<{ ok: true; invitation: InvitationPreview } | Failure> {
  const result = await invitationCall("preview", { token });
  return result.ok ? { ok: true, invitation: result.data } : result;
}

export async function acceptIndustrialInvitation(
  token: string,
  details: { password?: string; full_name?: string },
  bearer: string | null,
): Promise<({ ok: true; redirect: string; access_token?: string; is_first_login?: boolean }) | Failure> {
  const result = await invitationCall("accept", { token, ...details }, bearer);
  return result.ok ? { ok: true, ...result.data } : result;
}
