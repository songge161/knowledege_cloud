import assert from "node:assert/strict";
import test from "node:test";
import {
  similarCards,
  questionMatches,
  semanticCandidates,
} from "../../src/features/knowledge/similarity.js";

const cards = [
  {
    id: "avl",
    title: "平衡二叉树形态数",
    question: "高度为 3 的平衡二叉排序树有多少种形态？",
    subjects: ["数据结构 / 树"],
  },
  {
    id: "cache",
    title: "缓存穿透",
    question: "什么是缓存穿透？",
    subjects: ["后端"],
  },
];

test("能识别换数字的同类题和改写的问题，并区分近似术语", () => {
  assert.equal(
    similarCards(
      { question: "高度为 4 的平衡二叉排序树有哪些形态？" },
      cards,
    )[0].id,
    "avl",
  );
  assert.equal(
    similarCards({ question: "请问缓存穿透是什么来着？" }, cards)[0].id,
    "cache",
  );
  assert.deepEqual(similarCards({ question: "缓存击穿" }, cards), []);
  assert.deepEqual(
    similarCards({ question: "日语助词に対して的用法" }, cards),
    [],
  );
});

test("仅从用户确认的历史问法学习别名，详情短答案不会被视为重复", () => {
  const answer =
    "用两个指针遍历区间，一端前进时需要重新维护边界。可以按窗口内约束决定何时移动另一端。";
  const card = {
    id: "window",
    title: "滑动窗口",
    question: "什么是滑动窗口？",
    answer,
    events: [
      { kind: "只是确认", question: "怎么求最长无重复子串？" },
      { kind: "忘记了", question: "开放寻址是什么？", voided: true },
    ],
  };
  assert.equal(
    similarCards({ question: "如何求最长无重复子串？" }, [card])[0].id,
    card.id,
  );
  assert.deepEqual(similarCards({ question: "开放寻址是什么？" }, [card]), []);
  assert.equal(
    similarCards({ title: "练习题示例", answer }, [card])[0].id,
    card.id,
  );
  assert.deepEqual(
    similarCards({ question: "题目一", answer: "15" }, [
      { id: "different", title: "其他考点", answer: "15" },
    ]),
    [],
  );
});

test("短词读音和定义问法能直接匹配，编程语言符号保留区分", () => {
  const library = ["敬う", "伴う", "C", "C++", "C#", "JS"].map((title) => ({
    id: title,
    title,
    question: title,
  }));
  for (const [question, expected] of [
    ["敬う怎么读？", "敬う"],
    ["伴う是什么意思？", "伴う"],
    ["伴う的用法和读音", "伴う"],
    ["敬う的读音是什么？", "敬う"],
    ["C 是什么？", "C"],
    ["Ｃ＋＋ 是什么？", "C++"],
    ["请解释 C#。", "C#"],
    ["What is JS?", "JS"],
    ["我想了解 JS 的模块机制", "JS"],
    ["课文里的「敬う」怎么读？", "敬う"],
    ["JS 的执行机制", "JS"],
  ]) {
    assert.deepEqual(
      similarCards({ question }, library).map(({ id }) => id),
      [expected],
    );
  }
  assert.deepEqual(
    similarCards({ question: "JavaScript 的异步流程" }, library),
    [],
  );
  assert.deepEqual(similarCards({ question: "JSX 的执行机制" }, library), []);
});

test("AI 只收到短题干和标题，候选数量有上限", () => {
  const library = Array.from({ length: 20 }, (_, i) => ({
    id: "id" + i,
    title: "知识点".repeat(40),
    question: "题干".repeat(100),
    answer: "正文不应发送",
    subjects: ["数据结构"],
  }));
  const { candidates, payload } = semanticCandidates(
    "问题".repeat(220),
    library,
    "数据结构",
  );
  assert.equal(candidates.length, 6);
  assert.equal(payload.question.length, 300);
  assert(
    payload.concepts.every(
      ({ title, question }) => title.length <= 48 && question.length <= 100,
    ),
  );
  assert(!JSON.stringify(payload).includes("正文不应发送"));
});

test("状态码和方法名能排除题干结构相似的不同考点", () => {
  const library = [
    {
      id: "401",
      title: "HTTP 401",
      question: "HTTP 401 返回状态码时应该如何处理？",
    },
    {
      id: "403",
      title: "HTTP 403",
      question: "HTTP 403 状态码表示什么，应该如何处理？",
    },
    {
      id: "map",
      title: "Array.map",
      question: "JavaScript Array.map 的参数及返回值是什么？",
    },
    {
      id: "filter",
      title: "Array.filter",
      question: "JavaScript Array.filter 的参数及返回值是什么？",
    },
  ];
  for (const [question, expected] of [
    ["HTTP 403 状态码表示什么，应该如何处理？", ["403"]],
    ["HTTP 401 返回状态码时应该如何处理？", ["401"]],
    ["HTTP 404 状态码表示什么，应该如何处理？", []],
    ["JavaScript Array.map 的参数及返回值是什么？", ["map"]],
    ["JavaScript Array.reduce 的参数及返回值是什么？", []],
  ]) {
    assert.deepEqual(
      similarCards({ question }, library).map(({ id }) => id),
      expected,
      question,
    );
  }
  const comparison = "HTTP 401 和 403 有什么区别？";
  assert.deepEqual(
    similarCards({ question: comparison }, library)
      .map(({ id }) => id)
      .sort(),
    ["401", "403"],
  );
  const { candidates } = semanticCandidates("HTTP 403 如何处理？", library, "");
  assert(candidates.some(({ id }) => id === "403"));
  assert(!candidates.some(({ id }) => id === "401"));
});

