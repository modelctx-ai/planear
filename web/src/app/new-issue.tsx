import { useEffect } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Priority } from "../../../src/contract/index.ts";
import { createIssue } from "../issue/create.tsx";
import { read } from "../lib/api.ts";
import { PRIORITIES } from "../lib/names.ts";

/** 用网址预填的新建任务，如 /new?title=修复登录&project=WEB&labels=缺陷，可作书签或给别处调用。 */
export function NewIssue() {
  useEffect(() => {
    void open(new URLSearchParams(location.search));
  }, []);
  return null;
}

async function open(params: URLSearchParams) {
  navigate("/issues", { replace: true });
  const get = (name: string) => params.get(name) ?? "";
  const names = get("labels").split(",").filter(Boolean);
  const labels = names.length
    ? (await read("label.list", {})).filter((label) => names.includes(label.name))
    : [];
  const priority = get("priority");
  const assignee = get("assignee");
  await createIssue({
    project: get("project") || undefined,
    content: {
      title: get("title"),
      description: get("description"),
      acceptance: get("acceptance"),
      ...(priority in PRIORITIES && { priority: priority as Priority }),
      labels,
    },
    ...(assignee && { assignee: assignee === "me" ? assignee : `@${assignee.replace("@", "")}` }),
  });
}
