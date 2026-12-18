import test from "node:test";
import assert from "node:assert/strict";
import {
  categoryPrompt,
  parseCategoryPlan,
  moveCardSubject,
} from "../../src/features/classification/classify.js";

test("归类提示只带截短的标题和题干，避免发送正文", () => {
  const prompt = categoryPrompt(
    "语言 / 日语",
    ["语法"],
    [
      {
        id: 1,
        title: "很长的标题".repeat(300),
        question: "很长的题干".repeat(300),
        answer: "不发送的正文",
      },
      { id: 2, title: "常见助词", question: "常见助词" },
    ],
  );
  const data = JSON.parse(prompt.split("\n").at(-1));
  assert(prompt.length < 500);
  assert.equal(data.cards[0][1].length, 46);
  assert.equal(data.cards[0][2].length, 56);
  assert.deepEqual(data.cards[1], [2, "常见助词"]);
  assert(!prompt.includes("不发送的正文"));
});

test("复用已有分类并限制分类名称，移动只替换本层归属", () => {
  const plan = parseCategoryPlan(
    JSON.stringify({
      categories: ["语法", "会话", "会话", "外部／分类"],
      assignments: [
        [1, "语法"],
        [2, "会话"],
        [3, "外部／分类"],
        [9, "会话"],
      ],
    }),
    ["语法"],
    [{ id: 1 }, { id: 2 }, { id: 3 }],
  );
  assert.deepEqual(plan.added, ["会话"]);
  assert.deepEqual(
    [...plan.assignments],
    [
      [1, "语法"],
      [2, "会话"],
      [3, ""],
    ],
  );
  assert.deepEqual(
    moveCardSubject(["语言", "日语教学", "语言 / 语法"], "语言", "语言 / 语法"),
    ["语言 / 语法", "日语教学"],
  );
});

test("自定义归类规则限长，留空时不发送规则", () => {
  const payload = (prompt) => JSON.parse(prompt.split("\n").at(-1));
  const longRule = "按用法区分语法和词汇".repeat(80);
  const prompt = categoryPrompt("日语", [], [], longRule);
  assert.equal(payload(prompt).rule.length, 240);
  assert(prompt.includes("按 rule"));
  assert(!("rule" in payload(categoryPrompt("日语", [], [], "   "))));
});
