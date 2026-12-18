// Second-round UI and product-flow audit against the current frontend.
// All /api requests are intercepted; no real backend writes or model calls.
// Run from project root: node doc/review-assets/audit-ui-round2.mjs
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('./', import.meta.url));
const origin = process.env.REVIEW_URL || 'http://127.0.0.1:5178';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const contexts = [];
const checks = [];
const schema = 'homecc-v1';
const quizSet = {
  id: 'review-set-v2', createdAt: '2026-12-09T08:00:00.000Z', modifiedAt: '2026-12-09T08:00:00.000Z',
  type: 'single', instructions: '', answers: [], referenceSeen: [],
  questions: Array.from({ length: 3 }, (_, i) => ({ type: 'single', question: `第 ${i + 1} 个缓存知识：哪种方式可以减少不存在数据的请求？`,
    options: ['布隆过滤器', '增加请求次数', '移除所有缓存'], correct: [0], explanation: '布隆过滤器可以过滤部分不存在的键。' })),
};
function fixture() {
  const settings = {
    subjects: ['计算机', '计算机 / 缓存', '计算机 / 数据结构', '语言', '语言 / 日语', '语言 / 日语 / 语法'],
    semantic: false,
    materialNotebooks: {
      '计算机 / 缓存': 'notebook:materials',
      '计算机 / 数据结构': 'notebook:materials',
      '语言 / 日语 / 语法': 'notebook:materials',
    },
    noteLocations: { 'note:answer': { scope: '计算机 / 缓存', book: 'notebook:materials' } },
    answerNotes: {}, conversations: {},
  };
  const cards = [
    { id: 'note:cache1', title: '缓存穿透', question: '什么是缓存穿透？', answer: '请求不存在的数据，缓存和数据库均未命中。可以用布隆过滤器或短期缓存空值缓解。', subjects: ['计算机 / 缓存'], sourceNoteId: 'note:answer', quizSets: [structuredClone(quizSet)] },
    { id: 'note:cache2', title: '缓存穿透的防护', question: '缓存穿透如何防护？', answer: '根据业务选择布隆过滤器和缓存空值，区分适用范围与误判。', subjects: ['计算机 / 缓存'] },
    { id: 'note:grammar', title: 'に対して的对象与对比用法', question: 'に対して如何表示对象及对比？', answer: '可以表示行为或态度的对象，也可以表示对比。', subjects: ['语言 / 日语 / 语法'] },
  ].map(card => ({ ...card, schema, events: [], relations: [] }));
  const notes = [
    { id: 'note:config', title: '知识云设置', content: JSON.stringify({ schema: 'homecc-settings-v1', settings }), notebook_id: 'notebook:review' },
    ...cards.map(card => ({ id: card.id, title: card.title, content: JSON.stringify(card), notebook_id: 'notebook:review' })),
    { id: 'note:answer', title: '缓存学习对话', content: '原始答案来源笔记。', notebook_id: 'notebook:materials' },
    { id: 'note:material', title: '日语课堂笔记', content: '独立的样例资料正文。', notebook_id: 'notebook:materials' },
  ];
  return { settings, notes, calls: [], mutations: [], errors: [], offline: false, failCardPut: false, blockChat: false, releaseChat: undefined };
}
async function setup({ hash = '', viewport = { width: 1440, height: 1000 } } = {}) {
  const context = await browser.newContext({ viewport });
  contexts.push(context);
  const state = fixture();
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => state.errors.push(error.message));
  await context.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = decodeURIComponent(url.pathname.replace(/^\/api\//, ''));
    const method = request.method();
    const respond = (json, status = 200) => route.fulfill({ status, json });
    state.calls.push({ path, method });
    if (state.offline && path === 'notebooks') return respond({ detail: 'review offline' }, 503);
    if (method !== 'GET') state.mutations.push({ path, method });
    if (path === 'notebooks' && method === 'GET') return respond([
      { id: 'notebook:review', name: 'HomeCC · 知识云 V0' },
      { id: 'notebook:materials', name: 'HomeCC 资料' },
    ]);
    if (path === 'notes' && method === 'GET')
      return respond(state.notes.filter(note => note.notebook_id === url.searchParams.get('notebook_id')));
    if (path.startsWith('notes/') && method === 'GET')
      return respond(state.notes.find(note => note.id === path.slice(6)) || {}, 404);
    if (path === 'notes' && method === 'POST') {
      const record = { ...request.postDataJSON(), id: `note:created-${state.notes.length}` };
      state.notes.push(record); return respond(record);
    }
    if (path.startsWith('notes/') && method === 'PUT') {
      const record = state.notes.find(note => note.id === path.slice(6));
      if (!record) return respond({ detail: 'missing note' }, 404);
      const update = request.postDataJSON();
      if (state.failCardPut && record.id === 'note:cache1') return respond({ detail: 'injected card write failure' }, 500);
      Object.assign(record, update); return respond(record);
    }
    if (path.startsWith('notes/') && method === 'DELETE') {
      state.notes = state.notes.filter(note => note.id !== path.slice(6)); return respond({});
    }
    if (path === 'sources') return respond([]);
    if (path === 'chat/sessions' && method === 'POST') return respond({ id: 'chat:review-v2' });
    if (path === 'chat/execute') {
      if (state.blockChat) await new Promise(resolve => { state.releaseChat = resolve; });
      return respond({ messages: [{ type: 'ai', content: '隔离测试回答：这是样例内容。' }] });
    }
    return respond({ detail: `Unmocked API blocked: ${method} ${path}` }, 501);
  });
  await page.goto(origin + hash);
  await page.locator('main').waitFor();
  await page.locator('#search, #card-library-search, #material-search, #manager-search').first().waitFor().catch(() => {});
  return { context, page, state };
}
async function click(page, action) {
  await page.locator(`[data-act="${action}"]`).first().click();
  await page.locator('body.waiting').waitFor({ state: 'detached' });
}
async function check(name, run) {
  try {
    const details = await run();
    checks.push({ name, status: 'confirmed', details });
    console.log(JSON.stringify(checks.at(-1)));
  } catch (error) {
    checks.push({ name, status: 'test-error', error: error.message });
    console.error(JSON.stringify(checks.at(-1)));
  }
}
function record(state, id) { return state.notes.find(note => note.id === id); }
function card(state, id) { return JSON.parse(record(state, id).content); }
function settings(state) { return JSON.parse(record(state, 'note:config').content).settings; }
try {
  await check('R2-01 知识卡关闭保护可保存并恢复草稿', async () => {
    const { page } = await setup();
    await click(page, 'add');
    await page.locator('input[name="title"]').fill('第二轮未保存的复利卡');
    await page.locator('textarea[name="q"]').fill('复利怎样增长？');
    await page.locator('textarea[name="a"]').fill('样例答案不会离开本机浏览器。');
    await click(page, 'close');
    const prompt = await page.locator('#card-draft-close').innerText();
    assert.match(prompt, /保存草稿并关闭/);
    await click(page, 'draft-keep');
    await click(page, 'add');
    const restoredTitle = await page.locator('input[name="title"]').inputValue();
    assert.equal(restoredTitle, '第二轮未保存的复利卡');
    return { restoredTitle, guard: true };
  });
  await check('R2-02 后端离线时详情仍可关闭且无需刷新数据', async () => {
    const { page, state } = await setup();
    await click(page, 'detail:note:cache1');
    state.offline = true;
    const before = state.calls.length;
    await click(page, 'close');
    assert.equal(await page.locator('dialog').evaluate(dialog => dialog.open), false);
    return { closed: true, requestsWhileClosing: state.calls.length - before };
  });
  await check('R2-03 纯导航不重读数据且刷新还原路由', async () => {
    const { page, state } = await setup();
    const before = state.calls.length;
    await click(page, 'go:卡片库');
    const navigationCalls = state.calls.slice(before);
    assert.equal(navigationCalls.length, 0);
    await page.reload();
    await page.locator('#card-library-search').waitFor();
    assert.equal(await page.locator('main').getAttribute('data-page'), '卡片库');
    return { navigationCalls, afterReload: '卡片库', route: new URL(page.url()).hash };
  });
  await check('R2-04 多条相似知识点必须先明确选择记录对象', async () => {
    const { page, state } = await setup({ hash: '#page=提问&scope=计算机%20%2F%20缓存' });
    await page.locator('#question').fill('什么是缓存穿透？');
    const names = await page.locator('.similar-card-link').allTextContents();
    assert(names.length > 1);
    assert.equal(await page.locator('.similar-intent').isVisible(), false);
    await page.locator('input[name^="similar-target-"][value="note:cache2"]').check();
    await page.locator('.similar-intent').getByRole('button', { name: '忘记了', exact: true }).click();
    await page.locator('body.waiting').waitFor({ state: 'detached' });
    assert.equal(card(state, 'note:cache2').events.at(-1).kind, '忘记了');
    assert.equal(card(state, 'note:cache1').events.length, 0);
    return { candidates: names, selected: '缓存穿透的防护', recordedOn: '缓存穿透的防护' };
  });
  await check('R2-05 答案曝光和撤销后重评得到改进提示', async () => {
    const { page, state } = await setup();
    await click(page, 'detail:note:cache1');
    await click(page, 'quiz:note:cache1');
    await page.locator('[data-act="quizopen:review-set-v2:note:cache1"]').waitFor();
    await click(page, 'quizopen:review-set-v2:note:cache1');
    await page.locator('.quiz-reference').first().locator('summary').click();
    await page.locator('.quiz-reference').first().getByText(/已查看/).waitFor();
    await page.locator('input[name="answer-0"][value="0"]').check();
    await click(page, 'quizsubmit');
    const copy = await page.locator('.quiz-results-heading').innerText();
    const exposurePrompt = await page.locator('.quiz-scope').allTextContents();
    assert.match(exposurePrompt.join(' '), /看过参考答案/);
    await click(page, 'quizrate:简单');
    await click(page, 'undo:0:note:cache1');
    await click(page, 'quizopen:review-set-v2:note:cache1');
    const promptAfterUndo = await page.locator('.quiz-summary, .quiz-scope, [role=dialog]').allTextContents();
    const ratingButtonCount = await page.locator('[data-act^="quizrate:"]').count();
    assert(ratingButtonCount > 0);
    assert(promptAfterUndo.join(' ').includes('可以重新评价'));
    return { result: copy, answerExposureVisible: true, revokedRatingCanBeRepeated: true };
  });
  await check('R2-06 搜索入口使用一致的多词语义', async () => {
    const { page } = await setup();
    await page.locator('#search').fill('缓存 布隆');
    const home = await page.locator('#list [data-act^="detail:"]').evaluateAll(nodes => nodes.map(node => node.dataset.act));
    await click(page, 'go:卡片库');
    await page.locator('#card-library-search').fill('缓存 布隆');
    const library = await page.locator('.knowledge-card').evaluateAll(nodes => nodes.map(node => node.dataset.act));
    assert.deepEqual(home, library);
    return { query: '缓存 布隆', home, library };
  });
  await check('R2-07 资料库笔记编辑弹窗关闭仍会丢弃未保存内容', async () => {
    const { page } = await setup({ hash: '#page=资料库&scope=计算机%20%2F%20缓存' });
    await page.locator('[data-act="material-new:note"]').click();
    await page.locator('.note-markdown-editor textarea').waitFor();
    await page.locator('input[name="title"]').fill('资料库模态草稿');
    await page.locator('.note-markdown-editor textarea').fill('这段内容尚未保存。');
    await click(page, 'close');
    await page.locator('[data-act="material-new:note"]').click();
    await page.locator('.note-markdown-editor textarea').waitFor();
    const title = await page.locator('input[name="title"]').inputValue();
    const content = await page.locator('.note-markdown-editor textarea').inputValue();
    assert.equal(title, ''); assert.equal(content, '');
    return { titleAfterReopen: title, contentAfterReopen: content, closeGuard: false };
  });
  await check('R2-08 知识卡移动失败时源笔记归属先行改变', async () => {
    const { page, state } = await setup();
    await click(page, 'detail:note:cache1');
    await click(page, 'edit:note:cache1');
    await page.locator('input[name="subjects"][value="计算机 / 缓存"]').uncheck();
    await page.locator('input[name="subjects"][value="计算机 / 数据结构"]').check();
    state.failCardPut = true;
    await click(page, 'save:note:cache1');
    const message = await page.locator('dialog [role="alert"]').textContent();
    const cardSubjects = card(state, 'note:cache1').subjects;
    const noteScope = settings(state).noteLocations['note:answer'].scope;
    assert.match(message, /500/);
    assert.deepEqual(cardSubjects, ['计算机 / 缓存']);
    assert.equal(noteScope, '计算机 / 数据结构');
    return { error: message, cardScope: cardSubjects[0], linkedNoteScope: noteScope, inconsistent: true };
  });
  await check('R2-09 已命名弹窗与移动触控目标状态复核', async () => {
    const { page } = await setup({ viewport: { width: 390, height: 844 } });
    await click(page, 'detail:note:cache1');
    const dialog = await page.locator('dialog').evaluate(el => ({ labelledBy: el.getAttribute('aria-labelledby'), title: document.getElementById(el.getAttribute('aria-labelledby'))?.textContent }));
    const nav = await page.locator('aside nav button').evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { label: node.textContent.trim(), width: Math.round(r.width), height: Math.round(r.height) }; }));
    assert.equal(dialog.labelledBy, 'modal-title');
    assert(nav.every(button => button.height >= 40));
    return { dialog, nav };
  });
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
  await writeFile(out + 'audit-results-round2.json', JSON.stringify({ generatedAt: new Date().toISOString(), frontend: origin, mode: 'real frontend, all /api/** intercepted with isolated mock state; no real backend writes or model calls', checks }, null, 2) + '\n');
}
if (checks.some(entry => entry.status === 'test-error')) process.exitCode = 1;
