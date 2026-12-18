import { esc, icon } from "../../shared/dom.js";

import { matchingPreferences } from "../knowledge/similarity.js";

const orderChoices = [
  ["forgetting", "遗忘优先"],
  ["due", "最早到期优先"],
];
export const extractInstructionLimit = 600;

function count(value, minimum, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= minimum ? number : fallback;
}

export function studyPreferences(values) {
  values ??= {};
  return {
    ...matchingPreferences(values),
    previewSize: count(values.previewSize, 1, 6),
    reviewOrder: orderChoices.some(([key]) => key === values.reviewOrder)
      ? values.reviewOrder
      : "forgetting",
    roundSize: count(values.roundSize, 0, 0),
    extractInstructions: String(values.extractInstructions || "")
      .trim()
      .slice(0, extractInstructionLimit),
  };
}

function sectionHeading(name, glyph) {
  return `<header class="settings-section-heading"><span class="settings-section-icon">${icon(glyph)}</span><h2>${name}</h2></header>`;
}

function numberRow(name, label, description, value, required = false) {
  return `<div class="settings-row">
    <div><label for="settings-${name}" class="settings-label">${label}</label><small id="settings-${name}-help">${description}</small></div>
    <div class="settings-number">
      <input id="settings-${name}" name="${name}" type="number" min="1" step="1" max="${Number.MAX_SAFE_INTEGER}" inputmode="numeric"
        aria-describedby="settings-${name}-help" value="${value || ""}" ${required ? "required" : 'placeholder="不限"'}>
      <span aria-hidden="true">张</span>
    </div>
  </div>`;
}

export function preferencesView(settings) {
  const preferences = studyPreferences(settings.preferences);
  return `<form id="study-preferences" class="settings-form">
    <div class="settings-column">
      <section class="settings-section">
        ${sectionHeading("首页", "layout-dashboard")}
        ${numberRow("previewSize", "知识卡预览数量", "完整列表可在卡片库查看。", preferences.previewSize, true)}
      </section>
      <section class="settings-section">
        ${sectionHeading("复习", "layers")}
        ${numberRow("roundSize", "每轮最多复习", "留空表示不限。", preferences.roundSize)}
        <fieldset class="settings-order">
          <legend>到期卡排序</legend>
          <div class="settings-segments">${orderChoices
            .map(
              ([value, label]) =>
                `<label><input type="radio" name="reviewOrder" value="${value}" ${value === preferences.reviewOrder ? "checked" : ""}><span>${label}</span></label>`,
            )
            .join("")}</div>
        </fieldset>
      </section>
    </div>
    <section class="settings-section settings-ai">
      ${sectionHeading("AI 助学", "sparkles")}
      <div class="settings-prompt">
        <label for="default-extract-instructions" class="settings-label">默认拆分或润色提示词</label>
        <textarea id="default-extract-instructions" name="extractInstructions" rows="3" aria-describedby="settings-prompt-help"
          maxlength="${extractInstructionLimit}" placeholder="例如：一张卡只考一个要点。">${esc(preferences.extractInstructions)}</textarea>
        <small id="settings-prompt-help">打开拆分或润色时自动填入，可按次修改。</small>
      </div>
    </section>
    <section class="settings-section settings-matching">
      ${sectionHeading("相似知识点匹配", "search")}
      <div class="settings-row"><div><label class="settings-label" for="match-mode">提问匹配灵敏度</label>
        <small>严格模式过滤较弱的文字相似结果，宽松模式可找到更多改写问法。</small></div>
        <select id="match-mode" name="matchMode">${[["strict","严格"],["balanced","均衡"],["broad","宽松"]].map(([value,label]) =>
          `<option value="${value}" ${preferences.matchMode === value ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="settings-row"><label class="settings-label" for="match-limit">每次最多提示</label>
        <select id="match-limit" name="matchLimit">${[1,3,5].map(n => `<option value="${n}" ${preferences.matchLimit === n ? "selected" : ""}>${n} 张卡片</option>`).join("")}</select></div>
      <div class="settings-row">
        <div><label for="settings-semantic" class="settings-label">AI 相似知识点补查</label>
          <small id="settings-semantic-help">标准消耗提问在本地未命中时，可额外比对最多 6 张卡片。低消耗提问也会进行本地匹配。</small></div>
        <label class="settings-switch">
          <input id="settings-semantic" type="checkbox" role="switch" name="semantic" aria-describedby="settings-semantic-help" ${settings.semantic ? "checked" : ""}>
          <span aria-hidden="true"></span>
        </label>
      </div>
    </section>
  </form>`;
}
