import assert from "node:assert/strict";
import { chromium, webkit, firefox } from "playwright-core";

const origin = process.env.REVIEW_URL || "http://127.0.0.1:5180";
const many = (fn) => Array.from({ length: 59 }, (_, i) => fn(i));
const note = (id, data) => ({
  id,
  updated: "v1",
  content: JSON.stringify(data),
});
const question = (i) => ({
  type: "written",
  uid: "q" + i,
  question: "问题" + i,
  answer: "答案",
});
const dates = ["2026-12-16T00:01:00+08:00", "2026-12-15T23:59:00+08:00"];
const notes = [
  note("settings", {
    schema: "homecc-settings-v1",
    settings: {
      subjects: ["英语"],
      materialNotebooks: { 英语: "library" },
      conversations: Object.fromEntries(
        many((i) => [
          "chat" + i,
          { id: "chat" + i, title: "对话" + i, subject: "英语" },
        ]),
      ),
      mistakes: many((i) => ({
        folder: "英语",
        status: "待巩固",
        source: "manual",
        history: [],
        scopes: [],
        question: question(i),
      })),
    },
  }),
  ...many((i) =>
    note("card" + i, {
      schema: "homecc-v1",
      title: "词汇" + i,
      question: "问题" + i,
      answer: "答案",
      subjects: ["英语"],
      events: [],
    }),
  ),
  ...many((i) =>
    note("p" + i, {
      schema: "homecc-scope-quiz-v1",
      quiz: {
        id: "p" + i,
        title: "词汇测试" + i,
        type: "written",
        scopes: ["英语"],
        createdAt: dates[i % 2],
        modifiedAt: dates[1 - (i % 2)],
        questions: [question(i)],
      },
    }),
  ),
];
for (const engine of [chromium, webkit, firefox]) {
  const browser = await engine.launch(
    engine === chromium ? { channel: "chrome" } : {},
  );
  try {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 720 },
      timezoneId: "Asia/Shanghai",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(5000);
    let saved, payload;
    await page.route("**/api/**", (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      let json = [];
      if (path === "/api/notebooks")
        json = [{ name: "HomeCC · 知识云 V0", id: "book" }];
      if (path === "/api/health") json = { backend: "homecc", status: "ok" };
      if (path === "/api/notes") {
        json =
          new URL(req.url()).searchParams.get("notebook_id") === "library"
            ? many((i) => ({ id: "n" + i, title: "笔记" + i, updated: "v1" }))
            : notes;
        if (req.method() === "POST") {
          saved = JSON.parse(req.postDataJSON().content).quiz;
          json = { id: "new", updated: "v1" };
        }
      }
      if (path === "/api/notes/n56")
        json = { id: "n56", title: "笔记56", content: "已展开的列表", updated: "v1" };
      if (path === "/api/chat/sessions") json = { id: "chat" };
      if (path === "/api/chat/execute") {
        payload = JSON.parse(req.postDataJSON().message.split("\n").at(-1));
        json = {
          messages: [
            {
              type: "ai",
              content: JSON.stringify({
                questions: [{ ...question(1), cardRefs: [1, 2] }],
              }),
            },
          ],
        };
      }
      return route.fulfill({ json });
    });
    const loc = (selector) => page.locator(selector);
    const act = (key) => loc(`[data-act="${key}"]`).first().click();
    const more = async (selector) => {
      const rows = loc(selector);
      assert.equal(await rows.count(), 24);
      for (const index of [47, 58]) {
        await rows.last().scrollIntoViewIfNeeded();
        await rows.nth(index).waitFor({ state: "attached" });
      }
      assert.equal(await rows.count(), 59);
    };
    await page.goto(origin + "/#page=" + encodeURIComponent("提问"));
    await loc("#conversation-list .conversation-row").first().waitFor();
    await more("#conversation-list .conversation-row");
    await page.goto(
      origin + "/#" + new URLSearchParams({ page: "笔记本", scope: "英语" }),
    );
    await loc("#notebook-results .notebook-row").first().waitFor();
    await more("#notebook-results .notebook-row");
    const list = loc("#notebook-results");
    await loc('[data-act="notebook-open:n56"]').scrollIntoViewIfNeeded();
    const offset = await list.evaluate((node) => node.scrollTop);
    assert.ok(offset > 0);
    await act("notebook-open:n56");
    await loc(".notebook-row.active").waitFor();
    assert.equal(await loc("#notebook-results .notebook-row").count(), 59);
    assert.ok(Math.abs((await list.evaluate((node) => node.scrollTop)) - offset) < 2);
    await act("notebook-manage");
    await loc("#notebook-select-all").check();
    assert.match(await loc(".notebook-management-count").textContent(), /59/);
    await more("#notebook-results .notebook-row");
    assert.equal(await loc("#notebook-results input:checked").count(), 59);
    await loc("#notebook-query").fill("笔记56");
    await loc("#notebook-select-all").uncheck();
    assert.match(await loc(".notebook-management-count").textContent(), /58/);
    await page.goto(origin + "/#page=" + encodeURIComponent("卡片库"));
    await loc(".knowledge-card").first().waitFor();
    await more(".knowledge-card");
    await loc("#card-library-search").fill("词汇58");
    assert.equal(await loc(".knowledge-card").count(), 1);
    await page.goto(origin + "/#scope=" + encodeURIComponent("英语"));
    await act("quizscope:英语");
    await act("qw-tab:design");
    const field = loc("#qd-form textarea[name=question]");
    await field.fill("题图草稿");
    const file = loc("#qd-form input[type=file]");
    await file.dispatchEvent("cancel", { bubbles: true, cancelable: false });
    assert.ok(await field.isVisible());
    assert.equal(await field.inputValue(), "题图草稿");
    await act("qw-tab:papers");
    const papers = "#qw-results .qw-row";
    await loc(papers).first().waitFor();
    if (process.env.HCC_SCREENSHOTS)
      await page.screenshot({ path: "/tmp/kc-days.png" });
    await more(papers);
    assert.equal(await loc(".qw-day").count(), 2);
    assert.match(await loc(".qw-day").first().textContent(), /12月16日.*30 份/);
    assert.match(await loc(".qw-day").last().textContent(), /12月15日.*29 份/);
    await loc("input[name=day]").fill("2026-12-15");
    assert.match(await loc(".qw-count").textContent(), /29 份/);
    await page.setViewportSize({ width: 375, height: 690 });
    if (process.env.HCC_SCREENSHOTS)
      await page.screenshot({ path: "/tmp/kc-days-mobile.png" });
    assert.ok(
      await loc(".qw-body").evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    );
    await act("qw-tab:book");
    await loc("#qw-all").check();
    assert.match(await loc('[data-act="qw-practice"]').textContent(), /59/);
    await act("qw-custom");
    assert.match(await loc(".pp-total").textContent(), /59/);
    await loc(".practice-picker [data-dismiss]").first().click();
    await more(".qw-pick");
    assert.equal(await loc(".qw-pick:checked").count(), 59);
    await loc(".qw-pick").last().uncheck();
    assert.match(await loc('[data-act="qw-practice"]').textContent(), /58/);
    await act("qw-tab:start");
    await loc("[name=selection][value=manual]").check();
    await more("#quiz-card-options input");
    await loc("[data-card=card58]").check();
    await loc("[data-card=card0]").check();
    await loc("[name=type][value=written]").check();
    await loc("select[name=count]").selectOption("1");
    await act("quizstart:scope:英语");
    await loc(".quiz-sheet-question").first().waitFor();
    assert.equal(payload.cards.length, 2);
    assert.equal(payload.totalQuestions, 1);
    assert.equal(saved.questions.length, 1);
    assert.deepEqual(saved.questions[0].cardIds, ["card58", "card0"]);
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "题图取消、多卡单题、59 项触底加载、全选、跨日筛选通过",
    );
  } finally {
    await browser.close();
  }
}
