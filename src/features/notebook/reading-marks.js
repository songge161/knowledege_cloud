import { api } from "../../shared/api.js";
import {
  anchor,
  indexText,
  locate,
  paintMarks,
  selectionBounds,
} from "./anchors.js";
import {
  renderMarkPreview,
  palette,
  editMark,
  browseMarks,
} from "./mark-editor.js";
import "../../styles/reading-marks.css";

function placePopover(menu, rect, center = rect.left + rect.width / 2) {
  if (!menu.matches(":popover-open")) menu.showPopover();
  const x = center - menu.offsetWidth / 2;
  const below = rect.bottom + 8;
  menu.style.left =
    Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + "px";
  menu.style.top =
    Math.max(
      6,
      Math.min(
        below + menu.offsetHeight + 6 <= innerHeight
          ? below
          : rect.top - menu.offsetHeight - 8,
        innerHeight - menu.offsetHeight - 6,
      ),
    ) + "px";
}

// A short grace period lets the pointer cross the gap to a link in the preview.
function bindPreview(box, roots, lookup, signal) {
  let timer, current;
  const dismiss = () => {
    clearTimeout(timer);
    current = null;
    if (box.matches(":popover-open")) box.hidePopover();
  };
  function leave() {
    clearTimeout(timer);
    if (current) timer = setTimeout(dismiss, 220);
  }
  function enter(event) {
    const mark = event.target.closest("mark[data-reading-mark]");
    if (!mark || event.pointerType === "touch" || event.buttons) return;
    clearTimeout(timer);
    const id = mark.dataset.readingMark;
    if (current === id) return;
    dismiss();
    if (!getSelection().isCollapsed) return;
    timer = setTimeout(() => {
      if (!mark.isConnected || !getSelection().isCollapsed) return;
      const item = lookup(id);
      if (!item) return;
      const line = [...mark.getClientRects()].find(
        (r) => r.top <= event.clientY && r.bottom >= event.clientY,
      );
      current = id;
      renderMarkPreview(box, item, dismiss);
      placePopover(box, line || mark.getBoundingClientRect(), event.clientX);
      box.scrollTop = 0;
    }, 260);
  }
  for (const root of roots) {
    root.addEventListener("pointerover", enter, { signal });
    root.addEventListener(
      "pointerout",
      (e) => {
        if (e.target.closest("mark[data-reading-mark]")) leave();
      },
      { signal },
    );
  }
  box.onpointerenter = () => clearTimeout(timer);
  box.onpointerleave = leave;
  const outside = (e) => {
    if (!box.contains(e.target)) dismiss();
  };
  for (const type of ["pointerdown", "scroll"])
    document.addEventListener(type, outside, { capture: true, signal });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && current) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (!box.contains(e.target) || e.key === "Escape") dismiss();
    },
    { capture: true, signal },
  );
  window.addEventListener("resize", dismiss, { signal });
  signal.addEventListener("abort", dismiss, { once: true });
}

export function attachMarks(slot, record, fields) {
  const tools = document.createElement("reading-tools");
  tools.record = record;
  tools.fields = fields;
  slot.prepend(tools);
  return () => tools.remove();
}

