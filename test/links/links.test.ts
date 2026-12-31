import assert from "node:assert/strict";
import { test } from "node:test";
import { type LinkTarget, readLink, repositoryUrl } from "../../src/contract/link-target.ts";
import { withLinks } from "../../src/links/index.ts";
import type { TitleOptions } from "../../src/links/titles.ts";
import { World } from "../core/world.ts";

const NOTION_ID = "0123456789abcdef0123456789abcdef";

/** 网址 → 平台、类型、编号、名称。 */
const CASES: [url: string, expected: string | null][] = [
  ["https://github.com/acme/shop", "github repository - acme/shop"],
  ["https://github.com/acme/shop/issues/23", "github issue #23 -"],
  ["https://github.com/acme/shop/issues/23?x=1#issuecomment-9", "github issue #23 -"],
  ["https://www.github.com/acme/shop/pull/41/files", "github pull #41 -"],
  ["https://github.com/acme/shop/discussions/5", "github discussion #5 -"],
  ["https://github.com/orgs/acme/projects/7/views/1", "github project #7 -"],
  ["https://github.com/acme/shop/commit/0a1b2c3d4e5f", "github commit 0a1b2c3 -"],
  ["https://github.com/acme/shop/blob/main/src/a.ts#L3-L9", "github file - src/a.ts:3-9"],
  ["https://github.com/acme/shop/tree/main/docs", "github folder - docs"],
  ["https://github.com/acme/shop/tree/main", "github branch - main"],
  ["https://github.com/acme/shop/releases/tag/v1.2.0", "github release - v1.2.0"],
  ["https://github.com/acme/shop/actions/runs/99", "github run - -"],
  ["https://github.com/acme/shop/issues", "github page - acme/shop/issues"],
  ["https://github.com/features/actions", "github page - features/actions"],
  ["https://gitlab.com/acme/api/core", "gitlab repository - acme/api/core"],
  ["https://gitlab.com/acme/api/core/-/issues/3", "gitlab issue #3 -"],
  ["https://gitlab.com/acme/core/issues/3", "gitlab issue #3 -"],
  ["https://gitlab.com/groups/acme/-/epics/4", "gitlab epic &4 -"],
  ["https://git.corp.cn/acme/core/-/merge_requests/12/diffs", "gitlab merge !12 -"],
  ["https://git.corp.cn/acme/core/-/blob/main/a/b.go", "gitlab file - a/b.go"],
  ["https://linear.app/acme/issue/ENG-12/fix-login-loop", "linear issue ENG-12 fix login loop"],
  ["https://linear.app/acme/project/launch-plan-1a2b3c4d5e6f", "linear project - launch plan"],
  [`https://www.notion.so/acme/Launch-Plan-${NOTION_ID}`, "notion page - Launch Plan"],
  [`https://app.notion.com/p/acme/${NOTION_ID}?source=copy_link`, "notion page - -"],
  [`https://acme.notion.site/${NOTION_ID}?v=1`, "notion database - -"],
  ["https://www.figma.com/design/AbC/Checkout-Flow?node-id=1", "figma design - Checkout Flow"],
  ["https://docs.google.com/spreadsheets/d/abc/edit", "google sheet - -"],
  ["https://acme.slack.com/archives/C01/p1700000000", "slack message - -"],
  ["https://acme.feishu.cn/docx/AbC", "feishu document - -"],
  ["https://acme.feishu.cn/sheets/AbC?sheet=1", "feishu sheet - -"],
  ["https://acme.feishu.cn/base/AbC?table=tbl1", "feishu database - -"],
  ["https://acme.sg.larksuite.com/wiki/AbC", "feishu page - -"],
  ["https://acme.larkoffice.com/slides/AbC", "feishu slides - -"],
  ["https://acme.feishu.cn/minutes/AbC", "feishu minutes - -"],
  ["https://acme.atlassian.net/browse/PAY-8", "jira issue PAY-8 -"],
  ["https://acme.atlassian.net/wiki/spaces/E/pages/1/Run+Book", "confluence document - Run Book"],
  ["https://example.com/acme/shop/issues/23", null],
  ["https://github.com.evil.test/acme/shop/issues/23", null],
  ["https://github.com/%E0%A4%A", null],
  ["javascript:alert(1)", null],
];

test("从网址识别平台、类型、编号和名称", () => {
  const show = (link: LinkTarget | null) =>
    link && [link.platform, link.kind, link.ref ?? "-", link.title ?? "-"].join(" ");
  assert.deepEqual(
    CASES.map(([url]) => [url, show(readLink(url))]),
    CASES,
  );
});

test("各种仓库地址统一成主页地址，并去掉密码", () => {
  const shop = "https://github.com/acme/shop";
  for (const text of [
    shop,
    `${shop}.git`,
    `${shop}/issues/23`,
    "https://user:secret@github.com/acme/shop.git",
    "git@github.com:acme/shop.git",
    "ssh://git@github.com/acme/shop.git",
  ])
    assert.equal(repositoryUrl(text), shop, text);
  assert.equal(repositoryUrl("ssh://git@git.corp.cn:2222/a/b/c.git"), "https://git.corp.cn/a/b/c");
  assert.equal(repositoryUrl("https://git.corp.cn/a/b/-/tree/main"), "https://git.corp.cn/a/b");
  for (const text of ["acme/shop", "https://github.com", "https://github.com/acme", "file:///etc"])
    assert.equal(repositoryUrl(text), null, text);
});

