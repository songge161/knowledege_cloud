import { esc, icon, button } from "../../shared/dom.js";

export function notebookSelectionView(notes) {
  const count = notes.length;
  const actions = count
    ? button("notebook-selected-move", "移动到…", "outline") +
      (count === 1 ? button("notebook-rename", "重命名", "outline") : "") +
      button("notebook-delete", "删除笔记", "danger-link") +
      button("notebook-selection-clear", "取消选择")
    : "";
  return `<div class="notebook-management">
    <header class="notebook-management-header">
      <h2>管理笔记</h2>
      <div class="notebook-management-count" role="status">已选 ${count} 篇</div>
    </header>
    ${
      count
        ? `<div class="notebook-management-actions">${actions}</div>
      <ul>${notes
        .map(
          (note) => `<li>${icon("file-text")}
        <span><strong>${esc(note.title || "未命名笔记")}</strong><small>${esc(note.scope === "待分类" ? "未分类" : note.scope)}</small></span>
        <button type="button" class="note-unselect" data-act="notebook-unselect:${esc(note.id)}" aria-label="取消选择 ${esc(note.title || "未命名笔记")}">${icon("x")}</button>
      </li>`,
        )
        .join("")}</ul>`
        : '<p class="subtle-empty">展开文件夹或搜索标题，再勾选要管理的笔记。</p>'
    }
  </div>`;
}

export function withoutDeletedNotes(settings, deleted) {
  return {
    ...settings,
    noteLocations: Object.fromEntries(
      Object.entries(settings.noteLocations || {}).filter(
        ([id]) => !deleted.has(id),
      ),
    ),
    answerNotes: Object.fromEntries(
      Object.entries(settings.answerNotes || {}).filter(
        ([, id]) => !deleted.has(id),
      ),
    ),
  };
}
