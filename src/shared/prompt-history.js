// Older versions appended these built-in templates to the input on click.
const legacyTemplates = new Set([
  "重点考查卡片的核心概念和基本规则，每题聚焦一个知识点。",
  "围绕容易混淆的概念或用法出题，解析中说明区分依据。",
  "结合简短的实际场景出题，考查如何运用卡片上的知识。",
  "先考查基础回忆，再考查理解与应用，逐步提高难度。",
  "仅以中文释义和必要的词性作提示，默写原词。",
  "在题目中提供一句挖去目标词的例句作为线索。",
  "优先考查容易混淆的词汇，用释义或词性区分它们。",
  "优先使用卡片中已经收录的固定搭配或短语。",
  "保留核心术语和原意，用简短清楚的话表达。",
  "正面聚焦一个可自测的问题，背面按要点分条说明。",
  "保留核心解释，并给出一个简短、贴合知识点的例句。",
  "保留原考点，点明一个易混点以及区分方法。",
  "只润色为一张知识卡，保留原考点、术语和必要的例句。",
  "按知识点拆成独立卡片，每张卡只考查一个要点。",
  "仅收录原文中最值得复习的要点，保留关键术语。",
  "保留原文里能说明用法的代表性例句，删去重复说明。",
]);

export function authoredInstructions(text) {
  return typeof text === "string"
    ? text
        .split("\n")
        .filter((line) => !legacyTemplates.has(line.trim()))
        .join("\n")
        .trim()
    : "";
}

export function quizPromptKind(type) {
  return type === "dictation" ? "dictation" : "quiz";
}

export function quizPromptHistory(sets) {
  const unique = new Map(
    sets
      .filter((set) => set?.id && set.instructions)
      .map((set) => [set.id, set]),
  );
  return [...unique.values()].map((set) => ({
    kind: quizPromptKind(set.type),
    text: set.instructions,
    count: 1,
    updated: set.createdAt || "",
  }));
}

const pairs = new Map(
  Object.entries({
    "(": ")",
    "（": "）",
    "[": "]",
    "［": "］",
    "{": "}",
    "｛": "｝",
    "【": "】",
    "〔": "〕",
    "《": "》",
    "「": "」",
    "『": "』",
    "“": "”",
    "‘": "’",
    '"': '"',
    "'": "'",
  }),
);
const hardStops = new Set(["\n", "。", "！", "？", "；", "!", "?", ";"]);
const softStops = new Set(["，", ","]);
const continuation =
  /^(?:再|然后|接着|但|不过|而且|以及|或者|否则|则|其中|例如|比如|也就是说|同时(?:也|要)?|并且|并写|并保留|并说明|then\b|but\b|otherwise\b|for example\b)/iu;
const condition =
  /^(?:请\s*)?(?:如果|若|假如|除非|只要|当.+(?:时|后)|只有|如果有|if\b|unless\b|when\b)/iu;
const listMarker = /^\s*(?:[-*•]\s+|\d+[.)、]\s*)/u;
const maxFragmentLength = 120;

function clauseBoundaries(text) {
  const clauses = [];
  const closing = [];
  let start = 0;
  let codeTicks = "";
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === "`") {
      let end = index + 1;
      while (text[end] === "`") end++;
      const ticks = text.slice(index, end);
      if (!codeTicks) codeTicks = ticks;
      else if (codeTicks === ticks) codeTicks = "";
      index = end - 1;
      continue;
    }
    if (codeTicks) continue;
    const straightQuote = character === '"' || character === "'";
    if (straightQuote && text[index - 1] === "\\") continue;
    if (
      character === "'" &&
      /[\p{L}\p{N}]/u.test(text[index - 1] || "") &&
      /[\p{L}\p{N}]/u.test(text[index + 1] || "")
    )
      continue;
    if (closing.at(-1) === character) {
      closing.pop();
      continue;
    }
    if (pairs.has(character)) {
      closing.push(pairs.get(character));
      continue;
    }
    if (closing.length) continue;
    const period =
      character === "." &&
      (!text[index + 1] || /\s/u.test(text[index + 1])) &&
      !/^\s*\d+$/u.test(text.slice(start, index)) &&
      !(
        text[index + 1] &&
        /\b(?:e\.g|i\.e|mr|mrs|ms|dr|vs)$/iu.test(text.slice(start, index))
      );
    const soft =
      softStops.has(character) &&
      !(
        character === "," &&
        /\d/u.test(text[index - 1] || "") &&
        /\d/u.test(text[index + 1] || "")
      );
    if (hardStops.has(character) || period || soft) {
      clauses.push({ raw: text.slice(start, index), mark: character, soft });
      start = index + 1;
    }
  }
  clauses.push({ raw: text.slice(start), mark: "", soft: false });
  return clauses;
}

