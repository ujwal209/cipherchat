import { fileURLToPath } from "node:url";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv } from "vite";

const defaultRenderOrigin = "https://cipherchat-qkjh.onrender.com";

export default defineConfig(({ command, mode }) => {
  const onVercel = command === "build" && process.env.VERCEL === "1";
  let renderOrigin: string | undefined;
  if (onVercel) {
    const { RENDER_API_ORIGIN } = loadEnv(mode, process.cwd(), "RENDER_API_ORIGIN");
    const url = URL.parse(RENDER_API_ORIGIN?.trim() || defaultRenderOrigin);
    if (!url || url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
      throw new Error("RENDER_API_ORIGIN must be an HTTPS origin, such as https://cipherchat-qkjh.onrender.com.");
    }
    renderOrigin = url.origin;
  }

  return {
    server: { port: 3000, strictPort: true },
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    define: { __RENDER_API_ORIGIN__: JSON.stringify(renderOrigin ?? "") },
    plugins: [
      tanstackStart(),
      nitro({
        preset: renderOrigin ? "vercel" : "node-server",
        // Nitro emits this as an external rewrite, so media bypass the SSR function.
        routeRules: renderOrigin ? { "/api/**": { proxy: `${renderOrigin}/api/**` } } : undefined,
      }),
      react(),
    ],
  };
});
