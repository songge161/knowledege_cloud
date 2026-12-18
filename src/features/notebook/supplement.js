import { esc } from "../../shared/dom.js";
import { notebookMarkup } from "../../shared/markdown.js";
import { batchList } from "../../shared/batch-list.js";
import { rootSubject } from "../../shared/model.js";
import { getMaterial } from "../library/library.js";
import { showNoteReference } from "./references.js";
import { answerBlock, insertionPoints, insertBlock } from "./answer-block.js";

export function openSupplement({
  modal,
  turn,
  notes,
  references,
  scope,
  save,
  done,
}) {
  const subject = rootSubject(scope);
  const sameSubject = (note) => rootSubject(note.scope) === subject;
  const linked = new Set(references.map((ref) => ref.id));
  const rank = (n) =>
    (linked.has(n.id) ? 4 : 0) +
    (n.scope === scope ? 2 : sameSubject(n) ? 1 : 0);
  const choices = [...notes].sort((a, b) => rank(b) - rank(a));
  const allRefs = [...references, ...notes];
  modal(
    "补充到笔记",
    `<section class="supplement">
    <div class="supp-search">
      <div class="supp-bar"><strong>选择笔记</strong>
      ${subject && notes.some(sameSubject) ? `<label class="choice"><input type="checkbox" name="same" checked>仅看${esc(subject)}</label>` : ""}</div>
      <input type="search" aria-label="搜索目标笔记" placeholder="搜索笔记标题或分类">
      <div class="supp-list"></div>
    </div>
    <div class="supp-compose" hidden>
      <div class="supp-scroll">
      <div class="supp-bar supp-target"><div><strong></strong><small></small></div>
        <button type="button" class="outline" data-switch>更换笔记</button></div>
      <div class="supp-fields">
        <label>插入位置<select name="point"></select></label>
        <div class="pp-modes">
          <label><input type="radio" name="layout" value="tile" checked>问答磁贴</label>
          <label><input type="radio" name="layout" value="text">仅正文</label>
        </div>
      </div>
      <div class="supp-tabs pp-modes">
        <label><input type="radio" name="pane" value="edit" checked>编辑内容</label>
        <label><input type="radio" name="pane" value="preview">插入预览</label>
      </div>
      <div class="supp-columns">
        <label>补充内容<textarea name="answer" rows="8"></textarea></label>
        <div><strong>插入预览</strong><div class="supp-preview"></div></div>
      </div>
      <small class="supp-hint" role="status"></small>
      </div>
      <footer><button type="button" class="outline" data-reload hidden>重新读取笔记</button>
        <button type="button" class="primary" data-save>确认插入</button></footer>
    </div>
  </section>`,
    "wide",
  );
  const host = document.querySelector(".supplement");
  const find = (selector) => host.querySelector(selector);
  const dialog = host.closest("dialog");
  const search = find(".supp-search");
  const compose = find(".supp-compose");
  const query = find("input[type=search]");
  const point = find("[name=point]");
  const answer = find("textarea");
  const preview = find(".supp-preview");
  const hint = find(".supp-hint");
  const submit = find("[data-save]");
  const reload = find("[data-reload]");
  const alert = dialog.querySelector(":scope > [role=alert]");
  let target,
    points,
    pending = false,
    stale = false;
  answer.value = turn.answer;
  function paintList() {
    const term = query.value.trim().toLocaleLowerCase();
    const matches = choices.filter(
      (n) =>
        (!find("[name=same]")?.checked || sameSubject(n)) &&
        [n.title, n.scope].join(" ").toLocaleLowerCase().includes(term),
    );
    batchList(
      find(".supp-list"),
      matches,
      (rows) =>
        rows
          .map(
            (n) =>
              `<button type="button" data-target="${esc(n.id)}"><span><strong>${esc(n.title || "未命名笔记")}</strong><small>${esc(n.scope)}</small></span>${linked.has(n.id) ? "<em>对话引用</em>" : ""}</button>`,
          )
          .join("") ||
        '<p class="subtle-empty">没有匹配的笔记，请调整范围或先保存为新笔记。</p>',
    );
  }
  function renderPreview() {
    const raw = target.content || "";
    const offset = points[point.value]?.offset;
    const tile = find("[value=tile]").checked;
    const block = answer.value.trim()
      ? answerBlock(turn.question, answer.value, tile)
      : "";
    const before = raw.slice(0, offset).trimEnd();
    const after = raw.slice(offset).trimStart();
    const duplicate =
      block &&
      ("\n\n" + raw.trim().replaceAll("\r\n", "\n") + "\n\n").includes(
        "\n\n" + block + "\n\n",
      );
    preview.innerHTML = `<small>${before ? esc(before.split(/\r?\n/).at(-1).slice(-54)) : "笔记开头"}</small>
      <article class="markdown">${notebookMarkup(block, allRefs).html || "等待输入"}</article>
      <small>${after ? esc(after.split(/\r?\n/)[0].slice(0, 54)) : "笔记末尾"}</small>`;
    submit.disabled = pending || stale || !block || Boolean(duplicate);
    hint.textContent = stale
      ? "笔记已更新。重新读取后，请再次选择插入位置。"
      : duplicate
        ? "这段内容已在笔记中，无需重复插入。"
        : tile
          ? "磁贴会保留问题和回答，插入后仍可在 Markdown 中编辑。"
          : "只插入上方正文，保留 Markdown 格式。";
    return { block, offset };
  }
  async function choose(note) {
    if (pending) return;
    pending = true;
    alert.textContent = "";
    try {
      const latest = await getMaterial(note.id);
      if (!host.isConnected) return;
      if (!latest.updated || latest.id !== note.id)
        throw Error("暂时无法读取笔记版本，请重新打开。");
      target = { ...note, ...latest };
      points = insertionPoints(target.content || "");
      point.replaceChildren(
        ...points.map((p, i) => new Option(p.label, String(i))),
      );
      find(".supp-target strong").textContent = target.title || "未命名笔记";
      find(".supp-target small").textContent = note.scope;
      search.hidden = true;
      compose.hidden = false;
      reload.hidden = true;
      stale = false;
      find(".supp-scroll").scrollTop = 0;
      point.focus({ preventScroll: true });
    } catch (error) {
      alert.textContent = error.message;
    } finally {
      pending = false;
      if (target && !compose.hidden) renderPreview();
    }
  }
  query.oninput = paintList;
  const same = find("[name=same]");
  if (same) same.onchange = paintList;
  find(".supp-list").onclick = (event) => {
    const id = event.target.closest("[data-target]")?.dataset.target;
    if (id) void choose(choices.find((n) => n.id === id));
  };
  find("[data-switch]").onclick = () => {
    if (pending) return;
    alert.textContent = "";
    compose.hidden = true;
    search.hidden = false;
    query.focus();
  };
  preview.onclick = (e) => {
    const id = e.target.closest("[data-note-ref]")?.dataset.noteRef;
    const ref = id && allRefs.find((r) => r.id === id);
    if (ref) void showNoteReference(ref);
  };
  compose.oninput = renderPreview;
  reload.onclick = () => choose(target);
  submit.onclick = async () => {
    if (pending || stale) return;
    const { block, offset } = renderPreview();
    if (submit.disabled) return;
    alert.textContent = "";
    pending = true;
    const controls = [
      ...dialog.querySelectorAll("button, textarea, select, input"),
    ].filter((el) => !el.disabled);
    controls.forEach((el) => (el.disabled = true));
    const prevent = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    dialog.addEventListener("cancel", prevent, true);
    dialog.addEventListener("click", prevent, true);
    try {
      const content = insertBlock(target.content || "", offset, block);
      const failure = await navigator.locks.request(
        "homecc-knowledge-write",
        { ifAvailable: true },
        async (lock) => {
          if (!lock) return Error("其他窗口正在保存，请稍后再试。");
          try {
            await save(target, content);
          } catch (error) {
            return error;
          }
        },
      );
      if (failure) throw failure;
      if (host.isConnected) {
        dialog.close();
        done(target);
      }
    } catch (error) {
      stale = error.status === 409;
      reload.hidden = !stale;
      alert.textContent = stale
        ? "其他窗口已修改笔记，本次没有覆盖原文。补充内容已保留。"
        : error.message;
    } finally {
      dialog.removeEventListener("cancel", prevent, true);
      dialog.removeEventListener("click", prevent, true);
      controls.forEach((el) => (el.disabled = false));
      pending = false;
      if (dialog.open && host.isConnected) renderPreview();
    }
  };
  paintList();
  query.focus();
}
