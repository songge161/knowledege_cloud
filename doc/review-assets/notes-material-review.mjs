// Run: node doc/review-assets/notes-material-review.mjs
// Existing frontend only. All /api/** requests use isolated in-memory fixtures.
// Writes only this runner's JSON result. No .env, backend, real model, or user data.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const origin = "http://127.0.0.1:5178";
const command = "node doc/review-assets/notes-material-review.mjs";
const root = new URL("../../", import.meta.url);
const resultPath = fileURLToPath(new URL("./notes-material-review.json", import.meta.url));
const sourceFiles = [
  "src/app/main.js",
  "src/features/library/library.js",
  "src/features/notebook/view.js",
  "src/shared/api.js",
  "src/features/notebook/MarkdownEditor.jsx",
];
const scope = "计算机 / 缓存";
const configId = "note:notes-review-config";
const materialId = "note:notes-review-material";
const bookId = "notebook:notes-review";
const materialBook = "notebook:notes-review-materials";
const savedTitle = "缓存笔记 · 已保存版";
const savedContent = "SAVED-V1：已保存正文，只包含缓存命中的定义。";
const draftTitle = "缓存笔记 · 未保存草稿";
const draftContent = "DRAFT-V2：未保存正文，新增缓存穿透与布隆过滤器。";
const reference = { id: materialId, title: savedTitle, kind: "note", book: materialBook };
const checks = [];
const contexts = new Set();
let browser;
let executionError;
let sourceBefore = {};
let sourceAfter = {};

async function sourceSHA256() {
  return Object.fromEntries(await Promise.all(sourceFiles.map(async file => [
    file, createHash("sha256").update(await readFile(new URL(file, root))).digest("hex"),
  ])));
}
function fixture() {
  const settings = {
    subjects: ["计算机", scope], semantic: false,
    materialNotebooks: { [scope]: materialBook },
    noteLocations: { [materialId]: { scope, book: materialBook } },
    conversations: {}, answerNotes: {},
  };
  return {
    notes: [
      { id: configId, notebook_id: bookId, title: "知识云设置", content: JSON.stringify({ schema: "homecc-settings-v1", settings }), updated: "2026-12-10T07:00:00.000Z" },
      { id: materialId, notebook_id: materialBook, title: savedTitle, content: savedContent, updated: "2026-12-10T07:00:00.000Z" },
    ],
    sessions: new Map(), sequence: 0, trace: [], pageErrors: [], unexpectedApi: [], routeErrors: [],
    nativeDialogs: [], blockedExternal: [], blockedWebSockets: [], apiRequests: 0, continuedApiRequests: 0,
  };
}
const note = state => structuredClone(state.notes.find(entry => entry.id === materialId));
const settings = state => JSON.parse(state.notes.find(entry => entry.id === configId).content).settings;
const writes = state => state.trace.filter(entry => entry.method !== "GET");
const contentWrites = state => writes(state).filter(entry => entry.path.startsWith("notes") && entry.path !== "notes/" + configId);
const sessionPosts = state => state.trace.filter(entry => entry.method === "POST" && entry.path === "chat/sessions");
const executions = state => state.trace.filter(entry => entry.method === "POST" && entry.path === "chat/execute");

