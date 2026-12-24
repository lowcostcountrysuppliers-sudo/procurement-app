import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // CSV imports (5 MB) and PO attachments (10 MB each), purchase files for Spend analysis (50 MB). nginx must allow the same size.
  experimental: { serverActions: { bodySizeLimit: "55mb" } },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
