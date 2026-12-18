import test from "node:test";
import assert from "node:assert/strict";
import { paths, subjectTree, inSubject, rootSubject, inBranch } from "../../src/shared/model.js";
test("从子分类进入自测时按一级学科限定范围", () => {
  const scope = rootSubject(" 日语 / 语法 / N2");
  assert.equal(scope, "日语");
  assert(inBranch("日语", scope));
  assert(inBranch("日语 / 词汇 / N1", scope));
  assert(!inBranch("日语考试 / 词汇", scope));
  assert(!inBranch("英语 / 词汇", scope));
  assert(inBranch("英语 / 词汇", rootSubject()));
});
test("分层学科的父级筛选和近似前缀区分", () => {
  assert.deepEqual(
    paths([" 计算机 / 数据库 / MySQL ", "计算机/数据库/MySQL"]),
    ["计算机 / 数据库 / MySQL"],
  );
  const item = { subjects: paths(["计算机 / 数据库 / MySQL", "数学"]) };
  assert(inSubject(item, "计算机 / 数据库"));
  assert(!inSubject(item, "计算"));
  assert.equal(subjectTree(item.subjects).length, 4);
});
test("笔记列表缺正文时读取详情并兼容 V0", async () => {
  const original = globalThis.fetch;
  const note = {
    title: "旧知识",
    question: "旧问题",
    answer: "旧回答",
    schema: "homecc-v0",
    events: [],
  };
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    const value =
      url === "/api/notebooks"
        ? [{ id: "notebook:test", name: "HomeCC · 知识云 V0" }]
        : url.startsWith("/api/notes?")
          ? [{ id: "note:test", content: null }]
          : { id: "note:test", content: JSON.stringify(note) };
    return { ok: true, json: async () => value };
  };
  try {
    const { load } = await import("../../src/shared/api.js");
    const items = await load();
    assert.equal(items[0].title, "旧知识");
    assert.deepEqual(items[0].relations, []);
    assert(calls.includes("/api/notes/note%3Atest"));
  } finally {
    globalThis.fetch = original;
  }
});
