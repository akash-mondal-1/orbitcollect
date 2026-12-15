import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@orbitcollect/stellar-core"],
  serverExternalPackages: ["pg", "@orbitcollect/db"],
};

export default nextConfig;