async function mock(route, state) {
  const request = route.request();
  const url = new URL(request.url());
  const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");
  if (!isApi) {
    if (url.origin === origin) return route.continue();
    state.blockedExternal.push(request.url());
    return route.abort("blockedbyclient");
  }
  state.apiRequests++;
  const path = decodeURIComponent(url.pathname.slice(5));
  const method = request.method();
  let body;
  try { body = request.postData() ? request.postDataJSON() : undefined; }
  catch (error) {
    state.unexpectedApi.push({ method, path, reason: "非预期 JSON 请求", error: error.message });
    return route.fulfill({ status: 501, json: { detail: "Mock blocked non-JSON API request" } });
  }
  const entry = { method, path, query: url.search, ...(body ? { body } : {}) };
  state.trace.push(entry);
  const reply = (json, status = 200) => {
    entry.status = status;
    entry.handler = "in-memory-mock";
    return route.fulfill({ status, json: structuredClone(json) });
  };
  if (path === "notebooks" && method === "GET") return reply([
    { id: bookId, name: "HomeCC · 知识云 V0" },
    { id: materialBook, name: "HomeCC 资料 · " + scope },
  ]);
  if (path === "notes" && method === "GET") return reply(state.notes.filter(entry =>
    !url.searchParams.get("notebook_id") || entry.notebook_id === url.searchParams.get("notebook_id")));
  if (path.startsWith("notes/") && method === "GET") {
    const found = state.notes.find(entry => entry.id === path.slice(6));
    return found ? reply(found) : reply({ detail: "Mock note missing" }, 404);
  }
  if (path === "notes/" + configId && method === "PUT") {
    const found = state.notes.find(entry => entry.id === configId);
    Object.assign(found, body, { updated: new Date(Date.UTC(2026, 11, 10, 8, 0, ++state.sequence)).toISOString() });
    return reply(found);
  }
  if (path === "sources" && method === "GET") return reply([]);
  if (path === "chat/context" && method === "POST") {
    assert.equal(body.notebook_id, materialBook);
    const selected = Object.keys(body.context_config?.notes || {});
    assert.deepEqual(Object.keys(body.context_config?.sources || {}), []);
    assert.deepEqual(selected, [materialId]);
    return reply({ context: { sources: [], notes: state.notes.filter(entry => selected.includes(entry.id)) } });
  }
  if (path === "chat/sessions" && method === "POST") {
    const session = { ...body, id: "chat:notes-review-" + (state.sessions.size + 1), messages: [] };
    state.sessions.set(session.id, session);
    return reply(session);
  }
  if (path.startsWith("chat/sessions/") && method === "GET") {
    const found = state.sessions.get(path.slice(14));
    return found ? reply(found) : reply({ detail: "Mock session missing" }, 404);
  }
  if (path === "chat/execute" && method === "POST") {
    const session = state.sessions.get(body.session_id);
    assert(session, "模型执行请求必须指向本测试内存会话");
    const answer = "隔离 Mock 回答 " + session.id + "：没有调用真实模型。";
    session.messages.push({ type: "human", content: body.message }, { type: "ai", content: answer });
    return reply({ session_id: session.id, messages: session.messages });
  }
  state.unexpectedApi.push({ method, path });
  return reply({ detail: `Blocked unknown API: ${method} ${path}` }, 501);
}

async function pageFor(state, pageName) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, serviceWorkers: "block" });
  contexts.add(context);
  await context.route("**/*", async route => {
    try { await mock(route, state); }
    catch (error) {
      state.routeErrors.push({ url: route.request().url(), message: error.message, stack: error.stack });
      await route.abort("blockedbyclient").catch(() => {});
    }
  });
  await context.routeWebSocket("**/*", socket => {
    const url = new URL(socket.url());
    state.blockedWebSockets.push(url.origin + url.pathname);
    socket.close();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => state.pageErrors.push(error.message));
  page.on("dialog", async dialog => {
    state.nativeDialogs.push({ type: dialog.type(), message: dialog.message() });
    await dialog.dismiss();
  });
  const hash = new URLSearchParams({ page: pageName, scope });
  await page.goto(origin + "/#" + hash);
  await page.locator({ "提问": "#question", "资料库": "#material-search", "笔记本": "#notebook-query" }[pageName]).waitFor();
  return page;
}
async function click(page, action) {
  await page.locator(`[data-act="${action}"]`).first().click();
  await page.locator("body.waiting").waitFor({ state: "detached" });
}
async function send(page, question) {
  await page.locator("#question").fill(question);
  await click(page, "ask");
  await page.locator('[data-act="ask-stop"]').waitFor({ state: "detached" });
  await page.locator(".chat-pending").waitFor({ state: "detached" });
  await page.locator(".chat-turn").first().waitFor();
  assert.equal(await page.locator(".chat-error").count(), 0);
}
async function editDirtyNote(page) {
  await click(page, "notebook-open:" + materialId);
  const editor = page.locator("#notebook-markdown-editor textarea");
  await editor.waitFor();
  assert.equal(await editor.inputValue(), savedContent);
  await page.locator('#notebook-form [name="title"]').fill(draftTitle);
  await editor.fill(draftContent);
  assert.equal(await page.locator("#notebook-state").textContent(), "有未保存的草稿");
  const draft = await storedDraft(page);
  assert.equal(draft.content, draftContent);
  assert.equal(draft.title, draftTitle);
  assert.equal(draft.dirty, true);
  return draft;
}
const storedDraft = page => page.evaluate(() => JSON.parse(sessionStorage.getItem("homecc-notebook-draft")));
async function run(id, name, task, evidence, acceptanceCriteria) {
  const state = fixture();
  let result;
  try {
    const details = await task(state);
    assert.deepEqual(state.unexpectedApi, [], "不得出现未覆盖 API");
    assert.deepEqual(state.pageErrors, [], "不得出现页面运行时异常");
    assert.deepEqual(state.routeErrors, [], "Mock 路由断言必须通过");
    assert.deepEqual(state.nativeDialogs, [], "本次路径不应出现未预期原生确认框");
    assert.equal(state.continuedApiRequests, 0);
    assert.equal(state.apiRequests, state.trace.length);
    assert(state.trace.every(entry => entry.handler === "in-memory-mock" && entry.status === 200));
    result = { id, name, status: "confirmed", details, evidence, acceptanceCriteria };
    console.log(`${id}: confirmed`);
  } catch (error) {
    result = { id, name, status: "test-error", error: error.stack, evidence, acceptanceCriteria };
    console.error(`${id}: test-error: ${error.message}`);
  } finally {
    for (const context of contexts) {
      try { await context.close(); }
      catch (error) {
        result = { ...result, status: "test-error", cleanupError: error.stack };
      }
    }
    contexts.clear();
  }
  const isolation = {
    serviceWorkers: "block", allApiRequestsMocked: state.continuedApiRequests === 0,
    apiRequests: state.apiRequests, continuedApiRequests: state.continuedApiRequests,
    unexpectedApi: state.unexpectedApi, pageErrors: state.pageErrors, routeErrors: state.routeErrors,
    nativeDialogs: state.nativeDialogs, blockedExternal: state.blockedExternal, blockedWebSockets: state.blockedWebSockets,
  };
  checks.push({ ...result, isolation, apiTrace: state.trace });
}

