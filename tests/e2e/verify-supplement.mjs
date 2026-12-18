import { chromium, webkit, firefox } from "playwright-core";
import assert from "node:assert/strict";
const origin = process.env.REVIEW_URL || "http://127.0.0.1:5180";
for (const engine of [chromium, webkit, firefox]) {
  const browser = await engine.launch(
    engine === chromium ? { channel: "chrome" } : {},
  );
  try {
    const scope = "数据结构 / 线性表";
    const ref = {
      id: "note:a",
      title: "预处理",
      content: "这是一份原始笔记。",
      updated: "a1",
      notebook_id: "book",
    };
    const note = {
      id: "note:b",
      title: "解法",
      content:
        "## 题目\n\n计算时间复杂度。\n\n## 分析\n\n分步计算。\n\n## 结论\n\n线性时间。",
      updated: "b1",
      notebook_id: "book",
    };
    const other = {
      ...ref,
      title: "英语词汇",
      id: "note:en",
      notebook_id: "english",
    };
    const settings = {
      subjects: ["数据结构", scope, "英语"],
      materialNotebooks: { [scope]: "book", 英语: "english" },
      conversations: {
        chat: {
          id: "chat",
          subject: scope,
          title: "线性表的复杂度",
          references: [{ id: ref.id, title: ref.title, kind: "note" }],
        },
      },
    };
    const answer =
      "资料记载（[note:a]）\n\n遍历数组只需一次，时间复杂度为 **O(n)**。";
    const page = await browser.newPage({
      viewport: { width: 1180, height: 820 },
    });
    page.setDefaultTimeout(5000);
    const errors = [],
      writes = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/**", (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        path = decodeURIComponent(url.pathname);
      let json = path.endsWith("/annotations") ? {revision:0, items:[]} : [];
      if (req.method() !== "GET") {
        writes.push(path);
        if (path !== "/api/notes/note:b" || req.method() !== "PUT")
          return route.fulfill({
            status: 400,
            json: { detail: "非预期的写入" },
          });
        const data = req.postDataJSON();
        if (data.expectedUpdated !== note.updated)
          return route.fulfill({ status: 409, json: { detail: "已更新" } });
        note.content = data.content;
        note.updated += "x";
        json = note;
      } else if (path === "/api/notebooks")
        json = [{ name: "HomeCC · 知识云 V0", id: "main" }];
      else if (path === "/api/notes")
        json = {
          main: [
            {
              id: "note:settings",
              updated: "v1",
              content: JSON.stringify({
                schema: "homecc-settings-v1",
                settings,
              }),
            },
          ],
          book: [ref, note],
          english: [other],
        }[url.searchParams.get("notebook_id")];
      else if (path === "/api/notes/note:a") json = ref;
      else if (path === "/api/notes/note:b") json = note;
      else if (path === "/api/chat/sessions/chat")
        json = {
          messages: [
            { type: "human", content: "如何计算线性表遍历的时间复杂度？" },
            { type: "ai", content: answer },
          ],
        };
      else if (path === "/api/health")
        json = { status: "ok", backend: "homecc" };
      return route.fulfill({ json });
    });
    const act = (key) => page.locator(`[data-act="${key}"]`).first().click();
    const el = (s) => page.locator(s);
    const go = (name) =>
      page.goto(
        origin +
          "/#" +
          new URLSearchParams({
            page: name,
            scope: name === "笔记本" ? scope : "",
          }),
      );
    await go("提问");
    await act("resume:chat");
    await act("answer-supplement:0");
    await el(".supp-list [data-target]").first().waitFor();
    assert.equal(await el(".supp-list [data-target]").count(), 2);
    await el(".supp-search input[type=checkbox]").uncheck();
    assert.equal(await el(".supp-list [data-target]").count(), 3);
    await el(".supp-search input[type=search]").fill("解法");
    await el("[data-target='note:b']").click();
    const position = el("[name=point]");
    await position.selectOption({ label: "章节末尾 · 分析" });
    await el(".supp-preview .note-link").click();
    await el(".reference-reader article").getByText(ref.content).waitFor();
    await page.keyboard.press("Escape");
    await el(".reference-reader").waitFor({ state: "detached" });
    const save = el(".supplement [data-save]");
    if (process.env.HCC_SCREENSHOTS && engine === chromium)
      await el("dialog[open]").screenshot({ path: "/tmp/kc-supplement.png" });
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 675 });
      await el(".supp-tabs [value=preview]").check();
      assert.ok(await el(".supp-preview").isVisible());
      assert.ok(await el(".supplement textarea").isHidden());
      await el(".supp-tabs [value=edit]").check();
      assert.ok(await el(".supplement textarea").isVisible());
      assert.ok(await el(".supp-preview").isHidden());
      const rect = await save.boundingBox();
      assert.ok(rect.y + rect.height <= 675);
      assert.ok(
        await el("dialog[open]").evaluate(
          (d) => d.scrollWidth <= d.clientWidth + 1,
        ),
      );
    }
    if (process.env.HCC_SCREENSHOTS && engine === chromium)
      await page.screenshot({ path: "/tmp/kc-supplement-small.png" });
    await el(".supplement textarea").fill(answer + "\n\n补充细节");
    note.updated = "b2";
    note.content = "其他窗口的补充\n\n" + note.content;
    await save.click();
    await el("[data-reload]").waitFor();
    assert.equal(
      await el(".supplement textarea").inputValue(),
      answer + "\n\n补充细节",
    );
    assert.ok(!note.content.includes("补充细节"));
    await el("[data-reload]").click();
    await el("[data-reload]").waitFor({ state: "hidden" });
    await position.selectOption({ label: "章节末尾 · 分析" });
    await save.click();
    await el("dialog[open]").waitFor({ state: "hidden" });
    assert.match(
      note.content,
      /其他窗口的补充[\s\S]*分步计算。[\s\S]*问答补充[\s\S]*补充细节[\s\S]*## 结论/,
    );
    assert.equal(writes.length, 2);
    await page.setViewportSize({ width: 1180, height: 820 });
    await go("笔记本");
    await act("notebook-open:note:b");
    await el(".w-md-editor-preview .answer-tile .note-link").waitFor();
    await el(".note-links button").click();
    await el(".reference-reader article").getByText(ref.content).waitFor();
    await el(".reference-reader header > button").click();
    await go("提问");
    await act("resume:chat");
    await act("answer-supplement:0");
    await el("[data-target='note:b']").click();
    await el(".supplement textarea").fill(answer + "\n\n补充细节");
    assert.ok(await save.isDisabled());
    await el('[value="text"]').check();
    await el(".supplement textarea").fill("纯正文实例");
    await position.selectOption({ label: "笔记开头" });
    await save.click();
    await el("dialog[open]").waitFor({ state: "hidden" });
    assert.ok(note.content.startsWith("纯正文实例\n\n"));
    await go("笔记本");
    await act("notebook-open:note:b");
    await el('[aria-label="笔记正文"]').fill("未保存草稿");
    await go("提问");
    await act("resume:chat");
    await act("answer-supplement:0");
    await el(".supp-list [data-target]").first().waitFor();
    await el("[data-target='note:b']").click();
    await el('[value="text"]').check();
    await el(".supplement textarea").fill("新的纯文本");
    await save.click();
    await el("dialog > [role=alert]")
      .getByText(/未保存的草稿/)
      .waitFor();
    assert.equal(writes.length, 3);
    assert.deepEqual(errors, []);
    console.log(engine.name(), "引用、按段补充、版本冲突重选、草稿保护通过");
  } finally {
    await browser.close();
  }
}
