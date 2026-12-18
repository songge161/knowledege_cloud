export const backendName = "知识云后端";

export class ApiError extends Error {
  constructor(status, message) {
    super(`请求失败（${status}）。${message}`);
    this.status = status;
  }
}

export async function api(path, data, method = data ? "POST" : "GET", signal) {
  const multipart = data instanceof FormData;
  const response = await fetch("/api/" + path, {
    method,
    signal,
    headers: multipart ? undefined : { "Content-Type": "application/json" },
    body: multipart ? data : JSON.stringify(data),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    if (typeof error?.detail === "string")
      throw new ApiError(response.status, error.detail);
    const messages = {
      400: "请检查输入或文件格式",
      401: "请重新登录",
      403: "当前账户没有执行此操作的权限",
      404: "内容已不存在，请刷新后重试",
      409: "内容已更新，请重新打开后再试",
      413: "内容过大，请缩小文件或正文",
      422: "请检查必填项和输入格式",
      429: "请求过于频繁，请稍后再试",
      503: backendName + " 暂不可用，请稍后重试",
    };
    const fallback = path.startsWith("chat/")
      ? "请稍后重试，或检查模型配置"
      : "请检查 " + backendName + " 后重试";
    throw new ApiError(response.status, messages[response.status] || fallback);
  }
  return response.json();
}
let book;
let bookPromise;
const defaultSettings = () => ({ subjects: [], semantic: false });
export let settings = defaultSettings();
let settingsRecord;
const scopeQuizSchema = "homecc-scope-quiz-v1";
export let scopeQuizzes = [];
export const settingsVersion = () => settingsRecord;
const name = "HomeCC · 知识云 V0";
export async function load() {
  book = (await api("notebooks")).find((b) => b.name === name);
  if (!book) {
    settings = defaultSettings();
    settingsRecord = undefined;
    scopeQuizzes = [];
    return [];
  }
  const currentBook = book;
  let nextSettings = defaultSettings();
  let nextSettingsRecord;
  const notes = await api(
    "notes?notebook_id=" + encodeURIComponent(currentBook.id),
  );
  const items = [];
  const quizzes = [];
  for (const summary of notes) {
    const note =
      summary.content == null
        ? await api("notes/" + encodeURIComponent(summary.id))
        : summary;
    let item;
    try {
      item = JSON.parse(note.content);
    } catch {
      continue;
    }
    if (item?.schema === "homecc-settings-v1") {
      if (!nextSettingsRecord) {
        nextSettings = { ...nextSettings, ...item.settings };
        nextSettingsRecord = { id: note.id, updated: note.updated };
      }
      continue;
    }
    if (item?.schema === scopeQuizSchema) {
      if (Array.isArray(item.quiz?.questions) && Array.isArray(item.quiz.scopes))
        quizzes.push({ ...item.quiz, remoteId: note.id, remoteUpdated: note.updated });
      continue;
    }
    if (!["homecc-v0", "homecc-v1"].includes(item?.schema)) continue;
    if (
      typeof item.title !== "string" ||
      typeof item.question !== "string" ||
      typeof item.answer !== "string"
    )
      throw Error("知识笔记格式有误，请检查记录 " + note.id);
    items.push({
      ...item,
      subjects: item.subjects || ["待分类"],
      events: item.events || [],
      relations: item.relations || [],
      id: note.id,
      remoteUpdated: note.updated,
    });
  }
  settings = nextSettings;
  settingsRecord = nextSettingsRecord;
  scopeQuizzes = quizzes;
  return items;
}
async function notebook() {
  bookPromise ??= (async () => {
    book ??= (await api("notebooks")).find((b) => b.name === name);
    book ??= await api("notebooks", {
      name,
      description: "个人知识云学习记录，兼容 V0。",
    });
    return book;
  })();
  try {
    return (await bookPromise).id;
  } finally {
    bookPromise = undefined;
  }
}
function cardFields({ id, remoteUpdated, ...item }) {
  return {
    title: item.title,
    content: JSON.stringify({ ...item, schema: "homecc-v1" }),
  };
}

export function updateNote(id, fields, expectedUpdated) {
  return api(
    "notes/" + encodeURIComponent(id),
    { ...fields, expectedUpdated },
    "PUT",
  );
}

export async function save(item) {
  const data = cardFields(item);
  if (item.id) return updateNote(item.id, data, item.remoteUpdated);
  return api("notes", { ...data, notebook_id: await notebook() });
}

export async function saveScopeQuiz({ remoteId, remoteUpdated, ...quiz }) {
  const data = {
    title: "学科自测 · " + quiz.title,
    content: JSON.stringify({ schema: scopeQuizSchema, quiz }),
  };
  const saved = remoteId
    ? await updateNote(remoteId, data, remoteUpdated)
    : await api("notes", { ...data, notebook_id: await notebook() });
  const current = { ...quiz, remoteId: saved.id, remoteUpdated: saved.updated };
  scopeQuizzes = [...scopeQuizzes.filter((entry) => entry.id !== quiz.id), current];
  return current;
}

export async function deleteScopeQuiz(quiz) {
  const query = new URLSearchParams({ expected_updated: quiz.remoteUpdated });
  await api("notes/" + encodeURIComponent(quiz.remoteId) + "?" + query, undefined, "DELETE");
  scopeQuizzes = scopeQuizzes.filter((entry) => entry.id !== quiz.id);
}

export async function loadPromptHistory() {
  if (!book) return [];
  return api("chat/prompt-history?notebook_id=" + encodeURIComponent(book.id));
}

export async function ask(question, options = {}) {
  const session = options.sessionId
    ? { id: options.sessionId }
    : await api(
        "chat/sessions",
        {
          notebook_id: await notebook(),
          title: question.slice(0, 45),
        },
        "POST",
        options.signal,
      );
  await options.onSession?.(session.id);
  const result = await api(
    "chat/execute",
    {
      session_id: session.id,
      message: question,
      require_complete: !options.conversationReply,
      context: options.context || { sources: [], notes: [] },
      ...(options.strength ? { strength: options.strength } : {}),
    },
    "POST",
    options.signal,
  );
  const reply = result.messages.findLast((m) => m.type === "ai");
  if (!reply?.content) throw Error("未收到模型回答，请检查默认聊天模型");
  return options.conversationReply ? reply : reply.content;
}

const settingsFields = (next) => ({
  title: "知识云设置",
  content: JSON.stringify({ schema: "homecc-settings-v1", settings: next }),
});

export async function saveSettings(next, expected = settingsRecord ?? null) {
  const data = settingsFields(next);
  const result = expected
    ? await updateNote(expected.id, data, expected.updated)
    : await api("notes", { ...data, notebook_id: await notebook() });
  settingsRecord = { id: result.id, updated: result.updated };
  settings = result.content ? JSON.parse(result.content).settings : next;
  return settingsRecord;
}

export async function makeMigration(cards, nextSettings) {
  const previous = settingsRecord;
  const notebookId = await notebook();
  const updates = cards.map((card) => ({
    ...cardFields(card),
    id: card.id,
    expectedUpdated: card.remoteUpdated,
  }));
  if (nextSettings && previous) {
    updates.push({
      ...settingsFields(nextSettings),
      id: previous.id,
      expectedUpdated: previous.updated,
    });
  }
  return {
    operationId: crypto.randomUUID(),
    notebookId,
    updates,
    ...(nextSettings && !previous
      ? { newSettings: settingsFields(nextSettings).content }
      : {}),
  };
}

export async function submitMigration(request) {
  return api("notes/transaction", request);
}

export function acceptMigratedSettings(request, receipt, next) {
  if (!next) return;
  const settingsId =
    request.newSettings === undefined ? request.updates.at(-1)?.id : undefined;
  const saved =
    receipt.settings || receipt.updates.find((row) => row.id === settingsId);
  if (saved) {
    settingsRecord = saved;
    settings = next;
  }
}
