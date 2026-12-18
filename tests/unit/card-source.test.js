import test from "node:test";
import assert from "node:assert/strict";
import { cardSource, locatedSourceView, sourceView } from "../../src/features/knowledge/card-source.js";

test("只高亮原文里确实存在的片段；重复和已编辑的段落有对应提示", () => {
  const text = "版本一\n<原始片段>\n结束";
  const source = cardSource("某笔记", text, "<原始片段>");
  assert.equal(source.label, "原文摘录");
  assert.match(locatedSourceView(text, source), /第 2 行/);
  assert.match(locatedSourceView(text, source), /<mark>&lt;原始片段&gt;<\/mark>/);
  assert.match(locatedSourceView(text + text, source), /多处相同/);
  assert.match(locatedSourceView("新版", source), /当前正文中未找到/);
  assert.equal(sourceView(undefined), "");
});

test("来源不含模型引文时，回退到实际输入，并标注长文本节选", () => {
  assert.equal(cardSource("记录", "真实文本", "模型生成的措辞").text, "真实文本");
  const source = cardSource("记录", "正文".repeat(4000));
  assert.equal(source.text.length, 6000);
  assert.equal(source.label, "来源开头");
});
