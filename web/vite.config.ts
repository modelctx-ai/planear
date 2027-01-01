import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { documents } from "./documents.ts";

const server = process.env.SIGNAL_URL ?? "http://127.0.0.1:4000";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [documents(), react()],
  build: { outDir: "../dist/web", emptyOutDir: true },
  server: {
    proxy: {
      "/graphql": server,
      "/session": server,
      "/account": server,
      "/files": server,
      "/oauth": server,
    },
  },
});
