import { createElement, TriangleAlert, PencilLine } from "lucide";
import { esc } from "./dom.js";

// Keep the editor and its unsaved fields mounted underneath the decision.
export function requestDecision({ title, message, confirm, value }) {
  const editing = value !== undefined;
  const box = document.createElement("dialog");
  box.className = "decision" + (editing ? "" : " decision-warning");
  box.setAttribute("aria-labelledby", "decision-title");
  box.setAttribute("aria-describedby", "decision-description");
  box.innerHTML = `<form>
    <div class="decision-heading"><span aria-hidden="true"></span><h2 id="decision-title">${esc(title)}</h2></div>
    <p id="decision-description">${esc(message)}</p>
    ${editing ? '<input aria-label="试卷名称" autocomplete="off">' : ""}
    <footer><button type="button" class="outline">取消</button>
      <button type="submit" class="${editing ? "primary" : "danger"}">${esc(confirm)}</button></footer>
    </form>`;
  box
    .querySelector("span")
    .append(createElement(editing ? PencilLine : TriangleAlert));
  const cancel = box.querySelector('button[type="button"]');
  const submit = box.querySelector('button[type="submit"]');
  const field = box.querySelector("input");
  if (editing) {
    field.value = value;
    field.oninput = () => (submit.disabled = !field.value.trim());
    field.oninput();
  }
  (field || cancel).autofocus = true;
  return new Promise((resolve) => {
    box.onclose = () => {
      box.remove();
      resolve(box.returnValue === "ok" ? (field?.value.trim() ?? true) : null);
    };
    cancel.onclick = () => box.close();
    box.querySelector("form").onsubmit = (event) => {
      event.preventDefault();
      if (!submit.disabled) box.close("ok");
    };
    document.body.append(box);
    box.showModal();
    field?.select();
  });
}

