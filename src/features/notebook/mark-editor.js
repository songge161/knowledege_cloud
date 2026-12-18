import { esc } from "../../shared/dom.js";
import { batchList } from "../../shared/batch-list.js";
import { listNotebookNotes } from "../library/library.js";
import { showNoteReference } from "./references.js";

let getCards = () => [];
export function configureMarkCards(provider) {
  getCards = provider;
}
const refLabel = (ref) => (ref.kind === "card" ? "卡片" : "笔记");
const refButton = (ref) =>
  `<button type="button" data-open="${esc(ref.id)}"><small>${refLabel(ref)}</small>${esc(ref.title)}</button>`;

const colors = { mint: "薄荷绿", gold: "浅黄", sky: "天蓝", violet: "淡紫" };
export function palette(selected) {
  return Object.entries(colors)
    .map(
      ([color, label]) =>
        `<button type="button" class="swatch" data-color="${color}" title="${label}高亮" aria-label="${label}高亮" aria-pressed="${selected === color}"><span></span></button>`,
    )
    .join("");
}

function panel(title) {
  const box = document.createElement("dialog");
  box.className = "mark-panel";
  box.setAttribute("aria-label", title);
  box.innerHTML = `<header><h2>${esc(title)}</h2><button type="button" aria-label="关闭标注">×</button></header>`;
  box.querySelector("button").onclick = () => box.close();
  box.onclose = () => box.remove();
  document.body.append(box);
  return box;
}

export function browseMarks(items, fields, save) {
  const box = panel("全部标注");
  const list = document.createElement("div");
  list.className = "mark-index";
  for (const item of items) {
    const root = fields[item.field];
    const tag = root.querySelector(
      `[data-reading-mark="${CSS.escape(item.id)}"]`,
    );
    const row = document.createElement("button");
    row.type = "button";
    row.dataset.color = item.color;
    row.innerHTML = `<strong>${esc(item.quote)}</strong>
      <small>${tag ? "" : "原文已变动 · 未定位　"}${esc(item.comment || "高亮")}${item.references.length ? " · " + item.references.length + " 条引用" : ""}</small>`;
    row.onclick = () => {
      box.close();
      tag?.scrollIntoView({ block: "center" });
      editMark(item, save);
    };
    list.append(row);
  }
  if (!items.length)
    list.innerHTML =
      "<p>在正文中选中文字，添加高亮或批注。批注里可以引用笔记或卡片。</p>";
  box.append(list);
  box.showModal();
}

// Keep links explicit and open outside the current reading session.
function webLinks(text) {
  const urls = new Set(
    (text.match(/https?:\/\/[^\s<>"'，。；）】]+/gi) || []).map((s) =>
      s.replace(/[.,;!?]+$/, ""),
    ),
  );
  const links = [];
  for (const url of urls) {
    try {
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol)) continue;
      links.push(
        `<a href="${esc(parsed.href)}" target="_blank" rel="noopener noreferrer">${esc(parsed.hostname)} ↗</a>`,
      );
    } catch {}
  }
  return links.join("");
}

export function renderMarkPreview(box, item, dismiss) {
  box.dataset.color = item.color;
  box.innerHTML = `<strong>${item.comment || item.references.length ? "批注" : "高亮"}</strong>
    ${item.comment ? `<p>${esc(item.comment)}</p>` : ""}
    <div>${webLinks(item.comment)}${item.references.map(refButton).join("")}</div>
    ${!item.comment && !item.references.length ? "<small>点击高亮添加批注</small>" : ""}`;
  box.onclick = (e) => {
    const id = e.target.closest("[data-open]")?.dataset.open;
    const ref = item.references.find((r) => r.id === id);
    if (ref) {
      dismiss();
      void showNoteReference(ref);
    }
  };
}