test("长问题优先用实际提问匹配，支持卡片中标注的别名", () => {
  const binary = {
    id: "binary",
    title: "二分查找",
    question: "二分查找",
    answer: "- **别名：** 折半查找、Binary Search。",
  };
  const handshake = { id: "tcp", title: "TCP 三次握手" };
  const library = [...cards, binary, handshake];
  assert.deepEqual(
    similarCards({ question: "折半查找的时间复杂度是什么？" }, library).map(
      ({ id }) => id,
    ),
    ["binary"],
  );
  assert.deepEqual(
    similarCards(
      { question: "Binary Search 的时间复杂度是什么？" },
      library,
    ).map(({ id }) => id),
    ["binary"],
  );
  const actualQuestion = "TCP 三次握手的过程是什么？";
  const question =
    "我查过缓存穿透。" +
    "这一段是已经读过的复习背景。".repeat(25) +
    "我的问题是：" +
    actualQuestion;
  assert.deepEqual(
    similarCards({ question }, library).map(({ id }) => id),
    ["tcp"],
  );
  assert.equal(
    semanticCandidates(question, library, "").payload.question,
    actualQuestion,
  );
});

test("标题和卡面括出的完整语法可直接提问，同时区分更长的相近表达", () => {
  const library = [
    { id: "nominal", title: "「ことだ」的名词化＋断定用法及「〜のことだ」" },
    {
      id: "advice",
      title: "劝告",
      question: "「ことだ」表示感叹和忠告时分别怎么用？",
    },
    { id: "compare", title: "「ことだ」与「ものだ」的区别" },
    { id: "longer", title: "「〜ことだとは」的组合用法" },
    {
      id: "example",
      title: "「とは」的三大用法",
      answer: "例句：AとはBのことだ。",
    },
  ];
  const ids = (question) =>
    similarCards({ question }, library).map((card) => card.id);
  for (const query of ["ことだ", "ことだ的用法", "请解释「ことだ」"]) {
    assert.deepEqual(
      ids(query).sort(),
      ["advice", "compare", "nominal"],
      query,
    );
  }
  assert.deepEqual(ids("ことだけ"), []);
  assert.deepEqual(ids("ことだとは"), ["longer"]);
});

test("共享术语按问题里的第二个术语、具体用法和学科排序", () => {
  const library = [
    { id: "fact", title: "「ことだ」的名词化" },
    { id: "advice", title: "「ことだ」表示忠告" },
    { id: "compare", title: "「ことだ」与「ものだ」的区别" },
  ];
  assert.equal(
    questionMatches("ことだ和ものだ的区别", library)[0].id,
    "compare",
  );
  assert.equal(
    questionMatches("ことだ表示忠告时怎么用", library)[0].id,
    "advice",
  );
  const homonyms = ["数学", "物理 / 力学"].map((scope) => ({
    id: scope,
    title: "功",
    subjects: [scope],
  }));
  assert.equal(
    questionMatches("功", homonyms, { matchLimit: 1 }, "物理")[0].id,
    "物理 / 力学",
  );
});

test("明确标出的读音、释义支持反查，例句和相邻术语不触发查重", () => {
  const library = [
    {
      id: "respect",
      title: "敬う",
      answer: "- **读音**：うやまう\n- **含义**：尊敬、敬重",
    },
    { id: "follow", title: "伴う", answer: "伴う（ともなう）\n伴随、随着" },
    { id: "example", title: "用法示例", answer: "例句：うやまう" },
    { id: "js", title: "JavaScript" },
  ];
  for (const [q, id] of [
    ["读音是うやまう的词", "respect"],
    ["尊敬", "respect"],
    ["ともなう", "follow"],
  ]) {
    assert.deepEqual(
      questionMatches(q, library).map((card) => card.id),
      [id],
    );
    assert.deepEqual(similarCards({ question: q }, library), []);
  }
  assert.deepEqual(questionMatches("Java", library), []);
});

test("匹配偏好影响提问灵敏度和数量，旧设置使用均衡三条", () => {
  const library = Array.from({ length: 6 }, (_, id) => ({
    id,
    title: "甲乙丙丁戊",
  }));
  assert.equal(questionMatches("甲乙丙丁戊", library).length, 3);
  assert.equal(
    questionMatches("甲乙丙己庚", library, {
      matchMode: "broad",
      matchLimit: 5,
    }).length,
    5,
  );
  assert.deepEqual(
    questionMatches("甲乙丙己庚", library, { matchMode: "strict" }),
    [],
  );
});
