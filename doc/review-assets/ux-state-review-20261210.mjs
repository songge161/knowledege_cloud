// Read-only UI review against the running Vite frontend.
// Every /api/** request is fulfilled from this file; no real application data is touched.
// Run: node doc/review-assets/ux-state-review-20261210.mjs
// Optional: REVIEW_URL=http://127.0.0.1:5178 REVIEW_OUTPUT=/absolute/new-file.json
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const frontend = process.env.REVIEW_URL || "http://127.0.0.1:5178";
const output = process.env.REVIEW_OUTPUT || fileURLToPath(new URL("./ux-state-review-20261210.json", import.meta.url));
const root = new URL("../../", import.meta.url);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const sources = ["src/app/main.js", "src/styles/app.css", "src/features/notebook/view.js", "src/shared/api.js"];
const before = Object.fromEntries(await Promise.all(sources.map(async (path) => [path, sha256(await readFile(new URL(path, root)))])));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const checks = [];
const network = [];
const contexts = [];
const fixtureTime = new Date();
const today = Date.UTC(fixtureTime.getFullYear(), fixtureTime.getMonth(), fixtureTime.getDate()) / 86400000;
const future = new Date(fixtureTime.getTime() + 7 * 86400000).toISOString();

function fixture() {
  const settings = {
    subjects: ["计算机", "计算机 / 数据库"], semantic: false,
    conversations: {}, materialNotebooks: {}, noteLocations: {},
  };
  return {
    mode: "normal", cards: [], settings, sessions: new Map(), sequence: 0,
    requests: [], mockMutations: [], unhandled: [], pageErrors: [],
  };
}
function card(events = []) {
  return {
    schema: "homecc-v1", title: "数据库索引", question: "索引有什么作用？",
    answer: "辅助数据库定位记录。", subjects: ["计算机 / 数据库"],
    events, relations: [], card: { due: future },
  };
}
function notes(state) {
  return [
    { id: "note:ux-settings", notebook_id: "notebook:ux-review", title: "知识云设置", content: JSON.stringify({ schema: "homecc-settings-v1", settings: state.settings }) },
    ...state.cards.map((entry, index) => ({ id: `note:ux-card-${index + 1}`, notebook_id: "notebook:ux-review", title: entry.title || "损坏记录", content: JSON.stringify(entry) })),
  ];
}
async function setup({ mode = "normal", cards = [], hash = "", mobile = false } = {}) {
  const state = fixture();
  state.mode = mode;
  state.cards = cards;
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, serviceWorkers: "block" });
  contexts.push(context);
  // Single catch-all route: APIs can never continue to the backend, even if unknown.
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (!url.pathname.startsWith("/api/")) {
      if (url.origin !== new URL(frontend).origin) return route.abort();
      return route.continue();
    }
    const path = decodeURIComponent(url.pathname.slice(5));
    const method = req.method();
    state.requests.push({ method, path });
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (method !== "GET") state.mockMutations.push({ method, path });
    if (state.mode === "503") return respond({ detail: "审查注入：后端暂时不可用" }, 503);
    if (path === "notebooks" && method === "GET") return respond([{ id: "notebook:ux-review", name: "HomeCC · 知识云 V0" }]);
    if (path === "notes" && method === "GET") return respond(notes(state));
    if (path === "notes/note:ux-settings" && method === "PUT") {
      const record = req.postDataJSON();
      state.settings = JSON.parse(record.content).settings;
      return respond({ id: "note:ux-settings", ...record });
    }
    if (path.startsWith("notes/") && method === "GET") return respond(notes(state).find((entry) => entry.id === path.slice(6)) || {}, 200);
    if (path === "chat/sessions" && method === "POST") {
      const data = req.postDataJSON();
      const id = `chat:ux-${++state.sequence}`;
      const session = { id, title: data.title, notebook_id: data.notebook_id, messages: [] };
      state.sessions.set(id, session);
      return respond(session);
    }
    if (path === "chat/execute" && method === "POST") {
      const data = req.postDataJSON();
      const session = state.sessions.get(data.session_id);
      if (!session) return respond({ detail: "不存在的 Mock 会话" }, 404);
      session.messages.push({ type: "human", content: data.message }, { type: "ai", content: "Mock 回答：" + data.message });
      return respond({ messages: session.messages });
    }
    if (path.startsWith("chat/sessions/") && method === "GET") return respond(state.sessions.get(path.slice(14)) || {}, 200);
    if (path === "sources" && method === "GET") return respond([]);
    state.unhandled.push({ method, path });
    return respond({ detail: `未定义的请求已阻断：${method} ${path}` }, 501);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => state.pageErrors.push(error.message));
  await page.goto(frontend + "/" + hash);
  await page.waitForFunction(() => document.querySelector("main")?.textContent.trim() !== "正在连接 Open Notebook…");
  network.push(state);
  return { page, state };
}
async function check(name, fn) {
  try { checks.push({ name, status: "observed", details: await fn() }); }
  catch (error) { checks.push({ name, status: "verification-error", error: error.stack || error.message }); }
}
async function action(page, act) {
  await page.locator(`[data-act="${act}"]`).first().click();
  await page.locator("body.waiting").waitFor({ state: "detached" });
}
async function conversationOrder(page, selector) {
  return page.locator(`${selector} [data-act^="resume:"]`).evaluateAll((nodes) => nodes.map((node) => ({ action: node.dataset.act, title: node.querySelector("strong")?.textContent })));
}

