// Regression checks for the UI audit. Every API request is intercepted.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const origin = process.env.REVIEW_URL || "http://127.0.0.1:5180";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const contexts = [];
const errors = [];
const schema = "homecc-v1";
const quizSet = {
  id: "review-set",
  createdAt: "2026-12-08T08:00:00.000Z",
  modifiedAt: "2026-12-08T08:00:00.000Z",
  type: "single",
  instructions: "",
  answers: [],
  referenceSeen: [],
  questions: Array.from({ length: 3 }, (_, i) => ({
    type: "single",
    question: `第 ${i + 1} 个缓存知识：哪种方式可以减少不存在数据的请求？`,
    options: ["布隆过滤器", "增加请求次数", "移除所有缓存"],
    correct: [0],
    explanation: "布隆过滤器可以过滤部分不存在的键。",
  })),
};
function fixtures(empty) {
  const config = {
    subjects: [
      "计算机",
      "计算机 / 缓存",
      "语言",
      "语言 / 日语",
      "语言 / 日语 / 语法",
    ],
    semantic: false,
    materialNotebooks: { "语言 / 日语 / 语法": "notebook:materials" },
    conversations: {
      "chat:older": {
        id: "chat:older",
        title: "很早创建、刚刚继续讨论的缓存问题",
        subject: "计算机",
      },
      "chat:newer": {
        id: "chat:newer",
        title: "较新创建的日语问题",
        subject: "语言 / 日语 / 语法",
      },
    },
  };
  const cards = [
    {
      id: "note:cache1",
      title: "缓存穿透",
      question: "什么是缓存穿透？",
      answer:
        "请求不存在的数据，缓存和数据库均未命中。可以用布隆过滤器或短期缓存空值缓解。",
      subjects: ["计算机 / 缓存"],
      quizSets: [structuredClone(quizSet)],
    },
    {
      id: "note:cache2",
      title: "缓存穿透的防护",
      question: "缓存穿透如何防护？",
      answer: "根据业务选择布隆过滤器和缓存空值，区分适用范围与误判。",
      subjects: ["计算机 / 缓存"],
    },
    {
      id: "note:grammar",
      title: "に対して的对象与对比用法",
      question: "に対して如何表示对象及对比？",
      answer:
        "可以表示行为或态度的对象，也可以表示对比。\n\n| 用法 | 例子 |\n|---|---|\n| 对象 | 先生に対して |\n| 对比 | 兄に対して弟は |",
      subjects: ["语言 / 日语 / 语法"],
    },
  ].map((card) => ({ ...card, schema, events: [], relations: [] }));
  const notes = empty
    ? []
    : [
        {
          id: "note:config",
          title: "知识云设置",
          content: JSON.stringify({
            schema: "homecc-settings-v1",
            settings: config,
          }),
          notebook_id: "notebook:review",
        },
        ...cards.map((card) => ({
          id: card.id,
          title: card.title,
          content: JSON.stringify(card),
          notebook_id: "notebook:review",
        })),
        {
          id: "note:material",
          title: "日语课堂笔记",
          content: "这里是用于界面审查的独立样例。",
          notebook_id: "notebook:materials",
        },
      ];
  return {
    notes: notes.map((note) => ({ ...note, updated: "initial" })),
    revision: 0,
    empty,
    offline: false,
    failChat: false,
    calls: [],
    mutations: [],
    extractionPrompts: [],
    polishPrompts: [],
    chatRequests: [],
    promptHistory: [],
    polishResponse: undefined,
    blockChat: false,
    releaseChat: undefined,
  };
}
async function setup({
  empty = false,
  viewport = { width: 1440, height: 1000 },
} = {}) {
  const context = await browser.newContext({ viewport });
  contexts.push(context);
  const state = fixtures(empty);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  await context.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname.replace(/^\/api\//, ""));
    const method = req.method();
    state.calls.push({ path, method });
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (state.offline && path === "notebooks")
      return respond({ detail: "review: unavailable" }, 503);
    if (method !== "GET") {
      state.mutations.push({ path, method });
      if (state.failChat && path === "chat/execute")
        return respond({ detail: "review: chat failure" }, 503);
    }
    if (path === "notebooks" && method === "POST") {
      state.empty = false;
      return respond({ id: "notebook:review", name: "HomeCC · 知识云 V0" });
    }
    if (path === "notebooks" && method === "GET")
      return respond(
        state.empty
          ? []
          : [
              { id: "notebook:review", name: "HomeCC · 知识云 V0" },
              {
                id: "notebook:materials",
                name: "HomeCC 资料 · 语言 / 日语 / 语法",
              },
            ],
      );
    if (path === "notes" && method === "GET")
      return respond(
        state.notes.filter(
          (note) => note.notebook_id === url.searchParams.get("notebook_id"),
        ),
      );
    if (path.endsWith("/annotations") && method === "GET") return respond({revision:0, items:[]});
    if (path.startsWith("notes/") && method === "GET")
      return respond(
        state.notes.find((note) => note.id === path.slice(6)) || {},
        200,
      );
    if (path === "notes" && method === "POST") {
      if (state.failNoteTitle === req.postDataJSON().title) {
        state.failNoteTitle = undefined;
        return respond({detail:"测试写入失败"}, 503);
      }
      const note = {
        ...req.postDataJSON(),
        id: `note:review-created-${state.notes.length}`,
        updated: String(++state.revision),
      };
      state.notes.push(note);
      return respond(note);
    }
    if (path.startsWith("notes/") && method === "PUT") {
      const note = state.notes.find((note) => note.id === path.slice(6));
      if (!note) return respond({}, 404);
      const { expectedUpdated, ...fields } = req.postDataJSON();
      if (expectedUpdated !== note.updated)
        return respond({ detail: "远端已更新" }, 409);
      Object.assign(note, fields, { updated: String(++state.revision) });
      return respond(note);
    }
    if (path.startsWith("notes/") && method === "DELETE") {
      state.notes = state.notes.filter((note) => note.id !== path.slice(6));
      return respond({});
    }
    if (path === "sources") return respond([]);
    if (path === "chat/prompt-history" && method === "GET")
      return respond(state.promptHistory);
    const rememberPrompt = (kind, text) => {
      if (text) state.promptHistory.push({
        kind, text, count: 1, updated: new Date(Date.UTC(2026, 11, 11, 10, 0, state.promptHistory.length)).toISOString(),
      });
    };
    if (path === "chat/sessions" && method === "POST")
      return respond({ id: "chat:review-created" });
    if (path === "chat/sessions" && method === "GET") return respond([]);
    if (path.startsWith("chat/sessions/"))
      return respond({
        messages: [
          { type: "human", content: "请解释缓存" },
          { type: "ai", content: "这是独立样例回答。" },
        ],
      });
    if (path === "chat/execute") {
      const { message, strength } = req.postDataJSON();
      state.chatRequests.push({ message, strength });
      if (message === "课文里的「敬う」怎么读？") {
        assert.equal(req.postDataJSON().require_complete, false);
        return respond({ messages: [{ type: "ai", content: "这个词读作うやまう。", truncated: true }] });
      }
      if (
        message.startsWith("润色一张知识卡。") ||
        message.startsWith("根据知识点生成一张知识卡草稿。")
      ) {
        const { context: reference } = req.postDataJSON();
        assert.deepEqual(reference, { notes: [], sources: [] });
        const payload = JSON.parse(message.split("\n").at(-1));
        state.polishPrompts.push(payload);
        rememberPrompt("polish", payload.instructions);
        return respond({
          messages: [{
            type: "ai",
            content: JSON.stringify(state.polishResponse ?? {
              question: "每期利息如何计入下一期本金？",
              answer: "每一期都用 **更新后的本金** 计息。",
            }),
          }],
        });
      }
      if (message.includes("拆成 1 至 5 个")) {
        const payload = JSON.parse(message.slice(message.indexOf("{")));
        state.extractionPrompts.push(payload);
        rememberPrompt("extract", payload.instructions);
        return respond({
          messages: [
            {
              type: "ai",
              content: JSON.stringify(
                payload.instructions
                  ? [
                      {
                        title: "润色后的复利卡",
                        question: "复利如何计算？",
                        answer: "每个周期都用更新后的本金计息。",
                      },
                    ]
                  : [
                      {
                        title: "第一项",
                        sourceQuote: "样例回答",
                        question: "如何计算复利？",
                        answer: "逐期按本金和利息重新计算。",
                      },
                      {
                        title: "第二项",
                        sourceQuote: "模型虚构的引文",
                        question: "如何计算单利？",
                        answer: "只对本金计息。",
                      },
                    ],
              ),
            },
          ],
        });
      }
      if (state.blockChat)
        await new Promise((resolve) => {
          state.releaseChat = resolve;
        });
      return respond({
        messages: [{ type: "ai", content: "这是隔离审查使用的样例回答。" }],
      });
    }
    return respond({ detail: `Unmocked API blocked: ${method} ${path}` }, 501);
  });
  await page.goto(origin);
  await page.locator("#search").waitFor();
  return { context, page, state };
}
async function click(page, action) {
  await page.locator(`[data-act="${action}"]`).first().click();
  await page.locator("body.waiting").waitFor({ state: "detached" });
}
const readCard = (state, id) =>
  JSON.parse(state.notes.find((note) => note.id === id).content);

