import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { record, removeStudyEvents } from "../../src/features/study/study.js";

const temporary = await mkdtemp(join(tmpdir(), "knowledge-cloud-check-"));
const backend = fileURLToPath(new URL("../../backend/", import.meta.url));
const server = spawn(
  ".venv/bin/python",
  [
    "-m",
    "uvicorn",
    "knowledge_cloud.app:app",
    "--host",
    "127.0.0.1",
    "--port",
    "0",
  ],
  {
    cwd: backend,
    env: {
      ...process.env,
      HCC_DATABASE: join(temporary, "acceptance.sqlite3"),
      HCC_LLM_BASE_URL: "",
      HCC_LLM_MODEL: "",
      HCC_LLM_API_KEY: "",
    },
  },
);
const stopped = new Promise((resolve) => server.once("close", resolve));
let origin;
let browser;
let startupOutput = "";
const address = new Promise((resolve, reject) => {
  server.once("error", reject);
  server.once("exit", (code) =>
    reject(Error(`Backend exited (${code}) ${startupOutput}`)),
  );
  server.stderr.on("data", (chunk) => {
    startupOutput += chunk;
    const url = startupOutput.match(
      /Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/,
    )?.[1];
    if (url) resolve(url);
  });
});
const startup = setTimeout(() => server.kill(), 12000);
const source = "验收 / 原分类";
const target = "验收 / 新分类";
const cardText = (note) => JSON.parse(note.content);
const selector = (action) => `[data-act="${action}"]`;

