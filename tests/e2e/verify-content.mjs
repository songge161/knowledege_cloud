import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const api = (process.env.HOMECC_TEST_API || "http://127.0.0.1:5180") + "/api/";
const ui = process.env.HOMECC_TEST_UI || "http://127.0.0.1:5180";
async function request(path, data, method = data ? "POST" : "GET") {
  const r = await fetch(api + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!r.ok) throw Error(path + " " + r.status);
  return r.json();
}
const book = await request("notebooks", {
  name: "知识云 Markdown 分类验证 · 临时",
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const sample =
  '「**に対して**」读作 **にたいして（ni taishite） **，是日语常用表达。\n\n### 1. 表示动作、态度、感情的对象\n\n- 先生**に対して**失礼です。\n\n  对老师很失礼。\n- 彼は私**に対して**冷たい。\n\n### 2. 表示相对或相反\n\n| 用法 | 中文 |\n| --- | --- |\n| に対して | 对于 |\n\n```js\nconst text = "** literal **";\n```' +
  "\n\n" +
  String.raw`高度为 \(3\) 的 AVL 树一共有：

\[
\boxed{15}
\]

\[
1\times 3+3\times 1+3\times 3=15
\]`;
try {
  const p = await browser.newPage({ viewport: { width: 1200, height: 850 } });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/api/notebooks", async (r) =>
    r.request().method() === "GET"
      ? r.fulfill({ json: [{ ...book, name: "HomeCC · 知识云 V0" }] })
      : r.continue(),
  );
  await p.route("**/api/chat/execute", (r) =>
    r.fulfill({
      json: {
        messages: [
          {
            type: "ai",
            content: r
              .request()
              .postDataJSON()
              .message.includes("细分一级子分类")
              ? '{"categories":["词汇","听力"],"assignments":[]}'
              : sample,
          },
        ],
      },
    }),
  );
  const wait = () => p.locator("body.waiting").waitFor({ state: "detached" });
  const click = async (t) => {
    await p.getByText(t, { exact: true }).first().click();
    await wait();
  };
  await p.goto(ui);
  await p.locator("#search").waitFor();
  assert.equal(await p.locator("select").count(), 0);
  for (const name of ["语言", "计算机"]) {
    await click("学科管理");
    await click("新建学科");
    await p.fill("[name=path]", name);
    await click("保存");
  }
  await p.click('[data-act="module:语言"]');
  await wait();
  await click("新建分类");
  await p.fill("[name=path]", "日语");
  await click("保存");
  await p.click('[data-act="module:语言 / 日语"]');
  await wait();
  await click("新建分类");
  await p.fill("[name=path]", "语法");
  await click("保存");
  await click("AI 细分并归类");
  await click("生成归类建议");
  await click("确认归类");
  await p.locator('[data-act="openstudy:语言 / 日语 / 听力"]').waitFor();
  await click("提问");
  await click("切换学科");
  await p.click('[data-act="scopechoose:chat-subject:语言"]');
  await wait();
  await p.click('[data-act="chat-subject:语言 / 日语"]');
  await wait();
  await p.click('[data-act="chat-subject:语言 / 日语 / 语法"]');
  await wait();
  await p.fill("#question", "に対して 的用法是什么？");
  await click("发送问题");
  await p.locator("#answer .assistant-message").waitFor();
  await p.locator(".chat-pending").waitFor({ state: "detached" });
  assert.equal(await p.locator("#answer h3").count(), 2);
  assert.equal(await p.locator("#answer table").count(), 1);
  assert.equal(await p.locator("#answer .katex-display").count(), 2);
  assert(await p.locator("#answer .katex-html").last().isVisible());
  assert(
    (await p.locator("#answer strong").allTextContents()).includes(
      "にたいして（ni taishite）",
    ),
  );
  await click("选取内容收录");
  await click("收录选段或全文");
  assert(
    await p
      .locator('input[name=subjects][value="语言 / 日语 / 语法"]')
      .isChecked(),
  );
  await p.fill("[name=title]", "に対して");
  await click("确认保存");
  await click("卡片库");
  const cardSearch = p.getByRole("searchbox", { name: "搜索卡片" });
  const cardResults = p.locator("#card-library-results");
  await cardSearch.fill("  用法是什么 NI TAISHITE  ");
  assert.equal(await cardResults.locator(".knowledge-card").count(), 1);
  assert.deepEqual(
    await cardResults.locator(".card-answer-excerpt mark").allTextContents(),
    ["ni", "taishite"],
  );
  await cardSearch.fill("NI TAISHITE 缓存穿透");
  await cardResults.getByText("当前范围内没有匹配的卡片。").waitFor();
  await cardSearch.fill("  用法是什么 NI TAISHITE  ");
  await click("切换学科");
  await p.click('[data-act="scopechoose:review-subject:计算机"]');
  await wait();
  await cardResults.getByText("当前范围内没有匹配的卡片。").waitFor();
  await click("切换学科");
  await p.click('[data-act="scopechoose:review-subject:语言"]');
  await wait();
  assert.equal(await cardSearch.inputValue(), "  用法是什么 NI TAISHITE  ");
  await p.locator("#card-library-summary").getByText("找到 1 张卡片").waitFor();
  await cardSearch.fill("用法是什么");
  assert.equal(await cardResults.locator(".knowledge-card").count(), 1);
  await cardSearch.fill("");
  assert(await p.locator("#card-library-summary").isHidden());
  await click("に対して");
  assert.equal(await p.locator("dialog article table").count(), 1);
  await click("翻卡练习");
  await click("显示答案");
  assert.equal(await p.locator("dialog article h3").count(), 2);
  assert.equal(await p.locator("dialog .katex-display").count(), 2);
  await p.screenshot({ path: "/tmp/knowledge-markdown.png" });
  await p.keyboard.press("Escape");
  await click("提问");
  assert.equal(await p.locator('button[data-act^="resume:"]').count(), 1);
  await p.reload();
  await p.locator("#question").waitFor();
  await click("切换学科");
  await p.click('[data-act="scopechoose:chat-subject:语言"]');
  await wait();
  assert.equal(await p.locator('button[data-act^="resume:"]').count(), 1);
  await click("切换学科");
  await p.click('[data-act="scopechoose:chat-subject:计算机"]');
  await wait();
  assert.equal(await p.locator('button[data-act^="resume:"]').count(), 0);
  await request("notes", {
    notebook_id: book.id,
    title: "日语参考笔记",
    content: sample,
  });
  await click("知识库");
  await p.click('[data-act="openstudy:语言"]');
  await wait();
  await click("从对话收录");
  await click("HomeCC · 知识云 V0");
  await click("从此笔记本导入笔记");
  await click("日语参考笔记");
  assert.equal(await p.locator("#passage h3").count(), 2);
  await click("收录选段或全文");
  assert(await p.locator('input[name=subjects][value="语言"]').isChecked());
  await click("确认保存");
  await p
    .getByRole("alert")
    .getByText("请先比较相似知识点", { exact: false })
    .waitFor();
  await p.getByLabel("我确认仍要另存").check();
  await click("确认保存");
  await click("知识库");
  await p.screenshot({ path: "/tmp/knowledge-subject-modules.png" });
  await p.setViewportSize({ width: 390, height: 844 });
  await click("卡片库");
  assert.equal(await p.evaluate(() => document.body.scrollWidth), 390);
  assert.deepEqual(errors, []);
  console.log(
    "Markdown、提问归类持久化、制卡继承学科、父子学科筛选、卡片库搜索、移动排版通过",
  );
} finally {
  await browser.close();
  await request("notebooks/" + book.id, undefined, "DELETE");
  console.log("临时验证数据已清理");
}
