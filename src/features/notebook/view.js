import { esc, icon, button } from "../../shared/dom.js";

import { subjectTree, rootSubject, inBranch } from "../../shared/model.js";

export function notebookMistakes(mistakes, current) {
  const scope = rootSubject(current);
  const entries = mistakes.filter(entry => inBranch(entry.folder, scope));
  const folders = subjectTree(entries.map(entry => entry.folder));
  const rows = folders.map(path => {
    const total = entries.filter(entry => inBranch(entry.folder, path)).length;
    const depth = Math.min(4, path.split(" / ").length - 1);
    return `<button type="button" data-act="qw-notebook:${esc(path)}" style="--depth:${depth}">
      ${icon("folder")}<span>${esc(path.split(" / ").at(-1))}</span><small>${total}</small>
    </button>`;
  }).join("");
  return `<div class="qw-notebook-bar">${button("qw-notebook:" + scope, icon("book-open") + "错题本", "qw-notebook")}
    ${rows ? button("qw-notebook-tree", "目录 · " + entries.length, "outline") : ""}</div>
    <div class="qw-tree" id="qw-notebook-folders" hidden>${rows}</div>`;
}

export function notebookView({ scope = "", mistakes = [], draft, notes, query, managing }) {
  return `<div class="notebook-layout">
    <section class="notebook-list" id="notes-directory">
      <header><h2>笔记与文件夹</h2>
        <div class="notebook-list-actions">
          ${button("notebook-manage", managing ? "完成" : "管理", "outline")}
          ${managing ? "" : button("notebook-new", icon("plus") + "新建笔记", "primary")}
        </div>
      </header>
      <div id="notebook-mistakes">${notebookMistakes(mistakes, scope)}</div>
      <label class="search">${icon("search")}<input id="notebook-query" placeholder="搜索笔记标题" value="${esc(query)}"></label>
      ${managing ? '<label class="notebook-select-all"><input id="notebook-select-all" type="checkbox">全选可见笔记</label>' : ""}
      <div id="notebook-results"></div>
    </section>
    <section class="notebook-sheet">
      ${managing ? '<section id="notebook-management"></section>' : draft ? notebookEditor(draft, notes) : `<div class="chat-empty"><span>${icon("notebook-pen")}</span><h2>选择一篇笔记</h2><p>也可以新建一篇，记下要点、例子或待解决的问题。</p></div>`}
    </section>
  </div>`;
}

function notebookEditor(note, notes) {
  const editing = note.id && notes.some((entry) => entry.id === note.id);
  return `<div class="notebook-document">
    <form id="notebook-form">
      <header class="notebook-toolbar">
        <input class="notebook-title" name="title" aria-label="笔记标题" placeholder="笔记标题" value="${esc(note.title)}">
        ${button("notebook-save", "保存笔记", "primary")}
      </header>
      <div class="notebook-scope">${icon("folder")} <span>${esc(note.scope === "待分类" ? "未分类" : note.scope)}</span>
        ${button("notebook-location", editing ? "移动笔记" : "更改归类")}</div>
      <div id="notebook-markdown-editor" class="note-markdown-editor"></div>
    </form>
    <footer class="notebook-status"><small id="notebook-state">${note.dirty ? "有未保存的草稿" : editing ? "已保存" : "新笔记"}</small>
      ${editing ? button("notebook-card", "转成知识卡") + button("material-ask:" + note.id, "基于这篇笔记提问") : ""}
    </footer>
  </div>`;
}

function notebookRow(note, currentId, selection, showScope = false) {
  const title = esc(note.title || "未命名笔记");
  const row = button(
    "notebook-open:" + note.id,
    icon("file-text") +
      "<span><strong>" +
      title +
      "</strong>" +
      (showScope
        ? "<small>" +
          esc(note.scope === "待分类" ? "未分类" : note.scope) +
          "</small>"
        : "") +
      "</span>",
    "row notebook-row" + (currentId === note.id ? " active" : ""),
  );
  if (!selection) return row;
  const checked = selection.has(note.id);
  return `<div class="notebook-select-row"><input type="checkbox" name="notebook-selection" value="${esc(note.id)}" aria-label="选择 ${title}" ${checked ? "checked" : ""}>${row}</div>`;
}

export function notebookTree({
  folders,
  notes,
  query,
  currentId,
  expandedFolders,
  selection,
  renderFiles,
}) {
  function rows(files) {
    const render = (chunk) => chunk.map((note) =>
      notebookRow(note, currentId, selection, Boolean(query))).join("");
    return renderFiles && files.length ? renderFiles(files, render) : render(files);
  }
  if (query) {
    const matches = notes.filter((note) => (note.title || "").toLowerCase().includes(query));
    return rows(matches) || '<p class="subtle-empty">没有匹配的笔记。</p>';
  }
  const byFolder = new Map();
  for (const note of notes) {
    if (!byFolder.has(note.scope)) byFolder.set(note.scope, []);
    byFolder.get(note.scope).push(note);
  }
  const parents = new Map();
  for (const path of [...folders, "待分类"]) {
    const parent = path.split(" / ").slice(0, -1).join(" / ");
    if (!parents.has(parent)) parents.set(parent, []);
    parents.get(parent).push(path);
  }
  return (parents.get("") || []).map(notebookFolder).join("");

  function notebookFolder(scope) {
    const label = scope === "待分类" ? "未分类" : scope.split(" / ").at(-1);
    const files = byFolder.get(scope) || [];
    const children = parents.get(scope) || [];
    return `<details class="notebook-folder" data-folder="${esc(scope)}" ${expandedFolders.has(scope) ? "open" : ""}>
    <summary>${icon("chevron-right")}${icon("folder")}<span>${esc(label)}</span>
      ${
        selection && scope !== "待分类"
          ? `<button type="button" data-act="notebook-folder-menu:${esc(scope)}" aria-label="管理文件夹 ${esc(label)}">${icon("ellipsis")}</button>`
          : `<button type="button" data-act="notebook-new-in:${esc(scope)}" aria-label="在 ${esc(label)} 新建笔记">${icon("plus")}</button>`
      }
    </summary><div class="notebook-branch">${children.map(notebookFolder).join("")}${rows(files)}
    ${children.length || files.length ? "" : '<p class="subtle-empty">空文件夹</p>'}</div></details>`;
  }
}