async function api(path, data, method = data ? "POST" : "GET") {
  const response = await fetch(origin + "/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

function update(note, fields) {
  return api(
    "notes/" + encodeURIComponent(note.id),
    { ...fields, expectedUpdated: note.updated },
    "PUT",
  );
}

function read(note) {
  return api("notes/" + encodeURIComponent(note.id));
}

async function click(page, action) {
  await page.locator(selector(action)).first().click();
  await page.locator("body.waiting").waitFor({ state: "detached" });
}

async function go(page, title, scope = "") {
  await page.goto(origin + "/#" + new URLSearchParams({ page: title, scope }));
  await page.locator("main").getByRole("heading", { level: 1 }).waitFor();
}

async function editCard(page, card) {
  await click(page, "detail:" + card.id);
  await click(page, "edit:" + card.id);
  await page.locator('dialog textarea[name="a"]').waitFor();
}

async function verifyScopeQuizzes(book, settings) {
  const scope = "英语";
  const children = ["英语 / 词汇", "英语 / 基础", "日语"];
  const config = await read(settings);
  const updatedConfig = cardText(config);
  updatedConfig.settings.subjects.push(...children);
  for (const path of [children[1], "日语"]) {
    const library = await api("notebooks", { name: path + "资料" });
    await api("notes", { notebook_id: library.id, title: path + "阅读材料", content: "阅读原文" });
    updatedConfig.settings.materialNotebooks[path] = library.id;
  }
  await update(config, { content: JSON.stringify(updatedConfig) });

  const vocabulary = {
    颜色: { question: "颜色（名词）", answer: "color", alternatives: ["colour"] },
    天气: { question: "天气（名词）", answer: "weather" },
    早上: { question: "早上（日语名词）", answer: "朝" },
  };
  const cards = {};
  const pastInstruction = "先给词性，再用一句中文提示。";
  for (const [index, [title, terms]] of Object.entries(vocabulary).entries()) {
    const card = {
      schema: "homecc-v1",
      title,
      question: "单词怎么写？",
      answer: [terms.answer, ...(terms.alternatives || [])].join(" / "),
      subjects: index === 0 ? [children[0], children[1]] : [children[index]],
      events: [],
      ...(index === 0 ? {
        quizSets: [pastInstruction, pastInstruction, "仅以中文释义和必要的词性作提示，默写原词。"]
          .map((instructions, index) => ({
            id: "past-quiz-" + index, type: "dictation", instructions,
            createdAt: new Date().toISOString(),
            questions: [{ type: "dictation", question: terms.question, answer: terms.answer }],
          })),
      } : {}),
    };
    const now = new Date();
    if (index === 0) record(card, "记得", now);
    if (index === 1) record(card, "忘记了", new Date(now.getTime() - 72 * 3600 * 1000));
    cards[title] = await api("notes", {
      notebook_id: book.id,
      title,
      content: JSON.stringify(card),
    });
  }

  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  const generated = [];
  const reviewed = [];
  let failReview = true;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/chat/execute", async (route) => {
    const { message, context } = route.request().postDataJSON();
    const payload = JSON.parse(message.split("\n").at(-1));
    assert.deepEqual(context, { sources: [], notes: [] });
    let result;
    if (message.startsWith("批改单词默写")) {
      reviewed.push(payload);
      if (failReview) {
        await route.fulfill({ status: 503, json: { detail: "验收用的暂时失败" } });
        return;
      }
      result = { results: payload.map(({ index }) => ({
        index, verdict: "partial", feedback: "拼写少了字母 a。",
      })) };
    } else {
      generated.push(payload);
      result = { questions: payload.cards.flatMap(({ card, title, count }) => {
        assert.equal(count, 1);
        return message.startsWith("依据所给单词知识卡")
          ? [{ card, type: "dictation", ...vocabulary[title] }]
          : [{ card, type: "single", question: "哪一项是" + title + "？",
              options: [vocabulary[title].answer, "option B", "option C"], correct: [0] }];
      }) };
    }
    await route.fulfill({ json: { messages: [{ type: "ai", content: JSON.stringify(result) }] } });
  });

  const dialog = page.locator("dialog");
  const prepare = async () => {
    await go(page, "知识库", scope);
    await click(page, "quizscope:" + scope);
    await dialog.locator('[name="type"][value="dictation"]').check();
  };
  const submit = async () => click(page, "quizsubmit");
  const answer = (index) => dialog.locator('input[name="answer-' + index + '"]');
  // A child page starts at its subject, including siblings and excluding other subjects.
  await go(page, "知识库", children[0]);
  await click(page, "quizscope:" + children[0]);
  const badge = dialog.locator(".qw-subject");
  assert.equal(await badge.innerText(), scope);
  assert.equal(await dialog.getByLabel("英语", { exact: true }).isChecked(), true);
  assert.equal(await dialog.getByLabel("日语", { exact: true }).count(), 0);
  assert.match(await dialog.locator("#quiz-selection-status").textContent(), /2 张候选卡片/);
  await dialog.locator('[name="type"][value="reading"]').check();
  await dialog.locator('[name="articleSource"]').selectOption("library");
  const sources = dialog.locator("#qw-articles select option");
  await sources.nth(1).waitFor({ state: "attached" });
  assert.deepEqual(await sources.allTextContents(), ["选择已有资料", "英语 / 基础 · 英语 / 基础阅读材料"]);
  await dialog.locator(".qw-branches summary").click();
  await dialog.getByLabel("词汇", { exact: true }).check();
  assert.match(await dialog.locator("#quiz-selection-status").textContent(), /1 张候选卡片/);
  await dialog.getByLabel("基础", { exact: true }).check();
  assert.match(await dialog.locator("#quiz-selection-status").textContent(), /2 张候选卡片/);
  await click(page, "qw-tab:papers");
  const filters = dialog.locator(".qw-filters .qw-directory");
  async function filterFolder(path) {
    await filters.locator(".qw-directory-toggle").click();
    await filters.locator('[data-pick="' + path + '"]').click();
  }
  await filterFolder(children[0]);
  await filterFolder("");
  assert.equal(await dialog.locator("#qw-results .qw-row").count(), 3);

  async function createMistake(subject, question) {
    await click(page, "qw-tab:design");
    const editor = dialog.locator("#qd-form");
    assert.equal(await editor.locator('[name="folder"]').inputValue(), subject);
    await editor.locator('[name="kind"]').selectOption("dictation");
    await editor.locator(".qw-directory-toggle").click();
    const choices = await editor.locator(".qw-directory-items [data-pick]").evaluateAll(nodes => nodes.map(n => n.dataset.pick));
    assert.ok(choices.every(path => path.startsWith(subject + " / ")));
    await editor.getByLabel("新目录名称").fill("易错词");
    await editor.getByText("新建并选用").click();
    await editor.locator('[name="question"]').fill(question);
    await editor.locator('[name="answer"]').fill("示例答案");
    await click(page, "qw-created");
    await dialog.locator("#qw-results").getByText(question, { exact: true }).waitFor();
    assert.equal(await dialog.locator(".qw-pick").count(), 1);
    await filterFolder(subject + " / 易错词");
    await filterFolder("");
    assert.equal(await dialog.locator(".qw-pick").count(), 1);
    await click(page, "close");
  }
  await createMistake(scope, "英文默写题");
  await go(page, "知识库", "日语");
  await click(page, "quizscope:日语");
  await click(page, "qw-tab:papers");
  assert.equal(await dialog.locator("#qw-results .qw-row").count(), 0);
  await createMistake("日语", "日文默写题");
  const savedFolders = cardText(await read(settings)).settings.mistakes.map(entry => entry.folder);
  assert.deepEqual(savedFolders.sort(), ["日语 / 易错词", "英语 / 易错词"].sort());
  await go(page, "笔记本", children[0]);
  await page.locator(".qw-notebook" + selector("qw-notebook:" + scope)).waitFor();
  assert.doesNotMatch(await page.locator("#notebook-mistakes").textContent(), /日语/);
  await click(page, "qw-notebook:" + scope);
  assert.equal(await dialog.locator(".qw-pick").count(), 1);
  await dialog.locator("#qw-results").getByText("英文默写题", { exact: true }).waitFor();
  await click(page, "qw-tab:start");
  assert.equal(await badge.innerText(), scope);
  await click(page, "close");

  // Even the global entry first chooses one subject.
  await go(page, "知识库");
  await click(page, "quizscope");
  await dialog.getByLabel("搜索学科").fill("英语");
  assert.equal(await dialog.locator(".qw-subjects button").count(), 1);
  await click(page, "quizscope:英语");
  assert.equal(await dialog.getByLabel("日语", {exact:true}).count(),0);
  await dialog.locator('[name="type"][value="dictation"]').check();
  await dialog.getByLabel("手动选卡").check();
  await dialog.getByLabel(/颜色/).check();
  await dialog.getByRole("searchbox").fill("天气");
  await dialog.getByLabel(/天气/).check();
  assert.match(await dialog.locator("#quiz-selection-status").textContent(), /已选 2 \/ 10 张 · 2 张候选卡片/);
  assert.equal(await dialog.getByLabel("题量").inputValue(), "2");
  await dialog.locator(".scope-quiz-instructions > summary").click();
  const instructions = dialog.getByLabel("出题要求", { exact: true });
  await instructions.fill("每道题只考一个词。");
  const history = dialog.getByRole("group", { name: "我的常用提示词" });
  await history.getByRole("button", { name: pastInstruction, exact: true }).click();
  assert.equal(await history.getByRole("button").count(), 1);
  const withShortcut = "每道题只考一个词。\n" + pastInstruction;
  assert.equal(await instructions.inputValue(), withShortcut);
  const overflow = await dialog.evaluate((node) => {
    const bound = node.getBoundingClientRect();
    return { width: node.clientWidth, scroll: node.scrollWidth, offenders:
      [...node.querySelectorAll("*")].filter((entry) => entry.getBoundingClientRect().right > bound.right + 1)
        .map((entry) => [entry.tagName, entry.id, entry.className, entry.getBoundingClientRect().width]) };
  });
  assert.ok(overflow.scroll <= overflow.width + 1, JSON.stringify(overflow));
  await click(page, "quizstart:scope:" + scope);
  assert.deepEqual(generated[0].cards.map(({ title }) => title), ["颜色", "天气"]);
  assert.equal(generated[0].userInstructions, withShortcut);
  await answer(0).fill(" ＣＯＬＯＵＲ ");
  await click(page, "quizsave");

  const quizNotes = async () => (await api("notes?notebook_id=" + encodeURIComponent(book.id)))
    .filter((note) => cardText(note).schema === "homecc-scope-quiz-v1");
  const [standardNote] = await quizNotes();
  const standardId = cardText(standardNote).quiz.id;
  assert.deepEqual(cardText(standardNote).quiz.scopes, [scope]);
  // Legacy papers with several subjects still reopen without rewriting their answers.
  const legacy = cardText(standardNote);
  legacy.quiz.scopes.push("日语");
  await update(standardNote, {content: JSON.stringify(legacy)});
  await page.reload();
  await go(page, "知识库", "日语");
  await click(page, "quizscope:日语");
  await click(page, "quizscopeopen:" + standardId);
  assert.equal(await answer(0).inputValue(), "ＣＯＬＯＵＲ");
  await answer(1).fill("weather");
  await submit();
  assert.match(await dialog.locator(".quiz-results-heading").textContent(), /2 \/ 2/);
  assert.equal(reviewed.length, 0);
  await dialog.getByText("更新卡片复习安排", { exact: true }).click();
  await dialog.getByLabel("评价哪张卡").selectOption(cards["颜色"].id);
  await click(page, "quizscoperate:记得");
  assert.equal(cardText(await read(cards["颜色"])).events.at(-1).scopeQuizId, standardId);
  assert.equal(cardText(await read(cards["天气"])).events.length, 1);

  await prepare();
  await dialog.getByLabel("题量").selectOption("1");
  await click(page, "quizstart:scope:" + scope);
  assert.deepEqual(generated[1].cards.map(({ title }) => title), ["天气"]);
  await answer(0).fill("wether");
  await dialog.getByLabel("AI 审阅", { exact: true }).check();
  await submit();
  await dialog.getByRole("alert").getByText(/验收用的暂时失败/).waitFor();
  assert.equal(await answer(0).inputValue(), "wether");
  failReview = false;
  await submit();
  await dialog.getByText("拼写少了字母 a。", { exact: true }).waitFor();
  assert.deepEqual(reviewed, Array.from({ length: 2 }, () => [{
    index: 1, clue: "天气（名词）", expected: ["weather"], response: "wether",
  }]));

  const aiNote = (await quizNotes()).find((note) => note.id !== standardNote.id);
  const aiId = cardText(aiNote).quiz.id;
  await click(page, "quizscopedelete:" + aiId);
  const changed = await update(aiNote, { title: aiNote.title + "（更新）" });
  const staleDelete = await fetch(origin + "/api/notes/" + encodeURIComponent(aiNote.id) +
    "?expected_updated=" + encodeURIComponent(aiNote.updated), { method: "DELETE" });
  assert.equal(staleDelete.status, 409);
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await dialog.getByRole("alert").getByText(/其他窗口更新/).waitFor();
  assert.deepEqual(await read(aiNote), changed);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await dialog.locator(selector("quizscopedelete:" + aiId)).click();
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await dialog.getByRole("heading", { name: "学科自测" }).waitFor();
  assert.deepEqual((await quizNotes()).map((note) => note.id), [standardNote.id]);

  await dialog.locator('[name="type"][value="single"]').check();
  await dialog.getByLabel("题量").selectOption("2");
  await click(page, "quizstart:scope:" + scope);
  await answer(0).first().check();
  await answer(1).first().check();
  await submit();
  assert.match(await dialog.locator(".quiz-results-heading").textContent(), /2 \/ 2/);
  await click(page, "qw-collect:0");
  await click(page, "qw-confirm:0");
  await click(page, "qw-tab:book");
  assert.equal(await dialog.locator(".qw-pick").count(), 2);
  assert.doesNotMatch(await dialog.locator("#qw-results").textContent(), /日文默写题/);
  await click(page, "close");
  await go(page, "知识库", "日语");
  await click(page, "quizscope:日语");
  assert.equal(await dialog.locator(".qw-recent .qw-row").count(), 1);
  await click(page, "qw-tab:papers");
  assert.equal(await dialog.locator("#qw-results .qw-row").count(), 1);
  await click(page, "qw-tab:book");
  assert.equal(await dialog.locator(".qw-pick").count(), 1);
  await dialog.locator("#qw-results").getByText("日文默写题", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
  console.log("单学科出题、旧跨学科试卷、遗忘度、两种默写批阅、进度恢复与试卷删除通过");
}

async function verifyQuestionEditor(settings) {
  const config = await read(settings);
  const value = cardText(config);
  value.settings.subjects.push("数据结构 / 图 / 最短路", "数据结构 / 排序");
  await update(config, {content: JSON.stringify(value)});
  const page = await browser.newPage({viewport:{width:1280,height:820}});
  page.setDefaultTimeout(6500);
  const errors = [], requests = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/quiz/images/analyze", async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({json:{content:JSON.stringify({
      question:"图中哪条路径最短？", options:["路径甲","路径乙","路径丙","路径丁"], correct:[1],
      optionExplanations:["经过弯路","距离最短","距离较长","不可达"], explanation:"比较总距离。"
    })}});
  });
  await go(page,"知识库","数据结构");
  await click(page,"quizscope:数据结构");
  const branches=page.locator(".qw-branches");
  await branches.locator("summary").click();
  await branches.locator('[data-branch="数据结构 / 图"]').click();
  await branches.getByLabel("最短路",{exact:true}).check();
  await branches.getByText("‹ 返回").click();
  await branches.getByLabel("搜索出题分类").fill("最短");
  assert.ok(await branches.getByLabel("数据结构 / 图 / 最短路",{exact:true}).isChecked());
  await click(page,"qw-tab:design");
  const form = page.locator("#qd-form");
  await form.locator(".qw-directory-toggle").click();
  await form.locator('[data-open="数据结构 / 图"]').click();
  await form.getByText("最短路",{exact:true}).waitFor();
  await form.getByText("‹ 返回").click();
  await form.getByLabel("搜索目录").fill("最短");
  await form.locator('[data-pick="数据结构 / 图 / 最短路"]').click();
  assert.equal(await form.locator('[name="folder"]').inputValue(),"数据结构 / 图 / 最短路");
  const fixture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 480;canvas.height=200;
    const ctx=canvas.getContext("2d");
    ctx.font="28px sans-serif";ctx.fillText("A —— B —— C",20,80);
    return canvas.toDataURL().split(",")[1];
  });
  await form.locator('[type="file"]').setInputFiles({name:"sample.png",mimeType:"image/png",buffer:Buffer.from(fixture,"base64")});
  const img = form.locator(".qd-frame img");
  await img.waitFor();
  const width = () => img.evaluate(async el => {await el.decode();return el.naturalWidth;});
  assert.equal(await width(),480);
  await form.locator('[data-img="rotate"]').click();
  assert.equal(await width(),200);
  await form.locator('[data-img="undo"]').click();
  assert.equal(await width(),480);
  await form.locator('[data-img="crop"]').click();
  const bounds = await img.boundingBox();
  await page.mouse.move(bounds.x+5,bounds.y+5);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width*0.8,bounds.y+bounds.height*0.8,{steps:5});
  await page.mouse.up();
  await form.getByText("应用裁剪",{exact:true}).click();
  assert.ok(await width() < 480);
  assert.equal(requests.length,0);
  assert.ok(await form.locator(selector("qw-analyze")).isDisabled());
  await form.getByLabel("允许 AI 解析这张题图").check();
  await click(page,"qw-analyze");
  assert.equal(requests.length,1);
  assert.equal(requests[0].consent,true);
  assert.match(requests[0].image,/^data:image\/jpeg;base64,/);
  assert.ok(!requests[0].prompt.includes("base64"));
  assert.equal(await form.locator('[name="question"]').inputValue(),"");
  await click(page,"qw-adopt");
  const up = form.locator('[data-editor="up:1"]');
  await up.evaluate(el => el.scrollIntoView({block:"center"}));
  const position = () => page.locator(".qw-body").evaluate(el => el.scrollTop);
  const before = await position();
  assert.ok(before>0);
  await up.click();
  assert.equal(await position(),before);
  assert.equal(await form.locator('[name="option"]').first().inputValue(),"路径乙");
  assert.equal(await form.locator('[name="optionReason"]').first().inputValue(),"距离最短");
  assert.ok(await form.locator('[name="correct"]').first().isChecked());
  await form.locator('[name="optionReason"]').first().fill("权重最小");
  for (const w of [1280,390]) {
    await page.setViewportSize({width:w,height:820});
    assert.ok(await page.locator(".qw-body").evaluate(el => el.scrollWidth <= el.clientWidth+1));
    if(process.env.HCC_SCREENSHOTS) await page.screenshot({path:"/tmp/quiz-editor-"+w+".png"});
  }
  await click(page,"qw-created");
  await page.locator(".qw-pick").waitFor();
  const rows = cardText(await read(settings)).settings.mistakes;
  const saved = rows.find(e=>e.folder==="数据结构 / 图 / 最短路").question;
  assert.match(saved.image,/^[a-f0-9]{64}$/);
  assert.deepEqual(saved.correct,[0]);
  assert.equal(saved.optionExplanations[0],"权重最小");
  await page.reload();
  await click(page,"quizscope:数据结构");
  await click(page,"qw-tab:book");
  await page.locator(".qw-pick").check();
  await click(page,"qw-practice");
  await page.locator(".quiz-sheet-question .qw-image").evaluate(el=>el.decode());
  await page.locator('[name="answer-0"]').first().check();
  await click(page,"quizsubmit");
  await page.locator(".quiz-result .qw-image").evaluate(el=>el.decode());
  await page.locator(".quiz-result").getByText(/权重最小/).first().waitFor();
  assert.equal(requests.length,1);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log("目录逐级选择与搜索、题图编辑与授权、选项排序、逐项解析和重练通过");
}

