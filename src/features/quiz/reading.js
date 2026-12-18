import { button, esc } from "../../shared/dom.js";
import { markdown } from "../../shared/markdown.js";
import { listMaterials, getMaterial } from "../library/library.js";
import { groupQuestions } from "./papers.js";

export function readingFields() {
  return `<fieldset class="quiz-fieldset reading-settings" hidden>
    <legend>阅读题组</legend>
    <div class="qw-grid">
    <label>篇数<input name="articles" type="number" min="1" max="10" value="1"></label>
    <label>每篇小题<input name="perArticle" type="number" min="2" max="10" value="3"></label>
    <label>文章长度<select name="lengthHint"><option>自动</option><option>短篇</option><option>中篇</option><option>长篇</option></select></label>
    <label>难度<select name="level"><option>跟随知识卡</option><option>基础</option><option>标准</option><option>进阶</option></select></label></div>
    <label>材料来源<select name="articleSource"><option value="ai">AI 原创</option><option value="library">已有资料</option><option value="text">手动提供</option></select></label>
    <div id="qw-articles"></div><p class="quiz-scope" id="qw-total"></p>
  </fieldset>`;
}

export function bindReading(form, scope = "") {
  const fields = form.elements;
  const area = form.querySelector("#qw-articles");
  const panel = form.querySelector(".reading-settings");
  const counter =
    form.querySelector(".scope-quiz-count") ||
    form.elements.count[0].closest("fieldset");
  const start = form.querySelector('[data-act^="quizstart"]');
  let materials;
  function refresh() {
    const active = fields.type.value === "reading";
    panel.hidden = !active;
    counter.hidden = active;
    if (!active) {
      if (!fields.selection && start) start.disabled = false;
      return;
    }
    const count = Math.min(
      10,
      Math.max(1, Math.trunc(Number(fields.articles.value))),
    );
    const per = Number(fields.perArticle.value);
    const source = fields.articleSource.value;
    fields.lengthHint.disabled = source !== "ai";
    form.querySelector("#qw-total").textContent =
      `${count} 篇 × ${per} 道小题 · 共 ${count * per} 道`;
    if (source !== "ai" && start && fields.selection?.value !== "manual")
      start.disabled = false;
    area.hidden = source === "ai";
    if (area.hidden) return;
    while (area.children.length < count) {
      const index = area.children.length + 1;
      area.insertAdjacentHTML(
        "beforeend",
        `<div><label>第 ${index} 篇原文<textarea name="passage" rows="5" placeholder="粘贴全文，或选取资料后调整阅读范围"></textarea></label><select aria-label="第 ${index} 篇资料"><option value="">选择已有资料</option></select><small></small></div>`,
      );
    }
    Array.from(area.children).forEach((row, i) => {
      row.hidden = i >= count;
      row.querySelector("select").hidden = source !== "library";
    });
    if (source === "library") void loadSources();
  }
  async function loadSources() {
    materials ??= listMaterials(scope);
    try {
      const entries = await materials;
      for (const select of area.querySelectorAll("select")) {
        if (select.dataset.ready) continue;
        select.dataset.ready = "true";
        if (!entries.length)
          select.options[0].textContent = "暂无资料，可直接粘贴全文";
        for (const entry of entries)
          select.add(new Option(entry.scope + " · " + entry.title, entry.id));
        select.onchange = async () => {
          const id = select.value;
          if (!id) return;
          const status = select.nextElementSibling;
          status.textContent = "正在读取…";
          try {
            const entry = await getMaterial(id);
            if (select.value !== id) return;
            const content = entry.full_text || entry.content;
            if (!content) throw Error("资料没有可用正文。");
            select.parentElement.querySelector("textarea").value = content;
            status.textContent = "";
          } catch (error) {
            status.textContent = error.message;
          }
        };
      }
    } catch (error) {
      materials = null;
      area.querySelector("small").textContent = error.message;
    }
  }
  form.addEventListener("change", refresh);
  fields.articles.oninput = fields.perArticle.oninput = refresh;
  refresh();
}

export function readingPlan(data) {
  const n = Number(data.get("articles")),
    count = Number(data.get("perArticle"));
  if (
    !Number.isInteger(n) ||
    n < 1 ||
    n > 10 ||
    !Number.isInteger(count) ||
    count < 2 ||
    count > 10
  )
    throw Error("请选择 1–10 篇文章，每篇 2–10 道题。");
  const supplied = data.get("articleSource") !== "ai";
  const articles = supplied
    ? data
        .getAll("passage")
        .slice(0, n)
        .map((s) => s.trim())
    : Array(n).fill("");
  if (supplied && (articles.length !== n || articles.some((s) => !s)))
    throw Error("请提供每一篇的完整阅读材料。");
  if (supplied && new Set(articles).size !== n)
    throw Error("每篇阅读请使用不同的材料。");
  return {
    count,
    articles,
    length: data.get("lengthHint"),
    level: data.get("level"),
    supplied,
  };
}

export function renderGroups(questions, render) {
  const groups = groupQuestions(questions);
  let article = 0;
  const total = groups.filter(([i]) => questions[i].passage).length;
  return groups
    .map((indices) => {
      const first = questions[indices[0]];
      const body = indices.map((i) => render(questions[i], i)).join("");
      if (!first.passage) return body;
      article++;
      return `<section class="qw-reading" id="qw-reading-${article}">
      <details class="qw-article" open><summary>阅读原文 · 第 ${article} / ${total} 篇</summary>
      <article class="markdown">${markdown(first.passage)}</article></details>
      <div class="qw-children">${body}
      <div class="qw-actions">${article > 1 ? button("qw-jump:" + (article - 1), "上一篇", "outline") : ""}
      ${article < total ? button("qw-jump:" + (article + 1), "下一篇", "outline") : ""}</div></div></section>`;
    })
    .join("");
}

export function highlightEvidence(node, q) {
  const details = node.closest(".qw-reading")?.querySelector("details");
  if (!details) return;
  details.open = true;
  const i = q.passage.indexOf(q.evidence);
  const article = details.querySelector("article");
  article.classList.add("qw-evidence");
  article.innerHTML =
    esc(q.passage.slice(0, i)) +
    "<mark>" +
    esc(q.evidence) +
    "</mark>" +
    esc(q.passage.slice(i + q.evidence.length));
  article.querySelector("mark").scrollIntoView({ block: "center" });
}
