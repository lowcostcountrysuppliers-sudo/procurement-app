import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // CSV imports (5 MB) and PO attachments (10 MB each; nginx allows 20 MB).
  experimental: { serverActions: { bodySizeLimit: "20mb" } },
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
