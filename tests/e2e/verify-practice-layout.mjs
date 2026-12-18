import assert from "node:assert/strict";
import { chromium, webkit, firefox } from "playwright-core";

const origin = process.env.REVIEW_URL || "http://127.0.0.1:5180";
const settings = {
  subjects: ["英语", "英语 / 测试1"],
  mistakes: Array.from({ length: 3 }, (_, index) => ({
    folder: "英语 / 测试1",
    status: "待巩固",
    source: "manual",
    history: [],
    scopes: [],
    question: {
      uid: "q" + index,
      type: "written",
      question: "英文题目" + index,
      answer: "参考答案",
    },
  })),
};
const notes = [
  {
    id: "note:paper",
    updated: "v1",
    content: JSON.stringify({
      schema: "homecc-scope-quiz-v1",
      quiz: {
        id: "paper",
        title: "词汇自测",
        createdAt: "2026-01-01T12:00:00Z",
        scopes: ["英语"],
        type: "written",
        questions: [{ type: "written", question: "测试", answer: "答案" }],
      },
    }),
  },
  {
    id: "note:settings",
    updated: "v1",
    content: JSON.stringify({ schema: "homecc-settings-v1", settings }),
  },
];

for (const engine of [chromium, webkit, firefox]) {
  if (process.env.BROWSER && process.env.BROWSER !== engine.name()) continue;
  const browser = await engine.launch(
    engine === chromium ? { channel: "chrome" } : {},
  );
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 744 },
      hasTouch: true,
    });
    page.setDefaultTimeout(5000);
    let renamed;
    await page.route("**/api/**", (route) => {
      if (route.request().method() === "PUT") {
        const data = route.request().postDataJSON();
        renamed = JSON.parse(data.content).quiz.title;
        return route.fulfill({ json: { id: "note:paper", updated: "v2" } });
      }
      const path = new URL(route.request().url()).pathname;
      const json =
        path === "/api/notebooks"
          ? [{ name: "HomeCC · 知识云 V0", id: "notebook:review" }]
          : path === "/api/notes"
            ? notes
            : path === "/api/health"
              ? { status: "ok", backend: "homecc" }
              : [];
      return route.fulfill({ json });
    });
    const nativePrompts = [];
    page.on("dialog", async (dialog) => {
      nativePrompts.push(dialog.type());
      await dialog.dismiss();
    });
    await page.goto(origin + "/#scope=" + encodeURIComponent("英语"));
    for (const action of ["quizscope:英语", "qw-tab:book", "qw-custom"])
      await page.locator(`[data-act="${action}"]`).click();
    const picker = page.locator(".practice-picker");
    await picker.getByLabel("按目录选择").check();
    await picker.locator("summary").click();
    await picker.getByLabel("AI 智能选题").check();
    const amount = picker.getByLabel("题量");
    await picker.getByLabel("减少一道题").click();
    assert.equal(await amount.inputValue(), "2");
    await picker.getByLabel("增加一道题").click();
    assert.equal(await amount.inputValue(), "3");
    assert.ok(await picker.getByLabel("增加一道题").isDisabled());
    async function checkLayout(description) {
      const layout = await picker.evaluate((dialog) => {
        const box = (selector) =>
          dialog.querySelector(selector).getBoundingClientRect();
        const footer = box("footer");
        const input = box("#practice-count");
        const button = box("[type=submit]");
        const visible = (rect) =>
          rect.top >= 0 &&
          rect.bottom <= innerHeight &&
          rect.left >= 0 &&
          rect.right <= innerWidth;
        const hit = (rect) =>
          document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
        return {
          count: visible(input) && hit(input)?.id === "practice-count",
          action: visible(button) && hit(button)?.type === "submit",
          overlap:
            input.bottom > button.top &&
            input.right > button.left &&
            input.left < button.right,
          footer: visible(footer),
          overflow: dialog.scrollWidth > dialog.clientWidth + 1,
        };
      });
      assert.deepEqual(
        layout,
        {
          count: true,
          action: true,
          overlap: false,
          footer: true,
          overflow: false,
        },
        description,
      );
    }
    for (const [width, height] of [
      [1280, 744],
      [519, 707],
      [390, 680],
      [320, 568],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      const size = `${engine.name()}-${width}x${height}`;
      await picker.getByLabel("随机选题").check();
      await picker.getByLabel("AI 智能选题").check();
      const promptVisible = await picker.evaluate((dialog) => {
        const content = dialog
          .querySelector(".pp-scroll")
          .getBoundingClientRect();
        const prompt = dialog
          .querySelector(".pp-prompt textarea")
          .getBoundingClientRect();
        const hint = dialog.querySelector(".pp-help").getBoundingClientRect();
        return (
          prompt.top >= content.top - 1 && hint.bottom <= content.bottom + 1
        );
      });
      assert.ok(promptVisible, size + " AI requirement and hint");
      if (process.env.HCC_SCREENSHOTS)
        await picker.screenshot({ path: "/tmp/pp-" + size + ".png" });
      await checkLayout(size);
      await picker.getByLabel("选题要求").fill("优先练习易混词");
      await amount.fill("4");
      await picker.getByRole("alert").filter({ hasText: "整数" }).waitFor();
      await checkLayout(size + " invalid count");
      await picker.getByRole("button", { name: "全部", exact: true }).click();
      assert.equal(await amount.inputValue(), "3");
      assert.ok(await picker.locator("button[type=submit]").isEnabled());
      await checkLayout(size + " all");
    }
    await picker.getByRole("button", { name: "取消" }).click();
    await page.setViewportSize({ width: 1280, height: 744 });
    await page.locator('[data-act="qw-entry:q0"]').click();
    await page.locator('[data-act="qw-remove:q0"]').click();
    const decision = page.locator("dialog.decision");
    await decision.getByText("移出错题本？").waitFor();
    await page.keyboard.press("Escape");
    await decision.waitFor({ state: "detached" });
    await page.locator('[data-act="qw-tab:design"]').first().click();
    const kind = page.locator("#qd-form select[name=kind]");
    const menu = page.locator(".option-menu");
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 660 });
      if (width === 360) await kind.tap();
      else await kind.click();
      await menu.waitFor();
      const rect = await menu.boundingBox();
      assert.ok(
        rect.x >= 0 &&
          rect.x + rect.width <= width &&
          rect.y >= 0 &&
          rect.y + rect.height <= 660,
      );
      if (process.env.HCC_SCREENSHOTS)
        await page.screenshot({
          path: `/tmp/kc-menu-${engine.name()}-${width}.png`,
        });
      await menu.getByRole("option", { name: "多选题" }).click();
      assert.equal(await kind.inputValue(), "multiple");
      await kind.press("Enter");
      await menu.waitFor();
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
      assert.equal(await kind.inputValue(), "multiple");
      await kind.press("Space");
      await page.keyboard.press("Home");
      await page.keyboard.press("Enter");
      assert.equal(await kind.inputValue(), "single");
      const question = page.locator("#qd-form textarea[name=question]");
      await question.fill("保留这份草稿");
      const clear = page.locator('[data-editor="clear"]');
      await clear.click();
      await decision.waitFor();
      if (process.env.HCC_SCREENSHOTS)
        await page.screenshot({
          path: `/tmp/kc-decision-${engine.name()}-${width}.png`,
        });
      await decision.getByText("取消").click();
      await decision.waitFor({ state: "detached" });
      assert.equal(await question.inputValue(), "保留这份草稿");
      await clear.click();
      await decision.getByRole("button", { name: "清空草稿" }).click();
      await decision.waitFor({ state: "detached" });
      assert.equal(await question.inputValue(), "");
    }
    await page.locator('[data-act="qw-tab:papers"]').first().click();
    await page.locator('[data-act="qw-rename:paper"]').click();
    const title = decision.getByLabel("试卷名称");
    assert.equal(await title.inputValue(), "词汇自测");
    await title.fill("   ");
    assert.ok(await decision.getByText("保存名称").isDisabled());
    await title.fill("词汇练习");
    await title.press("Enter");
    await page
      .locator("#qw-results")
      .getByText(/词汇练习/)
      .waitFor();
    assert.equal(renamed, "词汇练习");
    assert.deepEqual(nativePrompts, []);
    console.log(
      engine.name(),
      "自主选题弹窗在 5 种尺寸下的题量、提示和按钮布局通过，菜单与确认框交互通过",
    );
  } finally {
    await browser.close();
  }
}
