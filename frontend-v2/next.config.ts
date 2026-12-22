import type { NextConfig } from "next";
import path from "path";

const extraDevOrigins = (process.env.ALLOWED_DEV_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname, ".."),
  },
  allowedDevOrigins: ['localhost', '127.0.0.1', ...extraDevOrigins],
};

export default nextConfig;

