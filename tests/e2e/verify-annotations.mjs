import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit, firefox } from "playwright-core";

const temporary = await mkdtemp(join(tmpdir(), "knowledge-cloud-check-"));
const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const server = spawn(
  ".venv/bin/python",
  [
    "-m",
    "uvicorn",
    "knowledge_cloud.app:app",
    "--host",
    "127.0.0.1",
    "--port",
    "0",
  ],
  {
    cwd: backend,
    env: {
      ...process.env,
      HCC_DATABASE: join(temporary, "acceptance.sqlite3"),
      HCC_LLM_BASE_URL: "",
      HCC_LLM_MODEL: "",
      HCC_LLM_API_KEY: "",
    },
  },
);
const stopped = new Promise((resolve) => server.once("close", resolve));
let origin;
let browser;
let startupOutput = "";
const address = new Promise((resolve, reject) => {
  server.once("error", reject);
  server.once("exit", (code) =>
    reject(Error(`Backend exited (${code}) ${startupOutput}`)),
  );
  server.stderr.on("data", (chunk) => {
    startupOutput += chunk;
    const url = startupOutput.match(
      /Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/,
    )?.[1];
    if (url) resolve(url);
  });
});
const startup = setTimeout(() => server.kill(), 12000);
async function api(path, data, method = data ? "POST" : "GET") {
  const response = await fetch(origin + "/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

try {
  origin = await address;
  clearTimeout(startup);
  const book = await api("notebooks", { name: "HomeCC · 知识云 V0" });
  const library = await api("notebooks", { name: "学习" });
  const create = (notebook_id, title, content) =>
    api("notes", { notebook_id, title, content });
  await create(
    book.id,
    "知识云设置",
    JSON.stringify({
      schema: "homecc-settings-v1",
      settings: { subjects: ["学习"], materialNotebooks: { 学习: library.id } },
    }),
  );
  const another = await create(
    library.id,
    "前缀和",
    "先计算到每个位置为止的总和。",
  );
  const linked = await create(
    book.id,
    "区间求和",
    JSON.stringify({
      schema: "homecc-v1",
      title: "区间求和",
      subjects: ["学习"],
      question: "怎样快速计算区间和？",
      answer: "用**两个前缀和**相减。",
      events: [],
    }),
  );
  for (const engine of [chromium, webkit, firefox]) {
    const name = engine.name();
    const note = await create(
      library.id,
      name + "例题",
      "先定位**相同**词语，找到相同词语。",
    );
    const card = await create(
      book.id,
      name + "卡片",
      JSON.stringify({
        schema: "homecc-v1",
        title: name + "卡片",
        question: "如何减少重复计算？",
        answer: "可以先做**预处理**，再回答多次查询。",
        subjects: ["学习"],
        events: [],
      }),
    );
    browser = await engine.launch(
      engine === chromium ? { channel: "chrome" } : {},
    );
    const page = await browser.newPage({
      viewport: { width: 1080, height: 740 },
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const el = (s) => page.locator(s);
    const act = (key) => el(`[data-act="${key}"]`).first().click();
    const openMenu = async (button) => {
      // Let delayed selection handlers run to catch an unsolicited popup.
      await page.waitForTimeout(300);
      assert.equal(
        await el(".mark-menu:popover-open, .mark-peek:popover-open").count(),
        0,
      );
      assert.ok(await page.evaluate(() => !getSelection().isCollapsed));
      await el(button).click();
      await el(".mark-menu:popover-open").waitFor();
    };
    const select = async (selector, start, end) => {
      await el(selector).evaluate(
        (root, [start, end]) => {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const range = new Range();
          let pos = 0;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (start >= pos && start < pos + n.length)
              range.setStart(n, start - pos);
            if (end > pos && end <= pos + n.length) {
              range.setEnd(n, end - pos);
              break;
            }
            pos += n.length;
          }
          const sel = getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        },
        [start, end],
      );
      await openMenu("dialog[open] .mark-count");
    };
    const go = async (pageName) =>
      page.goto(
        origin +
          "/#" +
          new URLSearchParams({
            page: pageName,
            scope: pageName === "笔记本" ? "学习" : "",
          }),
      );
    await go("卡片库");
    await act("detail:" + card.id);
    await select("dialog article", 2, 7);
    await el(".mark-menu .mark-comment").click();
    await el(".mark-panel textarea").fill(
      "复习一下时间复杂度 https://example.org/abc",
    );
    await el(".mark-add-ref").click();
    await el(".mark-panel input").fill("前缀");
    await el(".mark-options [data-ref]").click();
    await el(".mark-add-card").click();
    await el(".mark-panel input").fill("快速计算");
    await el(`.mark-options [data-ref="${linked.id}"]`).click();
    await el(".mark-panel .primary").click();
    await el("dialog article mark").first().waitFor();
    assert.equal(
      (await el("dialog article mark").allTextContents()).join(""),
      "先做预处理",
    );
    await page.reload();
    await act("detail:" + card.id);
    const hovered = el("dialog article mark").first();
    const peek = el(".mark-peek:popover-open");
    await hovered.hover();
    await peek.waitFor();
    assert.match(await peek.innerText(), /复习一下时间复杂度/);
    assert.equal(
      await peek.locator("a").getAttribute("href"),
      "https://example.org/abc",
    );
    if (name === "chromium")
      await page.screenshot({ path: "/tmp/kc-peek.png" });
    await peek.getByText("前缀和").click();
    await el(".reference-reader article").getByText(another.content).waitFor();
    await page.keyboard.press("Escape");
    await el(".reference-reader").waitFor({ state: "detached" });
    await hovered.hover();
    await peek.getByText("区间求和").click();
    await el(".reference-reader h3")
      .getByText("怎样快速计算区间和？")
      .waitFor();
    assert.equal(
      await el(".reference-reader article strong").textContent(),
      "两个前缀和",
    );
    await page.keyboard.press("Escape");
    await el(".reference-reader").waitFor({ state: "detached" });
    await hovered.hover();
    await peek.waitFor();
    await page.keyboard.press("Escape");
    await peek.waitFor({ state: "hidden" });
    await hovered.click();
    assert.equal(
      await el(".mark-web a").getAttribute("href"),
      "https://example.org/abc",
    );
    if (name === "chromium")
      await page.screenshot({ path: "/tmp/kc-comments.png" });
    await el(".mark-panel textarea").fill("复习一下未保存的批注");
    await el(".mark-refs [data-open]").getByText("区间求和").click();
    await el(".reference-reader article strong").waitFor();
    await page.keyboard.press("Escape");
    await el(".reference-reader").waitFor({ state: "detached" });
    assert.equal(
      await el(".mark-panel textarea").inputValue(),
      "复习一下未保存的批注",
    );
    await el(".mark-refs [data-open]").getByText("前缀和").click();
    await el(".reference-reader article").getByText(another.content).waitFor();
    await page.keyboard.press("Escape");
    await el(".reference-reader").waitFor({ state: "detached" });
    assert.match(await el(".mark-panel textarea").inputValue(), /复习一下/);
    await el(".mark-panel [data-color=gold].swatch").click();
    await el(".mark-panel .primary").click();
    await el("dialog article mark[data-color=gold]").first().waitFor();
    await act("practice:" + card.id);
    await act("flip:" + card.id);
    await el(".review-card mark").first().waitFor();
    await act("close");
    await act("close");
    assert.deepEqual(await api("notes/" + card.id), card);
    await go("笔记本");
    await act("notebook-open:" + note.id);
    await el("[data-name=preview]").click();
    const preview = ".w-md-editor-preview article";
    // A real drag also fires click on mouseup. A programmatic Range alone
    // misses editor rerenders that destroy both the range and inline marks.
    const rect = await el(preview).evaluate((root) => {
      const text = root.querySelector("p").lastChild;
      const range = new Range();
      const start = text.data.indexOf("相同词语");
      range.setStart(text, start);
      range.setEnd(text, start + 4);
      const r = range.getBoundingClientRect();
      return { left: r.left + 1, right: r.right - 1, y: r.top + r.height / 2 };
    });
    await page.mouse.move(rect.left, rect.y);
    await page.mouse.down();
    await page.mouse.move(rect.right, rect.y, { steps: 9 });
    await page.mouse.up();
    await openMenu(".notebook-toolbar .mark-count");
    if (name === "chromium")
      await page.screenshot({ path: "/tmp/kc-highlight.png" });
    await el(".mark-menu:popover-open .swatch[data-color=mint]").click();
    await el(preview + " mark").waitFor();
    assert.equal(await el(preview + " mark").textContent(), "相同词语");
    await el(preview).click({ position: { x: 6, y: 6 } });
    assert.ok(await el(preview + " mark").isVisible());
    await el(".notebook-toolbar .mark-count").click();
    await el(".mark-index button").click();
    await el(".mark-panel textarea").fill("重复词中的第二处");
    await el(".mark-add-card").click();
    await el(".mark-panel input").fill(name + "卡片");
    await el(`.mark-options [data-ref="${card.id}"]`).click();
    await el(".mark-panel .primary").click();
    await el(".mark-panel").waitFor({ state: "detached" });
    assert.deepEqual(await api("notes/" + note.id), note);
    await api(
      "notes/" + note.id,
      { content: "增加一行\n\n" + note.content, expectedUpdated: note.updated },
      "PUT",
    );
    await page.reload();
    await act("notebook-open:" + note.id);
    await el(preview + " mark").hover();
    await peek.getByText("重复词中的第二处").waitFor();
    await peek.getByText(name + "卡片").click();
    await el(".reference-reader article mark").first().hover();
    await peek.getByText("复习一下未保存的批注").waitFor();
    await peek.getByText("区间求和").click();
    await el(".reference-reader article strong")
      .getByText("两个前缀和")
      .waitFor();
    await page.keyboard.press("Escape");
    await el(".reference-reader article mark").first().waitFor();
    await page.keyboard.press("Escape");
    await el(".reference-reader").waitFor({ state: "detached" });
    await el(preview + " mark").hover();
    await peek.getByText("重复词中的第二处").waitFor();
    await page.mouse.move(2, 2);
    await peek.waitFor({ state: "hidden" });
    await el(preview + " mark").click();
    assert.equal(
      await el(".mark-panel textarea").inputValue(),
      "重复词中的第二处",
    );
    await page.setViewportSize({ width: 320, height: 690 });
    await el(".mark-add-ref").click();
    await el(".mark-panel input").waitFor();
    if (name === "chromium")
      await page.screenshot({ path: "/tmp/kc-mark-mobile.png" });
    assert.ok(
      await el(".mark-panel").evaluate(
        (n) => n.scrollWidth <= n.clientWidth + 1,
      ),
    );
    await el(".mark-delete").click();
    await el(".mark-delete").click();
    await el(preview + " mark").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log(
      name,
      "卡片高亮、悬浮预览、批注混合引用、逐层返回、翻卡、笔记定位与删除通过",
    );
    await browser.close();
  }
} finally {
  clearTimeout(startup);
  await browser?.close();
  server.kill();
  await stopped;
  await rm(temporary, { recursive: true, force: true });
}
