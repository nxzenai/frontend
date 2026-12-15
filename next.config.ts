import type { NextConfig } from "next";

// The browser calls the Industrial API on this site's own origin and Next.js forwards it to the
// NxZenAI backend. The Industrial session and CSRF cookies are host-scoped and are read by the
// /industrial-suite pages, so they must belong to this site, not to the backend's domain.
// Rewrites are fixed at build time: the variable must be set when `next build` runs.
function industrialBackendOrigin(): string {
  const configured =
    process.env.INDUSTRIAL_BACKEND_INTERNAL_URL || process.env.NEXT_PUBLIC_STUDIO_API_URL || "";
  return configured ? new URL(configured).origin.replace("://localhost", "://127.0.0.1") : "";
}

const nextConfig: NextConfig = {
  // The Industrial Suite (/industrial-suite) needs its trailing-slash URLs; src/proxy.ts restores
  // the default trailing-slash redirect for every other path.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    const backend = industrialBackendOrigin();
    if (!backend) {
      console.warn("NEXT_PUBLIC_STUDIO_API_URL is not set: /api/industrial will not reach the backend");
      return [];
    }
    return [{ source: "/api/industrial/:path*", destination: `${backend}/api/industrial/:path*` }];
  },
};

export default nextConfig;
