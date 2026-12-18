// Run: node doc/review-assets/migration-boundary-review.mjs
// Existing :5178 frontend only. Every API request is mocked; unknown requests blocked.
// This script writes only itself's sibling migration-boundary-review.json.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const origin = "http://127.0.0.1:5178";
const root = new URL("../../", import.meta.url);
const resultPath = fileURLToPath(new URL("./migration-boundary-review.json", import.meta.url));
const source = "计算机 / 缓存";
const destination = "计算机 / 数据结构";
const cardId = "note:migration-card";
const materialId = "note:migration-source";
const configId = "note:config";
const bookId = "notebook:review";
const materialBook = "notebook:materials";
const sourcePaths = [
  "src/shared/model.js", "src/features/classification/classify.js", "src/features/quiz/quiz.js",
  "src/features/notebook/editor.css", "src/features/notebook/placement.js", "src/shared/dom.js",
  "src/features/library/library.js", "src/features/notebook/MarkdownEditor.jsx",
  "src/features/notebook/view.js", "src/features/notebook/management.js", "src/features/study/study.js",
  "src/features/knowledge/similarity.js", "src/features/knowledge/duplicate-warning.js",
  "src/features/knowledge/card-search.js", "src/features/knowledge/card-draft.js",
  "src/shared/api.js", "src/shared/markdown.js", "src/styles/app.css",
  "src/features/study/preferences.js", "src/app/main.js",
];
const hashes = async () => Object.fromEntries(await Promise.all(sourcePaths.map(async path => [
  path, createHash("sha256").update(await readFile(new URL(path, root))).digest("hex"),
])));
const before = await hashes();
const results = [];
const contexts = new Set();
let browser;
let fatalError;
let after;

function fixture() {
  const settings = {
    subjects: ["计算机", source, destination], semantic: false,
    materialNotebooks: { [source]: materialBook },
    noteLocations: { [materialId]: { scope: source, book: materialBook } },
    conversations: {}, answerNotes: {},
  };
  const card = {
    id: cardId, title: "缓存穿透", question: "什么是缓存穿透？",
    answer: "查询不存在的数据。", subjects: [source], schema: "homecc-v1",
    sourceNoteId: materialId, events: [], relations: [],
  };
  const stamp = "2026-12-10T07:00:00.000Z";
  return {
    notes: [
      { id: configId, title: "知识云设置", notebook_id: bookId, content: JSON.stringify({ schema: "homecc-settings-v1", settings }), updated: stamp },
      { id: cardId, title: card.title, notebook_id: bookId, content: JSON.stringify(card), updated: stamp },
      { id: materialId, title: "来源笔记", notebook_id: materialBook, content: "隔离 Mock 的来源正文。", updated: stamp },
    ],
    trace: [], pageErrors: [], unexpectedApi: [], blockedExternal: [],
    apiRequestsIntercepted: 0, continuedApiRequests: 0, sequence: 0,
    failure: undefined,
  };
}
const readCard = state => JSON.parse(state.notes.find(note => note.id === cardId).content);
const readSettings = state => JSON.parse(state.notes.find(note => note.id === configId).content).settings;
const writes = state => state.trace.filter(entry => entry.method !== "GET");
const snapshot = state => ({ card: readCard(state), settings: readSettings(state) });
const writeSummary = entries => entries.map(({ method, path, status }) => ({ method, path, status }));

