// Browser confirmation of four flow-review findings. Every API request is mocked.
// Run: node doc/review-assets/audit-flow-browser-round2.mjs
// Uses the existing Vite frontend; it never starts or calls a backend/model.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { record } from "../../src/features/study/study.js";

const origin = process.env.REVIEW_URL || "http://127.0.0.1:5178";
const resultPath = fileURLToPath(new URL("./audit-results-flow-browser-round2.json", import.meta.url));
const source = "计算机 / 缓存";
const destination = "计算机 / 数据结构";
const renamed = "计算机 / 缓存原理";
const cardId = "note:flow-card";
const materialId = "note:flow-source";
const configId = "note:config";
const bookId = "notebook:review";
const materialBook = "notebook:materials";
const schema = "homecc-v1";
const checks = [];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const openContexts = new Set();

const hash = (page, scope = "") => "#" + new URLSearchParams({ page, ...(scope ? { scope } : {}) });
function fixture({ events = false } = {}) {
  const settings = {
    subjects: ["计算机", source, destination],
    semantic: false,
    materialNotebooks: { [source]: materialBook },
    noteLocations: { [materialId]: { scope: source, book: materialBook } },
    conversations: {},
    answerNotes: {},
  };
  const card = {
    id: cardId,
    title: "缓存穿透",
    question: "什么是缓存穿透？",
    answer: "最初的卡片答案：查询不存在的数据。",
    subjects: [source],
    schema,
    sourceNoteId: materialId,
    events: [],
    relations: [],
  };
  if (events) {
    const kinds = ["记得", "困难", "忘记了"];
    const ids = ["event-quiz", "event-intended", "event-other"];
    kinds.forEach((kind, i) => {
      record(card, kind, new Date(`2026-12-0${i + 5}T08:00:00Z`), {
        source: i ? "翻卡自评" : "AI 自测 · 用户确认",
        ...(i ? {} : { quizId: "set-earlier" }),
      });
      card.events.at(-1).id = ids[i];
    });
    card.quizSets = [{
      id: "set-earlier",
      createdAt: "2026-12-05T08:00:00Z",
      modifiedAt: "2026-12-05T08:00:00Z",
      type: "single",
      instructions: "",
      questions: [{ type: "single", question: "哪种请求属于缓存穿透？", options: ["不存在的键", "命中的键", "正常缓存"], correct: [0], explanation: "请求不存在的键。" }],
      answers: [[0]],
      results: [{ response: [0], verdict: "correct", feedback: "" }],
      referenceSeen: [false],
    }];
  }
  const stamp = "2026-12-10T07:00:00.000Z";
  let started;
  const chatStarted = new Promise(resolve => { started = resolve; });
  return {
    notes: [
      { id: configId, title: "知识云设置", notebook_id: bookId, content: JSON.stringify({ schema: "homecc-settings-v1", settings }), updated: stamp },
      { id: cardId, title: card.title, notebook_id: bookId, content: JSON.stringify(card), updated: stamp },
      { id: materialId, title: "来源笔记", notebook_id: materialBook, content: "最初的笔记正文。", updated: stamp },
    ],
    sessions: new Map(),
    sequence: 0,
    trace: [],
    pageErrors: [],
    unexpectedApi: [],
    blockedExternal: [],
    continuedApiRequests: 0,
    failSettingsPuts: 0,
    delayChat: false,
    chatStarted,
    markChatStarted: started,
    releaseChat: undefined,
  };
}
const readCard = state => JSON.parse(state.notes.find(note => note.id === cardId).content);
const readSettings = state => JSON.parse(state.notes.find(note => note.id === configId).content).settings;
const readNote = state => structuredClone(state.notes.find(note => note.id === materialId));
const newStamp = state => new Date(Date.UTC(2026, 11, 10, 8, 0, ++state.sequence)).toISOString();