export function editMark(item, save) {
  const existing = Boolean(item.id);
  const box = panel(existing ? "查看与编辑标注" : "添加批注");
  const find = (s) => box.querySelector(s);
  const refs = new Map(item.references.map((r) => [r.id, r]));
  let color = item.color;
  box.insertAdjacentHTML(
    "beforeend",
    `
    <blockquote data-color="${color}">${esc(item.quote)}</blockquote>
    <div class="mark-palette">${palette(color)}</div>
    <textarea rows="3" aria-label="批注内容" placeholder="写下理解、疑问，或粘贴网页链接…" maxlength="1500"></textarea>
    <div class="mark-web"></div>
    <div class="mark-refs"></div>
    <div class="mark-sources">
      <button type="button" class="mark-add-ref" data-kind="note" aria-expanded="false">＋ 引用笔记</button>
      <button type="button" class="mark-add-card" data-kind="card" aria-expanded="false">＋ 引用卡片</button>
    </div>
    <section hidden><input type="search"><div class="mark-options"></div></section>
    <small role="alert"></small>
    <footer>${existing ? '<button type="button" class="mark-delete">删除标注</button>' : ""}<button type="button" class="primary">保存标注</button></footer>`,
  );
  const input = find("textarea");
  input.value = item.comment;
  input.oninput = () => (find(".mark-web").innerHTML = webLinks(input.value));
  input.oninput();
  const error = find("[role=alert]");
  const picker = find("section");
  const search = find("input");
  const sources = [...box.querySelectorAll(".mark-sources button")];
  let notes, active;
  let candidates = [];
  function paintRefs() {
    find(".mark-refs").innerHTML = [...refs.values()]
      .map(
        (r) =>
          `<span>${refButton(r)}<button type="button" aria-label="移除引用 ${esc(r.title)}" data-remove="${esc(r.id)}">×</button></span>`,
      )
      .join("");
  }
  function filter() {
    const term = search.value.trim().toLocaleLowerCase();
    const matches = candidates.filter(
      (n) =>
        !refs.has(n.id) &&
        [n.title, n.scope, n.question]
          .join(" ")
          .toLocaleLowerCase()
          .includes(term),
    );
    batchList(
      find(".mark-options"),
      matches,
      (rows) =>
        rows
          .map(
            (n) =>
              `<button type="button" data-ref="${esc(n.id)}">${esc(n.title || "未命名" + refLabel(n))}<small>${esc([n.scope, n.question && n.question !== n.title ? n.question.slice(0, 90) : ""].filter(Boolean).join(" · "))}</small></button>`,
          )
          .join("") || "<small>没有匹配的结果</small>",
    );
  }
  function closePicker() {
    picker.hidden = true;
    active = null;
    for (const b of sources) b.setAttribute("aria-expanded", "false");
  }
  paintRefs();
  search.oninput = filter;
  for (const button of sources)
    button.onclick = async () => {
      const kind = button.dataset.kind;
      const closing = active === kind;
      closePicker();
      error.textContent = "";
      if (closing) return;
      if (refs.size >= 12) {
        error.textContent = "每条批注最多添加 12 条引用。";
        return;
      }
      active = kind;
      button.setAttribute("aria-expanded", "true");
      try {
        if (kind === "note") {
          notes ??= await listNotebookNotes();
          if (active !== kind || !box.open) return;
          candidates = [
            ...new Map(notes.map((note) => [note.id, note])).values(),
          ];
        } else {
          candidates = getCards().map(({ id, title, subjects, question }) => ({
            id,
            title,
            question,
            scope: subjects.join(" · "),
            kind: "card",
          }));
        }
        search.placeholder =
          kind === "note" ? "搜索笔记标题或分类" : "搜索卡片名称、问题或学科";
        search.setAttribute("aria-label", search.placeholder);
        picker.hidden = false;
        search.value = "";
        filter();
        search.focus();
      } catch (e) {
        if (active !== kind) return;
        closePicker();
        error.textContent = e.message;
      }
    };
  find(".mark-options").onclick = (e) => {
    const id = e.target.closest("[data-ref]")?.dataset.ref;
    if (!id) return;
    const ref = candidates.find((n) => n.id === id);
    if (!ref) return;
    refs.set(id, {
      id,
      kind: ref.kind,
      title: ref.title || "未命名" + refLabel(ref),
      scope: ref.scope,
    });
    paintRefs();
    closePicker();
  };
  find(".mark-refs").onclick = (e) => {
    const { open, remove } = e.target.closest("button")?.dataset || {};
    if (open) void showNoteReference(refs.get(open));
    if (remove) {
      refs.delete(remove);
      paintRefs();
      if (!picker.hidden) filter();
    }
  };
  find(".mark-palette").onclick = (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    color = button.dataset.color;
    find("blockquote").dataset.color = color;
    for (const b of box.querySelectorAll(".swatch"))
      b.setAttribute("aria-pressed", String(b === button));
  };
  async function submit(remove) {
    const buttons = [...box.querySelectorAll("button,textarea,input")].filter(
      (b) => !b.disabled,
    );
    buttons.forEach((b) => (b.disabled = true));
    box.oncancel = (e) => e.preventDefault();
    try {
      await save(
        {
          ...item,
          color,
          comment: input.value.trim(),
          references: [...refs.values()],
        },
        remove,
      );
      box.close();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      buttons.forEach((b) => (b.disabled = false));
      box.oncancel = null;
    }
  }
  find(".primary").onclick = () => submit(false);
  const del = find(".mark-delete");
  if (del)
    del.onclick = () => {
      if (del.dataset.confirm) return submit(true);
      del.dataset.confirm = "yes";
      del.textContent = "确认删除";
    };
  box.showModal();
  if (!existing) input.focus();
}