async function verifyPracticePicker(settings) {
  const original = await read(settings);
  const config = cardText(original);
  for (const [i, folder] of ["图 / 最短路", "图 / 遍历", "排序"].entries()) {
    config.settings.mistakes.push({
      folder:"数据结构 / "+folder, scopes:[], tags:"测试", source:"manual", status:"待巩固",
      createdAt:new Date().toISOString(), question:{
        uid:"custom-"+i, type:"single", question:["最短路练习","图的遍历练习","快速排序练习"][i],
        options:["甲","乙","丙"], correct:[0], number:1
      },
      history: i === 1 ? [{id:"old",at:"2026-11-01",result:{verdict:"incorrect"}}] : [],
    });
  }
  await update(original,{content:JSON.stringify(config)});
  const page=await browser.newPage({viewport:{width:1280,height:860}});
  page.setDefaultTimeout(7000);
  const errors=[], requests=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/api/chat/execute",async route=>{
    const payload=JSON.parse(route.request().postDataJSON().message.split("\n").at(-1));
    requests.push(payload);
    const ids=requests.length===1 ? [1234] : [payload.questions.find(q=>q.question.includes("最短路练习")).id];
    await route.fulfill({json:{messages:[{type:"ai",content:JSON.stringify({ids})}]}});
  });
  await go(page,"知识库","数据结构");
  await click(page,"quizscope:数据结构");
  await click(page,"qw-tab:book");
  const picker=page.locator(".practice-picker");
  const directory=page.locator(".qw-filters .qw-directory-toggle");
  assert.ok(await directory.isHidden());
  await click(page,"qw-folder:数据结构 / 图");
  await page.locator('.qw-filters [name="query"]').fill("最短路练习");
  await click(page,"qw-custom");
  await picker.getByText("可选 1 道").waitFor();
  await picker.getByLabel("按目录选择").check();
  await picker.getByText("可选 4 道").waitFor();
  await picker.locator("summary").click();
  await picker.getByLabel("图",{exact:true}).check();
  await picker.getByText("可选 3 道").waitFor();
  await picker.getByLabel("按错误率").check();
  const count=picker.getByLabel("题量");
  const confirm=picker.locator("button[type=submit]");
  await count.fill("4");
  assert.ok(await confirm.isDisabled());
  await count.fill("1");
  if (process.env.HCC_SCREENSHOTS) await page.screenshot({path:"/tmp/practice-desktop.png"});
  await confirm.click();
  await page.locator(".quiz-question").filter({hasText:"图的遍历练习"}).waitFor();
  await click(page,"qw-tab:book");
  await click(page,"qw-custom");
  await confirm.click();
  await page.locator(".quiz-question").filter({hasText:"最短路练习"}).waitFor();
  assert.equal(requests.length,0);
  await click(page,"qw-tab:book");
  await page.setViewportSize({width:390,height:810});
  assert.ok(await directory.isVisible());
  await click(page,"qw-custom");
  await picker.getByLabel("按目录选择").check();
  await picker.getByLabel("AI 智能选题").check();
  assert.ok(await confirm.isDisabled());
  await picker.getByLabel("选题要求").fill("练习最短路");
  await count.fill("1");
  if (process.env.HCC_SCREENSHOTS) await page.screenshot({path:"/tmp/practice-mobile.png"});
  assert.ok(await picker.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await confirm.click();
  await picker.getByRole("alert").filter({hasText:"题号"}).waitFor();
  assert.equal(await picker.getByLabel("选题要求").inputValue(),"练习最短路");
  await confirm.click();
  await page.locator(".quiz-question").filter({hasText:"最短路练习"}).waitFor();
  assert.equal(requests.length,2);
  assert.equal(requests[0].questions.length,4);
  assert.ok(requests[0].questions.every(q=>q.folder.startsWith("数据结构 / ") && !q.image && !q.answer));
  assert.deepEqual(errors,[]);
  await page.close();
  console.log("自主选题的范围、目录、题量、随机、错误率、智能选题与错误重试通过");
}

