import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { documents } from "./documents.ts";

const server = process.env.SIGNAL_URL ?? "http://127.0.0.1:4000";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [documents(), react()],
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // 依赖很少变，单独成一个文件，更新网页后浏览器不必重新下载。
          groups: [
            {
              name: "vendor",
              test: /node_modules/,
              tags: ["$initial"],
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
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
