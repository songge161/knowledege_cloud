import { selectScopeQuizCards } from "../../src/features/quiz/scope-setup.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  automaticDictationCards,
  dictationBatches,
  dictationGradingPrompt,
  parseAutomaticDictation,
  dictationReviewEntries,
  evaluateObjective,
  parseQuiz,
  quizAllocation,
  quizCandidates,
  quizPrompt,
  orderQuizQuestions,
  rankQuizCards,
} from "../../src/features/quiz/quiz.js";
import { record } from "../../src/features/study/study.js";

test("阅读题共享题干，多选须选全且不能多选", () => {
  const single = {
    type: "reading",
    question: "文章主要在说明什么？",
    options: ["A 的意义", "B 的表现", "C 的影响"],
    correct: [1],
  };
  const multi = {
    type: "multiple",
    question: "哪些是重点？",
    options: ["设计", "材料", "风格"],
    correct: [0, 2],
  };
  const [a, b] = parseQuiz(
    JSON.stringify({
      passage: "文章描述了 B 的表现。",
      questions: [single, multi],
    }),
    "auto",
    2,
  );
  assert.equal(a.passage, "文章描述了 B 的表现。");
  assert.equal(evaluateObjective(b, [2, 0]), "correct");
  assert.equal(evaluateObjective(b, [2]), "incorrect");
  assert.equal(evaluateObjective(b, [2, 0, 1]), "incorrect");
});

test("填空按空匹配答案变体，并拒绝缺少题干材料的结果", () => {
  const fill = {
    type: "fill",
    question: "___ 与 ___",
    blanks: [["C++", "Ｃ＋＋"], ["-5"]],
  };
  const [question] = parseQuiz(
    JSON.stringify({ questions: [fill] }),
    "fill",
    1,
  );
  assert.equal(evaluateObjective(question, ["ｃ＋＋", " -5 "]), "correct");
  assert.equal(evaluateObjective(question, ["C++", "5"]), "partial");
  assert.throws(() =>
    parseQuiz(
      JSON.stringify({ questions: [{ ...fill, blanks: [["C++"]] }] }),
      "fill",
      1,
    ),
  );
  assert.throws(() =>
    parseQuiz(
      JSON.stringify({
        questions: [
          {
            type: "reading",
            question: "文中表达什么？",
            options: ["好", "坏", "未知"],
            correct: [0],
          },
        ],
      }),
      "reading",
      1,
    ),
  );
  assert.throws(() =>
    parseQuiz(JSON.stringify({ questions: [fill] }), "written", 1),
  );
});

test("多选学科范围会合并父子分类和多归属卡片，遗忘度优先选择低回忆率", () => {
  const reviewed = { id: "recent", subjects: ["英语 / 词汇"], events: [] };
  const forgotten = { id: "forgotten", subjects: ["英语 / 词汇", "日语"], events: [] };
  const unreviewed = { id: "new", subjects: ["日语"], events: [] };
  const other = { id: "other", subjects: ["计算机"], events: [] };
  const now = new Date("2026-12-11T10:00:00+08:00");
  record(reviewed, "记得", now);
  record(forgotten, "忘记了", new Date("2026-12-09T10:00:00+08:00"));
  const pool = quizCandidates([reviewed, unreviewed, forgotten, other], ["英语", "英语 / 词汇", "日语"]);
  assert.deepEqual(pool.map(({ id }) => id), ["recent", "new", "forgotten"]);
  assert.equal(rankQuizCards(pool, now)[0].id, "forgotten");
});