async function verifyPromptDirectedDictation(book) {
  const scope = "出题要求验收";
  const samples = [
    { title: "敬う", question: "敬う", content: "读音：うやまう；释义：尊敬", expected: "うやまう" },
    { title: "accompany", question: "accompany", content: "音标：/əˈkʌmpəni/；释义：陪伴", expected: "/əˈkʌmpəni/" },
  ];
  for (const { title, question, content } of samples) {
    await api("notes", {
      notebook_id: book.id,
      title,
      content: JSON.stringify({ schema: "homecc-v1", title, question, answer: content, subjects: [scope], events: [] }),
    });
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => { Math.random = () => 0; });
  const instructions = "题面显示卡片原词，作答填写卡片记录的读音或音标，打乱顺序。";
  await page.route("**/api/chat/execute", async (route) => {
    const { message } = route.request().postDataJSON();
    assert.match(message, /优先遵循 userInstructions/);
    const payload = JSON.parse(message.split("\n").at(-1));
    assert.equal(payload.userInstructions, instructions);
    assert.deepEqual(payload.cards.map(({ title, question, content }) => ({ title, question, content })),
      samples.map(({ title, question, content }) => ({ title, question, content })));
    await route.fulfill({ json: { messages: [{ type: "ai", content: JSON.stringify({
      questions: samples.map(({ question, expected }, index) => ({
        card: index + 1, type: "dictation", question, answer: expected,
      })),
    }) }] } });
  });
  await go(page, "知识库", scope);
  await click(page, "quizscope:" + scope);
  const dialog = page.getByRole("dialog");
  await dialog.locator('[name="type"][value="dictation"]').check();
  await dialog.getByLabel("手动选卡", { exact: true }).check();
  for (const { title } of samples) await dialog.getByLabel(new RegExp(title)).check();
  await dialog.locator(".scope-quiz-instructions > summary").click();
  await dialog.getByLabel("出题要求", { exact: true }).fill(instructions);
  await click(page, "quizstart:scope:" + scope);
  await dialog.locator("#quiz-answer").waitFor();
  assert.deepEqual(await dialog.locator(".quiz-question").allTextContents(), ["accompany", "敬う"]);
  assert.equal(await dialog.locator(".quiz-reference[open]").count(), 0);
  await dialog.getByLabel("第 1 题作答", { exact: true }).fill(samples[1].expected);
  await dialog.getByLabel("第 2 题作答", { exact: true }).fill(samples[0].expected);
  await click(page, "quizsubmit");
  assert.match(await dialog.locator(".quiz-results-heading").textContent(), /2 \/ 2/);
  await page.close();
  console.log("按提示词显示日英原词，打乱题序后仍按对应读音或音标批阅");
}