try {
  for (const [name, cards] of [
    ["review-no-cards", []],
    ["review-future-due-no-today-event", [card()]],
    ["review-completed-today", [card([{ id: "event:ux-today", kind: "记得", day: today, at: fixtureTime.toISOString(), source: "翻卡自评" }])]],
  ]) {
    await check(name, async () => {
      const { page } = await setup({ cards, hash: "#page=" + encodeURIComponent("今日复习") });
      await page.locator('main[data-page="今日复习"]').waitFor();
      const details = await page.locator("main").evaluate((main) => ({
        text: main.innerText,
        message: main.querySelector(".paper")?.innerText,
        empty: main.querySelector(".empty")?.innerText,
        actions: [...main.querySelectorAll("button")].map((button) => ({ text: button.innerText, action: button.dataset.act })),
      }));
      assert.equal(details.actions.some((entry) => entry.action === "review"), false);
      return { fixtureCards: cards.length, hasTodayReview: cards.some((entry) => entry.events.length), ...details };
    });
  }
  await check("startup-backend-503", async () => {
    const { page, state } = await setup({ mode: "503" });
    await page.getByRole("button", { name: "重新连接" }).waitFor();
    return { main: await page.locator("main").innerText(), alerts: await page.locator('[role="alert"]').allTextContents(), requests: state.requests };
  });
  await check("startup-card-schema-error", async () => {
    const broken = { ...card(), question: 42 };
    const { page, state } = await setup({ cards: [broken] });
    await page.getByRole("button", { name: "重新连接" }).waitFor();
    return { injectedError: "homecc-v1 记录 question 为数字", main: await page.locator("main").innerText(), requests: state.requests };
  });
  await check("startup-invalid-hash-page", async () => {
    const invalidHash = "#page=" + encodeURIComponent("不存在的页面") + "&scope=" + encodeURIComponent("不存在的学科");
    const { page } = await setup({ hash: invalidHash });
    await page.locator('main[data-page="知识库"]').waitFor();
    return { inputHash: invalidHash, outputHash: await page.evaluate(() => location.hash), title: await page.locator("main h1").innerText(), notice: await page.locator("#notice").innerText(), main: await page.locator("main").innerText() };
  });
  await check("conversation-recency-after-oldest-followup", async () => {
    const { page, state } = await setup({ hash: "#page=" + encodeURIComponent("提问") + "&scope=" + encodeURIComponent("计算机 / 数据库") });
    await page.locator("#question").waitFor();
    for (let i = 1; i <= 6; i++) {
      if (i > 1) await action(page, "newchat");
      await page.locator("#question").fill(`第 ${i} 个会话`);
      await action(page, "ask");
      await page.locator('[data-act="ask-stop"]').waitFor({ state: "detached" });
      await page.waitForFunction((count) => document.querySelectorAll('.history-panel [data-act^="resume:"]').length === count, i);
    }
    assert.equal(state.sessions.size, 6);
    const historyBefore = await conversationOrder(page, ".history-panel");
    await action(page, "go:知识库");
    const homeBefore = await conversationOrder(page, ".activity-panel");
    await action(page, "go:提问");
    await action(page, "resume:chat:ux-1");
    await page.locator("#question").fill("继续最早的会话：刚刚发生的追问");
    await action(page, "ask");
    await page.locator('[data-act="ask-stop"]').waitFor({ state: "detached" });
    const historyAfter = await conversationOrder(page, ".history-panel");
    await action(page, "go:知识库");
    const homeAfter = await conversationOrder(page, ".activity-panel");
    assert.equal(state.sessions.get("chat:ux-1").messages.length, 4);
    return { createdCount: state.sessions.size, followedUpSession: "chat:ux-1", oldestSessionMessages: state.sessions.get("chat:ux-1").messages.map((message) => message.content), homeBefore, homeAfter, historyBefore, historyAfter, settingsConversationKeys: Object.keys(state.settings.conversations), settingsConversationEntries: Object.values(state.settings.conversations), mockMutationCount: state.mockMutations.length };
  });
  await check("mobile-390-visual-and-tab-order", async () => {
    const { page } = await setup({ mobile: true, hash: "#page=" + encodeURIComponent("提问") + "&scope=" + encodeURIComponent("计算机") });
    await page.locator("#question").waitFor();
    const boxes = await page.evaluate(() => {
      const selectors = { scope: ".chat-rail .scope", primary: ".chat-primary", newchat: '[data-act="newchat"]', question: "#question", send: '[data-act="ask"]', scopeSwitch: '[data-act="pickscope:chat-subject"]' };
      return Object.fromEntries(Object.entries(selectors).map(([name, selector]) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return [name, { x: box.x, y: box.y, width: box.width, height: box.height }];
      }));
    });
    await page.locator('[data-act="newchat"]').focus();
    const keyboardOrder = [];
    for (let index = 0; index < 5; index++) {
      keyboardOrder.push(await page.evaluate(() => ({ tag: document.activeElement.tagName, action: document.activeElement.dataset.act || null, id: document.activeElement.id || null, text: document.activeElement.innerText || document.activeElement.getAttribute("aria-label") })));
      await page.keyboard.press("Tab");
    }
    const viewport = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.body.scrollWidth }));
    return { boxes, keyboardOrder, viewport, scopeVisuallyBeforePrimary: boxes.scope.y < boxes.primary.y, domScopeAfterPrimary: await page.evaluate(() => Boolean(document.querySelector(".chat-primary").compareDocumentPosition(document.querySelector(".chat-rail .scope")) & Node.DOCUMENT_POSITION_FOLLOWING)) };
  });
} finally {
  const after = Object.fromEntries(await Promise.all(sources.map(async (path) => [path, sha256(await readFile(new URL(path, root)))])));
  const report = {
    generatedAt: new Date().toISOString(), frontend, fixtureTime: fixtureTime.toISOString(),
    isolation: { everyApiRequestMocked: true, unknownApisBlocked: true, realDataMutations: 0, unhandledMockRequests: network.flatMap((state) => state.unhandled), browserPageErrors: network.flatMap((state) => state.pageErrors), mockMutationTotal: network.reduce((sum, state) => sum + state.mockMutations.length, 0) },
    sourceHashesBefore: before, sourceHashesAfter: after, sourceFilesChangedDuringRun: sources.filter((path) => before[path] !== after[path]), checks,
  };
  for (const context of contexts) await context.close();
  await browser.close();
  await writeFile(output, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ output, checks: checks.map(({ name, status, error }) => ({ name, status, error })), isolation: report.isolation, sourceFilesChangedDuringRun: report.sourceFilesChangedDuringRun }, null, 2));
  if (checks.some((entry) => entry.status === "verification-error") || report.isolation.unhandledMockRequests.length) process.exitCode = 1;
}
