import test from "node:test";
import assert from "node:assert/strict";
import {
  authoredInstructions,
  quizPromptHistory,
  rankPromptHistory,
  promptFragments,
} from "../../src/shared/prompt-history.js";

const labels = (history, kind) => rankPromptHistory(history, kind).fragments.map(({ parts, count }) => [parts[0].text, count]);

test("常用出题要求按真实试卷次数排序，清除旧版内置片段并分开题型", () => {
  const builtIn = "重点考查卡片的核心概念和基本规则，每题聚焦一个知识点。";
  const recent = "每道题都用课堂里的例子。";
  const repeated = "问完核心定义再问实现步骤。";
  const sets = [
    { id: "one", type: "auto", instructions: repeated, createdAt: "2026-12-01" },
    { id: "two", type: "single", instructions: repeated + "\n" + builtIn, createdAt: "2026-12-05" },
    { id: "three", type: "auto", instructions: recent, createdAt: "2026-12-11" },
    { id: "four", type: "auto", instructions: builtIn, createdAt: "2026-12-11" },
    { id: "five", type: "dictation", instructions: "给原词，写读音。", createdAt: "2026-12-11" },
  ];
  const history = quizPromptHistory([...sets, sets[0]]);
  assert.deepEqual(labels(history, "quiz"), [
    [repeated, 2], [recent, 1],
  ]);
  assert.deepEqual(labels(history, "dictation"), [["给原词", 1], ["写读音。", 1]]);
  assert.equal(authoredInstructions(builtIn), "");
  assert.deepEqual(rankPromptHistory([], "polish"), { fragments: [], combinations: [] });
});

test("同频次按最近一次使用时间排序", () => {
  const history = [
    { kind: "polish", text: "第一条", count: 1, updated: "2026-12-09" },
    { kind: "polish", text: "第二条", count: 1, updated: "2026-12-11" },
  ];
  assert.deepEqual(labels(history, "polish").map(([text]) => text), ["第二条", "第一条"]);
});

test("摘取可独立使用的要求，保留条件、标点和引文里的内容", () => {
  const input = "题目为本日语单词，默写假名，打乱顺序。\n如果已经给出释义，就只考读音，避免透露原词。\n使用「伴う，ともなう」作为样例，输出 1,000 字以内。";
  assert.deepEqual(promptFragments(input).map(({ text }) => text), [
    "题目为本日语单词", "默写假名", "打乱顺序。",
    "如果已经给出释义，就只考读音，避免透露原词。",
    "使用「伴う，ともなう」作为样例", "输出 1,000 字以内。",
  ]);
  assert.deepEqual(
    promptFragments("Keep 'a,b' intact. Use e.g. the word accompany, shuffle order.").map(({ text }) => text),
    ["Keep 'a,b' intact.", "Use e.g. the word accompany", "shuffle order."],
  );
});

test("反复共同出现的片段形成组合，使用最近一次的措辞和顺序", () => {
  const history = [
    { kind: "dictation", text: "显示原词，默写假名，打乱顺序。", count: 2, updated: "2026-12-09" },
    { kind: "dictation", text: "请默写假名，显示原词，打乱顺序。", count: 1, updated: "2026-12-11" },
    { kind: "dictation", text: "不要提示释义；不接受罗马音。", count: 1, updated: "2026-12-11" },
    { kind: "quiz", text: "只出单选题。", count: 20, updated: "2026-12-11" },
  ];
  const { fragments, combinations } = rankPromptHistory(history, "dictation");
  assert.deepEqual(fragments.slice(0, 3).map(({ parts, count }) => [parts[0].text, count]), [
    ["显示原词", 3], ["请默写假名", 3], ["打乱顺序。", 3],
  ]);
  assert.deepEqual(combinations[0].parts.map(({ text }) => text), ["请默写假名", "显示原词", "打乱顺序。"]);
  assert.equal(combinations[0].count, 3);
  assert.ok(combinations.every(({ parts }) => !parts.some(({ text }) => text.includes("罗马音"))));
  assert.deepEqual(rankPromptHistory(history.slice(2), "dictation").combinations, []);
});

test("同一条历史里的重复短句只按此次使用计数", () => {
  const history = [{ kind: "polish", text: "保留原格式。请保留原格式。", count: 2 }];
  assert.deepEqual(labels(history, "polish"), [["保留原格式。", 2]]);
  assert.deepEqual(rankPromptHistory(history, "polish").combinations, []);
});
