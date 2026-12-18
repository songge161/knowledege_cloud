import { esc } from "../../shared/dom.js";
import { ask } from "../../shared/api.js";
import { rootSubject, subjectTree } from "../../shared/model.js";
import { scopeChoices, bindScopeChoices } from "./scope-setup.js";
import { aiCandidateLimit, practicePool, pickPractice } from "./practice.js";

const modes = { random: "随机选题", errors: "按错误率", ai: "AI 智能选题" };

export function practicePicker({ entries, scope, folder, visibleIds, start }) {
  const dialog = document.createElement("dialog");
  dialog.className = "practice-picker";
  dialog.setAttribute("aria-labelledby", "practice-title");
  const names = subjectTree(entries.map((e) => e.folder));
  const roots = names.filter((name) => rootSubject(name) === name);
  let root =
    scope ||
    rootSubject(folder) ||
    roots.find((r) =>
      entries.some(
        (e) => visibleIds.has(e.question.uid) && rootSubject(e.folder) === r,
      ),
    ) ||
    roots[0];
  dialog.innerHTML = `<header><h2 id="practice-title">自主选题</h2><button type="button" aria-label="关闭自主选题" data-dismiss>×</button></header>
    <form novalidate>
    <div class="pp-scroll"><fieldset>
      <div class="pp-line"><strong>涉及范围</strong><span class="pp-total" role="status"></span></div>
      ${scope ? "" : `<label class="pp-subject">学科<select name="subject">${roots.map((r) => `<option ${r === root ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></label>`}
      <div class="pp-modes">
        <label><input type="radio" name="range" value="list" checked>当前列表</label>
        <label><input type="radio" name="range" value="folders">按目录选择</label>
      </div>
      <small class="pp-location"></small>
      <div class="pp-folders" hidden></div>
      <strong>选题方式</strong>
      <div class="pp-modes">${Object.entries(modes)
        .map(
          ([key, label]) =>
            `<label><input type="radio" name="mode" value="${key}" ${key === "random" ? "checked" : ""}>${label}</label>`,
        )
        .join("")}</div>
      <label class="pp-prompt" hidden>选题要求<textarea name="prompt" maxlength="600" rows="3" placeholder="例如，优先练习最短路径和图遍历，兼顾不同题型。"></textarea></label>
      <small class="pp-help"></small>
    </fieldset></div>
    <footer>
      <p role="alert"></p>
      <div class="pp-bottom">
        <div class="pp-line pp-amount">
          <label for="practice-count">题量</label>
          <div>
            <span class="pp-stepper">
              <button type="button" aria-label="减少一道题" data-step="-1">−</button>
              <input id="practice-count" name="amount" type="number" inputmode="numeric" min="1" step="1">
              <button type="button" aria-label="增加一道题" data-step="1">+</button>
            </span>
            <button type="button" class="outline" data-all>全部</button>
          </div>
        </div>
        <div class="pp-actions">
          <button type="button" class="outline" data-dismiss>取消</button>
          <button type="submit" class="primary">开始练习</button>
        </div>
      </div>
    </footer>
    </form>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const form = find("form"),
    fields = form.elements,
    folders = find(".pp-folders");
  const count = fields.amount,
    submit = find("[type=submit]"),
    error = find("[role=alert]");
  const steps = [...dialog.querySelectorAll("[data-step]")];
  let pool,
    running,
    saving = false;
  function renderFolders() {
    folders.innerHTML = scopeChoices(names, root);
    bindScopeChoices(folders.firstElementChild, root);
  }
  function sync(resetCount = false, scopeChanged = false) {
    const byList = fields.range.value === "list",
      ai = fields.mode.value === "ai";
    const selected = [...folders.querySelectorAll("input:checked")].map(
      (el) => el.value,
    );
    pool = practicePool(entries, root, selected, byList ? visibleIds : null);
    folders.hidden = byList;
    find(".pp-location").textContent = byList
      ? (folder || root) + " · 沿用当前搜索和筛选条件"
      : "包含下级目录，同一道题只计一次。";
    find(".pp-total").textContent = `可选 ${pool.length} 道`;
    count.max = pool.length;
    if (resetCount || (scopeChanged && count.valueAsNumber > pool.length))
      count.value = pool.length ? Math.min(pool.length, 10) : "";
    if (scopeChanged && count.value === "" && pool.length)
      count.value = Math.min(pool.length, 10);
    count.disabled = find("[data-all]").disabled = !pool.length;
    steps[0].disabled = !pool.length || count.valueAsNumber <= 1;
    steps[1].disabled = !pool.length || count.valueAsNumber >= pool.length;
    find(".pp-prompt").hidden = !ai;
    const limit = aiCandidateLimit(count.valueAsNumber || 1);
    find(".pp-help").textContent = {
      random: "从所选范围随机抽取，题目不重复。",
      errors:
        "错误率从高到低排列，部分正确计错。未答或看过答案的记录不计入，无记录的题排在最后。",
      ai:
        (pool.length > limit ? `先在本地筛出 ${limit} 道候选。` : "") +
        "仅发送题目摘要、目录、标签和练习统计，不发送图片、答案或个人笔记。",
    }[fields.mode.value];
    const valid =
      Number.isInteger(count.valueAsNumber) &&
      count.valueAsNumber > 0 &&
      count.valueAsNumber <= pool.length;
    error.textContent = !pool.length
      ? "当前范围暂无可选题目，请调整范围。"
      : !valid
        ? `请输入 1 至 ${pool.length} 之间的整数。`
        : "";
    submit.disabled = !valid || (ai && !fields.prompt.value.trim());
    submit.textContent = ai ? "智能选题并练习" : "开始练习";
  }
  form.onchange = (event) => {
    if (event.target.name === "subject") {
      root = fields.subject.value;
      renderFolders();
    }
    if (event.target.name)
      sync(false, ["subject", "range", "scope"].includes(event.target.name));
    if (event.target.name === "mode") {
      const body = find(".pp-scroll");
      body.scrollTop = body.scrollHeight;
    }
  };
  count.oninput = fields.prompt.oninput = () => sync();
  for (const step of steps) {
    step.onclick = () => {
      const value = Math.round(count.valueAsNumber || 0) + Number(step.dataset.step);
      count.value = Math.max(1, Math.min(pool.length, value));
      sync();
    };
  }
  find("[data-all]").onclick = () => {
    count.value = pool.length;
    sync();
  };
  function close() {
    if (saving) return;
    running?.abort();
    dialog.close();
  }
  for (const el of dialog.querySelectorAll("[data-dismiss]"))
    el.onclick = close;
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  dialog.onclose = () => dialog.remove();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (running || submit.disabled) return;
    const mode = fields.mode.value;
    running = new AbortController();
    const { signal } = running;
    steps.forEach((step) => (step.disabled = true));
    find("fieldset").disabled =
      count.disabled =
      find("[data-all]").disabled =
      submit.disabled =
        true;
    submit.textContent = mode === "ai" ? "正在选题…" : "正在组卷…";
    error.textContent = "";
    try {
      const rows = await pickPractice(
        pool,
        count.valueAsNumber,
        mode,
        fields.prompt.value,
        ask,
        signal,
      );
      if (signal.aborted || !dialog.open) return;
      saving = true;
      submit.textContent = "正在组卷…";
      await navigator.locks.request(
        "homecc-knowledge-write",
        { ifAvailable: true },
        async (lock) => {
          if (!lock) throw Error("另一个窗口正在保存，请稍后重试。");
          await start(rows, modes[mode]);
        },
      );
      dialog.close();
    } catch (err) {
      if (!signal.aborted) {
        find("fieldset").disabled = false;
        sync();
        error.textContent = err.message;
      }
    } finally {
      running = null;
      saving = false;
    }
  };
  renderFolders();
  if (
    !entries.some(
      (e) => visibleIds.has(e.question.uid) && rootSubject(e.folder) === root,
    )
  )
    fields.range.value = "folders";
  sync(true);
  dialog.showModal();
}
