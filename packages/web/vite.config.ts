import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { docs } from "./docs-plugin";

export default defineConfig({
  plugins: [docs(), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": "/src",
    },
    // The pages in docs/ lie outside this package and have no React of their own.
    dedupe: ["react", "react-dom"],
  },
  server: {
    port: 5173,
    // `pnpm run local` reaches the hosted Mainnet gateway through here, because that gateway only answers our own websites.
    proxy: {
      "/gateway/mainnet": {
        target: "https://api.inferenx.incepture.dev",
        changeOrigin: true,
        rewrite: (path) => path.replace("/gateway/mainnet", ""),
      },
    },
  },
});
