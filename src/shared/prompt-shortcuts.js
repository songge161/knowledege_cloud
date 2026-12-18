import { esc } from "./dom.js";
import { promptFragments, rankPromptHistory } from "./prompt-history.js";

function shortcutButton({ parts }, index) {
  const shorten = (text, limit) => {
    const characters = [...text.replace(/\s+/gu, " ")];
    return characters.length > limit
      ? characters.slice(0, limit).join("").trimEnd() + "…"
      : characters.join("");
  };
  const title = parts.map((part) => part.text).join("\n");
  const label =
    parts.length > 1
      ? parts.map((part) => shorten(part.text, 9)).join(" ＋ ")
      : shorten(title, 20);
  return `<button type="button" data-prompt-index="${index}" title="${esc(title)}">${esc(label)}</button>`;
}

export function promptShortcutsView() {
  return `<div class="prompt-shortcuts" hidden>
    <div class="prompt-shortcut-row" role="group" aria-label="我的常用提示词">
      <span class="prompt-shortcut-label">常用</span>
      <div class="prompt-shortcut-buttons"></div>
    </div>
    <div class="prompt-shortcut-row prompt-shortcut-combinations" role="group" aria-label="我的常用组合" hidden>
      <span class="prompt-shortcut-label">组合</span>
      <div class="prompt-shortcut-buttons"></div>
    </div>
    <small class="prompt-shortcut-status" role="status"></small>
  </div>`;
}

export function bindPromptShortcuts(form, fieldName, getKind, getHistory) {
  const field = form.elements[fieldName];
  const root = form.querySelector(".prompt-shortcuts");
  const buttons = root.querySelector(".prompt-shortcut-buttons");
  const combinationsRow = root.querySelector(".prompt-shortcut-combinations");
  const combinedButtons = combinationsRow.querySelector(
    ".prompt-shortcut-buttons",
  );
  const status = root.querySelector(".prompt-shortcut-status");
  const disclosure = root.closest("details");
  let kind;
  let choices = [];
  let history = [];
  let refreshVersion = 0;
  const render = () => {
    const nextKind = getKind();
    if (nextKind !== kind) status.textContent = "";
    kind = nextKind;
    const { fragments, combinations } = rankPromptHistory(history, kind);
    choices = [...fragments, ...combinations];
    root.hidden = !choices.length;
    combinationsRow.hidden = !combinations.length;
    buttons.innerHTML = fragments
      .map((choice, index) => shortcutButton(choice, index))
      .join("");
    combinedButtons.innerHTML = combinations
      .map((choice, index) => shortcutButton(choice, fragments.length + index))
      .join("");
  };
  const refresh = async () => {
    const version = ++refreshVersion;
    try {
      const rows = await getHistory();
      if (!form.isConnected || version !== refreshVersion) return;
      history = rows;
      render();
    } catch {
      // The editor is still usable if prompt history cannot be loaded.
    }
  };
  if (disclosure && !disclosure.open)
    disclosure.addEventListener("toggle", () => {
      if (disclosure.open) void refresh();
    });
  else void refresh();
  form.addEventListener("change", () => {
    if (getKind() !== kind) render();
  });
  field.addEventListener("input", () => (status.textContent = ""));
  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-prompt-index]");
    if (!button || field.readOnly || field.disabled) return;
    const { parts } = choices[Number(button.dataset.promptIndex)];
    const value = field.value;
    const present = new Set(promptFragments(value).map(({ key }) => key));
    const missing = parts.filter(({ key }) => !present.has(key));
    if (!missing.length) {
      status.textContent = "已包含这些提示词。";
      return;
    }
    const text = missing.map((part) => part.text).join("\n");
    const next = value.trim()
      ? value + (value.endsWith("\n") ? "" : "\n") + text
      : text;
    if (field.maxLength >= 0 && next.length > field.maxLength) {
      status.textContent = "提示词已接近字数上限，精简后可继续添加。";
      return;
    }
    field.value = next;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    status.textContent = "提示词已填入。";
  });
  return refresh;
}
