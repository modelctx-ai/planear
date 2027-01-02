import "@fontsource-variable/inter/opsz.css";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/app.tsx";
import { isData, queryClient } from "./lib/api.ts";
import { REGION } from "./lib/i18n.ts";
import { KEPT_FOR, KEPT_VERSION, kept, SKIPPED } from "./lib/kept.ts";
import { applyTheme } from "./lib/theme.ts";
import "./styles/index.css";

applyTheme();
document.documentElement.lang = REGION;
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: kept,
        buster: KEPT_VERSION,
        maxAge: KEPT_FOR,
        dehydrateOptions: {
          shouldDehydrateQuery: (query) =>
            query.state.status === "success" &&
            isData(query) &&
            !SKIPPED.has(String(query.queryKey[0])),
        },
      }}
    >
      <App />
    </PersistQueryClientProvider>
  </StrictMode>,
);
