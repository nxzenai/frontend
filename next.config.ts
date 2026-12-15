import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Industrial Suite (/industrial-suite) needs its trailing-slash URLs; src/proxy.ts restores
  // the default trailing-slash redirect for every other path.
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
