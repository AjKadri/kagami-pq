import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// Everything the page talks to is same-origin: the dev and preview servers
// forward these paths, and production does the same behind its web server.
const ROUTES = {
  "/lcd": ["QORE_REST_PROXY_TARGET", "https://api-testnet.qore.host"],
  "/rpc": ["QORE_RPC_PROXY_TARGET", "https://rpc-testnet.qore.host"],
  "/log": ["LOG_PROXY_TARGET", "http://127.0.0.1:8787"],
  "/monitor": ["MONITOR_PROXY_TARGET", "http://127.0.0.1:8788"],
  "/relay": ["RELAY_PROXY_TARGET", "http://127.0.0.1:8789"],
  "/anchor.json": ["ANCHOR_PROXY_TARGET", "http://127.0.0.1:8080/anchor.json"],
} as const;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const proxy = Object.fromEntries(
    Object.entries(ROUTES).map(([prefix, [name, fallback]]) => [
      prefix,
      { target: env[name] || fallback, changeOrigin: true, rewrite: (p: string) => p.slice(prefix.length) },
    ]),
  );
  return {
    plugins: [react()],
    server: { port: 5173, proxy },
    preview: { port: 4173, proxy },
  };
});
