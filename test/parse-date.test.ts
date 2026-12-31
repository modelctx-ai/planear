import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDay } from "../web/src/lib/parse-date.ts";

// 2026-12-31 是周四。
const at = new Date(2026, 11, 31);
const cases: Record<string, string | null> = {
  今天: "2026-12-31",
  明天: "2027-01-01",
  周五: "2027-01-01",
  周四: "2026-12-31",
  下周一: "2027-01-04",
  "3天后": "2027-01-03",
  两周后: "2027-01-14",
  "2个月后": "2027-02-28",
  "1/20": "2027-01-20",
  "12月31日": "2026-12-31",
  "2028-2-29": "2028-02-29",
  "2/30": null,
  tomorrow: "2027-01-01",
  fri: "2027-01-01",
  "in 3 days": "2027-01-03",
  "jan 20": "2027-01-20",
  标签: null,
  "": null,
};

test("截止日期认得常用写法，没写年份时取将来最近的一天", () => {
  const found = Object.fromEntries(Object.keys(cases).map((text) => [text, parseDay(text, at)]));
  assert.deepEqual(found, cases);
});
