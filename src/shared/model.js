// Subject paths let older flat subjects coexist with a hierarchy.
export function paths(values) {
  return [
    ...new Set(
      values
        .map((s) =>
          s
            .split("/")
            .map((p) => p.trim())
            .filter(Boolean)
            .join(" / "),
        )
        .filter(Boolean),
    ),
  ];
}
export function rootSubject(path = "") {
  return path.split("/", 1)[0].trim();
}

export function inBranch(path, subject) {
  return !subject || path === subject || path.startsWith(subject + " / ");
}

export function inSubject(item, subject) {
  return !subject || item.subjects.some((s) => inBranch(s, subject));
}
export function subjectTree(values) {
  return [
    ...new Set(
      paths(values).flatMap((s) =>
        s.split(" / ").map((_, i, a) => a.slice(0, i + 1).join(" / ")),
      ),
    ),
  ].sort();
}
export function parseResult(raw) {
  const text = raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    throw Error("模型返回的格式无法识别，请重试。");
  }
}
