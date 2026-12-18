import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Supplier CSV imports can be up to 5 MB.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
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