test("默写批阅接受规范化拼写，AI 只收到未匹配题的必要字段", () => {
  const a = { id: "a", title: "天气", question: "天气怎么拼", answer: "weather" };
  const b = { id: "b", title: "颜色", question: "颜色怎么拼", answer: "color / colour" };
  const allocation = quizAllocation([a, b], 2);
  const raw = { questions: [
    { card: 2, type: "dictation", question: "颜色（名词）", answer: "color", alternatives: ["colour"] },
    { card: 1, type: "dictation", question: "天气（名词）", answer: "weather" },
  ] };
  const questions = parseQuiz(JSON.stringify(raw), "dictation", 2, allocation);
  assert.deepEqual(questions.map(({ cardId }) => cardId), ["b", "a"]);
  assert.equal(evaluateObjective(questions[0], " ＣＯＬＯＵＲ "), "correct");
  assert.equal(evaluateObjective(questions[0], "col or"), "incorrect");
  assert.equal(evaluateObjective(questions[1], "whether"), "incorrect");
  const answers = ["colour", "wether"];
  const entries = dictationReviewEntries(questions, answers);
  assert.deepEqual(entries, [{
    index: 2, clue: "天气（名词）", expected: ["weather"], response: "wether",
  }]);
  assert.deepEqual(dictationReviewEntries(questions, answers, [false, true]), []);
  assert.deepEqual(dictationReviewEntries(questions, ["colour", ""]), []);
  assert.ok(!dictationGradingPrompt(entries).includes("colour"));
  raw.questions[1].card = 2;
  assert.throws(() => parseQuiz(JSON.stringify(raw), "dictation", 2, allocation), /格式不完整/);
  raw.questions[1].card = 1;
  raw.questions[1].question = "天气（weather）";
  assert.throws(() => parseQuiz(JSON.stringify(raw), "dictation", 2, allocation), /暴露了答案/);
  raw.questions[1].question = "天气（名词）";
  raw.questions[1].answer = "atmosphere";
  assert.throws(() => parseQuiz(JSON.stringify(raw), "dictation", 2, allocation), /未找到/);
});

test("自动题量纳入今天到期和最后一次有效评价忘记的卡片", () => {
  const now = new Date(2026, 11, 11, 12);
  const laterToday = new Date(2026, 11, 11, 18);
  const tomorrow = new Date(2026, 11, 12, 10);
  const morning = new Date(2026, 11, 11, 8);
  const dueCard = (due) => ({ due: due.toISOString(), last_review: morning.toISOString() });
  const event = (kind, detail = {}) => ({ kind, at: morning.toISOString(), ...detail });
  const entries = [
    { id: "today", card: dueCard(laterToday), events: [] },
    { id: "overdue", card: dueCard(morning), events: [] },
    { id: "forgot", card: dueCard(tomorrow), events: [event("忘记了"), event("记得", { voided: true })] },
    { id: "learned", card: dueCard(tomorrow), events: [event("忘记了"), event("记得")] },
    { id: "voided", card: dueCard(tomorrow), events: [event("忘记了", { voided: true })] },
    { id: "future", card: dueCard(tomorrow), events: [event("忘记了", { at: tomorrow.toISOString() })] },
    { id: "new", card: { due: morning.toISOString() }, events: [] },
  ];
  assert.deepEqual(automaticDictationCards(entries, now).map(({ id }) => id), ["today", "overdue", "forgot"]);
  assert.deepEqual(dictationBatches(Array.from({ length: 15 })).map((batch) => batch.length), [10, 5]);
});

test("自动默写允许跳过整张非词汇卡，按卡保留重叠的可接受答案", () => {
  const allocation = quizAllocation([
    { id: "a", title: "颜色", question: "", answer: "color / colour" },
    { id: "b", title: "语法", question: "", answer: "一般过去时" },
    { id: "c", title: "色彩", question: "", answer: "colour" },
  ], 3);
  const raw = {
    skipped: [2],
    questions: [
      { card: 1, type: "dictation", question: "颜色（名词）", answer: "color", alternatives: ["colour"] },
      { card: 3, type: "dictation", question: "色彩（名词）", answer: "colour" },
    ],
  };
  const parsed = parseAutomaticDictation(JSON.stringify(raw), allocation);
  assert.deepEqual(parsed.map(({ cardId }) => cardId), ["a", "c"]);
  assert.equal(parsed[1].answer, parsed[0].alternatives[0]);
  assert.throws(() => parseAutomaticDictation(JSON.stringify({ ...raw, skipped: [3] }), allocation), /格式不完整/);
  assert.throws(() => parseAutomaticDictation(JSON.stringify({ ...raw, skipped: [2, 2] }), allocation), /格式不完整/);
  assert.throws(() => parseAutomaticDictation(JSON.stringify({ ...raw, questions: [raw.questions[0], raw.questions[0]] }), allocation), /格式不完整/);
});

