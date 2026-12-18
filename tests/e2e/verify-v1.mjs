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
  name: "知识云 V1 验证 · 临时",
  description: "自动验证后清理",
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(90000);
  await page.route("**/api/notebooks", async (route) => {
    if (route.request().method() === "GET")
      await route.fulfill({ json: [{ ...book, name: "HomeCC · 知识云 V0" }] });
    else await route.continue();
  });
  const click = async (text) => {
    await page.getByText(text, { exact: true }).first().click();
    await page.locator("body.waiting").waitFor({ state: "detached" });
  };
  await page.goto(ui);
  await page.locator("#search").waitFor();
  await click("学科管理");
  await click("新建学科");
  await page.fill("[name=path]", "计算机");
  await click("保存");
  await page.click('[data-act="module:计算机"]');
  await page.locator("body.waiting").waitFor({ state: "detached" });
  await click("新建分类");
  await page.fill("[name=path]", "数据库");
  await click("保存");
  await click("手动收录");
  for (const [name, value] of Object.entries({
    title: "缓存穿透",
    q: "什么是缓存穿透？",
    a: "查询不存在的数据，缓存未命中并反复访问数据库。",
  }))
    await page.fill("[name=" + name + "]", value);
  await page.check('input[name=subjects][value="计算机 / 数据库"]');
  await click("确认保存");
  await page.reload();
  await page.getByText("缓存穿透", { exact: true }).waitFor();
  await click("缓存穿透");
  await click("翻卡练习");
  await click("显示答案");
  await click("记得");
  await click("提问");
  await page.fill("#question", "缓存穿透是什么来着");
  await click("忘记了");
  await click("遗忘记录");
  await page.getByText("1 天确认遗忘").waitFor();
  await click("缓存穿透");
  await page.getByText("撤销这条记录", { exact: true }).first().click();
  await page.locator("body.waiting").waitFor({ state: "detached" });
  await page.getByText("忘记了（已撤销）").waitFor();
  await page.keyboard.press("Escape");
  await click("知识库");
  await click("缓存穿透");
  await click("AI 自测");
  await page.locator('input[name="type"][value="written"]').check();
  await page.locator('input[name="count"][value="1"]').check();
  await click("生成自测");
  await page.locator('textarea[name="answer-0"]').waitFor();
  await page.fill(
    'textarea[name="answer-0"]',
    "查询不存在的数据，缓存不能命中，持续请求数据库。",
  );
  await click("提交整套答案");
  await page.getByText("自测结果", { exact: true }).waitFor();
  await click("记得");
  await page.getByText("查看 1 道自测题", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await click("学科管理");
  await page.click('[data-act="module:计算机"]');
  await page.locator("body.waiting").waitFor({ state: "detached" });
  await click("调整名称或位置");
  await page.fill("[name=path]", "计算机科学");
  await click("保存");
  const notes = await request("notes?notebook_id=" + book.id);
  const note = await request(
    "notes/" + notes.find((n) => n.title === "缓存穿透").id,
  );
  const saved = JSON.parse(note.content);
  assert(saved.subjects.includes("计算机科学 / 数据库"));
  assert.equal(saved.events.filter((e) => e.voided).length, 1);
  assert.equal(saved.card.reps, 2);
  assert.equal(saved.quizSets.length, 1);
  assert.equal(saved.quizSets[0].results.length, 1);
  const quiz = saved.events.find((event) => event.quizId);
  assert.equal(quiz.quizResults.length, 1);
  assert.equal(quiz.quizResults[0].type, "written");
  assert.equal(
    saved.events.filter((event) => event.quizId === quiz.quizId).length,
    1,
  );
  await click("知识库");
  await page.screenshot({ path: "/tmp/knowledge-cloud-v1.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  assert.deepEqual(errors, []);
  console.log(
    "真实 API 保存、重载、学科迁移、学习记录撤销、FSRS 回放与移动布局通过",
  );
} finally {
  await browser.close();
  const notes = await request("notes?notebook_id=" + book.id);
  for (const n of notes) await request("notes/" + n.id, undefined, "DELETE");
  await request("notebooks/" + book.id, undefined, "DELETE");
  console.log("临时测试笔记本已清理");
}