async function mock(route, state, label) {
  const request = route.request();
  const url = new URL(request.url());
  if (!url.pathname.startsWith("/api/")) {
    if (url.origin === origin) return route.continue();
    state.blockedExternal.push(request.url());
    return route.abort("blockedbyclient");
  }
  const path = decodeURIComponent(url.pathname.slice(5));
  const method = request.method();
  const body = request.postData() ? request.postDataJSON() : undefined;
  const entry = { browser: label, method, path, ...(body ? { body } : {}) };
  state.trace.push(entry);
  const reply = (json, status = 200) => {
    entry.status = status;
    return route.fulfill({ status, json: structuredClone(json) });
  };
  if (path === "notebooks" && method === "GET") return reply([
    { id: bookId, name: "HomeCC · 知识云 V0" },
    { id: materialBook, name: "HomeCC 资料" },
  ]);
  if (path === "notes" && method === "GET") return reply(state.notes.filter(note => !url.searchParams.get("notebook_id") || note.notebook_id === url.searchParams.get("notebook_id")));
  if (path.startsWith("notes/") && method === "GET") {
    const note = state.notes.find(note => note.id === path.slice(6));
    return note ? reply(note) : reply({ detail: "Mock: note missing" }, 404);
  }
  if (path.startsWith("notes/") && method === "PUT") {
    const note = state.notes.find(note => note.id === path.slice(6));
    if (!note) return reply({ detail: "Mock: note missing" }, 404);
    if (note.id === configId && state.failSettingsPuts) {
      state.failSettingsPuts--;
      return reply({ detail: "Mock：最后一步设置写入失败" }, 500);
    }
    Object.assign(note, body, { updated: newStamp(state) });
    return reply(note);
  }
  if (path === "notes" && method === "POST") {
    const note = { ...body, id: `note:created-${++state.sequence}`, updated: newStamp(state) };
    state.notes.push(note);
    return reply(note);
  }
  if (path.startsWith("notes/") && method === "DELETE") {
    state.notes = state.notes.filter(note => note.id !== path.slice(6));
    return reply({ message: "Mock deleted" });
  }
  if (path === "sources" && method === "GET") return reply([]);
  if (path === "chat/sessions" && method === "POST") {
    const session = { ...body, id: `chat:flow-${state.sessions.size + 1}`, messages: [] };
    state.sessions.set(session.id, session);
    return reply(session);
  }
  if (path === "chat/sessions" && method === "GET") return reply([...state.sessions.values()]);
  if (path.startsWith("chat/sessions/") && method === "GET") {
    const session = state.sessions.get(path.slice(14));
    return session ? reply(session) : reply({ detail: "Mock: session missing" }, 404);
  }
  if (path === "chat/execute" && method === "POST") {
    state.markChatStarted();
    if (state.delayChat) await new Promise(resolve => { state.releaseChat = resolve; });
    const session = state.sessions.get(body.session_id);
    if (!session) return reply({ detail: "Mock: session missing" }, 404);
    session.messages.push({ type: "human", content: body.message }, { type: "ai", content: "这是隔离 Mock 的回答，没有调用任何模型。" });
    return reply({ session_id: session.id, messages: session.messages });
  }
  state.unexpectedApi.push({ method, path });
  return reply({ detail: `Blocked unmocked API: ${method} ${path}` }, 501);
}

async function pageFor(state, label, page = "知识库", scope = source) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  openContexts.add(context);
  await context.route("**/*", route => mock(route, state, label));
  const tab = await context.newPage();
  tab.setDefaultTimeout(10000);
  tab.on("pageerror", error => state.pageErrors.push({ browser: label, message: error.message }));
  await tab.goto(origin + hash(page, scope));
  const ready = { "资料库": "#material-search", "学科管理": "#manager-search", "提问": "#question" }[page] || "#search";
  await tab.locator(ready).waitFor();
  return tab;
}
async function click(page, action) {
  await page.locator(`[data-act="${action}"]`).first().click();
  await page.locator("body.waiting").waitFor({ state: "detached" });
}
async function notices(page) {
  return {
    notice: (await page.locator("#notice").textContent()) || "",
    dialogError: await page.locator("dialog[open] [role=alert]").first().textContent().catch(() => ""),
  };
}
async function openCardEditor(page) {
  await click(page, "detail:" + cardId);
  await click(page, "edit:" + cardId);
  await page.locator('dialog textarea[name="a"]').waitFor();
}
async function openMaterialEditor(page) {
  await click(page, "citation:" + materialId);
  await click(page, "material-edit:" + materialId);
  await page.locator("dialog .note-markdown-editor textarea").waitFor();
}
async function run(id, name, task, evidence) {
  const state = fixture({ events: id === "P2-C" });
  try {
    const details = await task(state);
    assert.deepEqual(state.unexpectedApi, []);
    assert.deepEqual(state.pageErrors, []);
    checks.push({ id, name, reproduced: true, status: "browser-mock-confirmed", details, evidence, isolation: { allApiRequestsMocked: true, continuedApiRequests: state.continuedApiRequests, unexpectedApi: state.unexpectedApi, pageErrors: state.pageErrors }, writes: state.trace.filter(entry => entry.method !== "GET") });
    console.log(`${id}: reproduced (${name})`);
  } catch (error) {
    checks.push({ id, name, reproduced: false, status: "test-error", error: error.stack, evidence, trace: state.trace, pageErrors: state.pageErrors, unexpectedApi: state.unexpectedApi });
    console.error(`${id}: ${error.message}`);
  } finally {
    state.releaseChat?.();
    for (const context of openContexts) await context.close();
    openContexts.clear();
  }
}

