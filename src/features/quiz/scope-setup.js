import { batchList } from "../../shared/batch-list.js";
import { inBranch, inSubject, rootSubject } from "../../shared/model.js";
import { esc } from "../../shared/dom.js";
import {
  automaticDictationCards,
  quizCandidates,
  rankQuizCards,
  scopeQuestionCounts,
} from "./quiz.js";

const maximumCards = scopeQuestionCounts.at(-1);

export function scopeChoices(scopes, initial) {
  if (!initial) throw Error("请先选择一门学科。");
  const children = scopes.filter(
    (path) => path !== initial && inBranch(path, initial),
  );
  const counts = new Map();
  for (const path of children) {
    const parent = path.split(" / ").slice(0, -1).join(" / ");
    counts.set(parent, (counts.get(parent) || 0) + 1);
  }
  const choice = (path) => {
    const parts = path.split(" / ");
    return `<label class="choice">
      <input type="checkbox" name="scope" value="${esc(path)}" ${path === initial ? "checked" : ""}>
      <span>${esc(parts.at(-1))}</span></label>`;
  };
  return `<div class="quiz-scope-list">${choice(initial)}
      ${
        children.length
          ? `<details class="qw-branches"><summary>按分类选择（${children.length}）</summary>
            <input type="search" aria-label="搜索出题分类" placeholder="搜索本学科内的分类">
            <div class="qw-path"></div>
            ${children.map((path) => `<div class="qw-branch-row">${choice(path)}${counts.has(path) ? `<button type="button" data-branch="${esc(path)}">${counts.get(path)} 个下级 ›</button>` : ""}</div>`).join("")}
            <small hidden>没有匹配的分类</small></details>`
          : ""
      }
    </div>`;
}

export function scopeSetupFields(scopes, initial) {
  return `<div class="quiz-setup-scope"><fieldset class="quiz-fieldset"><legend>出题范围</legend>
    <p class="quiz-scope">默认包含本学科下的所有分类。</p>
    ${scopeChoices(scopes, initial)}
  </fieldset>
  <fieldset class="quiz-fieldset"><legend>选卡方式</legend>
    <div class="quiz-count quiz-selection-modes">
      <label class="choice"><input type="radio" name="selection" value="forgetting" checked>按遗忘度</label>
      <label class="choice"><input type="radio" name="selection" value="manual">手动选卡</label>
    </div>
    <p class="quiz-scope" id="quiz-selection-status" role="status"></p>
    <div id="quiz-manual-picker" hidden>
      <input type="search" id="quiz-card-search" aria-label="搜索候选卡片" placeholder="搜索卡片标题或分类">
      <div class="quiz-scope-list" id="quiz-card-options"></div>
    </div>
  </fieldset></div>`;
}

export function bindScopeChoices(form, root) {
  form.addEventListener("change", (event) => {
    const { name, checked } = event.target;
    if (root && name === "scope" && checked) {
      const path = event.target.value;
      for (const field of form.querySelectorAll('[name="scope"]:checked')) {
        if (
          field !== event.target &&
          (inBranch(path, field.value) || inBranch(field.value, path))
        )
          field.checked = false;
      }
    }
  });

  const panel = form.querySelector(".qw-branches");
  if (!panel) return;
  const search = panel.querySelector("input[type=search]");
  const nav = panel.querySelector(".qw-path");
  const rows = [...panel.querySelectorAll(".qw-branch-row")];
  let path = root;
  const parent = (p) => p.split(" / ").slice(0, -1).join(" / ");
  function paint() {
    const term = search.value.trim().toLowerCase().replaceAll(/\s/g, "");
    nav.innerHTML =
      path === root
        ? ""
        : `<button type="button" data-branch="${esc(parent(path))}">‹ 返回</button><span>${esc(path)}</span>`;
    let hits = 0;
    for (const row of rows) {
      const name = row.querySelector("input").value;
      row.hidden = term
        ? !name.toLowerCase().replaceAll(/\s/g, "").includes(term)
        : parent(name) !== path;
      if (!row.hidden) {
        row.querySelector("span").textContent = term
          ? name
          : name.split(" / ").at(-1);
        hits++;
      }
    }
    panel.querySelector("small").hidden = hits > 0;
  }
  panel.onclick = (event) => {
    if (!event.target.dataset.branch) return;
    path = event.target.dataset.branch;
    search.value = "";
    paint();
  };
  search.oninput = paint;
  form.addEventListener("change", () => {
    const count = panel.querySelectorAll("input:checked").length;
    panel.querySelector("summary").textContent = count
      ? `已选 ${count} 个分类`
      : `按分类选择（${rows.length}）`;
  });
  paint();
}

