import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@lekt/shared"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
    ],
  },
};

export default nextConfig;