try {
  {
    const { page, state } = await setup({ empty: true });
    await click(page, "go:提问");
    await page.locator("#question").fill("如何开始学习缓存？");
    await click(page, "ask");
    await page.locator("#answer .assistant-message").waitFor();
    await page.getByRole("button", { name: "发送问题" }).waitFor();
    assert(state.mutations.some(({ path }) => path === "chat/execute"));
    assert.equal(
      readCard(
        state,
        state.notes.find((note) => note.title === "知识云设置").id,
      ).settings.conversations["chat:review-created"].subject,
      "待分类",
    );
  }
  {
    const { page, state } = await setup({ viewport: { width: 390, height: 844 } });
    const saved = state.notes.find((note) => note.id === "note:config");
    const config = JSON.parse(saved.content);
    config.settings.semantic = true;
    saved.content = JSON.stringify(config);
    state.notes.push({
      id: "note:kana", title: "敬う", updated: "initial", notebook_id: "notebook:review",
      content: JSON.stringify({
        schema: "homecc-v1", title: "敬う", question: "敬う",
        answer: "读音：うやまう", subjects: ["语言 / 日语"], events: [],
      }),
    });
    await page.reload();
    await page.locator("#search").waitFor();
    await click(page, "go:提问");
    const strength = page.getByRole("combobox", { name: "提问消耗", exact: true });
    assert.equal(await strength.inputValue(), "standard");
    await strength.selectOption("low");
    const input = page.getByLabel("提问内容", { exact: true });
    await input.fill("课文里的「敬う」怎么读？");
    await page.locator("#suggest").getByRole("button", { name: "敬う", exact: true }).waitFor();
    assert.deepEqual(state.chatRequests, []);
    await click(page, "ask");
    await page.locator("#answer").getByRole("button", { name: "敬う", exact: true }).waitFor();
    await page.getByRole("button", { name: "发送问题" }).waitFor();
    await page.getByText(/本次回答已达到输出上限/).waitFor();
    assert.deepEqual(state.chatRequests, [{ message: "课文里的「敬う」怎么读？", strength: "low" }]);

    await input.fill("请解释复利的时间价值。");
    await click(page, "ask");
    await page.locator("#answer .assistant-message").nth(1).waitFor();
    await page.getByRole("button", { name: "发送问题" }).waitFor();
    assert.deepEqual(state.chatRequests, [
      { message: "课文里的「敬う」怎么读？", strength: "low" },
      { message: "请解释复利的时间价值。", strength: "low" },
    ]);
    await page.reload();
    assert.equal(await strength.inputValue(), "low");
    await strength.selectOption("standard");
    await page.getByLabel("提问内容", { exact: true }).fill("请解释缓存穿透。");
    await click(page, "ask");
    await page.locator("#answer .assistant-message").waitFor();
    assert.ok(state.chatRequests.some(({ message, strength }) => message === "请解释缓存穿透。" && strength === "standard"));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  }
  {
    const { page, state } = await setup();
    await click(page, "add");
    const title = page.locator('input[name="title"]');
    await title.fill("尚未保存的复利知识卡");
    await page.locator('textarea[name="q"]').fill("复利如何计算？");
    await page
      .locator('textarea[name="a"]')
      .fill("这是用户刚刚输入的完整答案。");
    const group = page.getByLabel("缓存", { exact: true });
    await page
      .locator("dialog summary")
      .getByText("计算机", { exact: true })
      .click();
    await group.check();
    await page.keyboard.press("Escape");
    await page.getByText("有未保存的修改。").waitFor();
    await click(page, "draft-continue");
    assert.equal(await title.inputValue(), "尚未保存的复利知识卡");
    const bounds = await page.locator("dialog").boundingBox();
    await page.mouse.click(4, bounds.y + 14);
    await page.getByText("有未保存的修改。").waitFor();
    await click(page, "draft-keep");
    assert.equal(state.mutations.length, 0);
    await page.reload();
    await page.locator("#search").waitFor();
    await click(page, "add");
    assert.equal(await title.inputValue(), "尚未保存的复利知识卡");
    assert(await group.isChecked());
    await click(page, "save:");
    await page.locator("dialog").waitFor({ state: "hidden" });
    await click(page, "add");
    assert.equal(await title.inputValue(), "");
    await click(page, "close");
    await click(page, "detail:note:cache1");
    await click(page, "edit:note:cache1");
    await title.fill("缓存改名草稿");
    await click(page, "close");
    await click(page, "draft-discard");
    assert.equal(readCard(state, "note:cache1").title, "缓存穿透");
    assert.equal(
      state.mutations.filter(({ path }) => path === "notes/note:cache1").length,
      0,
    );
  }
  {
    const { page, state } = await setup({ viewport: { width: 390, height: 844 } });
    const olderPrompt = "用日常语言多解释一步。";
    state.promptHistory.push(
      { kind: "polish", text: olderPrompt, count: 1, updated: "2026-12-01" },
      { kind: "polish", text: "保留核心术语和原意，用简短清楚的话表达。", count: 10, updated: "2026-12-10" },
    );
    await page.goto(origin + "/#" + new URLSearchParams({ scope: "语言 / 日语" }));
    await page.getByRole("heading", { name: "语言 / 日语", exact: true }).waitFor();
    await click(page, "add");
    const dialog = page.getByRole("dialog");
    await dialog.locator(".card-polish > summary").click();
    await click(page, "card-polish");
    await dialog.getByText(/先填写知识点名称/).waitFor();
    assert.equal(state.polishPrompts.length, 0);
    const title = dialog.locator('[name="title"]');
    const front = dialog.locator('[name="q"]');
    const back = dialog.locator('[name="a"]');
    const range = dialog.getByLabel("范围", { exact: true });
    const prompt = dialog.getByRole("textbox", { name: /提示词/ });
    const preview = dialog.locator(".card-polish-preview");
    await title.fill("复利计算");
    await prompt.fill("用一句话说明概念。");
    await click(page, "card-polish");
    await preview.getByRole("heading", { name: "草稿预览" }).waitFor();
    assert.equal(await preview.locator("article").count(), 2);
    assert.deepEqual(state.polishPrompts[0], {
      target: ["question", "answer"],
      draftFields: ["question", "answer"],
      instructions: "用一句话说明概念。",
      source: { title: "复利计算", subjects: ["语言 / 日语"], question: "", answer: "" },
    });
    assert.equal(await front.inputValue(), "");
    assert.equal(await back.inputValue(), "");
    await preview.getByRole("button", { name: "填入草稿" }).click();
    await preview.waitFor({ state: "hidden" });
    assert.equal(await front.inputValue(), "每期利息如何计入下一期本金？");
    assert.equal(await back.inputValue(), "每一期都用 **更新后的本金** 计息。");
    assert.equal(state.mutations.filter(({ path }) => path === "notes").length, 0);

    await front.fill("下一期本金怎么算？");
    await back.fill("");
    await range.selectOption("answer");
    await click(page, "card-polish");
    assert.deepEqual(state.polishPrompts.at(-1).draftFields, ["answer"]);
    assert.equal(state.polishPrompts.at(-1).source.question, "下一期本金怎么算？");
    await preview.getByRole("button", { name: "填入草稿" }).click();
    assert.equal(await front.inputValue(), "下一期本金怎么算？");

    await range.selectOption("both");
    await front.fill("复利怎么算？");
    await back.fill("每期把利息算到本金里。");
    await prompt.fill("保留金融术语，答案简短一点。");
    const previous = dialog.getByRole("button", { name: olderPrompt, exact: true });
    await previous.click();
    await previous.click();
    assert.equal(await dialog.locator(".prompt-shortcut-buttons button").getByText(/保留核心术语/).count(), 0);
    const withShortcut = "保留金融术语，答案简短一点。\n" + olderPrompt;
    assert.equal(await prompt.inputValue(), withShortcut);
    assert.ok(await dialog.locator(".card-polish").evaluate((panel) => panel.scrollWidth <= panel.clientWidth + 1));
    await click(page, "card-polish");
    await preview.getByRole("heading", { name: "润色预览" }).waitFor();
    assert.equal(await preview.locator("article").count(), 2);
    await preview.getByText("更新后的本金", { exact: true }).waitFor();
    assert.deepEqual(state.polishPrompts.at(-1), {
      target: ["question", "answer"],
      instructions: withShortcut,
      source: {
        title: "复利计算", subjects: ["语言 / 日语"],
        question: "复利怎么算？", answer: "每期把利息算到本金里。",
      },
    });
    assert.equal(await front.inputValue(), "复利怎么算？");
    assert.equal(await back.inputValue(), "每期把利息算到本金里。");
    await preview.getByRole("button", { name: "取消预览" }).click();
    await preview.waitFor({ state: "hidden" });
    assert.equal(await back.inputValue(), "每期把利息算到本金里。");

    state.polishResponse = { question: "只返回了一面" };
    await click(page, "card-polish");
    await dialog.getByText(/没有返回完整的卡片内容/).waitFor();
    assert.equal(await back.inputValue(), "每期把利息算到本金里。");
    assert.equal(await preview.isVisible(), false);
    state.polishResponse = undefined;
    await range.selectOption("answer");
    await click(page, "card-polish");
    assert.deepEqual(state.polishPrompts.at(-1).target, ["answer"]);
    await preview.getByRole("button", { name: "应用润色" }).click();
    await preview.waitFor({ state: "hidden" });
    assert.equal(await title.inputValue(), "复利计算");
    assert.equal(await front.inputValue(), "复利怎么算？");
    assert.equal(await back.inputValue(), "每一期都用 **更新后的本金** 计息。");
    assert.equal(state.mutations.filter(({ path }) => path === "notes").length, 0);
    await click(page, "close");
    await click(page, "draft-keep");
    await page.reload();
    await page.locator("#search").waitFor();
    await click(page, "add");
    assert.equal(await back.inputValue(), "每一期都用 **更新后的本金** 计息。");
    await dialog.locator(".card-polish > summary").click();
    await dialog.locator(".prompt-shortcut-buttons button").first().waitFor();
    assert.equal(
      await dialog.locator(".prompt-shortcut-buttons button").first().getAttribute("title"),
      olderPrompt,
    );
    const bundles = dialog.getByRole("group", { name: "我的常用组合" });
    const combination = bundles.getByRole("button").first();
    await combination.waitFor();
    assert.equal(await combination.getAttribute("title"), "保留金融术语\n答案简短一点。\n" + olderPrompt);
    await prompt.fill("保留金融术语");
    await combination.click();
    const composed = "保留金融术语\n答案简短一点。\n" + olderPrompt;
    assert.equal(await prompt.inputValue(), composed);
    await combination.click();
    assert.equal(await prompt.inputValue(), composed);
    await click(page, "save:");
    await dialog.waitFor({ state: "hidden" });
    const note = state.notes.find((entry) => entry.title === "复利计算");
    assert.equal(JSON.parse(note.content).answer, "每一期都用 **更新后的本金** 计息。");
  }
  {
    const { page, state } = await setup();
    await click(page, "detail:note:cache1");
    state.offline = true;
    const before = state.calls.length;
    await click(page, "close");
    assert.equal(state.calls.length, before);
    assert(
      await page
        .getByRole("button", { name: /缓存穿透.*计算机/ })
        .first()
        .evaluate((el) => el === document.activeElement),
    );
    for (const target of ["卡片库", "提问", "今日复习", "遗忘记录", "知识库"])
      await click(page, "go:" + target);
    assert.equal(state.calls.length, before);
  }
  {
    const { page } = await setup();
    await page.locator("#search").fill("缓存 布隆");
    const home = await page
      .locator('#list [data-act^="detail:"]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.act));
    assert.equal(home.length, 2);
    await click(page, "go:卡片库");
    await page.locator("#card-library-search").fill("缓存 布隆");
    assert.deepEqual(
      await page
        .locator(".knowledge-card")
        .evaluateAll((nodes) => nodes.map((node) => node.dataset.act)),
      home,
    );
    await page.reload();
    await page.locator("#card-library-search").waitFor();
    assert.equal(
      await page.locator("#card-library-search").inputValue(),
      "缓存 布隆",
    );
    await page.goBack();
    await page.locator("#search").waitFor();
    assert.equal(await page.locator("#search").inputValue(), "缓存 布隆");
  }
  {
    const { page, state } = await setup();
    await click(page, "go:提问");
    await page.locator("#question").fill("什么是缓存穿透？");
    assert.equal(
      await page.locator('#suggest [data-act^="intent:"]').count(),
      0,
    );
    await page.getByRole("radio", { name: "选择 缓存穿透的防护" }).check();
    await click(page, "intent:忘记了:note:cache2");
    assert.equal(readCard(state, "note:cache1").events.length, 0);
    assert.equal(readCard(state, "note:cache2").events[0].kind, "忘记了");
  }
  {
    const { page, state } = await setup({
      viewport: { width: 390, height: 844 },
    });
    assert(
      await page
        .locator("aside nav button")
        .evaluateAll((nodes) =>
          nodes.every((node) => node.getBoundingClientRect().height >= 44),
        ),
    );
    await click(page, "detail:note:cache1");
    assert(
      await page
        .getByRole("dialog", { name: "缓存穿透", exact: true })
        .isVisible(),
    );
    await click(page, "quizopen:review-set:note:cache1");
    await page.locator(".quiz-reference summary").first().click();
    await page.locator('input[name="answer-0"][value="0"]').check();
    await click(page, "quizsubmit");
    assert.equal(state.mutations.length, 0);
    await page.getByText(/还有 2 题未答，仍可交卷/).waitFor();
    await click(page, "quizsubmit-confirm");
    await page.getByText("有 1 题看过参考答案 · 独立答对 0 题").waitFor();
    assert.equal(readCard(state, "note:cache1").events.length, 0);
    await click(page, "quizrate:记得");
    const eventId = readCard(state, "note:cache1").events[0].id;
    await click(page, "undo:" + eventId + ":note:cache1");
    await click(page, "quizopen:review-set:note:cache1");
    await page.getByText(/已撤销，可以重新评价/).waitFor();
    await click(page, "quizrate:困难");
    assert.equal(
      readCard(state, "note:cache1").events.filter(({ voided }) => !voided)
        .length,
      1,
    );
  }
  {
    const { page, state } = await setup();
    await click(page, "go:提问");
    state.blockChat = true;
    const request = page.waitForRequest((r) =>
      r.url().includes("/api/chat/execute"),
    );
    await page.locator("#question").fill("保留这条问题");
    await click(page, "ask");
    await request;
    await page.locator(".chat-pending").waitFor();
    await click(page, "go:卡片库");
    await page.locator("#card-library-search").waitFor();
    await click(page, "go:提问");
    await click(page, "ask-stop");
    assert.equal(await page.locator("#question").inputValue(), "保留这条问题");
    assert.equal(await page.locator(".chat-pending").count(), 0);
    state.blockChat = false;
    state.releaseChat?.();
    await click(page, "ask");
    await page.locator("#answer .assistant-message").waitFor();
    await page.getByRole("button", { name: "发送问题" }).waitFor();
    assert.equal(await page.locator("#answer .assistant-message").count(), 1);
    assert.equal(
      state.mutations.filter(({ path }) => path === "chat/execute").length,
      2,
    );
  }
  {
    const { page, state } = await setup();
    await click(page, "go:提问");
    const question = page.locator("#question");
    state.failChat = true;
    await question.fill("可重试的复利学习问题");
    await click(page, "ask");
    await page
      .getByRole("alert")
      .getByText(/回答失败/)
      .waitFor();
    assert.equal(await question.inputValue(), "可重试的复利学习问题");
    state.failChat = false;
    await click(page, "ask");
    await page.locator("#answer .assistant-message").waitFor();
    await page.getByRole("button", { name: "发送问题" }).waitFor();
    await click(page, "capture:0");
    await click(page, "extract:0");
    assert.equal(state.extractionPrompts.length, 0);
    await click(page, "extract-generate");
    assert.deepEqual(state.extractionPrompts, [
      { q: "可重试的复利学习问题", a: "这是隔离审查使用的样例回答。" },
    ]);
    assert.equal(await page.locator("#batch .card-source blockquote").first().textContent(), "样例回答");
    assert.equal(await page.locator("#batch .card-source blockquote").nth(1).textContent(), "这是隔离审查使用的样例回答。");
    await page.locator('[name="title-0"]').fill("已编辑的批量标题");
    await page.locator('[name="pick"][value="1"]').uncheck();
    await click(page, "close");
    await click(page, "draft-keep");
    const before = state.mutations.length;
    await click(page, "capture:0");
    await click(page, "extract:0");
    await click(page, "extract-generate");
    await page.getByText("已恢复本标签页的批量草稿").waitFor();
    assert.equal(
      await page.locator('[name="title-0"]').inputValue(),
      "已编辑的批量标题",
    );
    assert(!(await page.locator('[name="pick"][value="1"]').isChecked()));
    assert.equal(state.mutations.length, before);
    await click(page, "close");
    await click(page, "draft-keep");
    await click(page, "capture:0");
    await click(page, "extract:0");
    await page
      .getByLabel("提示词（可选）")
      .fill("  只润色原解释，保留为一张卡。  ");
    await click(page, "extract-generate");
    assert.equal(await page.locator("#batch fieldset").count(), 1);
    assert.equal(
      await page.locator('[name="title-0"]').inputValue(),
      "润色后的复利卡",
    );
    assert.deepEqual(state.extractionPrompts[1], {
      instructions: "只润色原解释，保留为一张卡。",
      source: { q: "可重试的复利学习问题", a: "这是隔离审查使用的样例回答。" },
    });
    assert.equal(
      state.mutations.filter(({ path }) => path === "notes").length,
      0,
    );
  }
  {
    const { page, state } = await setup();
    await click(page, "openstudy:语言");
    await click(page, "library:语言");
    await click(page, "citation:note:material");
    const savedInstruction = "课堂例句照原样保留。";
    state.promptHistory.push({ kind: "extract", text: savedInstruction, count: 2, updated: "2026-12-10" });
    await click(page, "material-split:note:material");
    await page.getByLabel("提示词（可选）").fill("润色成一句话。");
    await page.getByRole("button", { name: savedInstruction, exact: true }).click();
    await click(page, "extract-generate");
    assert.equal(
      state.extractionPrompts[0].instructions,
      "润色成一句话。\n" + savedInstruction,
    );
    assert.equal(state.extractionPrompts[0].source.q, "日语课堂笔记");
    assert.equal(await page.locator("#batch fieldset").count(), 1);
    await click(page, "batchsave");
    const card = state.notes.find(row => row.title === "润色后的复利卡");
    assert.ok(card);
    const stored = JSON.parse(card.content);
    assert.equal(stored.sourceSnapshot.text, "这里是用于界面审查的独立样例。");
    await click(page, "close");
    await click(page, "citation:note:material");
    await page.getByText("由此收录的知识卡（1）").click();
    await click(page, "detail:" + card.id);
    await click(page, "card-origin:" + card.id);
    assert.equal(await page.locator("dialog mark").textContent(), stored.sourceSnapshot.text);
  }
  {
    const { page, state } = await setup();
    await click(page, "openstudy:语言");
    await click(page, "library:语言");
    await click(page, "citation:note:material");
    await click(page, "material-split:note:material");
    await click(page, "extract-generate");
    const draft = page.locator("#batch");
    await draft.locator('[name="title-1"]').fill("另一张练习卡");
    await draft.locator('[name="q-1"]').fill("物体密度的单位是什么？");
    state.failNoteTitle = "另一张练习卡";
    await click(page, "batchsave");
    await page.getByRole("alert").getByText(/测试写入失败/).waitFor();
    assert.equal(await draft.locator('[name="title-0"]').isDisabled(), true);
    assert.equal(state.notes.filter(n => n.title === "第一项").length, 1);
    await click(page, "batchsave");
    assert.equal(state.notes.filter(n => n.title === "第一项").length, 1);
    const saved = state.notes.filter(n => n.title === "另一张练习卡");
    assert.equal(saved.length, 1);
    assert.equal(JSON.parse(saved[0].content).sourceSnapshot.text, "这里是用于界面审查的独立样例。");
  }
  {
    const { page, state } = await setup();
    const record = state.notes.find((note) => note.id === "note:cache1");
    const card = JSON.parse(record.content);
    card.answer = Array.from(
      { length: 95 },
      (_, index) => `第 ${index + 1} 段复习内容。`,
    ).join("\n\n");
    record.content = JSON.stringify(card);
    await page.reload();
    await page.locator("#search").waitFor();
    const popup = page.getByRole("dialog", { name: "缓存穿透", exact: true });
    const close = popup.getByRole("button", { name: "关闭", exact: true });
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await click(page, "detail:note:cache1");
      const width = (await popup.boundingBox()).width;
      assert(Math.abs(width - Math.min(860, viewport.width * 0.94)) < 1);
      const before = await close.boundingBox();
      const scroll = await popup.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
        return element.scrollTop;
      });
      assert(scroll > 400);
      const after = await close.boundingBox();
      assert(Math.abs(before.y - after.y) < 1);
      assert.equal(before.x, after.x);
      await page.mouse.click(
        after.x + after.width / 2,
        after.y + after.height / 2,
      );
      await popup.waitFor({ state: "hidden" });
    }
  }
  {
    const { page, state } = await setup();
    const template = state.notes.find((note) => note.id === "note:cache1");
    for (const extra of [
      {
        id: "note:unclassified",
        title: "未分类到期卡",
        question: "未分类到期卡的题目",
        subjects: ["待分类"],
      },
      {
        id: "note:future",
        title: "尚未到期",
        question: "尚未到期的题目",
        card: { due: "2100-01-01T00:00:00Z" },
      },
    ]) {
      state.notes.push({
        ...template,
        id: extra.id,
        title: extra.title,
        content: JSON.stringify({ ...JSON.parse(template.content), ...extra }),
      });
    }
    await page.reload();
    await page.locator("#search").waitFor();
    const picker = page.getByRole("dialog", { name: "选择复习范围" });
    const practice = page.getByRole("dialog", { name: "回忆练习" });
    await click(page, "review-scope:");
    await picker
      .getByRole("button", { name: "复习全部到期卡片 · 4 张" })
      .waitFor();
    await click(page, "review-scope:语言");
    await click(page, "review-scope:语言 / 日语");
    await click(page, "review-start:语言 / 日语 / 语法");
    assert.equal(
      await practice.locator(".review-card h2").textContent(),
      "に対して如何表示对象及对比？",
    );
    await practice.getByRole("button", { name: "跳过", exact: true }).click();
    await practice.waitFor({ state: "hidden" });
    assert.equal(state.mutations.length, 0);

    await click(page, "review-scope:");
    await click(page, "review-scope:计算机");
    await picker.getByRole("button", { name: "复习此范围 · 2 张" }).waitFor();
    await click(page, "review-start:计算机");
    const first = await practice.locator(".review-card h2").textContent();
    assert.match(first, /缓存穿透/);
    await practice
      .getByRole("button", { name: "显示答案", exact: true })
      .click();
    await practice.getByRole("button", { name: "简单", exact: true }).click();
    await page.locator("body.waiting").waitFor({ state: "detached" });
    const second = await practice.locator(".review-card h2").textContent();
    assert.notEqual(second, first);
    assert.match(second, /缓存穿透/);
    await practice.getByRole("button", { name: "跳过", exact: true }).click();
    await practice.waitFor({ state: "hidden" });

    await click(page, "review-scope:");
    await picker
      .getByRole("button", { name: "复习全部到期卡片 · 3 张" })
      .waitFor();
    await click(page, "review-start:待分类");
    assert.equal(
      await practice.locator(".review-card h2").textContent(),
      "未分类到期卡的题目",
    );
  }
  {
    const { page, state } = await setup();
    const template = state.notes.find((note) => note.id === "note:cache1");
    for (let number = 1; number <= 12; number++) {
      const card = {
        schema: "homecc-v1",
        id: "note:preference-" + number,
        title: "偏好测试 " + number,
        question: "偏好复习题 " + number,
        answer: "验证答案。",
        subjects: ["计算机 / 缓存"],
        events: [],
        card: { due: new Date(Date.UTC(2020, 0, 13 - number)).toISOString() },
      };
      state.notes.push({
        ...template,
        id: card.id,
        title: card.title,
        content: JSON.stringify(card),
      });
    }
    await page.reload();
    await page.locator("#search").fill("偏好测试");
    assert.equal(await page.locator("#list .row").count(), 6);
    await page.getByRole("button", { name: "到卡片库查看全部" }).click();
    assert.equal(
      await page.locator("#card-library-search").inputValue(),
      "偏好测试",
    );
    assert.equal(await page.locator(".knowledge-card").count(), 12);

    await click(page, "go:设置");
    const previewSize = page.getByRole("spinbutton", {
      name: "知识卡预览数量",
    });
    const roundSize = page.getByRole("spinbutton", { name: "每轮最多复习" });
    const savePreferences = page.getByRole("button", {
      name: "保存设置",
      exact: true,
    });
    assert.equal(await roundSize.inputValue(), "");
    await previewSize.fill("0");
    assert.equal(
      await previewSize.evaluate((input) => input.validity.rangeUnderflow),
      true,
    );
    const before = state.mutations.length;
    await savePreferences.click();
    assert.equal(state.mutations.length, before);
    await page.getByLabel("提问匹配灵敏度").selectOption("strict");
    await page.getByLabel("每次最多提示").selectOption("1");
    await previewSize.fill("8");
    await roundSize.fill("11");
    await page.getByRole("radio", { name: "最早到期优先" }).check();
    await page.getByLabel("默认拆分或润色提示词").fill("保留术语与例句");
    await savePreferences.click();
    await page
      .locator("#settings-save-state")
      .getByText("已保存", { exact: true })
      .waitFor();
    await page.reload();
    await page.locator("#study-preferences").waitFor();
    assert.equal(await page.getByLabel("提问匹配灵敏度").inputValue(), "strict");
    assert.equal(await page.getByLabel("每次最多提示").inputValue(), "1");
    assert.equal(await previewSize.inputValue(), "8");
    assert.equal(await roundSize.inputValue(), "11");
    assert.equal(
      await page.getByLabel("默认拆分或润色提示词").inputValue(),
      "保留术语与例句",
    );
    await click(page, "go:知识库");
    assert.equal(await page.locator("#list .row").count(), 8);

    await click(page, "review-scope:");
    await click(page, "review-scope:计算机");
    const picker = page.getByRole("dialog", { name: "选择复习范围" });
    await picker.getByRole("button", { name: "复习此范围 · 11 张" }).waitFor();
    await click(page, "review-start:计算机");
    const practice = page.getByRole("dialog", { name: "回忆练习" });
    for (let number = 12; number >= 2; number--) {
      assert.equal(
        await practice.locator(".review-card h2").textContent(),
        "偏好复习题 " + number,
      );
      await practice.getByRole("button", { name: "跳过", exact: true }).click();
    }
    await practice.waitFor({ state: "hidden" });

    await click(page, "go:提问");
    await click(page, "resume:chat:older");
    await click(page, "capture:0");
    await click(page, "extract:0");
    assert.equal(
      await page.getByLabel("提示词（可选）").inputValue(),
      "保留术语与例句",
    );
  }
  {
    const { page, state } = await setup({
      viewport: { width: 390, height: 844 },
    });
    await click(page, "go:设置");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    const rounds = page.getByRole("spinbutton", { name: "每轮最多复习" });
    await rounds.fill("17");
    await rounds.fill("");
    await page.getByRole("button", { name: "保存设置", exact: true }).click();
    await page
      .locator("#settings-save-state")
      .getByText("已保存", { exact: true })
      .waitFor();
    assert.equal(
      readCard(state, "note:config").settings.preferences.roundSize,
      0,
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "审计回归通过：空库提问、草稿、离线关闭、页面恢复、相似卡确认、自测重评、取消等待、默认拆分、手动收录润色、弹窗固定关闭、分类复习和个性化设置。",
  );
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
}
