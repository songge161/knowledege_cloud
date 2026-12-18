import { batchList } from "../../shared/batch-list.js";
import { esc, button, icon } from "../../shared/dom.js";
import { markdown } from "../../shared/markdown.js";
import {
  api,
  settings,
  settingsVersion,
  saveSettings,
  scopeQuizzes,
  saveScopeQuiz,
} from "../../shared/api.js";
import {
  paths,
  subjectTree,
  inSubject,
  rootSubject,
  inBranch,
} from "../../shared/model.js";
import { quizTypes, formatAnswer, verdicts, hasQuizResponse } from "./quiz.js";
import {
  groupQuestions,
  identifyPaper,
  repeatPaper,
  collect,
  answerHistory,
  mergeHistory,
} from "./papers.js";
import { bindDirectories, directoryField } from "./directories.js";
import { practicePicker } from "./practice-picker.js";
import { designer } from "./designer.js";
import { highlightEvidence } from "./reading.js";

const $ = (selector) => document.querySelector(selector);
const kind = (id) => quizTypes.find((t) => t.id === id)?.label || "综合自测";
const date = (at) =>
  at
    ? new Date(at).toLocaleString("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
const paperDay = (at) =>
  at && Number.isFinite(Date.parse(at))
    ? new Date(at).toLocaleDateString("sv-SE")
    : "";
const paperTime = (at) =>
  paperDay(at)
    ? new Date(at).toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
    : "—";
const options = (values, current) =>
  values
    .map((v) => `<option ${v === current ? "selected" : ""}>${esc(v)}</option>`)
    .join("");
const select = (label, name, values, current) =>
  `<select name="${name}" aria-label="${label}"><option value="">${label}</option>${options(values, current)}</select>`;
const matches = (query, values) =>
  !query ||
  values
    .flat()
    .join(" ")
    .toLocaleLowerCase()
    .includes(query.trim().toLocaleLowerCase());
const statuses = ["待巩固", "反复出错", "已掌握"];
const nav = [
  ["start", "开始自测", "brain"],
  ["papers", "我的试卷", "file-text"],
  ["book", "错题本", "book-open"],
  ["design", "题目设计", "notebook-pen"],
];
const errors = (history) =>
  history.filter((a) => ["partial", "incorrect"].includes(a.result.verdict))
    .length;

export function quizWorkspace({
  modal,
  cards,
  subjects,
  setup,
  open,
  paperDraft,
  active,
  notify,
  ...components
}) {
  let scope = "",
    full = false,
    edit,
    lastPaper,
    filters = {},
    selected = new Set(),
    scroll = {},
    loaded = {},
    matchingIds = new Set(),
    version;
  let entries = [],
    papers = [],
    history = new Map();
  function refresh() {
    papers = [
      ...scopeQuizzes.map((set) => identifyPaper(set)),
      ...cards().flatMap((card) =>
        (card.quizSets || [])
          .filter((set) => Array.isArray(set.questions) && set.questions.length)
          .map((set) => ({
            ...identifyPaper(set, card.id),
            itemId: card.id,
            title: card.title,
            scopes: card.subjects,
          })),
      ),
    ].sort((a, b) =>
      String(b.modifiedAt || b.createdAt).localeCompare(
        String(a.modifiedAt || a.createdAt),
      ),
    );
    history = answerHistory(papers);
    entries = (settings.mistakes || []).map((entry) => {
      const attempts = mergeHistory(
        entry.history,
        history.get(entry.question.uid),
      );
      return { ...entry, history: attempts };
    });
  }
  function reset(initial) {
    scope = rootSubject(initial);
    filters = { papers: { scope: "" }, book: { scope: "" } };
    selected.clear();
    scroll = {};
    loaded = {};
    matchingIds.clear();
    lastPaper = null;
  }
  function folderNames() {
    return subjectTree([
      ...subjects().filter((path) => inBranch(path, scope)),
      ...entries.filter((e) => inBranch(e.folder, scope)).map((e) => e.folder),
      scope || "未分类",
    ]);
  }
  function targetFolder(value) {
    const path = paths([value])[0];
    return !path || inBranch(path, scope) ? path : scope + " / " + path;
  }
  function folders(current = "", auto = false) {
    return directoryField(current, auto ? "跟随来源分类" : "选择目录");
  }
  function cardScopes(q) {
    return paths(
      (q.cardIds || [q.cardId]).flatMap(
        (id) => cards().find((c) => c.id === id)?.subjects || [],
      ),
    );
  }
  function show(tab, body, title = "学科自测") {
    refresh();
    version = settingsVersion()?.updated;
    const total = entries.filter((e) => inBranch(e.folder, scope)).length;
    modal(
      title,
      `<div class="qw-top"><div class="qw-tabs">${nav
        .map(([key, label, symbol]) =>
          button(
            "qw-tab:" + key,
            icon(symbol) +
              label +
              (key === "book" && total ? "<small>" + total + "</small>" : ""),
            tab === key ? "qw-on" : "",
          ),
        )
        .join("")}</div></div>
      <div class="qw-body" data-page="${tab}">${body}</div>`,
      full ? "quiz-full" : "quiz",
    );
    if ($(".qw-directory"))
      bindDirectories($(".qw-body"), folderNames(), scope);
    if (scope)
      $("#modal-title").insertAdjacentHTML(
        "beforeend",
        `<span class="qw-subject" title="${esc(scope)}">${esc(scope)}</span>`,
      );
    $("#modal-title").after(
      Object.assign(document.createElement("button"), {
        type: "button",
        textContent: full ? "还原" : "全屏",
        className: "qw-size",
        onclick: () => {
          full = !full;
          $("dialog").dataset.size = full ? "quiz-full" : "quiz";
          $(".qw-size").textContent = full ? "还原" : "全屏";
        },
      }),
    );
  }
  function start(body) {
    refresh();
    const recent = papers.filter((p) => !p.itemId && fitsScope(p)).slice(0, 3);
    show(
      "start",
      body +
        (recent.length
          ? `<section class="qw-recent"><header><h3>最近试卷</h3>${button("qw-tab:papers", "查看全部")}</header>${recent.map((p) => paperRow(p, true)).join("")}</section>`
          : ""),
    );
  }
  function fitsScope(p, folder = "") {
    // Explicit paper subjects take priority over additional tags on a shared card.
    const subjects = p.scopes?.length
      ? p.scopes
      : p.questions.flatMap(cardScopes);
    if (!inSubject({ subjects }, scope)) return false;
    return (
      !folder ||
      inSubject({ subjects }, folder) ||
      p.questions.some((q) =>
        cardScopes(q).some((path) => inBranch(path, folder)),
      )
    );
  }
  function promptPapers() {
    return [
      ...cards()
        .filter((card) => inSubject(card, scope))
        .flatMap((card) => card.quizSets || []),
      ...scopeQuizzes.filter((p) => fitsScope(p)),
    ];
  }
  function paperRow(p, compact = false) {
    const results = p.results || [];
    const correct = results.filter((r) => r.verdict === "correct").length;
    const wrong = results.filter((r) => r.verdict === "incorrect").length;
    const saved = p.questions.filter((q) =>
      entries.some((e) => e.question.uid === q.uid),
    ).length;
    const articles = new Set(p.questions.map((q) => q.groupId).filter(Boolean))
      .size;
    const count = p.questions.length;
    const answered = (paperDraft(p).answers || p.answers || []).filter(
      hasQuizResponse,
    ).length;
    const label = results.length
      ? `正确 ${correct} · 错误 ${wrong} · 已收录 ${saved}`
      : `已答 ${answered} / ${count}`;
    const target = p.itemId ? p.id + ":" + p.itemId : p.id;
    return `<div class="qw-row">${compact ? "" : `<time class="qw-paper-time">${paperTime(p.createdAt)}</time>`}<div class="qw-info"><strong>${esc(p.title)} · ${kind(p.type)}</strong>
      <small>${compact ? date(p.createdAt) + "　" : ""}${articles ? articles + " 篇 · " : ""}${count} 道题　${label}</small></div>
      ${!compact ? `<span class="qw-score">${results.length ? Math.round((100 * correct) / count) + "%" : "未完成"}</span>` : ""}
      <div class="qw-actions">${button((p.itemId ? "quizopen:" : "quizscopeopen:") + target, results.length ? "查看结果" : "继续作答", "outline")}
      ${!compact && !p.itemId ? button("qw-rename:" + p.id, "改名") : ""}
      ${button((p.itemId ? "quizdelete:" : "quizscopedelete:") + target, "删除", "danger-link")}</div></div>`;
  }
  function list(tab) {
    refresh();
    const book = tab === "book";
    const state = filters[tab];
    const startIndex = scroll[tab] || 0;
    // Keep the complete collection for writes. Only the view is scoped.
    const visible = book
      ? entries.filter((e) => inBranch(e.folder, scope))
      : papers.filter((p) => fitsScope(p));
    show(
      tab,
      `<div class="qw-library ${book ? "qw-with-tree" : ""}">
      ${
        book
          ? `<div class="qw-tree"><h3>错题目录</h3>${[
              "",
              ...subjectTree(visible.map((e) => e.folder)).filter(
                (path) => path !== scope,
              ),
            ]
              .map((path) => {
                const n = visible.filter((e) =>
                  inBranch(e.folder, path),
                ).length;
                return `<button type="button" data-act="qw-folder:${esc(path)}" class="${state.scope === path ? "qw-on" : ""}" style="--depth:${Math.min(5, path.split(" / ").length - 1)}">${icon("folder")}<span>${esc(path.split(" / ").at(-1) || (scope ? "本学科全部" : "全部错题"))}</span><small>${n}</small></button>`;
              })
              .join("")}</div>`
          : ""
      }
      <section><div class="qw-filters">
        <input type="search" name="query" placeholder="${book ? "搜索题干、原文、解析或笔记" : "搜索试卷名称、知识点或出题要求"}" value="${esc(state.query)}">
        ${directoryField(state.scope, "全部分类", true)}
        ${select(
          "全部题型",
          "type",
          quizTypes.slice(1).map((t) => t.label),
          state.type,
        )}
        ${select("全部状态", "status", book ? statuses : ["未完成", "已完成"], state.status)}
        ${book ? select("全部来源", "source", ["自测试卷", "手动录入"], state.source) : ""}
        <input type="date" aria-label="${book ? "收录日期" : "出题日期"}" name="day" value="${esc(state.day)}">
        ${button("qw-tab:" + (book ? "design" : "start"), icon("plus") + (book ? "手动录入" : "新建自测"), "primary")}</div>
        <div id="qw-results"></div></section></div>`,
    );
    const results = $("#qw-results");
    function paint() {
      const batches = { initial: loaded[tab], after: (n) => (loaded[tab] = n) };
      const onDate = (at) => !state.day || paperDay(at) === state.day;
      const empty = `<div class="qw-empty">${visible.length ? "当前筛选下没有匹配项。" : book ? "可从试卷结果中勾选收录，或直接手动录题。" : "生成的试卷会保存在这里。"}</div>`;
      if (!book) {
        const filtered = visible.filter(
          (p) =>
            fitsScope(p, state.scope) &&
            onDate(p.createdAt) &&
            (!state.type ||
              p.questions.some((q) => kind(q.type) === state.type)) &&
            (!state.status ||
              state.status === (p.results?.length ? "已完成" : "未完成")) &&
            matches(state.query, [
              p.title,
              p.instructions,
              p.scopes,
              Object.values(p.sources || {}),
              p.questions.map((q) => q.question),
            ]),
        );
        filtered.sort(
          (a, b) =>
            (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0),
        );
        const totals = new Map();
        for (const p of filtered) {
          const day = paperDay(p.createdAt);
          totals.set(day, (totals.get(day) || 0) + 1);
        }
        results.innerHTML = `<p class="qw-count">共 ${filtered.length} 份试卷</p><div class="qw-days"></div>`;
        batchList(
          results.lastElementChild,
          filtered,
          (chunk, offset) =>
            chunk
              .map((p, i) => {
                const day = paperDay(p.createdAt);
                const prev = filtered[offset + i - 1];
                if (prev && day === paperDay(prev.createdAt))
                  return paperRow(p);
                const label = day
                  ? new Date(p.createdAt).toLocaleDateString("zh-CN", {
                      year: "numeric",
                      month: "long",
                      day: "numeric",
                      weekday: "short",
                    })
                  : "日期未知";
                return (
                  `<h3 class="qw-day">${esc(label)}<small>${totals.get(day)} 份</small></h3>` +
                  paperRow(p)
                );
              })
              .join("") || empty,
          batches,
        );
        return;
      }
      const indices = visible
        .map((_, i) => i)
        .filter((i) => {
          const e = visible[i],
            q = e.question;
          return (
            inBranch(e.folder, state.scope) &&
            onDate(e.createdAt) &&
            (!state.type || kind(q.type) === state.type) &&
            (!state.status || state.status === e.status) &&
            (!state.source ||
              state.source ===
                (e.source === "manual" ? "手动录入" : "自测试卷")) &&
            matches(state.query, [
              e.folder,
              e.note,
              e.reason,
              e.tags,
              e.scopes,
              q.question,
              q.passage,
              q.explanation,
              q.options,
              q.optionExplanations,
              q.answer,
              e.history.map((a) => a.title),
            ])
          );
        })
        .sort((a, b) =>
          String(visible[b].createdAt).localeCompare(
            String(visible[a].createdAt),
          ),
        );
      matchingIds = new Set(indices.map((i) => visible[i].question.uid));
      results.innerHTML = `<div class="qw-footer"><label class="choice"><input type="checkbox" id="qw-all">全选当前 ${indices.length} 道</label>
        ${button("qw-practice", "开始练习", "outline")}
        ${button("qw-custom", "自主选题", "outline qw-custom")}</div><div class="qw-groups"></div>`;
      const groups = groupQuestions(indices.map((i) => visible[i].question));
      batchList(
        results.lastElementChild,
        groups,
        (chunk) =>
          chunk
            .map((group) => {
              group.sort(
                (a, b) =>
                  visible[indices[a]].question.number -
                  visible[indices[b]].question.number,
              );
              const first = visible[indices[group[0]]].question;
              const paper =
                first.groupId &&
                papers.find(
                  (p) =>
                    !p.practice &&
                    p.questions.some((q) => q.groupId === first.groupId),
                );
              return `<section class="qw-group">${first.passage ? `<div class="qw-group-label">阅读选择 · 收录 ${group.length} 道${first.groupSize ? " / 原文 " + first.groupSize + " 道" : ""}${paper ? button("qw-whole:" + encodeURIComponent(first.uid), "重练整篇", "outline") : ""}<details><summary>查看原文</summary><article class="markdown">${markdown(first.passage)}</article></details></div>` : ""}
          ${group
            .map((n) => {
              const i = indices[n],
                e = visible[i],
                q = e.question;
              return `<div class="qw-row"><input type="checkbox" class="qw-pick" aria-label="选择第 ${q.number} 题" value="${esc(q.uid)}" ${selected.has(q.uid) ? "checked" : ""}>
              <div class="qw-info"><strong>${q.passage ? "第 " + q.number + " 题 · " : ""}${esc(q.question)}</strong>
              <small>${esc(e.folder)} · ${kind(q.type)} · ${esc(e.status)} · 错误 ${errors(e.history)} 次${e.history.length ? " · 最近 " + date(e.history[0].at) : ""} ${esc(e.tags)}</small></div>
              <div class="qw-actions">${button("qw-entry:" + encodeURIComponent(q.uid), "查看", "outline")}${button("qw-drill:" + encodeURIComponent(q.uid), "再练习")}</div></div>`;
            })
            .join("")}</section>`;
            })
            .join("") || empty,
        batches,
      );
      $('[data-act="qw-custom"]').disabled = !visible.length;
      const all = $("#qw-all");
      const practiceButton = $('[data-act="qw-practice"]');
      function reflectSelection() {
        const count = [...matchingIds].filter((id) => selected.has(id)).length;
        all.checked = count > 0 && count === matchingIds.size;
        all.indeterminate = count > 0 && !all.checked;
        all.disabled = !matchingIds.size;
        practiceButton.disabled = !count;
        practiceButton.textContent = "开始练习 · " + count;
      }
      reflectSelection();
      results.onchange = ({ target }) => {
        if (target === all) {
          for (const id of matchingIds) toggle(id, all.checked);
          for (const input of results.querySelectorAll(".qw-pick"))
            input.checked = all.checked;
        } else if (target.matches(".qw-pick"))
          toggle(target.value, target.checked);
        else return;
        reflectSelection();
      };
    }
    function toggle(id, checked) {
      if (checked) selected.add(id);
      else selected.delete(id);
    }
    $(".qw-filters").oninput = (e) => {
      loaded[tab] = 0;
      state[e.target.name] = e.target.value;
      if (book && e.target.name === "scope") {
        scroll.book = 0;
        list("book");
        return;
      }
      paint();
    };
    paint();
    $(".qw-body").scrollTop = startIndex;
    $(".qw-body").onscroll = (e) => {
      scroll[tab] = e.target.scrollTop;
    };
  }
  function selectionBar() {
    return `<div class="qw-result-tools">
      ${select("全部题目", "verdict", ["正确", "未答对", "部分正确", "未作答", "已查看参考答案"])}
      <label class="choice"><input type="checkbox" id="qw-select">全选当前结果</label>
      ${button("qw-collect", "加入错题本", "primary")}
      ${button("qw-repeat:wrong", "只练错题", "outline")}${button("qw-repeat:all", "重练整卷", "outline")}
      <div id="qw-collect-form" hidden></div></div>`;
  }
  function resultChoice(q, i) {
    const saved = settings.mistakes?.find((e) => e.question.uid === q.uid);
    if (saved && !inBranch(saved.folder, scope))
      return '<div class="qw-actions"><small>已在其他目录收录</small></div>';
    return `<div class="qw-actions">
      ${saved ? button("qw-entry:" + encodeURIComponent(q.uid), "已收录", "qw-on") : `<label class="choice"><input class="qw-result-pick" type="checkbox" value="${i}">选择</label>${button("qw-collect:" + i, "加入错题本", "outline")}`}
      ${q.evidence ? button("qw-evidence:" + i, "定位原文依据") : ""}</div>`;
  }
  const picks = () =>
    [...document.querySelectorAll(".qw-result-pick:checked")].map((n) =>
      Number(n.value),
    );
  function bindResults() {
    lastPaper = active();
    const all = $("#qw-select"),
      filter = $(".qw-result-tools select");
    const rows = [...document.querySelectorAll(".quiz-result")];
    $('[data-act="qw-repeat:wrong"]').disabled = !lastPaper.results.some((r) =>
      ["incorrect", "partial"].includes(r.verdict),
    );
    function update() {
      const eligible = rows.filter(
        (row) => !row.hidden && row.querySelector(".qw-result-pick"),
      ).length;
      const n = picks().length;
      all.checked = !!eligible && eligible === n;
      all.indeterminate = n > 0 && n < eligible;
      all.disabled = !eligible;
      const add = $('[data-act="qw-collect"]');
      add.disabled = !n;
      add.textContent = `加入错题本 · ${n}`;
      $("#qw-collect-form").hidden = true;
    }
    filter.onchange = () => {
      for (const row of rows) {
        const i = Number(row.dataset.index);
        row.hidden =
          !!filter.value &&
          filter.value !== verdicts[active().results[i].verdict];
        const field = row.querySelector(".qw-result-pick");
        if (field && row.hidden) field.checked = false;
      }
      for (const section of document.querySelectorAll(".qw-reading"))
        section.hidden = !section.querySelector(".quiz-result:not([hidden])");
      update();
    };
    all.onchange = () => {
      for (const node of document.querySelectorAll(
        ".quiz-result:not([hidden]) .qw-result-pick",
      ))
        node.checked = all.checked;
      update();
    };
    for (const node of document.querySelectorAll(".qw-result-pick"))
      node.onchange = update;
    update();
  }
  function entry(id) {
    refresh();
    const e = entries.find((row) => row.question.uid === id);
    if (!e || !inBranch(e.folder, scope)) throw Error("该题已移出当前错题本。");
    const q = e.question,
      key = encodeURIComponent(id);
    show(
      "book",
      `<div class="qw-footer">${button("qw-tab:book", "← 错题本", "outline")}${lastPaper ? button("qw-return", "返回批阅") : ""}
      ${button("qw-drill:" + key, "再练习", "primary")}</div>
      <div class="qd-layout"><section class="qw-detail">
        <small>${kind(q.type)} · ${e.source === "manual" ? "手动录入" : "自测试卷"} · ${date(e.createdAt)}</small>
        ${q.passage ? `<article class="markdown qw-material">${markdown(q.passage)}</article>` : ""}
        <h3>${components.prompt(q)}</h3>
        ${q.options ? `<ol type="A">${q.options.map((o, i) => `<li>${esc(o)}</li>`).join("")}</ol>` : ""}
        <h3>参考答案与解析</h3>${components.reference(q)}
        ${q.evidence ? `<blockquote>${esc(q.evidence)}</blockquote>` : ""}
        <div class="qw-source">${cards()
          .filter(
            (card) =>
              inSubject(card, scope) &&
              (q.cardIds || [q.cardId]).includes(card.id),
          )
          .map((card) => button("detail:" + card.id, esc(card.title)))
          .join("")}</div>
        <h3>历次作答 · ${e.history.length}</h3>
        ${e.history
          .map((a) => {
            const p = papers.find((p) => p.id === a.id && fitsScope(p));
            const answer = hasQuizResponse(a.result.response)
              ? formatAnswer(q, a.result.response)
              : "未作答";
            return `<div class="qw-attempt"><small>${date(a.at)} · ${esc(a.title)}${a.seen ? " · 已看答案" : ""}</small>
          <p>${esc(answer)}　${verdicts[a.result.verdict]}</p>${markdown(a.result.feedback || "")}${markdown(a.result.analysis || "")}
          ${p ? button(p.itemId ? "quizopen:" + p.id + ":" + p.itemId : "quizscopeopen:" + p.id, "查看试卷") : ""}</div>`;
          })
          .join("")}
      </section><form class="qw-form" id="qw-entry">
        ${folders(e.folder)}
        <div class="qw-grid"><label>掌握情况<select name="status">${options(statuses, e.status)}</select></label>
        <label>标签<input name="tags" value="${esc(e.tags)}"></label></div>
        <label>错因<input name="reason" value="${esc(e.reason)}"></label>
        <label>个人笔记 · Markdown<textarea name="note" rows="7">${esc(e.note)}</textarea></label>
        <article class="markdown" id="qw-note">${markdown(e.note)}</article>
        <div class="qw-actions">${button("qw-update:" + key, "保存修改", "primary")}${button("qw-revise:" + key, "修订并另存", "outline")}${button("qw-remove:" + key, "移出错题本", "danger-link")}</div>
      </form></div>`,
    );
    $("#qw-entry").onsubmit = (event) => event.preventDefault();
    const form = $("#qw-entry");
    const draftKey = "qw-note:" + key;
    const local = JSON.parse(sessionStorage.getItem(draftKey) || "null");
    if (local?.base === e.updatedAt) {
      for (const [field, value] of Object.entries(local.values))
        form.elements[field].value = value;
      form.querySelector(".qw-directory-toggle span").textContent =
        form.elements.folder.value || "选择目录";
      $("#qw-note").innerHTML = markdown(form.elements.note.value);
      notify("已恢复未保存的编辑");
    }
    form.oninput = () => {
      $("#qw-note").innerHTML = markdown(form.elements.note.value);
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({
          base: e.updatedAt,
          values: Object.fromEntries(new FormData(form)),
        }),
      );
    };
  }
  async function persist(next) {
    if (settingsVersion()?.updated !== version)
      throw Error("错题或设置已在其他窗口更新，请保留本次编辑并重新打开。");
    await saveSettings({ ...settings, mistakes: next });
    version = settingsVersion()?.updated;
    refresh();
  }
  async function add(questions, folder, source, tags = "", reason = "") {
    refresh();
    const target = targetFolder(folder);
    const next = collect(entries, questions, {
      folder: target,
      source,
      tags,
      reason,
      history,
      foldersFor: (q) => {
        const locations = cardScopes(q).filter((path) => inBranch(path, scope));
        return locations.length ? locations : [scope || "未分类"];
      },
    });
    await persist(next);
    filters.book = { scope: "" };
    scroll.book = 0;
    selected.clear();
  }
  async function practice(questions, title, scopes) {
    const sources = Object.fromEntries(
      cards()
        .filter((c) =>
          questions.some((q) => (q.cardIds || [q.cardId]).includes(c.id)),
        )
        .map((c) => [c.id, c.title]),
    );
    const paper = repeatPaper(questions, scopes, title, sources);
    const saved = await saveScopeQuiz(paper);
    open(saved);
  }
  function reopen(paper) {
    const owner = cards().find((c) => c.id === paper.itemId);
    const set = owner
      ? owner.quizSets?.find((s) => s.id === paper.id)
      : scopeQuizzes.find((s) => s.id === paper.id);
    if (!set) throw Error("原试卷已被删除。");
    open(set, owner);
  }
  function design(entry) {
    edit = designer({
      ...components,
      scope: entry?.folder || filters.book?.scope || scope,
      original: entry?.question,
      show,
      folders,
      save: async (questions, folder) => {
        await add(questions, folder, "manual");
        list("book");
        notify("已保存到错题本");
      },
    });
  }
  async function action(type, id, paperTitle) {
    if (type === "qw-revise") {
      const row = entries.find(
        (entry) => entry.question.uid === decodeURIComponent(id),
      );
      if (!row) throw Error("题目已移除，请重新选择。");
      return design(row);
    }
    if (type === "qw-tab") {
      if (id === "start") return setup(scope);
      if (id === "design") return design();
      lastPaper = null;
      return list(id);
    }
    if (type === "qw-notebook-tree") {
      const folders = $("#qw-notebook-folders");
      folders.hidden = !folders.hidden;
      return;
    }
    if (type === "qw-notebook") {
      reset(id);
      if (id !== scope) filters.book.scope = id;
      return list("book");
    }
    if (["qw-created", "qw-suggest", "qw-analyze", "qw-adopt"].includes(type))
      return edit(type.slice(3));
    if (type === "qw-folder") {
      filters.book.scope = id;
      loaded.book = 0;
      scroll.book = 0;
      return list("book");
    }
    if (type === "qw-entry") return entry(decodeURIComponent(id));
    if (type === "qw-return") return reopen(lastPaper);
    if (type === "qw-jump")
      return $("#qw-reading-" + id).scrollIntoView({ block: "start" });
    if (type === "qw-evidence")
      return highlightEvidence(
        $('[data-act="qw-evidence:' + id + '"]'),
        active().questions[Number(id)],
      );
    if (type === "qw-rename") {
      const paper = scopeQuizzes.find((p) => p.id === id);
      const previous = papers.find((p) => p.id === id);
      if (!paper || previous?.remoteUpdated !== paper.remoteUpdated)
        throw Error("试卷已更新，请重新打开列表。");
      if (paperTitle) await saveScopeQuiz({ ...paper, title: paperTitle });
      return list("papers");
    }
    if (type === "qw-collect") {
      const indexes = id !== "" ? [Number(id)] : picks();
      if (!indexes.length) throw Error("请先选择题目。");
      const panel = $("#qw-collect-form");
      panel.hidden = false;
      panel.innerHTML = `<form class="qw-form"><strong>收录 ${indexes.length} 道题</strong><div class="qw-grid">
        ${folders("", true)}<label>标签<input name="tags"></label></div>
        <label>错因（可选）<input name="reason"></label>
        <div class="qw-actions">${button("qw-confirm:" + indexes.join(","), "确认收录", "primary")}${button("qw-cancel", "取消")}</div></form>`;
      bindDirectories(panel, folderNames(), scope);
      panel.querySelector("form").onsubmit = (e) => e.preventDefault();
      panel.scrollIntoView({ block: "nearest" });
      return;
    }
    if (type === "qw-cancel") {
      $("#qw-collect-form").hidden = true;
      return;
    }
    if (type === "qw-confirm") {
      const data = Object.fromEntries(new FormData($("#qw-collect-form form")));
      const questions = id.split(",").map((i) => active().questions[Number(i)]);
      const pos = $(".qw-body").scrollTop;
      await add(questions, data.folder, "paper", data.tags, data.reason);
      reopen(active());
      $(".qw-body").scrollTop = pos;
      notify("已加入错题本");
      return;
    }
    if (type === "qw-whole") {
      refresh();
      const first = entries.find(
        (e) => e.question.uid === decodeURIComponent(id),
      )?.question;
      const original = papers.find(
        (p) => !p.practice && p.questions.some((q) => q.uid === first?.uid),
      );
      if (!original) throw Error("原试卷已移除，请重练已收录的小题。");
      return practice(
        original.questions.filter((q) => q.groupId === first.groupId),
        original.title + " · 阅读重练",
        original.scopes,
      );
    }
    if (type === "qw-repeat") {
      const paper = active();
      const questions = paper.questions.filter(
        (_, i) =>
          id === "all" ||
          ["partial", "incorrect"].includes(paper.results[i].verdict),
      );
      return practice(
        questions,
        paper.title + " · " + (id === "all" ? "重练" : "错题"),
        paper.scopes || [scope],
      );
    }
    if (type === "qw-custom") {
      refresh();
      const available = entries.filter((e) => inBranch(e.folder, scope));
      if (!available.length) throw Error("当前学科暂无错题。");
      const snapshot = settingsVersion();
      return practicePicker({
        entries: available,
        scope,
        folder: filters.book.scope,
        visibleIds: new Set(matchingIds),
        start: async (rows, mode) => {
          const latest = await api("notes/" + encodeURIComponent(snapshot.id));
          if (latest.updated !== snapshot.updated)
            throw Error("错题本已更新，请关闭选题窗口并重新打开错题本。");
          await practice(
            rows.map((e) => e.question),
            "错题再练 · " + mode,
            rows.map((e) => e.folder),
          );
        },
      });
    }
    if (type === "qw-practice" || type === "qw-drill") {
      const ids =
        type === "qw-drill"
          ? [decodeURIComponent(id)]
          : [...matchingIds].filter((key) => selected.has(key));
      refresh();
      const rows = entries.filter((e) => ids.includes(e.question.uid));
      if (rows.length !== ids.length)
        throw Error("错题列表已更新，请重新选择。");
      return practice(
        rows.map((e) => e.question),
        "错题再练",
        rows.map((e) => e.folder),
      );
    }
    if (type === "qw-remove" || type === "qw-update") {
      const key = decodeURIComponent(id);
      const data = Object.fromEntries(new FormData($("#qw-entry")));
      const folder = targetFolder(data.folder) || scope || "未分类";
      if (type === "qw-remove") {
        await persist(entries.filter((e) => e.question.uid !== key));
        selected.delete(key);
        sessionStorage.removeItem("qw-note:" + id);
        return list("book");
      }
      await persist(
        entries.map((e) =>
          e.question.uid === key
            ? {
                ...e,
                ...data,
                folder,
                linked: e.linked && folder === e.folder,
                updatedAt: new Date().toISOString(),
              }
            : e,
        ),
      );
      sessionStorage.removeItem("qw-note:" + id);
      entry(key);
      notify("笔记与分类已保存");
      return;
    }
  }
  // Preserve later attempts before their source paper is removed.
  async function retainHistory(paperId) {
    const old = settings.mistakes || [];
    if (!old.length) return;
    refresh();
    const affected = entries.some(
      (e, i) =>
        e.history.some((a) => a.id === paperId) &&
        JSON.stringify(e.history) !== JSON.stringify(old[i].history),
    );
    if (affected) await saveSettings({ ...settings, mistakes: entries });
  }
  return {
    get scope() {
      return scope;
    },
    promptPapers,
    show,
    start,
    reset,
    action,
    list,
    resultChoice,
    selectionBar,
    bindResults,
    retainHistory,
  };
}
