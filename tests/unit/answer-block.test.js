import test from "node:test";
import assert from "node:assert/strict";
import { notebookMarkup, citedMarkdown } from "../../src/shared/markdown.js";
import {
  answerBlock,
  insertionPoints,
  insertBlock,
} from "../../src/features/notebook/answer-block.js";

test("笔记标题引用只认提供的资料，重复去重，代码保持原样", () => {
  const refs = [
    { id: "note:abc", title: "预处理 <&>" },
    { id: "source:book", title: "课本" },
  ];
  const raw =
    "**资料记载（[note:abc]）** 与 [note:abc]、[source:book]、[note:unknown]，`[source:book]`";
  const { html, links } = notebookMarkup(raw, refs);
  assert.deepEqual(links, refs);
  assert.equal(html.match(/data-note-ref=/g).length, 3);
  assert.match(html, /预处理 &lt;&amp;&gt;/);
  assert.match(html, /<code>\[source:book\]<\/code>/);
  assert.match(html, /\[note:unknown\]/);
  assert.match(citedMarkdown(raw, refs), /data-act="citation:note:abc"/);
});

test("按 Markdown 层级确定位置，保留原始换行，不拆分代码块、列表和表格", () => {
  const original =
    "# 总览\n\n## 原理\n\n- 甲\n- 乙\n\n### 证明\n\n```md\n## 示例\n```\n\n|A|B|\n|-|-|\n|1|2|\n\n## 应用\n\n原文".replaceAll(
      "\n",
      "\r\n",
    );
  const points = insertionPoints(original);
  const end = points.find((p) => p.label === "章节末尾 · 原理");
  assert.equal(end.offset, original.indexOf("## 应用"));
  assert.ok(!points.some((p) => p.label === "章节末尾 · 示例"));
  assert.ok(
    !points.some((p) =>
      [
        original.indexOf("- 乙"),
        original.indexOf("## 示例"),
        original.indexOf("|1|2|"),
      ].includes(p.offset),
    ),
  );
  const content = insertBlock(original, end.offset, "新段落\n第二行");
  assert.equal(
    content,
    original.replace("## 应用", "新段落\r\n第二行\r\n\r\n## 应用"),
  );
  assert.equal(insertBlock(original, 0, "前言"), "前言\r\n\r\n" + original);
  assert.equal(
    insertBlock(original, original.length, "补充"),
    original + "\r\n\r\n补充",
  );
});

test("磁贴保留原始引用、列表和嵌套代码，普通正文不自动加问题", () => {
  const body = "参考 [note:a]\n\n- 一个\n- 两个\n\n```js\nconst x=1;\n```";
  const tile = answerBlock("求解 <p>？", body, true);
  const { html, links } = notebookMarkup(tile, [
    { id: "note:a", title: "课本" },
  ]);
  assert.match(html, /blockquote class="answer-tile"/);
  assert.match(html, /<li>一个/);
  assert.match(html, /&lt;p&gt;/);
  assert.match(html, /const x=1/);
  assert.equal(links.length, 1);
  assert.equal(answerBlock("求解", body, false), body);
  assert.throws(() => answerBlock("问题", " ", true), /请填写/);
});
