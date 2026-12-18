import { button, esc, icon } from "../../shared/dom.js";
import { markdown } from "../../shared/markdown.js";
import { parseResult } from "../../shared/model.js";
import { loadPromptHistory } from "../../shared/api.js";
import {
  bindPromptShortcuts,
  promptShortcutsView,
} from "../../shared/prompt-shortcuts.js";
import { extractInstructionLimit } from "../study/preferences.js";

const faces = {
  question: { name: "q", label: "卡片正面" },
  answer: { name: "a", label: "卡片背面" },
};
const sourceLimit = 24000;

export function cardPolishView(instructions) {
  return `<details class="card-polish">
    <summary>${icon("sparkles")} AI 生成与润色</summary>
    <div class="card-polish-body">
      <label class="card-polish-instructions">提示词 <small>选填</small>
        <textarea name="polishInstructions" rows="2" maxlength="${extractInstructionLimit}" placeholder="例如：简明解释概念，保留一个例句。">${esc(instructions)}</textarea>
      </label>
      ${promptShortcutsView()}
      <div class="card-polish-toolbar">
        <div class="card-polish-target">
          <label for="card-polish-target">范围</label>
          <span class="card-polish-select">
            <select id="card-polish-target" name="polishTarget">
              <option value="both">正面和背面</option>
              <option value="question">仅正面</option>
              <option value="answer">仅背面</option>
            </select>
            <span aria-hidden="true">${icon("chevron-right")}</span>
          </span>
        </div>
        ${button("card-polish", "生成预览", "outline")}
      </div>
      <small class="card-polish-status" role="status"></small>
      <section class="card-polish-preview" hidden></section>
    </div>
  </details>`;
}

function polishData(form) {
  const data = new FormData(form);
  const text = (name) => String(data.get(name) || "").trim();
  return {
    target: text("polishTarget"),
    instructions: text("polishInstructions").slice(0, extractInstructionLimit),
    source: {
      title: text("title"),
      subjects: data.getAll("subjects"),
      question: text("q"),
      answer: text("a"),
    },
  };
}

function polishPrompt({ instructions, source }, fields, draftFields) {
  const format =
    "只返回 JSON 对象，只包含 target 中的字段，值为非空字符串。question 是正面问题，answer 是背面内容。名称和分类仅供理解主题。source 为资料。";
  if (draftFields.length) {
    return (
      "根据知识点生成一张知识卡草稿。用名称、分类和已有原文推断语境，按 instructions 补全 draftFields；target 中已有内容的字段按原考点润色。正面提出一个明确的复习问题，背面给出准确、简明的解释。术语存在多种含义时按当前语境说明采用的含义；无法判断时避免编造细节。" +
      format +
      "\n" +
      JSON.stringify({ target: fields, draftFields, instructions, source })
    );
  }
  return (
    "润色一张知识卡。按 instructions 改写 target 中的字段。保留原考点、事实、术语和必要的 Markdown 格式。可以重组表述或精简，禁止编造事实或拆分卡片。" +
    format +
    "\n" +
    JSON.stringify({ target: fields, instructions, source })
  );
}

function parsePolish(raw, fields) {
  const result = parseResult(raw.trim());
  const entries = fields.map((field) => {
    const value = result?.[field];
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > sourceLimit
    )
      throw Error("AI 没有返回完整的卡片内容，请重试。");
    return [field, value.trim()];
  });
  return Object.fromEntries(entries);
}

export function bindCardPolish(form, ask) {
  const refreshShortcuts = bindPromptShortcuts(
    form,
    "polishInstructions",
    () => "polish",
    loadPromptHistory,
  );
  const panel = form.querySelector(".card-polish");
  const preview = panel.querySelector(".card-polish-preview");
  const status = panel.querySelector(".card-polish-status");
  const generate = panel.querySelector('[data-act="card-polish"]');
  const targetField = form.elements.polishTarget;
  const textFields = [
    form.elements.q,
    form.elements.a,
    form.elements.polishInstructions,
  ];
  const clearPreview = () => {
    preview.hidden = true;
    preview.replaceChildren();
    status.textContent = "";
  };
  const sourceInputs = new Set([
    "title",
    "q",
    "a",
    "subjects",
    "polishTarget",
    "polishInstructions",
  ]);
  form.addEventListener("input", (event) => {
    if (sourceInputs.has(event.target.name) && !preview.hidden) clearPreview();
  });

  return async function generatePolish() {
    clearPreview();
    const data = polishData(form);
    const snapshot = JSON.stringify(data);
    const stillCurrent = () => JSON.stringify(polishData(form)) === snapshot;
    if (!data.source.title && !data.source.question && !data.source.answer) {
      status.textContent = "先填写知识点名称，或输入一面的内容。";
      return;
    }
    const fields = data.target === "both" ? Object.keys(faces) : [data.target];
    const draftFields = fields.filter((field) => !data.source[field]);
    const isDraft = draftFields.length > 0;
    if (data.source.question.length + data.source.answer.length > sourceLimit) {
      status.textContent = "卡片内容较长，请精简后再生成润色建议。";
      return;
    }

    status.textContent = isDraft ? "正在生成卡片草稿…" : "正在生成润色建议…";
    targetField.disabled = true;
    textFields.forEach((field) => (field.readOnly = true));
    let result;
    try {
      result = parsePolish(
        await ask(polishPrompt(data, fields, draftFields)),
        fields,
      );
    } catch (error) {
      status.textContent = error.message;
      return;
    } finally {
      targetField.disabled = false;
      textFields.forEach((field) => (field.readOnly = false));
    }

    status.textContent = "";
    if (!stillCurrent()) {
      status.textContent = "表单已有修改，请重新生成预览。";
      return;
    }
    void refreshShortcuts();
    const changes = fields.filter(
      (field) => result[field] !== data.source[field],
    );
    if (!changes.length) {
      status.textContent = "这次建议与原文一致。可调整提示词后再试。";
      return;
    }
    preview.innerHTML = `<h3 tabindex="-1">${isDraft ? "草稿预览" : "润色预览"}</h3>
      <div class="card-polish-previews">${changes
        .map(
          (field) =>
            `<section aria-label="${faces[field].label}建议"><h4>${faces[field].label}</h4>
        <article class="markdown">${markdown(result[field])}</article></section>`,
        )
        .join("")}</div>
      <div class="module-actions">
        <button type="button" class="primary" data-polish-apply>${isDraft ? "填入草稿" : "应用润色"}</button>
        <button type="button" data-polish-cancel>取消预览</button>
      </div>`;
    preview.hidden = false;
    preview.querySelector("h3").focus();

    preview.querySelector("[data-polish-apply]").onclick = () => {
      if (form.querySelector('[data-act^="save:"]:disabled')) return;
      if (!stillCurrent()) {
        clearPreview();
        status.textContent = "表单已有修改，请重新生成预览。";
        generate.focus();
        return;
      }
      for (const field of changes)
        form.elements[faces[field].name].value = result[field];
      const first = form.elements[faces[changes[0]].name];
      first.dispatchEvent(new Event("input", { bubbles: true }));
      status.textContent = "已填回卡片，可继续编辑或确认保存。";
      first.focus();
    };
    preview.querySelector("[data-polish-cancel]").onclick = () => {
      clearPreview();
      generate.focus();
    };
  };
}
