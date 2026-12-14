import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Evita restaurar tareas dañadas de la caché persistente de Turbopack.
    turbopackFileSystemCacheForDev: false,
  },
};

export default nextConfig;