async function verifyAutomaticDictation(book) {
  const scope = "自动默写用例";
  const now = new Date();
  const nextDay = new Date(now);
  nextDay.setDate(now.getDate() + 1);
  async function createCard(title, answer, rating) {
    const card = {
      schema: "homecc-v1", title, question: "写法或要点", answer,
      subjects: [scope], events: [],
    };
    if (rating) record(card, rating, new Date(now.getTime() - 3600000));
    if (rating === "记得") card.card.due = nextDay.toISOString();
    return api("notes", { notebook_id: book.id, title, content: JSON.stringify(card) });
  }
  await createCard("橋", "はし", "忘记了");
  await createCard("箸", "はし", "忘记了");
  for (let index = 3; index <= 15; index++)
    await createCard("单词 " + index, "term" + index, "忘记了");
  await createCard("语法讲解", "一般过去时", "忘记了");
  await createCard("已经记得", "mastered", "记得");
  await createCard("刚收录", "newword");

  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(10000);
  const dialog = page.getByRole("dialog");
  const generations = [];
  const reviews = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/chat/execute", async (route) => {
    const { message } = route.request().postDataJSON();
    const payload = JSON.parse(message.split("\n").at(-1));
    let result;
    if (message.startsWith("批改单词默写")) {
      reviews.push(payload);
      result = { results: payload.map(({ index }) => ({
        index, verdict: "incorrect", feedback: "与参考拼写不同。",
      })) };
    } else {
      assert.equal(route.request().postDataJSON().require_complete, true);
      assert.match(message, /每张卡最多一题/);
      generations.push(payload.cards.map(({ title }) => title));
      if (generations.length === 2) {
        await route.fulfill({ status: 503, json: { detail: "第二批暂时不可用" } });
        return;
      }
      result = {
        skipped: payload.cards.filter(({ title }) => title === "语法讲解").map(({ card }) => card),
        questions: payload.cards.filter(({ title }) => title !== "语法讲解").map(({ card, title, content }) => ({
          card, type: "dictation", question: "根据释义默写 " + title, answer: content,
        })),
      };
    }
    await route.fulfill({ json: { messages: [{ type: "ai", content: JSON.stringify(result) }] } });
  });

  await go(page, "知识库", scope);
  await click(page, "quizscope:" + scope);
  const layout = dialog.locator(".scope-quiz-setup");
  const columns = () => layout.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length);
  assert.equal(await columns(), 2);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await columns(), 1);
  assert.equal(await dialog.locator('[name="count"] option[value="automatic"]').isDisabled(), true);
  await dialog.locator('[name="type"][value="dictation"]').check();
  await dialog.getByLabel("题量").selectOption("automatic");
  await dialog.getByText("16 张待巩固，词汇卡每张出一题。", { exact: true }).waitFor();
  assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
  await click(page, "quizstart:scope:" + scope);
  await dialog.getByText(/第二批暂时不可用/).waitFor();
  assert.deepEqual(generations.map((batch) => batch.length), [10, 6]);
  await click(page, "quizstart:scope:" + scope);
  await dialog.getByText("15 道题", { exact: true }).waitFor();
  await dialog.getByText(/已跳过 1 张/).waitFor();
  assert.deepEqual(generations[2], generations[1]);
  assert.equal(new Set(generations.slice(0, 2).flat()).size, 16);
  assert.ok(!generations.flat().includes("已经记得") && !generations.flat().includes("刚收录"));
  assert.equal(await dialog.locator(".quiz-sheet-question").count(), 15);
  const sheet = dialog.locator("#quiz-answer");
  for (const input of await sheet.getByRole("textbox").all()) await input.fill("typo");
  await dialog.getByLabel("AI 审阅", { exact: true }).check();
  await click(page, "quizsubmit");
  await dialog.getByRole("heading", { name: "自测结果" }).waitFor();
  assert.deepEqual(reviews.map((batch) => batch.length), [10, 5]);
  assert.equal(new Set(reviews.flat().map(({ index }) => index)).size, 15);
  assert.deepEqual(errors, []);
  await page.close();
  console.log("自动默写在桌面和移动布局下通过，15 道题分批生成，第二批重试只重做失败批次，批阅按 10+5 提交");
}

