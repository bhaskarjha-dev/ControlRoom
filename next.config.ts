import type { NextConfig } from "next";

const buildTarget = process.env.CONTROLROOM_BUILD_TARGET ?? "live";
const isReplay = buildTarget === "replay";

const nextConfig: NextConfig = {
  output: isReplay ? "export" : "standalone",
  images: {
    unoptimized: true,
  },
  env: {
    NEXT_PUBLIC_BUILD_TARGET: buildTarget,
    NEXT_PUBLIC_LAST_VERIFIED:
      process.env.CONTROLROOM_VERIFIED_AT ?? new Date().toISOString().slice(0, 10),
  },
};

export default nextConfig;
