import test from "node:test";
import assert from "node:assert/strict";
import { markdown, citedMarkdown } from "../../src/shared/markdown.js";
test("日语、空格加粗、标题、列表、表格与代码块", () => {
  const output = markdown(
    '「**に対して**」读作 **にたいして（ni taishite） **。\n\n### 1. 表示动作、态度、感情的对象\n\n- 先生**に対して**失礼です。\n\n| 用法 | 中文 |\n| --- | --- |\n| に対して | 对于 |\n\n```js\nconst text = "** literal **";\n```',
  );
  assert(output.includes("<strong>にたいして（ni taishite）</strong>"));
  assert(output.includes("<h3>1. 表示动作"));
  assert(output.includes("<ul>"));
  assert(output.includes("<table>"));
  assert(output.includes('<pre><code class="language-js">'));
  assert(output.includes("** literal **"));
});
test("模型内容中的 HTML 和危险链接不能执行", () => {
  const output = markdown(
    "<img src=x onerror=alert(1)>\n\n[点我](javascript:alert(1))",
  );
  assert(!output.includes("<img"));
  assert(!output.includes('href="javascript:'));
});

test("行内代码中的加粗标记保持字面内容", () => {
  const output = markdown("**使用 `**` 作为标记**，以及 `** 原文 **`");
  assert(output.includes("<strong>使用 <code>**</code> 作为标记</strong>"));
  assert(output.includes("<code>** 原文 **</code>"));
});

test("资料引用只链接本次提供的资料，代码里的 ID 保留原样", () => {
  const output = citedMarkdown(
    "据课程资料 [source:alpha]。另一条 [source:beta]；代码 `[source:alpha]`。",
    [{ id: "source:alpha", title: "课程资料" }],
  );
  assert(output.includes('data-act="citation:source:alpha"'));
  assert(!output.includes('data-act="citation:source:beta"'));
  assert(output.includes("<code>[source:alpha]</code>"));
});

test("数学公式在回答中渲染为行内数学与独立公式", () => {
  const output = markdown(String.raw`因此共有 \(n = 15\) 种形态。

\[
\boxed{15}
\]

\[
1\times3+3\times1+3\times3=15
\]

也支持 $E=mc^2$ 和独立公式：

$$
x=\frac{1}{2}
$$`);
  assert.equal((output.match(/class="katex-display"/g) || []).length, 3);
  assert.equal((output.match(/class="katex"/g) || []).length, 5);
  assert(output.includes("<math"));
  assert(output.includes("×"));
});

test("公式解析保留普通方括号、金额、代码及引用", () => {
  const output = citedMarkdown(
    "预算 $5 到 $10。普通 [说明]，出处 [note:base]。代码 `$x$`。\n\n" +
      "```js\n" +
      String.raw`const formula = "\[\boxed{15}\]";` +
      "\n```",
    [{ id: "note:base", title: "出处" }],
  );
  assert(!output.includes('class="katex"'));
  assert(output.includes("预算 $5 到 $10"));
  assert(output.includes("普通 [说明]"));
  assert(output.includes('data-act="citation:note:base"'));
  assert(output.includes("<code>$x$</code>"));
});

test("公式中的外部链接命令不能生成可点击地址", () => {
  const output = markdown(String.raw`$\href{javascript:alert(1)}{text}$`);
  assert(!output.includes("<a "));
});