test("默写提示词可以把原词用作题面，卡片名称、正面和背面都会传入", () => {
  const examples = [
    { title: "敬う", question: "敬う", answer: "- **读音：** うやまう\n- **含义：** 尊敬", instructions: "题目为本日语单词，默写假名，打乱顺序", expected: "うやまう" },
    { title: "英语词汇 accompany", question: "accompany", answer: "音标 /əˈkʌmpəni/；释义：陪伴", instructions: "题面显示英文原词，默写音标", expected: "/əˈkʌmpəni/" },
  ];
  for (const example of examples) {
    const { title, question, answer, instructions, expected } = example;
    const generatedPrompt = quizPrompt({ title, question, answer }, "dictation", 1, "待验证", instructions);
    assert.match(generatedPrompt, /题面 question 和作答形式 answer 优先遵循 userInstructions/);
    assert.deepEqual(JSON.parse(generatedPrompt.split("\n").at(-1)), {
      title, question, content: answer, mastery: "待验证", userInstructions: instructions,
    });
    const modelQuestion = { type: "dictation", question, answer: expected };
    const [parsed] = parseQuiz(JSON.stringify({ questions: [modelQuestion] }), "dictation", 1, undefined, { title, question, answer });
    assert.equal(parsed.question, question);
    assert.equal(evaluateObjective(parsed, expected), "correct");
    const exposed = { ...modelQuestion, question: question + "（" + expected + "）" };
    assert.throws(
      () => parseQuiz(JSON.stringify({ questions: [exposed] }), "dictation", 1, undefined, { title, question, answer }),
      /暴露了答案/,
    );
  }
});

test("打乱只调整题序，保留题目、卡片与答案的绑定", () => {
  const input = [
    { cardId: "a", question: "敬う", answer: "うやまう" },
    { cardId: "b", question: "accompany", answer: "/əˈkʌmpəni/" },
    { cardId: "c", question: "伴う", answer: "ともなう" },
  ];
  assert.deepEqual(orderQuizQuestions(input, "显示原词，打乱顺序", () => 0), [
    input[1], input[2], input[0],
  ]);
  assert.deepEqual(orderQuizQuestions(input, "不要打乱顺序", () => 0), input);
  assert.deepEqual(orderQuizQuestions(input, "显示原词", () => 0), input);
  assert.equal(input[0].cardId, "a");
});

test("新试卷拒绝混合一级学科，保留本学科内多分类选卡", () => {
  const items = [{id: "a",subjects:["日语 / N2"]},{id:"b",subjects:["日语 / N1"]}];
  const selection = {manual:true,cardIds:["a","b"],scopes:["日语 / N1","日语 / N2"]};
  assert.deepEqual(selectScopeQuizCards(items,selection,2),items);
  assert.throws(()=>selectScopeQuizCards(items,{...selection,scopes:["日语","英语"]},2),/一门学科/);
});

test("多张手选卡可以合出一题，引用真实卡片，拒绝越界编号和错误题量", () => {
  const cards = ["a", "b", "c"].map((id) => ({ id, title: id, subjects: ["英语"], events: [] }));
  const picked = selectScopeQuizCards(cards, { manual: true, scopes: ["英语"], cardIds: ["c", "a", "b"] }, 1);
  const allocation = quizAllocation(picked, 1);
  const prompt = quizPrompt(null, "written", 1, "", "", allocation);
  const source = JSON.parse(prompt.split("\n").at(-1));
  assert.equal(source.totalQuestions, 1);
  assert.deepEqual(source.cards.map(c => c.title), ["c", "a", "b"]);
  assert.ok(source.cards.every(c => !("count" in c)));
  const q = { type: "written", question: "比较两者", answer: "示例" };
  const read = data => parseQuiz(JSON.stringify(data), "written", 1, allocation)[0];
  assert.deepEqual(read({questions: [{...q, cardRefs: [2, "3"]}]}).cardIds, ["a", "b"]);
  assert.deepEqual(read({...q, card: [1, 2]}).cardIds, ["c", "a"]);
  assert.equal(read({questions: {...q, card: 2}}).cardId, "a");
  assert.throws(() => read({...q, cardRefs: [4]}), /来源卡片/);
  assert.throws(() => read([q, q]), /实际返回 2 道/);
  assert.throws(() => read({...q, answer: ""}), /格式不完整/);
});

test("多卡单题默写只归属实际出题的词，缺编号时仅允许唯一匹配", () => {
  const cards = [{ id: "a", answer: "weather" }, { id: "b", answer: "colour" }];
  const read = (data, pool = cards) => parseQuiz(JSON.stringify(data), "dictation", 1, quizAllocation(pool, 1))[0];
  const q = {type: "dictation", question: "颜色", answer: "colour"};
  assert.equal(read(q).cardId, "b");
  assert.equal(read({...q, card: "2"}).cardId, "b");
  assert.throws(() => read({...q, card: 1}), /未找到/);
  assert.throws(() => read(q, [...cards, {id: "c", answer: "colour"}]), /来源卡片/);
  assert.throws(() => read({...q, cardRefs: [1, 2]}), /来源卡片/);
});