// Keep selects as the source of truth for forms, labels and change handlers.
// A top-layer list can extend beyond the scroll area of a nested dialog.
function openOptions(select, onClose) {
  const options = Array.from(select.options).filter((o) => !o.hidden);
  if (!options.length) return;
  const menu = document.createElement("div");
  menu.className = "option-menu";
  menu.popover = "manual";
  menu.tabIndex = -1;
  menu.setAttribute("role", "listbox");
  menu.setAttribute(
    "aria-label",
    select.getAttribute("aria-label") ||
      select.labels?.[0]?.firstChild?.textContent.trim() ||
      "选择选项",
  );
  const rows = options.map((option, i) => {
    const row = document.createElement("div");
    row.id = "choice-option-" + i;
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(option.selected));
    row.setAttribute("aria-disabled", String(option.matches(":disabled")));
    row.textContent = option.label;
    menu.append(row);
    return row;
  });
  const owner = select.closest("dialog") || document.body;
  owner.append(menu);
  function position() {
    const box = select.getBoundingClientRect();
    const below = innerHeight - box.bottom - 14;
    const above = box.top - 14;
    const up = below < Math.min(292, 12 + 38 * rows.length) && above > below;
    const width = Math.min(innerWidth - 20, Math.max(164, box.width));
    Object.assign(menu.style, {
      width: width + "px",
      left: Math.max(10, Math.min(box.left, innerWidth - width - 10)) + "px",
      top: up ? "auto" : box.bottom + 5 + "px",
      bottom: up ? innerHeight - box.top + 5 + "px" : "auto",
      maxHeight: Math.min(292, up ? above : below) + "px",
    });
  }
  position();
  if (menu.showPopover) menu.showPopover();
  select.setAttribute("aria-expanded", "true");
  const controller = new AbortController();
  const listen = (el, name, fn) =>
    el.addEventListener(name, fn, {
      capture: true,
      signal: controller.signal,
    });
  function close(restore = true) {
    if (controller.signal.aborted) return;
    controller.abort();
    onClose();
    select.removeAttribute("aria-expanded");
    menu.remove();
    if (restore) select.focus({ preventScroll: true });
  }
  function choose(index) {
    const option = options[index];
    if (!option || option.matches(":disabled")) return;
    close();
    if (option.selected || !select.isConnected) return;
    select.selectedIndex = option.index;
    for (const type of ["input", "change"])
      select.dispatchEvent(new Event(type, { bubbles: true }));
  }
  let active = -1;
  function highlight(index, scroll = true) {
    if (index < 0 || options[index].matches(":disabled")) return;
    rows[active]?.classList.remove("active");
    active = index;
    rows[index].classList.add("active");
    menu.setAttribute("aria-activedescendant", rows[index].id);
    if (scroll) rows[index].scrollIntoView({ block: "nearest" });
  }
  const available = options.flatMap((o, i) =>
    o.matches(":disabled") ? [] : [i],
  );
  menu.focus({ preventScroll: true });
  highlight(options.findIndex((o) => o.selected));
  if (active < 0 && available.length) highlight(available[0]);
  listen(menu, "pointermove", (e) => highlight(rows.indexOf(e.target), false));
  listen(menu, "click", (e) => choose(rows.indexOf(e.target)));
  listen(document, "pointerdown", (e) => {
    if (!menu.contains(e.target) && e.target !== select) close(false);
  });
  listen(menu, "focusout", () => close(false));
  listen(window, "resize", position);
  listen(document, "scroll", (e) => {
    if (e.target !== menu && e.target.contains(select)) position();
  });
  listen(owner, "close", () => close(false));
  const observer = new MutationObserver(() => {
    if (!select.isConnected || !menu.isConnected) close(false);
  });
  observer.observe(owner, { childList: true, subtree: true });
  controller.signal.onabort = () => observer.disconnect();
  let prefix = "",
    time = 0;
  listen(menu, "keydown", (e) => {
    if (e.key === "Tab") return close();
    if (e.ctrlKey || e.metaKey || e.isComposing) return;
    e.preventDefault();
    if (e.key === "Escape") return close();
    if (e.key === "Enter" || e.key === " ") return choose(active);
    if (!available.length) return;
    const i = available.indexOf(active);
    if (e.key === "Home") highlight(available[0]);
    else if (e.key === "End") highlight(available.at(-1));
    else if (e.key === "ArrowDown")
      highlight(available[Math.min(i + 1, available.length - 1)]);
    else if (e.key === "ArrowUp") highlight(available[Math.max(i - 1, 0)]);
    else if (e.key.length === 1) {
      prefix = (e.timeStamp - time < 700 ? prefix : "") + e.key.toLowerCase();
      time = e.timeStamp;
      const match = available.find((idx) =>
        options[idx].label.toLowerCase().startsWith(prefix),
      );
      if (match !== undefined) highlight(match);
    }
  });
  return close;
}

export function installControls() {
  const isSelect = (el) =>
    el instanceof HTMLSelectElement &&
    !el.multiple &&
    el.size <= 1 &&
    !el.matches(":disabled");
  let dismiss;
  document.addEventListener(
    "mousedown",
    (e) => {
      if (e.button === 0 && isSelect(e.target)) e.preventDefault();
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      if (!isSelect(e.target)) return;
      e.preventDefault();
      if (e.target.hasAttribute("aria-expanded")) return dismiss?.();
      dismiss = openOptions(e.target, () => (dismiss = null));
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (
        !isSelect(e.target) ||
        !["Enter", " ", "ArrowDown", "ArrowUp", "F4"].includes(e.key)
      )
        return;
      e.preventDefault();
      dismiss = openOptions(e.target, () => (dismiss = null));
    },
    true,
  );

  // Keep browser constraint validation, but show the first error in context.
  document.addEventListener(
    "invalid",
    (e) => {
      const field = e.target;
      const form = field.form;
      if (!form) return;
      e.preventDefault();
      if (
        form.querySelector(
          "input:invalid, textarea:invalid, select:invalid",
        ) !== field
      )
        return;
      const hint = document.createElement("small");
      hint.className = "field-hint";
      hint.setAttribute("role", "alert");
      hint.textContent = field.validity.valueMissing
        ? field.type === "file"
          ? "请选择文件"
          : "请填写此项"
        : field.type === "url"
          ? "请输入完整的网址"
          : field.validationMessage;
      form.querySelector(".field-hint")?.remove();
      field.after(hint);
      field.focus();
      field.addEventListener("input", () => hint.remove(), { once: true });
    },
    true,
  );
}
