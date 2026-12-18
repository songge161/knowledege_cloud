import test from "node:test";
import assert from "node:assert/strict";
import {
  identifyPaper,
  parseReading,
  groupQuestions,
  collect,
  repeatPaper,
  answerHistory,
  mergeHistory,
  generateReading,
} from "../../src/features/quiz/papers.js";

const passage = "周六延长三小时。周日照常。";
const cards = [{ id: "a" }, { id: "b" }];
const response = {
  material: { content: passage },
  questions: Array.from({ length: 5 }, (_, i) => ({
    question: "题目 " + (i + 1),
    type: "single",
    cardRefs: [1, 2],
    options: ["一", "二", "三"],
    correct: [i % 3],
    evidence: "周日照常",
  })),
};
const parse = (data) => parseReading(JSON.stringify(data), cards, 5);

test("按篇出题，校验原文依据、数量、卡片归属和答案", () => {
  assert.deepEqual(groupQuestions(parse(response)), [[0, 1, 2, 3, 4]]);
  for (const invalid of [
    { evidence: "缺少依据" },
    { correct: [4] },
    { cardRefs: [3] },
    { options: ["一", "一", "二"] },
  ]) {
    const data = structuredClone(response);
    Object.assign(data.questions[2], invalid);
    assert.throws(() => parse(data), /第 3 题/);
  }
  assert.throws(
    () => parse({ ...response, questions: response.questions.slice(1) }),
    /5 道/,
  );
});

test("两篇阅读中只修正错误篇，原文采用用户提供的内容", async () => {
  let calls = 0;
  const questions = await generateReading({
    cards,
    count: 5,
    articles: [passage, "另一篇。周日照常。"],
    ask: async () =>
      ++calls === 2
        ? "{}"
        : JSON.stringify({
            ...response,
            questions: response.questions.map((q) => ({ ...q, cardRefs: [1] })),
          }),
    pending: {},
  });
  assert.equal(calls, 3);
  assert.deepEqual(groupQuestions(questions), [
    [0, 1, 2, 3, 4],
    [5, 6, 7, 8, 9],
  ]);
  assert.equal(questions[5].passage, "另一篇。周日照常。");
  assert.equal(questions[5].cardId, "b");
});

test("选收第 2、4 题，重复收录和再练保持原始身份、原文和作答", () => {
  const paper = identifyPaper({
    id: "old",
    questions: parse(response),
    results: response.questions.map(() => ({
      verdict: "incorrect",
      response: [0],
    })),
  });
  const chosen = [paper.questions[1], paper.questions[3]];
  const context = {
    foldersFor: () => ["词汇"],
    history: answerHistory([paper]),
  };
  const entries = collect([], chosen, context);
  entries[0].note = "我的错因";
  assert.deepEqual(collect(entries, chosen, context), entries);
  const retry = identifyPaper(repeatPaper(chosen, ["词汇"], "再练"));
  retry.results = chosen.map(() => ({ verdict: "correct", response: [1] }));
  assert.deepEqual(
    retry.questions.map((q) => q.number),
    [2, 4],
  );
  assert.equal(retry.questions[1].passage, passage);
  const merged = mergeHistory(
    entries[0].history,
    answerHistory([paper, retry]).get(chosen[0].uid),
  );
  assert.equal(merged.length, 2);
  assert.equal(identifyPaper(paper).questions[1].uid, chosen[0].uid);
});
