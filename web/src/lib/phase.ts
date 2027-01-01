import type { Phase } from "../../../src/contract/index.ts";

export const isOpen = (phase: Phase) => phase === "backlog" || phase === "todo";
export const isEnded = (phase: Phase) => phase === "done" || phase === "canceled";
