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
  // Legacy genus slugs from the WordPress import: two misspellings
  // ("geminirapter", "sauoplites") were corrected in 2026-12 and nine
  // duplicate misspelled records were merged into their correct entries.
  // Keep old links working.
  async redirects() {
    return [
      { source: "/genus/geminirapter", destination: "/genus/geminiraptor", permanent: true },
      { source: "/genus/sauoplites", destination: "/genus/sauroplites", permanent: true },
      { source: "/genus/cities", destination: "/genus/citipes", permanent: true },
      { source: "/genus/boatianmansaurus", destination: "/genus/baotianmansaurus", permanent: true },
      { source: "/genus/cedarestes", destination: "/genus/cedrorestes", permanent: true },
      { source: "/genus/elalphrosaurus", destination: "/genus/elaphrosaurus", permanent: true },
      { source: "/genus/laellynasaurua", destination: "/genus/leaellynasaura", permanent: true },
      { source: "/genus/muyenlensaurus", destination: "/genus/muyelensaurus", permanent: true },
      { source: "/genus/ninningosaurus", destination: "/genus/nanningosaurus", permanent: true },
      { source: "/genus/psittocosaurus", destination: "/genus/psittacosaurus", permanent: true },
      { source: "/genus/shanzhouraptor", destination: "/genus/shenzhouraptor", permanent: true },
    ];
  },
};

export default nextConfig;