async function mock(route, state) {
  const request = route.request();
  const url = new URL(request.url());
  if (!url.pathname.startsWith("/api/") && url.pathname !== "/api") {
    if (url.origin === origin) return route.continue();
    state.blockedExternal.push(request.url());
    return route.abort("blockedbyclient");
  }
  state.apiRequestsIntercepted++;
  const path = decodeURIComponent(url.pathname.slice(5));
  const method = request.method();
  const body = request.postData() ? request.postDataJSON() : undefined;
  const entry = { method, path, ...(body ? { body } : {}) };
  state.trace.push(entry);
  const reply = (json, status = 200) => {
    entry.status = status;
    return route.fulfill({ status, json: structuredClone(json) });
  };
  if (path === "notebooks" && method === "GET") return reply([
    { id: bookId, name: "HomeCC · 知识云 V0" }, { id: materialBook, name: "HomeCC 资料" },
  ]);
  if (path === "notes" && method === "GET" && [bookId, materialBook].includes(url.searchParams.get("notebook_id"))) {
    return reply(state.notes.filter(note => note.notebook_id === url.searchParams.get("notebook_id")));
  }
  if (path.startsWith("notes/") && method === "GET") {
    const note = state.notes.find(note => note.id === path.slice(6));
    if (note) return reply(note);
  }
  if ([`notes/${configId}`, `notes/${cardId}`].includes(path) && method === "PUT") {
    const note = state.notes.find(note => note.id === path.slice(6));
    if (state.failure?.noteId === note.id && state.failure.remaining > 0) {
      state.failure.remaining--;
      state.failure.hits++;
      state.failure.requestBody = structuredClone(body);
      return reply({ detail: `Mock：${note.id === configId ? "最后一步设置" : "卡片"}写入失败` }, 500);
    }
    Object.assign(note, body, { updated: new Date(Date.UTC(2026, 11, 10, 8, 0, ++state.sequence)).toISOString() });
    return reply(note);
  }
  state.unexpectedApi.push({ method, path });
  return reply({ detail: `Blocked unmocked API: ${method} ${path}` }, 501);
}
async function pageFor(state, pageName) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  contexts.add(context);
  await context.route("**/*", route => mock(route, state));
  await context.routeWebSocket("**", socket => socket.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => state.pageErrors.push(error.message));
  await page.goto(origin + "#" + new URLSearchParams({ page: pageName, scope: source }));
  await page.locator(pageName === "学科管理" ? "#manager-search" : "#search").waitFor();
  return page;
}
async function click(page, action) {
  await page.locator(`[data-act="${action}"]`).first().click();
  await page.locator("body.waiting").waitFor({ state: "detached" });
}
async function ui(page, action) {
  const button = page.locator(`[data-act="${action}"]`).first();
  const dialogOpen = await page.locator("dialog[open]").count() === 1;
  return {
    dialogOpen,
    dialogError: dialogOpen ? await page.locator("dialog[open] [role=alert]").textContent() : "",
    notice: await page.locator("#notice").textContent(),
    retryButtonVisible: await button.isVisible(),
    retryButtonEnabled: await button.isEnabled().catch(() => false),
    checkedSubjects: await page.locator('dialog[open] input[name="subjects"]:checked').evaluateAll(nodes => nodes.map(node => node.value)),
    managerChecked: await page.locator("#manager-rows input:checked").evaluateAll(nodes => nodes.map(node => node.value)),
    managerRowsText: (await page.locator("#manager-rows").allTextContents()).join("\n"),
  };
}
async function run(id, name, task, evidence) {
  const state = fixture();
  let result;
  try {
    // This link is required to exercise the actual noteLocations settings write.
    assert.equal(readCard(state).sourceNoteId, materialId);
    assert.equal(readSettings(state).noteLocations[materialId].scope, source);
    result = { id, name, status: "running", evidence };
    const details = await task(state);
    assert.deepEqual(state.unexpectedApi, []);
    assert.deepEqual(state.pageErrors, []);
    assert.equal(state.continuedApiRequests, 0);
    assert.equal(state.apiRequestsIntercepted, state.trace.length);
    Object.assign(result, { status: "confirmed", details });
    console.log(`${id}: confirmed`);
  } catch (error) {
    result = { ...result, id, name, status: "test-error", error: error.stack, evidence };
    process.exitCode = 1;
    console.error(`${id}: test-error: ${error.message}`);
  } finally {
    for (const context of contexts) await context.close();
    contexts.clear();
    results.push({
      ...result,
      failureInjection: state.failure,
      isolation: { allApiRequestsMocked: true, apiRequestsIntercepted: state.apiRequestsIntercepted, continuedApiRequests: state.continuedApiRequests, pageErrors: state.pageErrors, unexpectedApi: state.unexpectedApi, blockedExternal: state.blockedExternal },
      finalState: snapshot(state), writes: writes(state), trace: state.trace,
    });
  }
}