// Modal navigation temporarily detaches a whole card. On return bind the same
// nodes again, without retaining document-level listeners from the child.
class ReadingTools extends HTMLElement {
  connectedCallback() {
    const { record, fields } = this;
    const path = "notes/" + encodeURIComponent(record.id) + "/annotations";
    const controller = (this.controller = new AbortController());
    const signal = controller.signal;
    const listen = (node, type, fn) =>
      node.addEventListener(type, fn, { signal });
    this.innerHTML = `<button type="button" class="mark-count" title="选中文字后点击添加高亮或批注，未选中时查看全部标注">标注</button>
      <div class="mark-menu" popover="auto">
        <div class="mark-actions">${palette()}<button type="button" class="mark-comment">批注</button></div>
        <small role="status"></small>
      </div>
      <div class="mark-peek" popover="manual"></div>`;
    const menu = this.querySelector(".mark-menu");
    const count = this.querySelector(".mark-count");
    const error = menu.querySelector("small");
    const currentDialog = this.closest("dialog");
    let data,
      loading,
      pending = false,
      selected;
    const visible = () =>
      data.items.filter((m) => Object.hasOwn(fields, m.field));
    function paint() {
      for (const [field, root] of Object.entries(fields))
        paintMarks(
          root,
          data.items.filter((m) => m.field === field),
        );
      count.title = "选中文字后点击添加高亮或批注，未选中时查看全部标注";
      count.textContent = visible().length
        ? "标注 · " + visible().length
        : "标注";
    }
    async function refresh() {
      const result = await api(path, undefined, "GET", signal);
      if (signal.aborted) return;
      if (!Array.isArray(result?.items)) throw Error("无法加载标注，请重试。");
      data = result;
      paint();
    }
    function load() {
      loading = refresh().catch((e) => {
        if (signal.aborted) return;
        count.textContent = "重试标注";
        count.title = e.message;
      });
    }
    const save = async (item, remove = false) => {
      if (pending || signal.aborted) throw Error("请重新打开正文后再试。");
      if (!data) throw Error("标注未加载，请先重试。");
      pending = true;
      try {
        const { id = crypto.randomUUID(), references, ...mark } = item;
        const next = await api(
          path,
          {
            id,
            revision: data.revision,
            expectedUpdated: record.updated,
            mark: remove
              ? null
              : { ...mark, references: references.map((r) => r.id) },
          },
          "PUT",
        );
        if (signal.aborted) return;
        data = next;
        paint();
      } finally {
        pending = false;
      }
    };
    // Capture before the toolbar takes focus, especially on touch devices.
    function readSelection() {
      const sel = getSelection();
      if (!sel?.rangeCount || sel.isCollapsed) return;
      const range = sel.getRangeAt(0);
      const field = Object.keys(fields).find((key) =>
        fields[key].contains(range.commonAncestorContainer),
      );
      if (!field) return;
      const index = indexText(fields[field]);
      const bounds = selectionBounds(index, range);
      return bounds && { field, text: index.text, ...bounds };
    }
    let pressed;
    count.onpointerdown = (event) => {
      pressed = readSelection();
      if (pressed) event.preventDefault();
    };
    count.onpointercancel = () => {
      pressed = undefined;
    };
    count.onclick = async (event) => {
      const selection = (event.detail && pressed) || readSelection();
      pressed = undefined;
      await loading;
      if (signal.aborted || pending || (currentDialog && !currentDialog.open))
        return;
      if (!data) {
        load();
        return;
      }
      if (selection) showSelection(selection);
      else browseMarks(visible(), fields, save);
    };
    const hide = () => {
      if (menu.matches(":popover-open")) menu.hidePopover();
    };
    const present = (message = "") => {
      const rect = count.getBoundingClientRect();
      error.textContent = message;
      menu.querySelector(".mark-actions").hidden = !!message;
      placePopover(menu, rect);
    };
    const showSelection = ({ field, text, start, end }) => {
      const hits = data.items.filter((m) => {
        if (m.field !== field) return false;
        const pos = locate(text, m);
        return pos >= 0 && pos < end && pos + m.quote.length > start;
      });
      if (hits.length > 1) return present("请一次选择一条已有标注。");
      try {
        if (hits.length) {
          const hit = hits[0],
            pos = locate(text, hit);
          if (start < pos || end > pos + hit.quote.length)
            return present("请避开已有高亮，或点击它修改。");
          selected = hit;
        } else {
          selected = {
            ...anchor(text, start, end),
            field,
            color: "mint",
            comment: "",
            references: [],
          };
        }
        menu.querySelector(".mark-comment").textContent = selected.id
          ? "编辑"
          : "批注";
        for (const b of menu.querySelectorAll(".swatch"))
          b.setAttribute(
            "aria-pressed",
            String(
              (selected.id && selected.color === b.dataset.color) || false,
            ),
          );
        present();
      } catch (e) {
        present(e.message);
      }
    };
    menu.onpointerdown = (e) => e.preventDefault();
    menu.onclick = async (e) => {
      const button = e.target.closest("button");
      if (!button || pending || !selected) return;
      const color = button.dataset.color;
      if (!color) {
        hide();
        getSelection().removeAllRanges();
        editMark(selected, save);
        return;
      }
      try {
        await save({ ...selected, color });
        hide();
        getSelection().removeAllRanges();
      } catch (err) {
        error.textContent = err.message;
      }
    };
    bindPreview(
      this.querySelector(".mark-peek"),
      Object.values(fields),
      (id) => {
        if (
          pending ||
          menu.matches(":popover-open") ||
          (currentDialog && !currentDialog.open)
        )
          return;
        return data?.items.find((m) => m.id === id);
      },
      signal,
    );
    for (const root of Object.values(fields)) {
      const activate = (e) => {
        const el = e.target.closest("mark[data-reading-mark]");
        if (
          !el ||
          pending ||
          (e.type === "click" && !getSelection().isCollapsed)
        )
          return;
        const item = data?.items.find((m) => m.id === el.dataset.readingMark);
        if (item) {
          e.preventDefault();
          hide();
          editMark(item, save);
        }
      };
      listen(root, "click", activate);
      listen(root, "keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") activate(e);
      });
    }
    listen(window, "resize", hide);
    document.addEventListener("scroll", hide, { capture: true, signal });
    if (currentDialog)
      listen(currentDialog, "close", () => {
        if (!currentDialog.open) controller.abort();
      });
    load();
  }
  disconnectedCallback() {
    this.controller.abort();
  }
}
customElements.define("reading-tools", ReadingTools);
