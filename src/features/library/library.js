import { api, settings, saveSettings } from "../../shared/api.js";
import { inSubject } from "../../shared/model.js";

const bookIds = (value) =>
  Array.isArray(value) ? value : value ? [value] : [];

function materialEntries(mapping = settings.materialNotebooks || {}) {
  return Object.entries(mapping).flatMap(([scope, value]) =>
    bookIds(value).map((id) => [scope, id]),
  );
}

export function libraryNotebookIds(scope) {
  return bookIds(settings.materialNotebooks?.[scope]);
}

export function remapMaterialNotebooks(mapping, mapScope) {
  const groups = new Map();
  // Keep a destination's existing primary notebook before any incoming notebooks.
  const entries = materialEntries(mapping || {}).sort(
    ([a], [b]) => Number(mapScope(b) === b) - Number(mapScope(a) === a),
  );
  for (const [scope, book] of entries) {
    const target = mapScope(scope);
    if (!groups.has(target)) groups.set(target, new Set());
    groups.get(target).add(book);
  }
  return Object.fromEntries(
    [...groups].map(([scope, unique]) => {
      const ids = [...unique];
      return [scope, ids.length === 1 ? ids[0] : ids];
    }),
  );
}

function distinctEntries(entries) {
  const seen = new Set();
  return entries.filter(({ scope, id }) => {
    const key = JSON.stringify([scope, id]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const query = (id) => "notebook_id=" + encodeURIComponent(id);

export async function materialNotebook(subject) {
  const [known] = libraryNotebookIds(subject);
  if (known) return known;

  // A stable name allows a retry to recover a notebook created before settings were saved.
  const name = "HomeCC 资料 · " + subject;
  const books = await api("notebooks");
  const available = books.find(
    (book) =>
      book.name === name && !materialEntries().some(([, id]) => id === book.id),
  );
  const book =
    available ||
    (await api("notebooks", { name, description: "知识云学科资料" }));
  await saveSettings({
    ...settings,
    materialNotebooks: { ...settings.materialNotebooks, [subject]: book.id },
  });
  return book.id;
}

export async function notebookSources(id) {
  const sources = [];
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const batch = await api(
      "sources?" + query(id) + "&limit=" + limit + "&offset=" + offset,
    );
    sources.push(...batch);
    if (batch.length < limit) return sources;
  }
}

export async function listMaterials(subject) {
  const notebooks = materialEntries().filter(([scope]) =>
    inSubject({ subjects: [scope] }, subject),
  );
  const groups = await Promise.all(
    notebooks.map(async ([scope, book]) => {
      const [sources, notes] = await Promise.all([
        notebookSources(book),
        api("notes?" + query(book)),
      ]);
      return [
        ...sources.map((source) => ({
          ...source,
          kind: "source",
          scope,
          book,
        })),
        ...notes.map((note) => ({
          ...note,
          kind: "note",
          scope: settings.noteLocations?.[note.id]?.scope || scope,
          book,
        })),
      ];
    }),
  );
  const entries = groups
    .flat()
    .filter((entry) => inSubject({ subjects: [entry.scope] }, subject));
  const seen = new Set(entries.map((entry) => entry.id));
  const movedByBook = new Map();
  for (const [id, location] of Object.entries(settings.noteLocations || {})) {
    if (seen.has(id) || !inSubject({ subjects: [location.scope] }, subject))
      continue;
    if (!movedByBook.has(location.book))
      movedByBook.set(location.book, new Map());
    movedByBook.get(location.book).set(id, location.scope);
  }
  // An individually moved note keeps its native notebook and ID for references.
  const notes = await Promise.all(
    [...movedByBook].map(async ([book, scopes]) =>
      (await api("notes?" + query(book)))
        .filter((note) => scopes.has(note.id))
        .map((note) => ({
          ...note,
          kind: "note",
          scope: scopes.get(note.id),
          book,
        })),
    ),
  );
  return distinctEntries([...entries, ...notes.flat()]);
}

export function getMaterial(id) {
  const collection = id.startsWith("source:") ? "sources" : "notes";
  return api(collection + "/" + encodeURIComponent(id));
}

export async function writeMaterial(subject, type, data) {
  const title = data.get("title").trim();
  if (type === "note") {
    const content = String(data.get("content") || "").trim();
    if (!title || !content) throw Error("请填写笔记标题和正文");
    return api("notes", {
      notebook_id: await materialNotebook(subject),
      title,
      content,
    });
  }
  if (type === "upload" && !data.get("file")?.size)
    throw Error("请选择要上传的文件");
  if (type === "text" && !data.get("content").trim())
    throw Error("请粘贴资料内容");
  if (type === "link" && !/^https?:\/\/[^\s]+$/i.test(data.get("url").trim()))
    throw Error("请输入完整的网页链接");
  data.set("type", type);
  data.set("title", title);
  data.set("notebook_id", await materialNotebook(subject));
  data.set("async_processing", String(type !== "text"));
  return api("sources", data);
}

export async function materialContext(references) {
  const context = { sources: [], notes: [] };
  for (const book of new Set(references.map(({ book }) => book))) {
    const selected = references.filter((ref) => ref.book === book);
    const config = { sources: {}, notes: {} };
    for (const ref of selected) config[ref.kind + "s"][ref.id] = "full content";
    const result = await api("chat/context", {
      notebook_id: book,
      context_config: config,
    });
    context.sources.push(
      ...result.context.sources.filter((source) => source.full_text?.trim()),
    );
    context.notes.push(
      ...result.context.notes.filter((note) => note.content?.trim()),
    );
  }
  const available = new Set(
    [...context.sources, ...context.notes].map(({ id }) => id),
  );
  if (references.some(({ id }) => !available.has(id))) {
    throw Error("部分资料还在处理或暂不可用，请返回资料库检查后重试");
  }
  const chars =
    context.sources.reduce((sum, source) => sum + source.full_text.length, 0) +
    context.notes.reduce((sum, note) => sum + note.content.length, 0);
  if (chars > 60000)
    throw Error(
      "选中的资料总正文超过 6 万字符，请减少资料，或先收录需要的节选",
    );
  return context;
}

export async function listNotebookNotes() {
  const lists = await Promise.all(
    materialEntries().map(async ([scope, book]) =>
      (await api("notes?" + query(book))).map((note) => ({
        ...note,
        scope: settings.noteLocations?.[note.id]?.scope || scope,
        book,
        kind: "note",
      })),
    ),
  );
  return distinctEntries(lists.flat()).sort((left, right) =>
    String(right.updated || "").localeCompare(String(left.updated || "")),
  );
}
