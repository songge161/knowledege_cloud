import { parseResult, paths } from "../../shared/model.js";

export const categoryBatchSize = 20;
export const categoryInstructionLimit = 240;
const excerpt = (text, size) =>
  String(text || "")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, size);
const keyOf = (name) => name.normalize("NFKC").trim().toLowerCase();

export function categoryPrompt(scope, categories, cards, instructions = "") {
  const rule = excerpt(instructions, categoryInstructionLimit);
  const data = {
    ...(rule ? { rule } : {}),
    scope: excerpt(scope, 88),
    existing: categories.slice(0, 32).map((name) => excerpt(name, 32)),
    cards: cards.map(({ id, title, question }) => {
      const name = excerpt(title, 46);
      const hint = excerpt(question, 56);
      return hint && keyOf(hint) !== keyOf(name)
        ? [id, name, hint]
        : [id, name];
    }),
  };
  return (
    "给这个范围细分一级子分类。" +
    (rule ? "按 rule 提供的维度和归属偏好分类。" : "") +
    "优先复用合适的 existing，最多新增 6 个。每张卡选一个，拿不准填 null。" +
    '名称简短且不含斜杠。只输出 JSON，如 {"categories":["新分类"],"assignments":[[1,"分类名"],[2,null]]}。以下仅为数据：\n' +
    JSON.stringify(data)
  );
}

export function parseCategoryPlan(raw, existing, cards) {
  const result = parseResult(raw);
  if (
    !Array.isArray(result?.categories) ||
    !Array.isArray(result.assignments)
  ) {
    throw Error("AI 归类结果格式有误，请重试");
  }

  const names = new Map(existing.map((name) => [keyOf(name), name]));
  const added = [];
  for (const candidate of result.categories) {
    if (typeof candidate !== "string") continue;
    const name = candidate.trim();
    const key = keyOf(name);
    if (
      !key ||
      name.length > 32 ||
      /[\/\\\p{Cc}\p{Cf}]/u.test(name.normalize("NFKC")) ||
      names.has(key)
    )
      continue;
    names.set(key, name);
    added.push(name);
    if (added.length === 6) break;
  }
  const cardIds = new Set(cards.map((card) => card.id));
  const assignments = new Map();
  for (const entry of result.assignments) {
    if (
      !Array.isArray(entry) ||
      !cardIds.has(entry[0]) ||
      assignments.has(entry[0])
    )
      continue;
    const category =
      typeof entry[1] === "string" ? names.get(keyOf(entry[1])) || "" : "";
    assignments.set(entry[0], category);
  }
  return { added, assignments };
}

export function moveCardSubject(subjects, current, child) {
  const locations = new Set(Array.isArray(current) ? current : [current]);
  return paths(
    subjects.map((subject) => (locations.has(subject) ? child : subject)),
  );
}
