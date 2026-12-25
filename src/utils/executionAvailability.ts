export const EXECUTION_UNAVAILABLE_MESSAGE =
  "Python execution is temporarily unavailable while it moves to a secure sandbox. Your notebooks and files are saved and can still be edited.";

export const GATEWAY_TIMEOUT_MESSAGE =
  "The Python Lab service did not respond in time. Your notebook is still saved; please try again in a few minutes.";

export interface ExecutionAvailability {
  available: boolean;
  message: string | null;
}

interface RuntimeAvailabilityFields {
  execution_available?: boolean;
  unavailable_message?: string | null;
}

/** Availability as reported by the runtime-info endpoint. Older backends omit the field: treat as available. */
export function availabilityFromRuntimeInfo(info: RuntimeAvailabilityFields | null | undefined): ExecutionAvailability {
  if (info && info.execution_available === false) {
    return { available: false, message: info.unavailable_message || EXECUTION_UNAVAILABLE_MESSAGE };
  }
  return { available: true, message: null };
}

function errorCodeOf(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.error_code === "string") return record.error_code;
  const detail = record.detail;
  if (detail && typeof detail === "object" && typeof (detail as Record<string, unknown>).error_code === "string") {
    return (detail as Record<string, unknown>).error_code as string;
  }
  return null;
}

/** True when a failed request means the server has disabled code execution. */
export function isExecutionDisabledError(status: number | undefined, data: unknown): boolean {
  return status === 503 && errorCodeOf(data) === "HOST_EXECUTION_DISABLED";
}

/** User-facing message for a failed run or runtime request; never exposes raw server text. */
export function executionErrorMessage(status: number | undefined, data: unknown, fallback: string): string {
  if (isExecutionDisabledError(status, data)) return EXECUTION_UNAVAILABLE_MESSAGE;
  if (status === 502 || status === 503 || status === 504) return GATEWAY_TIMEOUT_MESSAGE;
  if (status === 401) return "Your session has expired. Please sign in again.";
  return fallback;
}
