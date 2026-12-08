import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Industrial Suite proxy (/industrial-suite/...) must preserve trailing
  // slashes: upstream tool routes are /<product>/ and redirect /<product> back
  // to /<product>/, which loops against Next's default slash stripping.
  // src/proxy.ts re-applies the default stripping to every other path.
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
