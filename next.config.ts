import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentUpgrade: "security",
    serverActions: {
      // Admin image uploads (lib/admin/images.ts) accept files up to the
      // action's own 5 MB cap; the 1 MB framework default rejected them
      // before the action ran (surfaced in prod as minified React error
      // #441, with no readable message). 6 MB covers the cap + multipart
      // overhead.
      bodySizeLimit: "6mb",
    },
  },
  sassOptions: {
    additionalData: `$chalk: #e7e6e3;`,
  },
  // Two genus slugs were misspelled in the WordPress import ("geminirapter",
  // "sauoplites") and corrected in 2026-12; keep old links working.
  async redirects() {
    return [
      { source: "/genus/geminirapter", destination: "/genus/geminiraptor", permanent: true },
      { source: "/genus/sauoplites", destination: "/genus/sauroplites", permanent: true },
    ];
  },
};

export default nextConfig;
