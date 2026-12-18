// Focused second-round checks for material-note drafts and cross-record migration failure.
// All API requests are intercepted; no real backend writes or model calls.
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
function makeState() {
  const settings = {
    subjects: ['计算机', '计算机 / 缓存', '计算机 / 数据结构'],
    semantic: false,
    materialNotebooks: {
      '计算机 / 缓存': 'notebook:materials',
      '计算机 / 数据结构': 'notebook:materials',
    },
    noteLocations: { 'note:answer': { scope: '计算机 / 缓存', book: 'notebook:materials' } },
    answerNotes: {}, conversations: {},
  };
  const card = {
    id: 'note:cache1', title: '缓存穿透', question: '什么是缓存穿透？',
    answer: '请求不存在的数据。', subjects: ['计算机 / 缓存'], sourceNoteId: 'note:answer',
    schema, events: [], relations: [],
  };
  return {
    settings,
    notes: [
      { id: 'note:config', title: '知识云设置', notebook_id: 'notebook:review', content: JSON.stringify({ schema: 'homecc-settings-v1', settings }) },
      { id: card.id, title: card.title, notebook_id: 'notebook:review', content: JSON.stringify(card) },
      { id: 'note:answer', title: '来源笔记', notebook_id: 'notebook:materials', content: '来源正文' },
    ],
    failCardPut: false,
    calls: [],
  };
}
async function setup(hash = '#page=资料库&scope=计算机%20%2F%20缓存') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(context);
  const state = makeState();
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await context.route('**/api/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname.replace(/^\/api\//, ''));
    const method = req.method();
    state.calls.push({ path, method });
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (path === 'notebooks' && method === 'GET') return respond([
      { id: 'notebook:review', name: 'HomeCC · 知识云 V0' },
      { id: 'notebook:materials', name: 'HomeCC 资料' },
    ]);
    if (path === 'notes' && method === 'GET') return respond(state.notes.filter(note => note.notebook_id === url.searchParams.get('notebook_id')));
    if (path.startsWith('notes/') && method === 'GET') {
      const note = state.notes.find(entry => entry.id === path.slice(6));
      return note ? respond(note) : respond({ detail: 'missing' }, 404);
    }
    if (path.startsWith('notes/') && method === 'PUT') {
      const note = state.notes.find(entry => entry.id === path.slice(6));
      if (!note) return respond({ detail: 'missing' }, 404);
      if (state.failCardPut && note.id === 'note:cache1') return respond({ detail: 'injected card write failure' }, 500);
      Object.assign(note, req.postDataJSON());
      return respond(note);
    }
    if (path === 'sources') return respond([]);
    return respond({ detail: `Unmocked API blocked: ${method} ${path}` }, 501);
  });
  await page.goto(origin + hash);
  await page.locator('#material-search').waitFor();
  return { page, state };
}
async function click(page, action) {
  await page.locator(`[data-act="${action}"]`).first().click();
  await page.locator('body.waiting').waitFor({ state: 'detached' });
}
function card(state) { return JSON.parse(state.notes.find(note => note.id === 'note:cache1').content); }
function settings(state) { return JSON.parse(state.notes.find(note => note.id === 'note:config').content).settings; }
try {
  {
    const { page } = await setup();
    await page.locator('[data-act="material-new:note"]').click();
    await page.locator('.note-markdown-editor textarea').waitFor();
    await page.locator('input[name="title"]').fill('资料库模态草稿');
    await page.locator('.note-markdown-editor textarea').fill('这段内容尚未保存。');
    await click(page, 'close');
    await page.locator('[data-act="material-new:note"]').click();
    await page.locator('.note-markdown-editor textarea').waitFor();
    const titleAfterReopen = await page.locator('input[name="title"]').inputValue();
    const contentAfterReopen = await page.locator('.note-markdown-editor textarea').inputValue();
    assert.equal(titleAfterReopen, '');
    assert.equal(contentAfterReopen, '');
    checks.push({ name: 'R2-07 资料库笔记模态编辑没有草稿保护', status: 'confirmed', details: { titleAfterReopen, contentAfterReopen, closeGuard: false } });
  }
  {
    const { page, state } = await setup('#page=知识库&scope=计算机%20%2F%20缓存');
    await click(page, 'detail:note:cache1');
    await click(page, 'edit:note:cache1');
    await page.locator('input[name="subjects"][value="计算机 / 缓存"]').uncheck();
    await page.locator('input[name="subjects"][value="计算机 / 数据结构"]').check();
    state.failCardPut = true;
    await click(page, 'save:note:cache1');
    const error = await page.locator('dialog [role="alert"]').textContent();
    const cardScope = card(state).subjects;
    const linkedNoteScope = settings(state).noteLocations['note:answer'].scope;
    assert.match(error, /500/);
    assert.deepEqual(cardScope, ['计算机 / 缓存']);
    assert.equal(linkedNoteScope, '计算机 / 数据结构');
    checks.push({ name: 'R2-08 知识卡迁移失败造成来源笔记归属不一致', status: 'confirmed', details: { error, cardScope: cardScope[0], linkedNoteScope, inconsistent: true } });
  }
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
  await writeFile(out + 'audit-results-round2-focus.json', JSON.stringify({ generatedAt: new Date().toISOString(), frontend: origin, mode: 'real frontend, all /api/** intercepted; no real backend writes or model calls', checks }, null, 2) + '\n');
}
console.log(JSON.stringify(checks));
