// NxZenAI Industrial Suite (served at /industrial-suite, API at <backend>/api/industrial).
//
// The Industrial API runs inside the main NxZenAI backend. Its session cookie is host-scoped, so
// locally the browser must call the backend on the same loopback host name the page was opened
// with (localhost vs 127.0.0.1). NEXT_PUBLIC_INDUSTRIAL_API_URL overrides the origin if needed.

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

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function industrialApiOrigin(): string {
  const configured =
    process.env.NEXT_PUBLIC_INDUSTRIAL_API_URL || process.env.NEXT_PUBLIC_STUDIO_API_URL || "";
  if (!configured) return "";
  const api = new URL(configured);
  if (typeof window !== "undefined") {
    const pageHost = window.location.hostname;
    if (LOOPBACK.has(api.hostname) && LOOPBACK.has(pageHost) && api.hostname !== pageHost) {
      api.hostname = pageHost;
    }
  }
  return api.origin;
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

/** Exchange the NxZenAI sign-in for the Industrial session (no second login). */
export async function connectIndustrialSuite(token: string): Promise<{ result: ConnectResult; detail?: string }> {
  try {
    const response = await fetch(`${industrialApiOrigin()}/api/industrial/auth/nxzenai-session`, {
      method: "POST",
      credentials: "include",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok) return { result: "connected" };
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
    await fetch(`${industrialApiOrigin()}/api/industrial/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: { "X-CSRF-Token": decodeURIComponent(csrf[1]) },
    });
  } catch {
    // The backend also revokes Industrial sessions whose NxZenAI account is no longer valid.
  }
}
