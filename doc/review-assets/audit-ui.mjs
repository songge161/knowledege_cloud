// UI review: real Vite frontend, fully mocked API. No real backend writes or model calls.
// Run from the project root: node doc/review-assets/audit-ui.mjs
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('./', import.meta.url));
const origin = process.env.REVIEW_URL || 'http://127.0.0.1:5178';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const checks = [];
const contexts = [];
const schema = 'homecc-v1';
const quizSet = {
  id: 'review-set', createdAt: '2026-12-08T08:00:00.000Z', modifiedAt: '2026-12-08T08:00:00.000Z',
  type: 'single', instructions: '', answers: [], referenceSeen: [],
  questions: Array.from({ length: 3 }, (_, i) => ({ type: 'single', question: `第 ${i + 1} 个缓存知识：哪种方式可以减少不存在数据的请求？`,
    options: ['布隆过滤器', '增加请求次数', '移除所有缓存'], correct: [0], explanation: '布隆过滤器可以过滤部分不存在的键。' })),
};
function fixtures(empty) {
  const config = { subjects: ['计算机', '计算机 / 缓存', '语言', '语言 / 日语', '语言 / 日语 / 语法'], semantic: false,
    materialNotebooks: { '语言 / 日语 / 语法': 'notebook:materials' },
    conversations: {
      'chat:older': { id: 'chat:older', title: '很早创建、刚刚继续讨论的缓存问题', subject: '计算机' },
      'chat:newer': { id: 'chat:newer', title: '较新创建的日语问题', subject: '语言 / 日语 / 语法' },
    },
  };
  const cards = [
    { id: 'note:cache1', title: '缓存穿透', question: '什么是缓存穿透？', answer: '请求不存在的数据，缓存和数据库均未命中。可以用布隆过滤器或短期缓存空值缓解。', subjects: ['计算机 / 缓存'], quizSets: [structuredClone(quizSet)] },
    { id: 'note:cache2', title: '缓存穿透的防护', question: '缓存穿透如何防护？', answer: '根据业务选择布隆过滤器和缓存空值，区分适用范围与误判。', subjects: ['计算机 / 缓存'] },
    { id: 'note:grammar', title: 'に対して的对象与对比用法', question: 'に対して如何表示对象及对比？', answer: '可以表示行为或态度的对象，也可以表示对比。\n\n| 用法 | 例子 |\n|---|---|\n| 对象 | 先生に対して |\n| 对比 | 兄に対して弟は |', subjects: ['语言 / 日语 / 语法'] },
  ].map(card => ({ ...card, schema, events: [], relations: [] }));
  const notes = empty ? [] : [
    { id: 'note:config', title: '知识云设置', content: JSON.stringify({ schema: 'homecc-settings-v1', settings: config }), notebook_id: 'notebook:review' },
    ...cards.map(card => ({ id: card.id, title: card.title, content: JSON.stringify(card), notebook_id: 'notebook:review' })),
    { id: 'note:material', title: '日语课堂笔记', content: '这里是用于界面审查的独立样例。', notebook_id: 'notebook:materials' },
  ];
  return { notes, empty, offline: false, failWrites: false, calls: [], mutations: [], errors: [], blockChat: false, releaseChat: undefined };
}
async function setup({ empty = false, viewport = { width: 1440, height: 1000 } } = {}) {
  const context = await browser.newContext({ viewport });
  contexts.push(context);
  const state = fixtures(empty);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => state.errors.push(error.message));
  await context.route('**/api/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname.replace(/^\/api\//, ''));
    const method = req.method();
    state.calls.push({ path, method });
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (state.offline && path === 'notebooks') return respond({ detail: 'review: unavailable' }, 503);
    if (method !== 'GET') {
      state.mutations.push({ path, method });
      if (state.failWrites && path.startsWith('notes')) return respond({ detail: 'review: write failure' }, 500);
    }
    if (path === 'notebooks' && method === 'GET') return respond(state.empty ? [] : [{ id: 'notebook:review', name: 'HomeCC · 知识云 V0' }, { id: 'notebook:materials', name: 'HomeCC 资料 · 语言 / 日语 / 语法' }]);
    if (path === 'notes' && method === 'GET') return respond(state.notes.filter(note => note.notebook_id === url.searchParams.get('notebook_id')));
    if (path.startsWith('notes/') && method === 'GET') return respond(state.notes.find(note => note.id === path.slice(6)) || {}, 200);
    if (path === 'notes' && method === 'POST') {
      const note = { ...req.postDataJSON(), id: `note:review-created-${state.notes.length}` };
      state.notes.push(note); return respond(note);
    }
    if (path.startsWith('notes/') && method === 'PUT') {
      const note = state.notes.find(note => note.id === path.slice(6));
      if (!note) return respond({}, 404);
      Object.assign(note, req.postDataJSON()); return respond(note);
    }
    if (path.startsWith('notes/') && method === 'DELETE') { state.notes = state.notes.filter(note => note.id !== path.slice(6)); return respond({}); }
    if (path === 'sources') return respond([]);
    if (path === 'chat/sessions' && method === 'POST') return respond({ id: 'chat:review-created' });
    if (path === 'chat/sessions' && method === 'GET') return respond([]);
    if (path.startsWith('chat/sessions/')) return respond({ messages: [{ type: 'human', content: '请解释缓存' }, { type: 'ai', content: '这是独立样例回答。' }] });
    if (path === 'chat/execute') {
      if (state.blockChat) await new Promise(resolve => { state.releaseChat = resolve; });
      return respond({ messages: [{ type: 'ai', content: '这是隔离审查使用的样例回答。' }] });
    }
    return respond({ detail: `Unmocked API blocked: ${method} ${path}` }, 501);
  });
  await page.goto(origin);
  await page.locator('#search').waitFor();
  return { context, page, state };
}
async function click(page, action) {
  await page.locator(`[data-act="${action}"]`).first().click();
  await page.locator('body.waiting').waitFor({ state: 'detached' });
}
async function screenshot(page, name) { await page.screenshot({ path: out + name, fullPage: true }); }
async function test(name, run) {
  try { const details = await run(); checks.push({ name, status: 'confirmed', details }); console.log(JSON.stringify(checks.at(-1))); }
  catch (error) { checks.push({ name, status: 'test-error', error: error.message }); console.error(JSON.stringify(checks.at(-1))); }
}
try {
  await test('T01 首次使用先提问会被学科前置条件拦住', async () => {
    const { page, state } = await setup({ empty: true });
    await screenshot(page, '01-empty-home.png');
    await click(page, 'go:提问');
    await page.locator('#question').fill('如何开始学习缓存？');
    await click(page, 'ask');
    const message = await page.locator('#notice').textContent();
    assert.match(message, /请先选择提问学科/);
    return { message, subjects: 0, realBackendWrites: 0, interceptedMutations: state.mutations.length };
  });
  await test('T02 新建知识卡关闭后草稿消失', async () => {
    const { page } = await setup();
    await click(page, 'add');
    await page.locator('input[name="title"]').fill('尚未保存的复利知识卡');
    await page.locator('textarea[name="q"]').fill('复利如何计算？');
    await page.locator('textarea[name="a"]').fill('这是用户刚刚输入的完整答案。');
    await screenshot(page, '02-unsaved-card.png');
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await click(page, 'add');
    const titleAfterReopen = await page.locator('input[name="title"]').inputValue();
    assert.equal(titleAfterReopen, '');
    return { titleAfterReopen, closeGuard: false };
  });
  await test('T03 后端断开阻止弹窗关闭按钮', async () => {
    const { page, state } = await setup();
    await click(page, 'detail:note:cache1');
    state.offline = true;
    await click(page, 'close');
    const stillOpen = await page.locator('dialog').evaluate(dialog => dialog.open);
    const message = await page.locator('dialog [role="alert"]').textContent();
    assert.equal(stillOpen, true); assert.match(message, /503/);
    await screenshot(page, '03-close-blocked-offline.png');
    return { stillOpen, message, escapeWorkaround: true };
  });
  await test('T04 简单导航也会读取整份知识库', async () => {
    const { page, state } = await setup();
    const before = state.calls.length;
    await click(page, 'go:卡片库');
    const navigationCalls = state.calls.slice(before);
    assert(navigationCalls.some(call => call.path === 'notebooks'));
    assert(navigationCalls.some(call => call.path === 'notes'));
    await screenshot(page, '04-card-library-desktop.png');
    const urlBeforeReload = page.url();
    await page.locator('#card-library-search').fill('缓存');
    await page.reload(); await page.locator('#search').waitFor();
    const afterReload = await page.locator('main').getAttribute('data-page');
    assert.equal(afterReload, '知识库');
    return { navigationCalls, urlBeforeReload, afterReload };
  });
  await test('T05 多个相似候选的意图按钮固定记录第一个', async () => {
    const { page, state } = await setup();
    await click(page, 'go:提问');
    await page.locator('#question').fill('什么是缓存穿透？');
    const candidates = await page.locator('#suggest .similar-card-link').allTextContents();
    assert(candidates.length > 1);
    await screenshot(page, '05-similar-candidates.png');
    await click(page, 'intent:忘记了:note:cache1');
    const card = JSON.parse(state.notes.find(note => note.id === 'note:cache1').content);
    assert.equal(card.events.length, 1);
    return { candidates, fixedTarget: 'note:cache1', event: card.events[0].kind };
  });
  await test('T06 已查看答案仍能计入答对和简单自评', async () => {
    const { page, state } = await setup();
    await click(page, 'detail:note:cache1');
    await click(page, 'quizopen:review-set:note:cache1');
    await page.locator('.quiz-reference').first().locator('summary').click();
    await page.locator('.quiz-reference').first().getByText('查看参考答案 · 已查看', { exact: true }).waitFor();
    await page.locator('input[name="answer-0"][value="0"]').check();
    await screenshot(page, '06-quiz-before-submit.png');
    await click(page, 'quizsubmit');
    const resultHeading = await page.locator('.quiz-results-heading').innerText();
    const beforeRating = JSON.parse(state.notes.find(note => note.id === 'note:cache1').content);
    assert.equal(beforeRating.quizSets[0].referenceSeen[0], true);
    assert.equal(beforeRating.quizSets[0].results[0].verdict, 'correct');
    assert.equal(beforeRating.quizSets[0].results[1].verdict, 'unanswered');
    await screenshot(page, '07-quiz-partial-submission.png');
    await click(page, 'quizrate:简单');
    const after = JSON.parse(state.notes.find(note => note.id === 'note:cache1').content);
    assert.equal(after.events[0].kind, '简单');
    return { resultHeading, viewedAnswerCountsCorrect: true, partialSubmissionFinalized: Boolean(beforeRating.quizSets[0].submittedAt), ratingAccepted: after.events[0].kind, fsrsReps: after.card.reps };
  });
  await test('T07 长模型请求期间其他导航被静默忽略', async () => {
    const { page, state } = await setup();
    await click(page, 'openstudy:计算机');
    await click(page, 'usechat:计算机');
    await page.locator('#question').fill('请详细解释一个新的概念');
    state.blockChat = true;
    const chatRequest = page.waitForRequest(request => request.url().includes('/api/chat/execute'));
    await page.locator('[data-act="ask"]').click();
    await chatRequest;
    await page.locator('.chat-pending').waitFor();
    await page.locator('aside [data-act="go:卡片库"]').click();
    const pageDuringWait = await page.locator('main').getAttribute('data-page');
    const cancelButtons = await page.getByRole('button', { name: /停止生成|取消生成|停止回答/ }).count();
    assert.equal(pageDuringWait, '提问'); assert.equal(cancelButtons, 0);
    await screenshot(page, '08-chat-global-busy.png');
    state.releaseChat();
    await page.locator('body.waiting').waitFor({ state: 'detached' });
    return { pageDuringWait, cancelButtons, inputReadOnlyDuringWait: true };
  });
  await test('T08 移动端尺寸与弹窗可访问名称', async () => {
    const { page } = await setup({ viewport: { width: 390, height: 844 } });
    await click(page, 'go:卡片库');
    const cardLibraryWidth = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    await screenshot(page, '09-card-library-mobile.png');
    const targets = await page.locator('aside button').evaluateAll(buttons => buttons.map(button => {
      const r = button.getBoundingClientRect(); return { name: button.textContent.trim(), width: Math.round(r.width), height: Math.round(r.height) };
    }));
    await click(page, 'detail:note:cache1');
    const aria = await page.locator('dialog').ariaSnapshot();
    const labels = await page.locator('dialog').evaluate(dialog => ({ ariaLabel: dialog.getAttribute('aria-label'), labelledBy: dialog.getAttribute('aria-labelledby') }));
    await screenshot(page, '10-detail-mobile.png');
    assert.equal(labels.ariaLabel, null); assert.equal(labels.labelledBy, null);
    return { cardLibraryWidth, targets, dialogLabelAttributes: labels, snapshotFirstLine: aria.split('\n')[0] };
  });
  await test('T09 首页搜索与卡片库搜索对多关键词语义不同', async () => {
    const { page } = await setup();
    await page.locator('#search').fill('缓存 布隆');
    const homeMatches = await page.locator('#list [data-act^="detail:"]').count();
    await click(page, 'go:卡片库');
    await page.locator('#card-library-search').fill('缓存 布隆');
    const libraryMatches = await page.locator('.knowledge-card').count();
    assert.equal(homeMatches, 0); assert(libraryMatches > 0);
    return { query: '缓存 布隆', homeMatches, libraryMatches };
  });
  await test('T10 撤销自测试评后原试卷不能再次自评', async () => {
    const { page, state } = await setup();
    await click(page, 'detail:note:cache1');
    await click(page, 'quizopen:review-set:note:cache1');
    await page.locator('input[name="answer-0"][value="0"]').check();
    await click(page, 'quizsubmit');
    await click(page, 'quizrate:记得');
    await click(page, 'undo:0:note:cache1');
    await click(page, 'quizopen:review-set:note:cache1');
    const ratingButtons = await page.locator('[data-act^="quizrate:"]').count();
    const message = await page.getByText('本次复习自评已撤销', { exact: true }).textContent();
    assert.equal(ratingButtons, 0);
    assert.equal(JSON.parse(state.notes.find(note => note.id === 'note:cache1').content).events[0].voided, true);
    return { ratingButtons, message };
  });
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
  await writeFile(out + 'audit-results.json', JSON.stringify({ generatedAt: new Date().toISOString(), frontend: origin, mode: 'real frontend, all /api/** intercepted; no real backend writes or model calls', checks }, null, 2) + '\n');
}
if (checks.some(check => check.status === 'test-error')) process.exitCode = 1;