test("项目的仓库随领取给出，不是仓库地址时拒绝", async () => {
  const world = await World.sample();
  const lead = world.as("lead");
  const { version } = (
    await world.service.query({ memberId: "lead", session: { key: "web" } }, "project.get", {
      project: "WEB",
    })
  ).data;
  await assert.rejects(
    lead.do("project.update", { project: "WEB", version, repositories: ["acme/shop"] }),
    { code: "invalid_input" },
  );
  const { project } = await lead.do("project.update", {
    project: "WEB",
    version,
    repositories: ["git@github.com:acme/shop.git", "https://github.com/acme/shop"],
  });
  assert.deepEqual(project.repositories, ["https://github.com/acme/shop"]);
  const claimed = await world.as("frontend").do("issue.claim", { issue: "WEB-45" });
  assert.deepEqual(claimed.project.repositories, ["https://github.com/acme/shop"]);
});

interface Sent {
  url: string;
  headers: Record<string, string>;
}

/** answers 按地址给出响应，没有写的为 404。 */
async function open(
  answers: Record<string, () => Response>,
  settings: Omit<TitleOptions, "fetch" | "now"> = {},
) {
  const world = await World.sample();
  const sent: Sent[] = [];
  const clock = { now: Date.parse("2026-01-10T00:00:00Z") };
  const fetch: typeof globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), headers: init?.headers as Record<string, string> });
    return answers[String(url)]?.() ?? new Response("{}", { status: 404 });
  };
  const service = withLinks(world.db, world.service, { ...settings, fetch, now: () => clock.now });
  const titles = async (...urls: string[]) => {
    const { data } = await service.query(
      { memberId: "lead", session: { key: "web" } },
      "link.preview",
      { urls },
    );
    return data.map((link) => link.title);
  };
  return { titles, sent, clock };
}

const API = "https://api.github.com/repos/acme/shop/issues/23";
const ISSUE = "https://github.com/acme/shop/issues/23";

test("标题查到后缓存，过期先给旧的再更新", async () => {
  let title = "旧标题";
  const { titles, sent, clock } = await open({ [API]: () => Response.json({ title }) });
  assert.deepEqual(await titles(ISSUE, `${ISSUE}#issuecomment-1`), ["旧标题", "旧标题"]);
  assert.deepEqual(await titles(ISSUE), ["旧标题"]);
  assert.equal(sent.length, 1);

  title = "新标题";
  clock.now += 7 * 60 * 60 * 1000;
  assert.deepEqual(await titles(ISSUE), ["旧标题"]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await titles(ISSUE), ["新标题"]);
});

test("查不到时用网址里的名称，十分钟内不重复查；限流时整个平台暂停", async () => {
  const { titles, sent, clock } = await open(
    {
      [API]: () =>
        new Response("{}", {
          status: 403,
          headers: { "x-ratelimit-remaining": "0", "retry-after": "1800" },
        }),
    },
    { linearToken: "lin" },
  );
  const linear = "https://linear.app/acme/issue/ENG-12/fix-login";
  assert.deepEqual(await titles(linear, "https://example.com"), ["fix login"]);
  assert.deepEqual(await titles(linear), ["fix login"]);
  assert.equal(sent.length, 1);

  assert.deepEqual(await titles(ISSUE), [null]);
  clock.now += 11 * 60 * 1000;
  await titles(ISSUE, "https://github.com/acme/shop/pull/1");
  assert.equal(sent.length, 2);
  clock.now += 20 * 60 * 1000;
  await titles(ISSUE);
  assert.equal(sent.length, 3);
});

test("只访问固定和配置过的主机，令牌不发往别处", async () => {
  const own = "https://git.corp.cn/api/v4/projects/a%2Fb/issues/1";
  const moved = "https://api.github.com/repositories/9/issues/23";
  const { titles, sent } = await open(
    {
      [own]: () => Response.json({ title: "内部任务" }),
      [API]: () => new Response(null, { status: 301, headers: { location: moved } }),
      [moved]: () =>
        new Response(null, { status: 302, headers: { location: "https://evil.test/" } }),
    },
    { gitlabUrl: "https://git.corp.cn", gitlabToken: "gl", githubToken: "gh" },
  );
  assert.deepEqual(
    await titles(
      "https://git.corp.cn/a/b/-/issues/1",
      "https://gitlab.com/a/b/-/issues/1",
      "http://169.254.169.254/a/b/-/issues/1",
      "https://git.corp.cn:8443/a/b/-/issues/1",
      ISSUE,
    ),
    ["内部任务", null, null, null, null],
  );
  const tokens = Object.fromEntries(
    sent.map(({ url, headers }) => [url, headers["private-token"] ?? headers.authorization]),
  );
  assert.deepEqual(tokens, {
    [own]: "gl",
    "https://gitlab.com/api/v4/projects/a%2Fb/issues/1": undefined,
    [API]: "Bearer gh",
    [moved]: "Bearer gh",
  });
});

test("Notion 按类型找到标题一栏", async () => {
  const { titles } = await open(
    {
      [`https://api.notion.com/v1/pages/${NOTION_ID}`]: () =>
        Response.json({
          properties: {
            状态: { type: "status" },
            名称: { type: "title", title: [{ plain_text: "上线" }, { plain_text: "计划" }] },
          },
        }),
    },
    { notionToken: "nt" },
  );
  assert.deepEqual(await titles(`https://www.notion.so/Old-${NOTION_ID}`), ["上线计划"]);
});
