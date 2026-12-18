import { chromium, firefox, webkit } from "playwright-core";
import assert from "node:assert/strict";

const origin = process.env.REVIEW_URL || "http://127.0.0.1:5180";
for (const engine of [chromium, webkit, firefox]) {
  const browser = await engine.launch(
    engine === chromium ? { channel: "chrome" } : {},
  );
  try {
    const page = await browser.newPage({
      viewport: { width: 1180, height: 810 },
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/**", (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== "GET") {
        errors.push(path);
        return route.abort();
      }
      return route.fulfill({
        json: path === "/api/health" ? { status: "ok" } : [],
      });
    });
    const el = (s) => page.locator(s);
    const toggle = el(".nav-toggle");
    const directory = el(".directory-toggle");
    const list = el(".notebook-list");
    const editor = el('[aria-label="笔记正文"]');
    const sheetWidth = async () =>
      (await el(".notebook-sheet").boundingBox()).width;
    const expanded = async (button, expected) =>
      assert.equal(
        await button.getAttribute("aria-expanded"),
        String(expected),
      );
    const resize = async (width) => {
      await page.setViewportSize({ width, height: 790 });
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "horizontal overflow at " + width,
      );
    };
    await page.goto(origin + "/#" + new URLSearchParams({ page: "笔记本" }));
    await el('[data-act="notebook-new"]').click();
    await editor.fill("测试草稿");
    await el("#notebook-query").fill("线性表");
    const initial = await sheetWidth();
    await toggle.press("Enter");
    await expanded(toggle, false);
    assert.ok((await sheetWidth()) > initial + 160);
    await el("aside nav button.active").hover();
    assert.equal(
      await el("aside nav button.active .nav-label").evaluate(
        (e) => getComputedStyle(e).opacity,
      ),
      "1",
    );
    await directory.click();
    await expanded(directory, false);
    assert.ok(await list.isHidden());
    const available = (await el(".notebook-layout").boundingBox()).width;
    assert.ok(Math.abs((await sheetWidth()) - available) <= 1);
    await page.reload();
    await editor.waitFor();
    await expanded(toggle, false);
    await expanded(directory, false);
    await directory.click();
    await el("#notebook-query").fill("查找");
    await directory.click();
    await directory.click();
    assert.equal(await el("#notebook-query").inputValue(), "查找");
    await directory.click();
    for (const width of [1050, 930, 761, 760, 390, 320]) {
      await resize(width);
      await expanded(toggle, width <= 760);
      await expanded(directory, width <= 760);
    }
    await toggle.click();
    await directory.click();
    assert.ok(await el("aside nav").isHidden());
    assert.ok(await list.isHidden());
    await toggle.click();
    await directory.click();
    assert.ok(await list.isVisible());
    assert.ok(await el("aside nav").isVisible());
    await resize(1180);
    await expanded(toggle, false);
    await expanded(directory, false);
    assert.equal(await editor.inputValue(), "测试草稿");
    await el('aside [data-act="go:提问"]').click();
    await el("#question").fill("问题草稿");
    await toggle.click();
    assert.equal(await el("#question").inputValue(), "问题草稿");
    await expanded(toggle, true);
    assert.deepEqual(errors, []);
    console.log(engine.name(), "导航、目录、跨尺寸独立记忆和草稿保留通过");
  } finally {
    await browser.close();
  }
}