try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await run("M1", "编辑卡片：noteLocations 先成功、卡片 PUT500，原按钮重试", async state => {
    const page = await pageFor(state, "知识库");
    await click(page, "detail:" + cardId);
    await click(page, "edit:" + cardId);
    await page.locator('dialog textarea[name="a"]').waitFor();
    await page.locator(`dialog input[name="subjects"][value="${source}"]`).uncheck();
    await page.locator(`dialog input[name="subjects"][value="${destination}"]`).check();
    state.failure = { noteId: cardId, remaining: 1, hits: 0 };
    await click(page, "save:" + cardId);
    assert.equal(state.failure.hits, 1);
    assert.equal(state.failure.remaining, 0);
    assert.deepEqual(JSON.parse(state.failure.requestBody.content).subjects, [destination]);
    const afterFailure = { ...snapshot(state), ui: await ui(page, "save:" + cardId), writes: writeSummary(writes(state)) };
    assert.deepEqual(afterFailure.card.subjects, [source]);
    assert.equal(afterFailure.settings.noteLocations[materialId].scope, destination);
    assert.deepEqual(afterFailure.writes, [
      { method: "PUT", path: `notes/${configId}`, status: 200 },
      { method: "PUT", path: `notes/${cardId}`, status: 500 },
    ]);
    assert.equal(afterFailure.ui.dialogOpen, true);
    assert.match(afterFailure.ui.dialogError, /500/);
    assert.equal(afterFailure.ui.retryButtonVisible, true);
    assert.equal(afterFailure.ui.retryButtonEnabled, true);
    assert.deepEqual(afterFailure.ui.checkedSubjects, [destination]);
    const writeCount = writes(state).length;
    await click(page, "save:" + cardId);
    const retryWrites = writes(state).slice(writeCount);
    const afterRetry = { ...snapshot(state), ui: await ui(page, "save:" + cardId), writesAddedByRetry: retryWrites.length, retryWrites: writeSummary(retryWrites) };
    assert.equal(state.failure.hits, 1);
    assert.deepEqual(afterRetry.card.subjects, [destination]);
    assert.equal(afterRetry.settings.noteLocations[materialId].scope, destination);
    assert.equal(afterRetry.writesAddedByRetry, 1);
    assert.deepEqual(afterRetry.retryWrites, [{ method: "PUT", path: `notes/${cardId}`, status: 200 }]);
    assert.equal(afterRetry.ui.dialogOpen, false);
    assert.match(afterRetry.ui.notice, /已保存/);
    return { afterFailure, afterRetry, conclusion: "卡片失败时已保存的笔记位置不回滚，短暂不一致；原保存按钮重试只新增 1 次卡片写入并恢复一致。" };
  }, [
    { file: "src/app/main.js", lines: [3818, 3836, 3844, 3850, 3878, 4216] },
    { file: "src/features/notebook/placement.js", lines: [15, 19, 29, 34] },
    { file: "src/shared/api.js", lines: [136, 142, 148] },
  ]);

  await run("M2", "分类管理：卡片成功后最终 settings PUT500，原按钮重试", async state => {
    const page = await pageFor(state, "学科管理");
    await page.locator(`#manager-rows input[value="card:${cardId}"]`).check();
    await click(page, "manager-move");
    await page.locator(`dialog input[name="destination"][value="${destination}"]`).check();
    state.failure = { noteId: configId, remaining: 1, hits: 0 };
    await click(page, "manager-move-confirm");
    // The failed settings PUT must really occur exactly once; a fixture without a linked note cannot pass.
    assert.equal(state.failure.hits, 1, "settings failure injection must hit exactly once");
    assert.equal(state.failure.remaining, 0);
    assert.equal(JSON.parse(state.failure.requestBody.content).settings.noteLocations[materialId].scope, destination);
    const afterFailure = { ...snapshot(state), ui: await ui(page, "manager-move-confirm"), writes: writeSummary(writes(state)) };
    assert.deepEqual(afterFailure.writes, [
      { method: "PUT", path: `notes/${cardId}`, status: 200 },
      { method: "PUT", path: `notes/${configId}`, status: 500 },
    ]);
    assert.deepEqual(afterFailure.card.subjects, [destination]);
    assert.equal(afterFailure.settings.noteLocations[materialId].scope, source);
    assert.equal(afterFailure.ui.dialogOpen, true);
    assert.match(afterFailure.ui.dialogError, /500/);
    assert.equal(afterFailure.ui.retryButtonVisible, true);
    assert.equal(afterFailure.ui.retryButtonEnabled, true);
    assert.deepEqual(afterFailure.ui.managerChecked, ["card:" + cardId]);
    assert.match(afterFailure.ui.managerRowsText, /缓存穿透/);
    const writeCount = writes(state).length;
    await click(page, "manager-move-confirm");
    const retryWrites = writes(state).slice(writeCount);
    const afterRetry = { ...snapshot(state), ui: await ui(page, "manager-move-confirm"), writesAddedByRetry: retryWrites.length, retryWrites: writeSummary(retryWrites) };
    assert.equal(state.failure.hits, 1, "no second failed settings PUT on retry");
    assert.deepEqual(afterRetry.card.subjects, [destination]);
    assert.equal(afterRetry.settings.noteLocations[materialId].scope, source);
    assert.equal(afterRetry.writesAddedByRetry, 0);
    assert.equal(afterRetry.ui.dialogOpen, true);
    assert.equal(afterRetry.ui.retryButtonVisible, true);
    assert.equal(afterRetry.ui.retryButtonEnabled, true);
    assert.match(afterRetry.ui.dialogError, /请在学科内选择要操作的项目/);
    return { afterFailure, afterRetry, conclusion: "卡片已移动而笔记位置仍在旧分类；对话框保留可点按钮，但原按钮重试在选择校验处失败，新增写入 0，不一致持续。" };
  }, [
    { file: "src/app/main.js", lines: [720, 723, 754, 783, 3192, 3209, 3210, 3212, 4216, 4221] },
    { file: "src/features/notebook/placement.js", lines: [15, 29, 34] },
  ]);
} catch (error) {
  fatalError = error.stack;
  process.exitCode = 1;
  console.error(fatalError);
} finally {
  for (const context of contexts) await context.close();
  await browser?.close();
  after = await hashes();
  try { assert.deepEqual(after, before, "business source SHA256 changed during review"); }
  catch (error) { fatalError = [fatalError, error.stack].filter(Boolean).join("\n"); process.exitCode = 1; }
  if (results.some(result => result.status === "test-error") || results.length !== 2) process.exitCode = 1;
  await writeFile(resultPath, JSON.stringify({
    generatedAt: new Date().toISOString(), frontend: origin,
    mode: "existing frontend + isolated in-memory API Mock; all /api/** intercepted, unknown APIs and external requests blocked; WebSockets closed; no backend/model calls",
    authorizedOutputs: ["doc/review-assets/migration-boundary-review.mjs", "doc/review-assets/migration-boundary-review.json"],
    sourceSHA256: { before, after, unchanged: JSON.stringify(before) === JSON.stringify(after) },
    scenarioCount: results.length, optionalThirdScenario: "not run: kept review to the two required scenarios",
    checks: results, fatalError, exitCode: process.exitCode || 0,
  }, null, 2) + "\n");
}
console.log(JSON.stringify({ resultPath, sourceUnchanged: JSON.stringify(before) === JSON.stringify(after), checks: results.map(({ id, status }) => ({ id, status })), exitCode: process.exitCode || 0 }, null, 2));
