import { backendBaseFromApiUrl } from "@/lib/industrialSuiteRewrite";
import { validateStudioApiUrl } from "@/lib/studioApiConfig";

// Browser-facing path of the Industrial Suite. It is always a path on this
// origin, never another host or port.
export const INDUSTRIAL_SUITE_PUBLIC_PATH = "/industrial-suite";

/**
 * Base URL of the NxZenAI backend, which hosts the Industrial Suite at
 * /industrial-suite. Derived from NEXT_PUBLIC_STUDIO_API_URL (e.g.
 * http://127.0.0.1:8001/api/v1 -> http://127.0.0.1:8001), so the suite uses the
 * same backend service as the rest of AI Studio.
 */
export function getIndustrialSuiteBackendBase(): string {
  return backendBaseFromApiUrl(
    validateStudioApiUrl(process.env.NEXT_PUBLIC_STUDIO_API_URL, process.env.NODE_ENV === "production"),
  );
}
