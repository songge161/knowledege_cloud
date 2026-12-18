// Historical round-2 fixture, corrected after evidence review.
// R2-10 is a negative control: an unlinked card must not update settings.
// It does NOT reproduce a failed migration; use migration-boundary-review.mjs for that.
// R2-11 records initial order only, without exercising a follow-up.
// Every /api/** request is intercepted.
// Run: node doc/review-assets/audit-round2-extra.mjs
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const out = fileURLToPath(new URL("./", import.meta.url));
const origin = process.env.REVIEW_URL || "http://127.0.0.1:5178";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const contexts = [];
const checks = [];
const schema = "homecc-v1";

function fixture() {
  const settings = {
    subjects: ["计算机", "计算机 / 缓存", "计算机 / 数据结构"],
    semantic: false,
    materialNotebooks: {
      "计算机 / 缓存": "notebook:materials",
      "计算机 / 数据结构": "notebook:materials",
    },
    noteLocations: {
      "note:answer": { scope: "计算机 / 缓存", book: "notebook:materials" },
    },
    answerNotes: {},
    conversations: Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [
        "chat:" + i,
        { id: "chat:" + i, title: "会话 " + i, subject: "计算机 / 缓存" },
      ]),
    ),
  };
  const cards = [
    {
      id: "note:cache2",
      title: "缓存穿透的防护",
      question: "缓存穿透如何防护？",
      answer: "用布隆过滤器和缓存空值。",
      subjects: ["计算机 / 缓存"],
    },
  ].map((card) => ({ ...card, schema, events: [], relations: [] }));
  return {
    settings,
    notes: [
      {
        id: "note:config",
        title: "知识云设置",
        notebook_id: "notebook:review",
        content: JSON.stringify({ schema: "homecc-settings-v1", settings }),
      },
      ...cards.map((card) => ({
        id: card.id,
        title: card.title,
        notebook_id: "notebook:review",
        content: JSON.stringify(card),
      })),
    ],
    failSettingsPut: false,
    failureHits: 0,
    writes: [],
  };
}

async function setup(hash = "") {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  contexts.push(context);
  const state = fixture();
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await context.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname.replace(/^\/api\//, ""));
    const method = req.method();
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (method !== "GET") state.writes.push({ path, method });
    if (path === "notebooks" && method === "GET")
      return respond([
        { id: "notebook:review", name: "HomeCC · 知识云 V0" },
        { id: "notebook:materials", name: "HomeCC 资料" },
      ]);
    if (path === "notes" && method === "GET")
      return respond(
        state.notes.filter(
          (note) => note.notebook_id === url.searchParams.get("notebook_id"),
        ),
      );
    if (path.startsWith("notes/") && method === "GET")
      return respond(
        state.notes.find((note) => note.id === path.slice(6)) || {},
        200,
      );
    if (path === "notes" && method === "POST") {
      const record = { ...req.postDataJSON(), id: `note:created-${state.notes.length}` };
      state.notes.push(record);
      return respond(record);
    }
    if (path.startsWith("notes/") && method === "PUT") {
      if (state.failSettingsPut && path === "notes/note:config") {
        state.failureHits++;
        return respond({ detail: "injected settings failure" }, 500);
      }
      const record = state.notes.find((note) => note.id === path.slice(6));
      if (!record) return respond({}, 404);
      Object.assign(record, req.postDataJSON());
      return respond(record);
    }
    if (path === "sources") return respond([]);
    return respond({ detail: `Unmocked blocked ${method} ${path}` }, 501);
  });
  await page.goto(origin + hash);
  await page.locator("main").waitFor();
  return { page, state };
}

async function click(page, action) {
  await page.locator(`[data-act="${action}"]`).first().click();
  await page.locator("body.waiting").waitFor({ state: "detached" });
}

try {
  {
    const { page, state } = await setup();
    await click(page, "detail:note:cache2");
    await click(page, "edit:note:cache2");
    await page
      .locator('input[name="subjects"][value="计算机 / 缓存"]')
      .uncheck();
    await page
      .locator('input[name="subjects"][value="计算机 / 数据结构"]')
      .check();
    state.failSettingsPut = true;
    await click(page, "save:note:cache2");
    const cardSubjects = JSON.parse(
      state.notes.find((note) => note.id === "note:cache2").content,
    ).subjects;
    const settingsWriteAttempts = state.writes.filter(
      ({ path, method }) => path === "notes/note:config" && method === "PUT",
    ).length;
    const notice = await page.locator("#notice").textContent();
    assert.deepEqual(cardSubjects, ["计算机 / 数据结构"]);
    assert.equal(settingsWriteAttempts, 0);
    assert.equal(state.failureHits, 0);
    assert.equal(await page.locator("dialog").evaluate((el) => el.open), false);
    assert.equal(notice, "已保存");
    checks.push({
      name: "R2-10 无关联笔记卡片的正常保存（负对照）",
      status: "negative-control-confirmed",
      details: { cardSubjects, settingsWriteAttempts, failureHits: state.failureHits, notice },
      correction: "旧结果错误地标成迁移失败已复现；该夹具没有关联来源笔记，设置失败注入实际未命中，不能支持 P1-C/P2-F。",
    });
  }
  {
    const { page } = await setup("#page=提问&scope=计算机%20%2F%20缓存");
    const order = await page
      .locator('.history-panel [data-act^="resume:"]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.act));
    assert.deepEqual(order, [5, 4, 3, 2, 1, 0].map((n) => "resume:chat:" + n));
    checks.push({
      name: "R2-11 仅观察夹具的初始会话顺序",
      status: "observation-only",
      details: { historyOrder: order, followupPerformed: false },
      limitation: "该场景没有发送追问，不能单独证明续聊后顺序不变；活动排序见 ux-state-review-20261210.json。",
    });
  }
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
  await writeFile(
    out + "audit-results-round2-extra.json",
    JSON.stringify({ generatedAt: new Date().toISOString(), frontend: origin, checks }, null, 2) + "\n",
  );
}
console.log(JSON.stringify(checks, null, 1));
