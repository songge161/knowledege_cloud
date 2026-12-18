import { icon } from "../shared/dom.js";

const mobile = window.matchMedia("(max-width: 760px)");
const states = new Map();

function preference(panel) {
  const key = `homecc-layout:${mobile.matches ? "mobile" : "desktop"}:${panel}`;
  if (!states.has(key)) {
    let collapsed = false;
    try {
      collapsed = localStorage.getItem(key) === "collapsed";
    } catch {
      // Storage may be restricted. Keep the preference in this tab.
    }
    states.set(key, collapsed);
  }
  return key;
}

export function panelToggle(panel) {
  const nav = panel === "navigation";
  return `<button type="button" class="panel-toggle ${nav ? "nav-toggle" : "directory-toggle outline"}"
    data-toggle-panel="${panel}" aria-controls="${nav ? "learning-nav subjects-nav" : "notes-directory"}">
    ${icon("panel-left-close")}${icon("panel-left-open")}
    ${nav ? "" : "<span></span>"}
  </button>`;
}

// Keep the editor, its selection and the scrollable list mounted while resizing.
export function syncPanels() {
  for (const toggle of document.querySelectorAll("[data-toggle-panel]")) {
    const panel = toggle.dataset.togglePanel;
    const nav = panel === "navigation";
    const collapsed = states.get(preference(panel));
    const label = (collapsed ? "展开" : "收起") + (nav ? "侧栏" : "笔记目录");
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", label);
    if (nav) {
      toggle.title = label;
      document.body.classList.toggle("nav-collapsed", collapsed);
    } else {
      toggle.querySelector("span").textContent = collapsed
        ? "展开目录"
        : "收起目录";
      document
        .querySelector(".notebook-layout")
        .classList.toggle("directory-collapsed", collapsed);
    }
  }
}

mobile.addEventListener("change", syncPanels);
document.addEventListener("click", (event) => {
  const toggle = event.target.closest("[data-toggle-panel]");
  if (!toggle) return;
  const key = preference(toggle.dataset.togglePanel);
  const collapsed = !states.get(key);
  states.set(key, collapsed);
  try {
    localStorage.setItem(key, collapsed ? "collapsed" : "expanded");
  } catch {
    // The in-memory setting still applies.
  }
  syncPanels();
});
