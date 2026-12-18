import { chromium, firefox, webkit } from "playwright-core";
import assert from "node:assert/strict";
const origin = process.env.REVIEW_URL || "http://127.0.0.1:5180";
const subject = "数据结构";
const notes = [
  {
    id: "note:a",
    title: "预处理",
    content: "初始条件\n\n" + "逐项记录\n\n".repeat(45),
  },
  {
    id: "note:b",
    title: "解法",
    content: "**资料记载（[note:a]）**\n\n可以提前计算。",
  },
];
const cards = [
  {
    id: "note:first",
    title: "区间求和",
    question: "如何加速查询？",
    answer: "开始\n\n" + "前缀和\n\n".repeat(21) + "资料记载（[note:a]）",
    references: [{ id: "note:a", title: "预处理" }],
    sourceSnapshot: { title: "预处理", label: "原文", text: "初始条件" },
    relations: ["note:second"],
  },
  {
    id: "note:second",
    title: "差分",
    question: "如何加速修改？",
    answer: "记录相邻元素的差。",
  },
];
const records = [
  {
    id: "note:settings",
    content: JSON.stringify({
      schema: "homecc-settings-v1",
      settings: {
        subjects: [subject],
        materialNotebooks: { [subject]: "book" },
      },
    }),
  },
  ...cards.map((card) => ({
    id: card.id,
    title: card.title,
    content: JSON.stringify({
      ...card,
      schema: "homecc-v1",
      subjects: [subject],
    }),
  })),
];
for (const engine of [chromium, webkit, firefox]) {
  const browser = await engine.launch(
    engine === chromium ? { channel: "chrome" } : {},
  );
  try {
    const p = await browser.newPage({ viewport: { width: 1180, height: 720 } });
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route("**/api/**", (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        path = decodeURIComponent(url.pathname);
      if (req.method() !== "GET") {
        errors.push(path);
        return route.abort();
      }
      let json = [];
      if (path === "/api/notebooks")
        json = [{ id: "main", name: "HomeCC · 知识云 V0" }];
      if (path === "/api/notes")
        json = url.searchParams.get("notebook_id") === "main" ? records : notes;
      if (path.startsWith("/api/notes/"))
        json = notes.find((n) => path.endsWith(n.id));
      if (path.endsWith("/annotations")) json = { revision:0, items:[] };
      if (path === "/api/health") json = { status: "ok" };
      return route.fulfill({ json });
    });
    const el = (s) => p.locator(s);
    const act = (name) => el(`[data-act="${name}"]`).first().click();
    const modal = (name) =>
      p.getByRole("dialog", { name, exact: true }).waitFor();
    const cite = el("dialog .citation").first();
    await p.goto(origin + "/#" + new URLSearchParams({ page: "卡片库" }));
    await act("detail:note:first");
    await modal("区间求和");
    await el("dialog .card-source summary").click();
    await cite.scrollIntoViewIfNeeded();
    const top = await el("dialog").evaluate((e) => e.scrollTop);
    assert.ok(top > 0);
    await cite.click();
    await modal("预处理");
    await act("close");
    await modal("区间求和");
    assert.ok(await el("dialog details.card-source[open]").isVisible());
    assert.ok(
      Math.abs((await el("dialog").evaluate((e) => e.scrollTop)) - top) < 2,
    );
    assert.ok(await cite.evaluate((e) => document.activeElement === e));
    await act("card-origin:note:first");
    await el("dialog mark").waitFor();
    await act("citation:note:a");
    await el("#passage").waitFor();
    await p.keyboard.press("Escape");
    await el("dialog mark").waitFor();
    await act("dialog-back");
    await modal("区间求和");
    await el('dialog [data-act="detail:note:second"]').click();
    await modal("差分");
    await p.mouse.click(3, 3);
    await modal("区间求和");
    await act("edit:note:first");
    await el("dialog input[name=title]").fill("修改草稿");
    await act("dialog-back");
    await act("draft-discard");
    await modal("区间求和");
    await act("practice:note:first");
    await act("flip:note:first");
    await cite.click();
    await modal("预处理");
    await act("close");
    await el(".rating-actions").waitFor();
    await act("close");
    await modal("区间求和");
    await act("close");
    await el("dialog").waitFor({ state: "hidden" });
    await act("notebook:");
    const openNote = async (id) => {
      const folder = el('.notebook-folder[data-folder="数据结构"]');
      await folder.waitFor();
      if (!(await folder.evaluate((node) => node.open)))
        await folder.locator("summary").click();
      await act("notebook-open:note:" + id);
    };
    const mode = (name) => el(".w-md-editor-show-" + name).waitFor();
    const choose = (name) =>
      el(`.w-md-editor-toolbar button[data-name="${name}"]`).click();
    await openNote("a");
    await choose("preview");
    await openNote("b");
    await mode("preview");
    await el(".w-md-editor-preview .note-link").click();
    await el(".reference-reader").waitFor();
    await p.keyboard.press("Escape");
    await mode("preview");
    await p.reload();
    await openNote("a");
    await mode("preview");
    await act("notebook-new");
    await mode("edit");
    await openNote("b");
    await mode("preview");
    for (const m of ["edit", "live", "preview"]) {
      await choose(m);
      await openNote("a");
      await mode(m);
      await openNote("b");
      await mode(m);
    }
    for (const width of [1024, 760, 390, 320]) {
      await p.setViewportSize({ width, height: 710 });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "页面横向溢出 " + width,
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "多层引用、滚动和焦点、编辑取消、翻卡、笔记视图记忆通过",
    );
  } finally {
    await browser.close();
  }
}