try {
  await run("P1-B-card", "双窗口知识卡旧表单覆盖新答案", async state => {
    const a = await pageFor(state, "A");
    const b = await pageFor(state, "B");
    await openCardEditor(a);
    await openCardEditor(b);
    const initialA = await a.locator('dialog textarea[name="a"]').inputValue();
    const bAnswer = "B 窗口刚保存的新答案：用布隆过滤器减少不存在键的查询。";
    await b.locator('dialog textarea[name="a"]').fill(bAnswer);
    await click(b, "save:" + cardId);
    assert.equal(readCard(state).answer, bAnswer);
    const afterB = readCard(state);
    const bMessage = await notices(b);
    await a.locator('dialog input[name="title"]').fill("缓存穿透 · A 修改标题");
    await click(a, "save:" + cardId);
    const afterA = readCard(state);
    assert.equal(afterA.answer, initialA);
    assert.notEqual(afterA.answer, bAnswer);
    assert(afterA.versions.some(version => version.answer === bAnswer));
    return { contexts: "two independent contexts, one shared in-memory Mock backend", initialA, afterB, afterA, bMessage, aMessage: await notices(a), bAnswerLostFromCurrent: true, bAnswerPreservedOnlyInVersions: true, recommendation: "对卡片编辑保存增加后端版本前置条件；冲突时保留草稿并提示比较。" };
  }, [{ file: "src/app/main.js", lines: [1171, 3818, 3850, 3866, 4216] }, { file: "backend/knowledge_cloud/app.py", lines: [154, 155, 158] }]);

  await run("P1-B-material", "双窗口资料库笔记旧弹窗覆盖新正文", async state => {
    const a = await pageFor(state, "A", "资料库");
    const b = await pageFor(state, "B", "资料库");
    await openMaterialEditor(a);
    await openMaterialEditor(b);
    const initialA = await a.locator("dialog .note-markdown-editor textarea").inputValue();
    const bContent = "B 窗口新笔记正文，必须保留。";
    await b.locator("dialog .note-markdown-editor textarea").fill(bContent);
    await click(b, "material-update:" + materialId);
    const afterB = readNote(state);
    assert.equal(afterB.content, bContent);
    await a.locator('dialog input[name="title"]').fill("来源笔记 · A 修改标题");
    await click(a, "material-update:" + materialId);
    const afterA = readNote(state);
    assert.equal(afterA.content, initialA);
    assert.notEqual(afterA.content, bContent);
    return { initialA, afterB, afterA, aMessage: await notices(a), bContentLost: true, noteHasVersionHistory: Boolean(afterA.versions), recommendation: "资料库弹窗与笔记本统一版本冲突检查，并由后端原子比较版本。" };
  }, [{ file: "src/app/main.js", lines: [2110, 2334, 2338, 2345] }, { file: "backend/knowledge_cloud/app.py", lines: [154, 155, 158] }]);

  await run("P2-C", "删除较早自测记录后旧窗口撤销错位", async state => {
    const a = await pageFor(state, "A");
    const b = await pageFor(state, "B");
    await click(a, "detail:" + cardId);
    const undo = a.locator(`[data-act="undo:1:${cardId}"]`);
    const intendedRowText = await undo.evaluate(button => button.closest(".event").textContent);
    assert.match(intendedRowText, /困难/);
    const before = readCard(state);
    await click(b, "detail:" + cardId);
    await click(b, "quizdelete:set-earlier:" + cardId);
    await click(b, "quizconfirmdelete:set-earlier:" + cardId);
    const afterEarlierDeleted = readCard(state);
    assert.deepEqual(afterEarlierDeleted.events.map(event => event.id), ["event-intended", "event-other"]);
    await click(a, "undo:1:" + cardId);
    const afterUndo = readCard(state);
    assert(!afterUndo.events.find(event => event.id === "event-intended").voided);
    assert(afterUndo.events.find(event => event.id === "event-other").voided);
    const visibleEventTexts = await a.locator("dialog .event").allTextContents();
    return { staleButtonAction: "undo:1:" + cardId, intendedRowText, beforeEvents: before.events, afterEarlierDeletedEvents: afterEarlierDeleted.events, afterUndoEvents: afterUndo.events, voidedEventIds: afterUndo.events.filter(event => event.voided).map(event => event.id), intendedEventStillActive: true, fsrsReps: { before: before.card.reps, afterDeletion: afterEarlierDeleted.card.reps, afterWrongUndo: afterUndo.card.reps }, visibleEventTexts, aMessage: await notices(a), recommendation: "撤销按钮携带稳定事件 ID，重新加载后按 ID 定位并校验，禁止使用渲染时数组下标。" };
  }, [{ file: "src/app/main.js", lines: [1352, 1840, 3594, 3597, 4216] }, { file: "src/features/study/study.js", lines: [58, 62, 72] }]);

  for (const operation of ["rename", "delete"]) {
    await run(`P1-D-${operation}`, `在途新聊天完成后写回${operation === "rename" ? "重命名前" : "已删除"}分类`, async state => {
      state.delayChat = true;
      const page = await pageFor(state, "A", "提问");
      await page.locator("#question").fill("请解释缓存穿透。");
      await click(page, "ask");
      await state.chatStarted;
      await page.locator(".chat-pending").waitFor();
      await click(page, "go:学科管理");
      await click(page, "module:计算机");
      await click(page, "module:" + source);
      if (operation === "rename") {
        await click(page, "rename:" + source);
        await page.locator('dialog input[name="path"]').fill(renamed);
        await click(page, "subjectsave:" + source);
      } else {
        await click(page, "categorydelete:" + source);
        await click(page, "categorydelete-confirm:" + source);
      }
      const afterCategoryOperation = readSettings(state);
      assert(!afterCategoryOperation.subjects.includes(source));
      const operationMessage = await notices(page);
      const saved = page.waitForResponse(response => {
        if (response.request().method() !== "PUT" || !decodeURIComponent(response.url()).endsWith("/api/notes/" + configId)) return false;
        const payload = JSON.parse(response.request().postDataJSON().content);
        return Boolean(payload.settings.conversations?.["chat:flow-1"]);
      });
      state.releaseChat();
      await saved;
      const afterAnswer = readSettings(state);
      assert(afterAnswer.subjects.includes(source));
      assert.equal(afterAnswer.conversations["chat:flow-1"].subject, source);
      await click(page, "go:提问");
      await page.locator(".assistant-message").waitFor();
      await page.getByRole("button", { name: "发送问题" }).waitFor();
      return { operation, afterCategoryOperation, operationMessage, afterAnswer, reintroducedOldPath: source, conversationSubject: afterAnswer.conversations["chat:flow-1"].subject, chatHeaderAfterAnswer: await page.locator(".chat-head").textContent(), answerText: await page.locator(".assistant-message article").textContent(), recommendation: "对分类使用稳定 ID，或让进行中的聊天任务同步分类映射；完成时验证捕获的范围仍有效。" };
    }, [{ file: "src/app/main.js", lines: [3227, 3536, 3579, 4000, 4017, 4077, 4080, 4085, 4166] }]);
  }

  await run("P2-F", "分类移动最终设置保存失败，原重试按钮无法恢复", async state => {
    const page = await pageFor(state, "A", "学科管理");
    await page.locator(`#manager-rows input[value="card:${cardId}"]`).check();
    await click(page, "manager-move");
    await page.locator(`dialog input[name="destination"][value="${destination}"]`).check();
    state.failSettingsPuts = 1;
    await click(page, "manager-move-confirm");
    const afterFailure = { card: readCard(state), settings: readSettings(state), messages: await notices(page), retryButtonVisible: await page.locator('[data-act="manager-move-confirm"]').isVisible(), retryButtonEnabled: await page.locator('[data-act="manager-move-confirm"]').isEnabled() };
    assert.deepEqual(afterFailure.card.subjects, [destination]);
    assert.equal(afterFailure.settings.noteLocations[materialId].scope, source);
    assert.match(afterFailure.messages.dialogError, /500/);
    const writesBeforeRetry = state.trace.filter(entry => entry.method !== "GET").length;
    await click(page, "manager-move-confirm");
    const afterRetry = { card: readCard(state), settings: readSettings(state), messages: await notices(page), writesAddedByRetry: state.trace.filter(entry => entry.method !== "GET").length - writesBeforeRetry, retryButtonVisible: await page.locator('[data-act="manager-move-confirm"]').isVisible() };
    assert.match(afterRetry.messages.dialogError, /请在学科内选择要操作的项目/);
    assert.equal(afterRetry.writesAddedByRetry, 0);
    assert.equal(afterRetry.settings.noteLocations[materialId].scope, source);
    return { afterFailure, afterRetry, inconsistencyRemainsAfterRetry: true, recommendation: "为分类移动提供后端事务操作，或保存待完成映射，允许原操作重试补完已移动卡片关联笔记的位置。" };
  }, [{ file: "src/app/main.js", lines: [720, 723, 783, 3192, 3209, 3212, 4216] }, { file: "README.md", lines: [83] }]);
} finally {
  for (const context of openContexts) await context.close();
  await browser.close();
  await writeFile(resultPath, JSON.stringify({ generatedAt: new Date().toISOString(), frontend: origin, mode: "real frontend, independent browser contexts sharing in-memory Mock state; every /api/** intercepted, unexpected APIs blocked; no real backend/model requests", businessCodeChanged: false, checks }, null, 2) + "\n");
}
console.log(JSON.stringify({ resultPath, checks: checks.map(({ id, status, reproduced }) => ({ id, status, reproduced })) }, null, 2));
if (checks.some(check => check.status === "test-error")) process.exitCode = 1;