function fragmentKey(text) {
  return text
    .normalize("NFKC")
    .replace(/^(?:(?:请你|请|麻烦你?|帮我)\s*|please\s+)/iu, "")
    .replace(/[。.!！?？；;，,]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

export function promptFragments(text) {
  const clauses = clauseBoundaries(
    authoredInstructions(text).replace(/\r\n?/gu, "\n"),
  );
  const pieces = [];
  let current = "";
  let position = 0;
  for (const [index, clause] of clauses.entries()) {
    current += clause.raw;
    const left = current.trim().replace(listMarker, "");
    const right = clauses[index + 1]?.raw.trim() || "";
    if (
      clause.soft &&
      right &&
      (condition.test(left) ||
        continuation.test(right) ||
        /^[(（]/u.test(right) ||
        /[:：]$/u.test(left))
    ) {
      current += clause.mark;
      continue;
    }
    const terminal = /[。.!！？?]/u.test(clause.mark) ? clause.mark : "";
    const value = left + terminal;
    const key = fragmentKey(value);
    if (/[\p{L}\p{N}]/u.test(key)) {
      if (value.length <= maxFragmentLength)
        pieces.push({ text: value, key, position });
      position++;
    }
    current = "";
  }
  return pieces;
}

function collectUsage(records, key, parts, count, updated) {
  const previous = records.get(key);
  records.set(key, {
    parts: !previous || updated >= previous.updated ? parts : previous.parts,
    count: (previous?.count || 0) + count,
    updated: previous?.updated > updated ? previous.updated : updated,
  });
}

function rankUsage(a, b) {
  return b.count - a.count || b.updated.localeCompare(a.updated);
}

export function rankPromptHistory(history, kind) {
  const single = new Map();
  const bundles = new Map();
  for (const entry of history) {
    if (
      entry.kind !== kind ||
      !Number.isSafeInteger(entry.count) ||
      entry.count < 1
    )
      continue;
    const parts = promptFragments(entry.text);
    const updated = typeof entry.updated === "string" ? entry.updated : "";
    const usedParts = new Set();
    const usedBundles = new Set();
    for (const [index, part] of parts.entries()) {
      if (!usedParts.has(part.key)) {
        collectUsage(single, part.key, [part], entry.count, updated);
        usedParts.add(part.key);
      }
      for (const size of [2, 3]) {
        const adjacent = parts.slice(index, index + size);
        if (
          adjacent.length !== size ||
          adjacent.at(-1).position - part.position !== size - 1
        )
          continue;
        const keys = adjacent.map((piece) => piece.key);
        if (new Set(keys).size !== size) continue;
        const key = JSON.stringify(keys.sort());
        if (usedBundles.has(key)) continue;
        collectUsage(bundles, key, adjacent, entry.count, updated);
        usedBundles.add(key);
      }
    }
  }
  const fragments = [...single.values()].sort(rankUsage).slice(0, 4);
  const rankedBundles = [...bundles.values()]
    .filter(({ count }) => count > 1)
    .sort(
      (a, b) =>
        b.count - a.count || b.parts.length - a.parts.length || rankUsage(a, b),
    );
  const combinations = [];
  for (const bundle of rankedBundles) {
    if (
      combinations.some(
        (other) =>
          other.count === bundle.count &&
          bundle.parts.every((part) =>
            other.parts.some((piece) => piece.key === part.key),
          ),
      )
    )
      continue;
    combinations.push(bundle);
    if (combinations.length === 2) break;
  }
  return { fragments, combinations };
}