try {
  origin = await address;
  clearTimeout(startup);
  const health = await api("health");
  assert.equal(health.model_configured, false);
  const book = await api("notebooks", { name: "HomeCC · 知识云 V0" });
  const library = await api("notebooks", { name: "验收资料" });
  const note = await api("notes", {
    notebook_id: library.id,
    title: "来源笔记",
    content: "初始笔记",
  });
  const settings = await api("notes", {
    notebook_id: book.id,
    title: "知识云设置",
    content: JSON.stringify({
      schema: "homecc-settings-v1",
      settings: {
        subjects: ["验收", source, target],
        materialNotebooks: { [source]: library.id },
        noteLocations: { [note.id]: { scope: source, book: library.id } },
      },
    }),
  });
  const card = {
    schema: "homecc-v1",
    title: "浏览器验收知识卡",
    question: "原题",
    answer: "原正文",
    subjects: [source],
    events: [],
    relations: [],
    sourceNoteId: note.id,
  };
  record(card, "记得", new Date("2026-12-09T06:00:00Z"));
  record(card, "困难", new Date("2026-12-10T06:00:00Z"));
  const [previousEvent, targetEvent] = card.events;
  let saved = await api("notes", {
    notebook_id: book.id,
    title: card.title,
    content: JSON.stringify(card),
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const errors = [];
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  await go(page, "知识库", source);
  await editCard(page, saved);
  await page.locator('dialog input[name="title"]').fill("我改过的标题");
  const newer = { ...cardText(saved), answer: "另一窗口保存的新正文" };
  const remote = await update(saved, { content: JSON.stringify(newer) });
  const conflict = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" && response.status() === 409,
  );
  await click(page, "save:" + saved.id);
  await conflict;
  await page.getByRole("region", { name: "编辑冲突" }).waitFor();
  assert.equal(
    await page.locator('dialog input[name="title"]').inputValue(),
    "我改过的标题",
  );
  assert.equal(
    await page.locator('dialog textarea[name="a"]').inputValue(),
    "原正文",
  );
  assert.deepEqual(await read(saved), remote);
  await page.reload();
  await editCard(page, saved);
  assert.equal(
    await page.locator('dialog input[name="title"]').inputValue(),
    "我改过的标题",
  );
  await click(page, "save:" + saved.id);
  await page.getByRole("region", { name: "编辑冲突" }).waitFor();
  await click(page, "conflict-rebase");
  await page.locator('dialog textarea[name="a"]').fill(newer.answer);
  await click(page, "save:" + saved.id);
  saved = await read(saved);
  assert.equal(saved.title, "我改过的标题");
  assert.equal(cardText(saved).answer, newer.answer);
  assert.equal(cardText(saved).versions.length, 1);
  assert.equal(cardText(saved).remoteUpdated, undefined);
  console.log("旧编辑连续保存返回 409，刷新保留卡片草稿并可手动合并");

  await go(page, "知识库", source);
  await click(page, "detail:" + saved.id);
  const updatedEvents = cardText(saved);
  removeStudyEvents(updatedEvents, (event) => event.id === previousEvent.id);
  saved = await update(saved, { content: JSON.stringify(updatedEvents) });
  await click(page, `undo:${targetEvent.id}:${saved.id}`);
  saved = await read(saved);
  const undone = cardText(saved);
  assert.deepEqual(
    undone.events.map((event) => [event.id, event.voided]),
    [[targetEvent.id, true]],
  );
  assert.equal(undone.card, null);
  assert.equal(
    await page.locator(selector(`undo:${targetEvent.id}:${saved.id}`)).count(),
    0,
  );
  console.log("其他窗口移除前序事件后，撤销仍命中原 ID，FSRS 已重放");

  await click(page, "edit:" + saved.id);
  await page
    .locator(`dialog input[name="subjects"][value="${source}"]`)
    .uncheck();
  await page
    .locator(`dialog input[name="subjects"][value="${target}"]`)
    .check();
  const requests = [];
  await page.route("**/api/notes/transaction", async (route) => {
    requests.push(route.request().postDataJSON());
    const reply = await route.fetch();
    assert.equal(reply.status(), 200, await reply.text());
    if (requests.length === 1) await route.abort("failed");
    else await route.fulfill({ response: reply });
  });
  await click(page, "save:" + saved.id);
  await page
    .locator("dialog")
    .getByText(/迁移结果待确认/)
    .waitFor();
  const afterLostReply = await read(saved);
  const settingsAfterLostReply = await read(settings);
  assert.deepEqual(cardText(afterLostReply).subjects, [target]);
  assert.equal(
    cardText(settingsAfterLostReply).settings.noteLocations[note.id].scope,
    target,
  );
  await page.reload();
  await click(page, "migration-retry");
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(await read(saved), afterLostReply);
  assert.deepEqual(await read(settings), settingsAfterLostReply);
  assert.equal(await page.locator("[data-migration-notice]").count(), 0);
  assert.deepEqual(await read(note), note);
  console.log("响应丢失后刷新可重试同一操作，卡片与笔记归属只写一次");

  await page.unroute("**/api/notes/transaction");
  await go(page, "学科管理", target);
  await page.locator(`#manager-rows input[value="card:${saved.id}"]`).check();
  await click(page, "manager-move");
  await page
    .locator(`dialog input[name="destination"][value="${source}"]`)
    .check();
  const rejectedRequests = [];
  await page.route("**/api/notes/transaction", async (route) => {
    rejectedRequests.push(route.request().postDataJSON());
    if (rejectedRequests.length === 1) {
      await route.fulfill({ status: 422, json: { detail: "更新的记录不属于该迁移工作区。" } });
      return;
    }
    await route.continue();
  });
  await click(page, "manager-move-confirm");
  await page.locator("[data-migration-notice]").filter({ hasText: /本次未提交/ }).last().waitFor();
  assert.deepEqual(await read(saved), afterLostReply);
  assert.deepEqual(await read(settings), settingsAfterLostReply);
  await page.reload();
  await click(page, "migration-retry");
  assert.equal(rejectedRequests.length, 2);
  assert.deepEqual(rejectedRequests[0], rejectedRequests[1]);
  assert.equal(await page.locator("[data-migration-notice]").count(), 0);
  await page.unroute("**/api/notes/transaction");
  assert.deepEqual(cardText(await read(saved)).subjects, [source]);
  assert.equal(
    cardText(await read(settings)).settings.noteLocations[note.id].scope,
    source,
  );
  assert.deepEqual(await read(note), note);
  console.log("旧版 422 清单刷新后可原样重试，卡片与来源笔记归属一起提交");

  await go(page, "设置");
  const preferences = page.getByLabel("知识卡预览数量");
  await preferences.fill("9");
  const settingsBefore = await read(settings);
  const change = cardText(settingsBefore);
  change.settings.preferences = { previewSize: 7 };
  const updatedSettings = await update(settingsBefore, {
    content: JSON.stringify(change),
  });
  await page.getByRole("button", { name: "保存设置" }).click();
  await page.getByRole("region", { name: "编辑冲突" }).waitFor();
  assert.equal(await preferences.inputValue(), "9");
  assert.deepEqual(await read(settings), updatedSettings);
  console.log("设置表单保存也保护已更新的远端版本");

  await go(page, "资料库", source);
  await click(page, "citation:" + note.id);
  await click(page, "material-edit:" + note.id);
  await page.locator('dialog input[name="title"]').fill("资料库编辑草稿");
  const changedNote = await update(note, { content: "资料库远端正文" });
  await click(page, "material-update:" + note.id);
  await page.getByRole("region", { name: "编辑冲突" }).waitFor();
  assert.equal(
    await page.locator('dialog input[name="title"]').inputValue(),
    "资料库编辑草稿",
  );
  assert.deepEqual(await read(note), changedNote);
  await page.reload();
  await click(page, "citation:" + note.id);
  await click(page, "material-edit:" + note.id);
  await page.getByText("已恢复这篇笔记的冲突草稿。").waitFor();
  assert.equal(
    await page.locator('dialog input[name="title"]').inputValue(),
    "资料库编辑草稿",
  );
  await click(page, "close");

  await go(page, "笔记本", source);
  await click(page, "notebook-open:" + note.id);
  const notebookTitle = page.locator('#notebook-form [name="title"]');
  await notebookTitle.fill("笔记本草稿");
  const latestNote = await update(changedNote, { content: "笔记本远端正文" });
  await click(page, "notebook-save");
  await page.getByRole("region", { name: "编辑冲突" }).waitFor();
  assert.equal(await notebookTitle.inputValue(), "笔记本草稿");
  assert.deepEqual(await read(note), latestNote);
  console.log("资料库和笔记本的旧表单均保留草稿，新正文保持");
  await verifyScopeQuizzes(book, settings);
  await verifyQuestionEditor(settings);
  await verifyPracticePicker(settings);
  await verifyPromptDirectedDictation(book);
  await verifyAutomaticDictation(book);
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, "设置");
  const modelSettings = page.getByRole("region", { name: "AI 接口配置" });
  await modelSettings.getByRole("button", {name:"新增接口"}).click();
  await modelSettings.getByLabel("Base URL").fill("https://fixture.example/v1");
  await modelSettings.getByLabel("模型 ID").fill("browser-fixture");
  await modelSettings.getByLabel("接口协议").selectOption("responses");
  await modelSettings.getByLabel("单次输出上限").fill("2000");
  await modelSettings.getByLabel("API Key（可选）").fill("browser-secret-fixture");
  await modelSettings.getByRole("button", { name: "保存 AI 配置" }).click();
  await modelSettings.getByText("AI 配置已保存").waitFor();
  await page.reload();
  await modelSettings.getByRole("button", {name:"编辑 browser-fixture"}).click();
  assert.equal(await modelSettings.getByLabel("模型 ID").inputValue(), "browser-fixture");
  assert.equal(await modelSettings.getByLabel("接口协议").inputValue(), "responses");
  assert.equal(await modelSettings.getByLabel("单次输出上限").inputValue(), "2000");
  assert.equal(await modelSettings.getByLabel("API Key（可选）").inputValue(), "");
  const publicModel = await api("settings/model");
  assert.equal(publicModel.hasApiKey, true);
  assert.equal(publicModel.apiKey, undefined);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await modelSettings.getByLabel("连接名称").fill("主连接");
  await modelSettings.getByRole("button", {name:"保存 AI 配置"}).click();
  await modelSettings.getByRole("button", {name:"新增接口"}).click();
  await modelSettings.getByLabel("Base URL").fill("https://other.example/v1");
  await modelSettings.getByLabel("模型 ID").fill("second-model");
  await modelSettings.getByRole("button", {name:"保存 AI 配置"}).click();
  const second = modelSettings.getByRole("radio", {name:/second-model/});
  await second.waitFor();
  assert.equal(await modelSettings.getByRole("radio", {name:/主连接/}).isChecked(), true);
  await second.check();
  await modelSettings.getByText("已切换当前接口").waitFor();
  await page.reload();
  await second.waitFor();
  assert.equal(await second.isChecked(), true);
  assert.equal((await api("settings/model")).modelId, "second-model");
  console.log("移动端可保存 AI 接口配置，刷新后保留字段并隐藏密钥");
  assert.deepEqual(errors, []);
} finally {
  clearTimeout(startup);
  await browser?.close();
  server.kill();
  await stopped;
  await rm(temporary, { recursive: true, force: true });
}