export function bindScopeSetup(form, items, scope = "") {
  bindScopeChoices(form, scope);
  const candidates = scope
    ? items
        .filter((card) => inSubject(card, scope))
        .map((card) => ({
          ...card,
          subjects: card.subjects.filter((path) => inBranch(path, scope)),
        }))
    : items;
  const selected = new Set();
  const picker = form.querySelector("#quiz-manual-picker");
  const options = form.querySelector("#quiz-card-options");
  const search = form.querySelector("#quiz-card-search");
  const stat = form.querySelector("#quiz-selection-status");
  const start = form.querySelector('[data-act^="quizstart"]');
  const countField = form.elements.count;
  const autoOption = countField.querySelector('[value="automatic"]');
  const countHelp = form.querySelector("#quiz-count-help");
  let chosenCount;
  const read = () => {
    const data = new FormData(form);
    return {
      scopes: data.getAll("scope").filter((path) => inBranch(path, scope)),
      manual: data.get("selection") === "manual",
      cardIds: [...selected],
    };
  };
  function paint(keep = false) {
    const { scopes, manual } = read();
    const cards = quizCandidates(candidates, scopes);
    const allowed = new Set(cards.map((card) => card.id));
    for (const id of selected) {
      if (!allowed.has(id)) selected.delete(id);
    }
    picker.hidden = !manual;
    stat.textContent = manual
      ? `已选 ${selected.size} / ${maximumCards} 张 · ${cards.length} 张候选卡片`
      : `${cards.length} 张候选卡片，优先选预计回忆率较低的卡片。`;
    const isDictation = form.elements.type.value === "dictation";
    const canAuto = isDictation && !manual;
    autoOption.hidden = autoOption.disabled = !canAuto;
    const automatic = canAuto && countField.value === "automatic";
    if (!automatic) {
      const defaultCount = isDictation
        ? manual
          ? Math.max(1, selected.size)
          : Math.min(3, Math.max(1, cards.length))
        : 3;
      countField.value = chosenCount ?? defaultCount;
    }
    const dueCount = canAuto ? automaticDictationCards(cards).length : 0;
    countHelp.textContent = automatic
      ? dueCount
        ? `${dueCount} 张待巩固，词汇卡每张出一题。`
        : "当前范围没有待巩固的卡片。可手动选卡或指定题量。"
      : manual && selected.size > Number(countField.value)
        ? isDictation
          ? `从 ${selected.size} 张卡中选词，每题默写一个词。`
          : `参考已选的 ${selected.size} 张卡，共出 ${countField.value} 道题，可综合考查。`
        : canAuto
          ? "自动安排会选今天到期、已逾期或上次标为忘记的卡片。"
          : "";
    if (start)
      start.disabled =
        !cards.length || (manual && !selected.size) || (automatic && !dueCount);
    if (!manual) return;
    if (keep) {
      for (const input of options.querySelectorAll("[data-card]"))
        input.disabled = !input.checked && selected.size >= maximumCards;
      return;
    }
    const query = search.value.trim().toLocaleLowerCase();
    const matches = cards.filter((card) =>
      [card.title, ...card.subjects]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query),
    );
    options.scrollTop = 0;
    batchList(
      options,
      matches,
      (chunk) =>
        chunk
          .map((card) => {
            const checked = selected.has(card.id);
            return `<label class="choice"><input type="checkbox" data-card="${esc(card.id)}" ${checked ? "checked" : ""} ${!checked && selected.size >= maximumCards ? "disabled" : ""}>
        <span><strong>${esc(card.title)}</strong><small>${esc(card.subjects.join(" · "))}</small></span></label>`;
          })
          .join("") || '<p class="quiz-scope">没有符合条件的卡片。</p>',
    );
  }
  form.addEventListener("change", (event) => {
    const { name, dataset, checked } = event.target;
    if (dataset.card) {
      if (checked) selected.add(dataset.card);
      else selected.delete(dataset.card);
      paint(true);
    } else if (name === "scope" || name === "selection" || name === "type") {
      paint(name === "type");
    } else if (name === "count") {
      if (event.target.value !== "automatic")
        chosenCount = Number(event.target.value);
      paint(true);
    }
  });
  search.addEventListener("input", () => paint());
  paint();
  return read;
}

export function selectScopeQuizCards(
  items,
  selection,
  count,
  automatic = false,
) {
  if (new Set(selection.scopes.map(rootSubject)).size > 1)
    throw Error("一次只能选择一门学科。");
  const candidates = quizCandidates(items, selection.scopes);
  if (!candidates.length) throw Error("所选学科或分类下没有知识卡。");
  if (automatic) {
    const due = automaticDictationCards(candidates);
    if (!due.length) throw Error("当前范围没有待巩固的卡片，可改用指定题量。");
    return rankQuizCards(due);
  }
  if (!selection.manual) return rankQuizCards(candidates).slice(0, count);
  const byId = new Map(candidates.map((card) => [card.id, card]));
  if (
    !selection.cardIds.length ||
    selection.cardIds.length > maximumCards ||
    new Set(selection.cardIds).size !== selection.cardIds.length
  )
    throw Error(`请选择 1 至 ${maximumCards} 张不同的知识卡。`);
  if (selection.cardIds.some((id) => !byId.has(id)))
    throw Error("部分卡片已删除或移出范围，请重新选择。");
  return selection.cardIds.map((id) => byId.get(id));
}