try {
  sourceBefore = await sourceSHA256();
  browser = await chromium.launch({ channel: "chrome", headless: true });

  await run("P2-A-same-materials", "已有会话与引用时重新确认完全相同资料", async state => {
    const page = await pageFor(state, "提问");
    await click(page, "choose-context:" + scope);
    await page.locator('dialog input[name="reference"]').check();
    await click(page, "library-select");
    const firstQuestion = "第一轮：解释缓存命中。";
    const nextQuestion = "第二轮：继续解释缓存命中。";
    await send(page, firstQuestion);
    assert.equal(await page.locator(".chat-turn").count(), 1);
    assert.equal(state.sessions.size, 1);
    const oldId = [...state.sessions.keys()][0];
    const oldMessages = structuredClone(state.sessions.get(oldId).messages);
    const oldEntry = structuredClone(settings(state).conversations[oldId]);
    assert.deepEqual(oldEntry.references, [reference]);
    await page.locator("#question").fill(nextQuestion);
    await click(page, "choose-context:" + scope);
    const choices = page.locator('dialog input[name="reference"]');
    assert.equal(await choices.count(), 1);
    assert.equal(await choices.isChecked(), true);
    await click(page, "library-select");
    const afterReselect = {
      visibleTurns: await page.locator(".chat-turn").count(), questionDraft: await page.locator("#question").inputValue(),
      referenceTitles: await page.locator(".composer .context-selection button").allTextContents(),
      oldHistoryVisible: await page.locator(`[data-act="resume:${oldId}"]`).isVisible(),
    };
    assert.equal(afterReselect.visibleTurns, 0, "同引用重选会清空当前展示轮次");
    assert.equal(afterReselect.questionDraft, nextQuestion);
    assert.deepEqual(afterReselect.referenceTitles, [savedTitle]);
    assert.equal(afterReselect.oldHistoryVisible, true);
    assert.deepEqual(state.sessions.get(oldId).messages, oldMessages);
    assert.deepEqual(settings(state).conversations[oldId], oldEntry);
    await send(page, nextQuestion);
    const newId = [...state.sessions.keys()].find(id => id !== oldId);
    assert(newId, "后续发送应观察到创建另一个内存会话");
    assert.equal(sessionPosts(state).length, 2);
    assert.deepEqual(executions(state).map(entry => entry.body.session_id), [oldId, newId]);
    assert.deepEqual(settings(state).conversations[newId].references, oldEntry.references);
    assert.deepEqual(state.sessions.get(oldId).messages, oldMessages);
    await page.reload();
    await page.locator("#question").waitFor();
    await click(page, "resume:" + oldId);
    assert.equal(await page.locator(".chat-turn").count(), 1);
    const restoredQuestion = await page.locator(".chat-turn .user-message").textContent();
    const restoredAnswer = await page.locator(".chat-turn .assistant-message article").textContent();
    assert.equal(restoredQuestion.trim(), firstQuestion);
    assert(restoredAnswer.includes(oldMessages[1].content));
    assert.equal(await page.locator(`[data-act="resume:${oldId}"]`).evaluate(button => button.classList.contains("active")), true);
    assert.equal(state.trace.filter(entry => entry.method === "DELETE").length, 0);
    return {
      conclusion: "完全相同引用重新确认后，当前轮次清空，待发送问题保留；后续发送另开会话。原会话与历史内容仍保留，刷新后可由历史入口恢复，不能称为删除历史。",
      selectedReferencesBefore: oldEntry.references, selectedReferencesAfter: settings(state).conversations[newId].references,
      afterReselect, oldId, newId, oldMessages, restoredQuestion: restoredQuestion.trim(), restoredAnswer: restoredAnswer.trim(),
      oldHistoryRestoredAfterReload: true, oldHistoryDeleted: false,
    };
  }, [
    { file: "src/app/main.js", lines: [2156, 2159, 2179, 2192, 2196, 2197, 3389, 3392, 4023, 4077] },
    { file: "src/shared/api.js", lines: [108, 109, 111] },
  ], [
    "复现断言：首次发送后有 1 轮且有引用；不改勾选再次确认后有 0 轮；两次发送使用不同 session_id。",
    "历史边界断言：原 session.messages 与设置条目保持不变，刷新后点原历史入口可恢复第一轮，且没有 DELETE 请求。",
    "修复验收：已有会话中确认相同引用集合后，原轮次仍显示，继续发送复用原 session_id。",
  ]);

  await run("P2-D-library-note-close", "资料库新建与编辑笔记关闭重开后的草稿边界", async state => {
    const page = await pageFor(state, "资料库");
    const original = note(state);
    await click(page, "material-new:note");
    let editor = page.locator("#note-dialog-editor textarea");
    await editor.waitFor();
    assert.equal(await page.locator('dialog [name="title"]').inputValue(), "");
    assert.equal(await editor.inputValue(), "");
    await page.locator('dialog [name="title"]').fill("新建未保存标题");
    await editor.fill("NEW-DRAFT：新建尚未保存正文。");
    assert.equal(await page.locator('dialog input[type="hidden"][name="content"]').inputValue(), "NEW-DRAFT：新建尚未保存正文。");
    assert.equal(await page.locator("#card-draft-close").count(), 0);
    await click(page, "close");
    assert.equal(await page.locator("dialog[open]").count(), 0, "有内容的新笔记直接关闭，无草稿确认");
    await click(page, "material-new:note");
    editor = page.locator("#note-dialog-editor textarea");
    await editor.waitFor();
    const newReopened = { title: await page.locator('dialog [name="title"]').inputValue(), content: await editor.inputValue() };
    assert.deepEqual(newReopened, { title: "", content: "" });
    await click(page, "close");
    await click(page, "citation:" + materialId);
    await click(page, "material-edit:" + materialId);
    editor = page.locator("#note-dialog-editor textarea");
    await editor.waitFor();
    assert.equal(await editor.inputValue(), savedContent);
    await page.locator('dialog [name="title"]').fill("编辑未保存标题");
    await editor.fill("EDIT-DRAFT：编辑尚未保存正文。");
    assert.equal(await page.locator('dialog input[type="hidden"][name="content"]').inputValue(), "EDIT-DRAFT：编辑尚未保存正文。");
    await click(page, "close");
    assert.equal(await page.locator("dialog[open]").count(), 0, "有内容的编辑笔记直接关闭，无草稿确认");
    await click(page, "citation:" + materialId);
    await click(page, "material-edit:" + materialId);
    editor = page.locator("#note-dialog-editor textarea");
    await editor.waitFor();
    const editReopened = { title: await page.locator('dialog [name="title"]').inputValue(), content: await editor.inputValue() };
    assert.deepEqual(editReopened, { title: savedTitle, content: savedContent });
    assert.deepEqual(note(state), original);
    assert.deepEqual(writes(state), [], "关闭重开不应保存任何数据");
    assert.deepEqual(await page.evaluate(() => Object.keys(sessionStorage)), []);
    assert.equal(state.nativeDialogs.length, 0);
    return {
      conclusion: "资料库新建/编辑笔记填入未保存标题和正文后，关闭均直接生效，没有草稿确认或恢复。新建重开为空；编辑重开恢复已存原值，已保存笔记未被改写。该弹窗路径没有草稿保护。",
      newReopened, editReopened, nativeConfirmCount: state.nativeDialogs.length,
      draftProtectionObserved: false, savedNoteUnchanged: true, apiWrites: writes(state).length,
    };
  }, [
    { file: "src/app/main.js", lines: [228, 230, 245, 247, 2110, 2133, 2137, 2141, 2207, 2226, 2334] },
  ], [
    "复现断言：新建填标题与正文→关闭→新建，标题及正文均为空；编辑填修改→关闭→重开，标题正文均为已存原值。",
    "保护判断断言：关闭没有原生确认或草稿提示，sessionStorage 无草稿，且无任何 API 写入。",
    "修复验收：dirty 关闭提供继续编辑/保留草稿/放弃选项；继续编辑和保留草稿后可恢复填写内容。",
  ]);

  await run("NOTEBOOK-dirty-ask-saved", "笔记本 dirty 时基于笔记提问使用已保存版本", async state => {
    const page = await pageFor(state, "笔记本");
    const original = note(state);
    const draftBefore = await editDirtyNote(page);
    await click(page, "material-ask:" + materialId);
    await page.locator("#question").waitFor();
    assert.deepEqual(note(state), original);
    assert.deepEqual(contentWrites(state), []);
    assert.deepEqual(await page.locator(".composer .context-selection button").allTextContents(), [savedTitle]);
    const refsBeforeSend = state.trace.filter(entry => entry.path === "chat/context").length;
    assert.equal(refsBeforeSend, 0, "进入提问尚未请求上下文或执行模型");
    assert.equal(executions(state).length, 0);
    await send(page, "请说明这篇笔记的版本。");
    assert.equal(executions(state).length, 1);
    const payload = executions(state)[0].body;
    assert.deepEqual(payload.context.sources, []);
    assert.equal(payload.context.notes.length, 1);
    assert.equal(payload.context.notes[0].id, materialId);
    assert.equal(payload.context.notes[0].title, savedTitle);
    assert.equal(payload.context.notes[0].content, savedContent);
    assert(!JSON.stringify(payload).includes("DRAFT-V2"));
    assert.deepEqual(contentWrites(state), []);
    const draftAfterAsk = await storedDraft(page);
    assert.deepEqual(draftAfterAsk, draftBefore);
    await click(page, "notebook:");
    const editor = page.locator("#notebook-markdown-editor textarea");
    await editor.waitFor();
    assert.equal(await editor.inputValue(), draftContent);
    assert.equal(await page.locator('#notebook-form [name="title"]').inputValue(), draftTitle);
    assert.equal(await page.locator("#notebook-state").textContent(), "有未保存的草稿");
    return {
      conclusion: "已有笔记处于 dirty 状态时，基于笔记提问按 ID 获取已保存正文与标题；Mock chat/execute 的 context 是 SAVED-V1，未发送 DRAFT-V2。草稿未被保存或丢弃，返回笔记本仍可继续编辑。",
      savedVersion: original, draftBefore, contextSentToMock: payload.context, draftAfterAsk,
      restoredDraftAfterReturn: true, noteContentWrites: contentWrites(state).length,
    };
  }, [
    { file: "src/app/main.js", lines: [2249, 2250, 2254, 2273, 2274, 2439, 2456, 2871, 4026] },
    { file: "src/features/library/library.js", lines: [164, 168, 170, 178] },
    { file: "src/features/notebook/view.js", lines: [35, 36] },
    { file: "src/shared/api.js", lines: [121, 126] },
  ], [
    "已有已存笔记→改标题正文为 dirty→基于笔记提问→发送：Mock context.notes 必须明确断言等于 SAVED-V1，且不包含 DRAFT-V2。",
    "返回笔记本：仍恢复 DRAFT-V2 与 dirty 状态，资料正文无 PUT/POST。",
    "产品验收：dirty 操作时说明正在用已保存版本，或允许明确选择/保存当前草稿后再提问；版本选择与转卡保持可解释的一致性。",
  ]);

  await run("NOTEBOOK-dirty-card-draft", "笔记本 dirty 时转知识卡使用当前草稿版本", async state => {
    const page = await pageFor(state, "笔记本");
    const original = note(state);
    const draftBefore = await editDirtyNote(page);
    await click(page, "notebook-card");
    const cardFields = {
      title: await page.locator('dialog input[name="title"]').inputValue(),
      question: await page.locator('dialog textarea[name="q"]').inputValue(),
      answer: await page.locator('dialog textarea[name="a"]').inputValue(),
    };
    assert.deepEqual(cardFields, { title: draftTitle, question: draftTitle, answer: draftContent });
    assert.notEqual(cardFields.answer, savedContent);
    assert.deepEqual(note(state), original);
    assert.deepEqual(writes(state), [], "打开转卡表单不保存笔记或卡片");
    assert.equal(executions(state).length, 0, "转卡表单不调用模型");
    assert.deepEqual(await storedDraft(page), draftBefore);
    await click(page, "close");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.equal(await page.locator("#notebook-markdown-editor textarea").inputValue(), draftContent);
    assert.equal(await page.locator("#notebook-state").textContent(), "有未保存的草稿");
    return {
      conclusion: "同一 dirty 笔记的转知识卡入口直接以当前 DRAFT-V2 与草稿标题预填卡片；与基于笔记提问使用 SAVED-V1 不同。打开/关闭转卡表单没有保存笔记、卡片或调用模型，原笔记草稿仍在。",
      savedVersion: original, draftBefore, cardFields, noteContentWrites: contentWrites(state).length,
      modelExecuteRequests: executions(state).length, draftRetained: true,
    };
  }, [
    { file: "src/app/main.js", lines: [2862, 2863, 2864, 2866, 1171, 1174, 2871] },
    { file: "src/features/notebook/view.js", lines: [35, 36] },
  ], [
    "已有已存笔记→改标题正文为 dirty→转成知识卡：卡片名称/问题等于草稿标题，答案严格等于 DRAFT-V2，已存笔记仍为 SAVED-V1。",
    "打开/关闭表单不点保存：无数据写入和 chat/execute，笔记本仍显示原 dirty 草稿。",
    "产品验收：明确标示转卡取当前草稿；与提问入口并列时说明两个入口使用的版本，或统一为用户选择的版本。",
  ]);
} catch (error) {
  executionError = error.stack;
  console.error(error.stack);
} finally {
  for (const context of contexts) await context.close().catch(error => { executionError ||= error.stack; });
  await browser?.close().catch(error => { executionError ||= error.stack; });
  try {
    sourceAfter = await sourceSHA256();
    assert.deepEqual(sourceAfter, sourceBefore, "审查前后相关业务源码 SHA-256 必须一致");
  } catch (error) {
    executionError ||= error.stack;
    for (const check of checks) {
      check.status = "test-error";
      check.sourceIntegrityError = error.stack;
    }
  }
  const exitCode = executionError || checks.length !== 4 || checks.some(check => check.status !== "confirmed") ? 1 : 0;
  const report = {
    generatedAt: new Date().toISOString(), frontend: origin,
    mode: "现有前端 + 各 check 独立浏览器上下文及全内存 API Mock；未知 API 501 阻断；serviceWorkers block；外部 HTTP 与 WebSocket 阻断。",
    execution: { command, exitCode, ...(executionError ? { error: executionError } : {}) },
    writeScope: ["doc/review-assets/notes-material-review.mjs", "doc/review-assets/notes-material-review.json"],
    sourceSHA256: { before: sourceBefore, after: sourceAfter, unchanged: JSON.stringify(sourceBefore) === JSON.stringify(sourceAfter) },
    pageErrors: checks.flatMap(check => check.isolation?.pageErrors || []),
    unexpectedApi: checks.flatMap(check => check.isolation?.unexpectedApi || []),
    realApiOrModelRequests: 0, checks,
  };
  await writeFile(resultPath, JSON.stringify(report, null, 2) + "\n");
  process.exitCode = exitCode;
  console.log(JSON.stringify({ resultPath, exitCode, sourceUnchanged: report.sourceSHA256.unchanged, checks: checks.map(({ id, status }) => ({ id, status })) }, null, 2));
}
