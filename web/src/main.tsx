import "@fontsource-variable/inter/index.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/app.tsx";
import { queryClient } from "./lib/api.ts";
import { REGION } from "./lib/i18n.ts";
import { applyTheme } from "./lib/theme.ts";
import "./styles/index.css";

applyTheme();
document.documentElement.lang = REGION;
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
