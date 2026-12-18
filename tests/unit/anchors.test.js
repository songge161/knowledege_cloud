import test from "node:test";
import assert from "node:assert/strict";
import { anchor, locate } from "../../src/features/notebook/anchors.js";

test("划词后在前方插入文本，仍定位同一段落", () => {
  const text = "先定位相同词语，找到相同词语。";
  const mark = anchor(text, 10, 14);
  assert.equal(locate(text, mark), 10);
  assert.equal(locate("增加一行\n" + text, mark), 15);
  assert.equal(locate("先定位相同词语，找到其他内容。", mark), -1);
  assert.equal(locate("所有的词语都不同。", mark), -1);
});
test("同名标注在无法分辨文段时保持未定位，排除空白和特殊元素", () => {
  const mark = anchor("复盘计划", 0, 2);
  assert.equal(locate("前文复盘计划、复盘计划", mark), -1);
  assert.equal(locate("明天复盘", mark), 2);
  assert.throws(() => anchor("  ", 0, 1), /请选择/);
  assert.throws(() => anchor("词语\uFFFC链接", 0, 5), /两侧/);
});
test("中日韩文字和表情的上下文不切开代理对", () => {
  const text = "😀" + "a".repeat(31) + "复习" + "b".repeat(31) + "🎈";
  const mark = anchor(text, 33, 35);
  assert.equal(mark.quote, "复习");
  assert.equal(mark.before, "a".repeat(31));
  assert.equal(mark.after, "b".repeat(31));
});
