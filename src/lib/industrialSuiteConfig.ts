export const INDUSTRIAL_SUITE_PUBLIC_PATH = "/industrial-suite";

export function validateIndustrialSuiteUrl(value: string | undefined): string {
  if (!value) {
    throw new Error("NEXT_PUBLIC_INDUSTRIAL_SUITE_URL is not configured.");
  }

  if (value.startsWith("/") && !value.startsWith("//")) {
    return value.replace(/\/$/, "") || "/";
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("NEXT_PUBLIC_INDUSTRIAL_SUITE_URL must be a valid URL.");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("NEXT_PUBLIC_INDUSTRIAL_SUITE_URL must use HTTP or HTTPS.");
  }

  return value.replace(/\/$/, "");
}

export const industrialSuiteUrl = validateIndustrialSuiteUrl(
  process.env.NEXT_PUBLIC_INDUSTRIAL_SUITE_URL,
);

export function getIndustrialSuiteUpstream(): string {
  const value = process.env.INDUSTRIAL_SUITE_UPSTREAM;
  if (!value) {
    throw new Error("INDUSTRIAL_SUITE_UPSTREAM is not configured.");
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("INDUSTRIAL_SUITE_UPSTREAM must be a valid URL.");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("INDUSTRIAL_SUITE_UPSTREAM must use HTTP or HTTPS.");
  }

  return value.replace(/\/$/, "");
}
