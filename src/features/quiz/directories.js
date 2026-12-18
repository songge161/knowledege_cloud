import { esc, button } from "../../shared/dom.js";
import { rootSubject, inBranch, paths } from "../../shared/model.js";

export function chooseSubject(modal, subjects) {
  const roots = [...new Set(subjects.map(rootSubject))].filter(Boolean);
  modal(
    "选择出题学科",
    `<section class="qw-subjects">
    <input type="search" placeholder="搜索学科" aria-label="搜索学科">
    <div></div></section>`,
  );
  const input = document.querySelector(".qw-subjects input");
  const paint = () => {
    const term = input.value.trim().toLowerCase();
    input.nextElementSibling.innerHTML =
      roots
        .filter((root) => root.toLowerCase().includes(term))
        .map((root) =>
          button(
            "quizscope:" + root,
            `<span>${esc(root)}</span><small>${subjects.filter((s) => s !== root && inBranch(s, root)).length} 个分类　›</small>`,
          ),
        )
        .join("") ||
      `<p>${roots.length ? "没有找到匹配的学科" : "请先在知识库新建学科。"}</p>`;
  };
  input.oninput = paint;
  paint();
}

export function directoryField(current, placeholder, filter = false) {
  return `<div class="qw-directory">
    ${filter ? "" : "<strong>收录目录</strong>"}
    <input type="hidden" name="${filter ? "scope" : "folder"}" value="${esc(current)}">
    <button type="button" class="outline qw-directory-toggle" aria-expanded="false" aria-label="${filter ? "筛选目录" : "选择收录目录"}"><span>${esc(current || placeholder)}</span></button>
    <div class="qw-directory-panel" hidden>
      <input type="search" aria-label="搜索目录" placeholder="搜索目录或完整路径">
      <div class="qw-directory-nav"></div>
      <div class="qw-directory-items"></div>
      ${filter ? "" : '<div class="qw-directory-create"><input aria-label="新目录名称" placeholder="新目录名称"><button type="button">新建并选用</button></div>'}
    </div>
  </div>`;
}

export function bindDirectories(host, names, root) {
  for (const el of host.querySelectorAll(".qw-directory")) {
    const field = el.querySelector("input");
    const toggle = el.querySelector(".qw-directory-toggle");
    const label = toggle.querySelector("span");
    const panel = el.querySelector(".qw-directory-panel");
    const search = panel.querySelector("input");
    const nav = panel.querySelector(".qw-directory-nav");
    const rows = panel.querySelector(".qw-directory-items");
    const create = panel.querySelector(".qw-directory-create");
    const parent = (path) => path.split(" / ").slice(0, -1).join(" / ");
    const basename = (path) => path.split(" / ").at(-1);
    const fallback = create
      ? el.closest("#qw-collect-form")
        ? "跟随来源分类"
        : root || "未分类"
      : "全部分类";
    const counts = new Map();
    for (const path of names)
      counts.set(parent(path), (counts.get(parent(path)) || 0) + 1);
    let folder;
    const close = () => {
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    };
    const choose = (path) => {
      field.value = path;
      label.textContent = path || fallback;
      close();
      toggle.focus({ preventScroll: true });
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const row = (value, name, action) =>
      `<button type="button" data-${action}="${esc(value)}">${esc(name)}</button>`;
    function paint() {
      const term = search.value.toLowerCase().replaceAll(/\s/g, "");
      nav.innerHTML =
        (folder !== root ? row(parent(folder), "‹ 返回", "open") : "") +
        `<strong>${esc(folder || "全部目录")}</strong>` +
        (create && folder ? row(folder, "选本级", "pick") : "") +
        (!create || el.closest("#qw-collect-form")
          ? row("", fallback, "pick")
          : "");
      rows.innerHTML =
        names
          .filter(
            (path) =>
              path !== root &&
              (term
                ? path.toLowerCase().replaceAll(/\s/g, "").includes(term)
                : parent(path) === folder),
          )
          .map((path) => {
            const children = counts.get(path);
            return `<div class="${field.value === path ? "qw-on" : ""}">${row(path, term ? path : basename(path), "pick")}${children ? row(path, children + " 个下级 ›", "open") : ""}</div>`;
          })
          .join("") ||
        `<small>${term ? "未找到目录" : "本级暂无子目录"}</small>`;
      rows.scrollTop = 0;
    }
    toggle.onclick = () => {
      if (!panel.hidden) return close();
      folder = field.value && field.value !== root ? parent(field.value) : root;
      search.value = "";
      panel.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      paint();
      search.focus({ preventScroll: true });
      panel.scrollIntoView({ block: "nearest" });
    };
    panel.oninput = (event) => {
      event.stopPropagation();
      if (event.target === search) paint();
    };
    panel.onclick = (event) => {
      const data = event.target.dataset;
      if ("open" in data) {
        folder = data.open;
        search.value = "";
        paint();
      }
      if ("pick" in data) choose(data.pick);
    };
    el.onkeydown = (event) => {
      if (event.key === "Escape" && !panel.hidden) {
        event.preventDefault();
        event.stopPropagation();
        close();
        toggle.focus({ preventScroll: true });
      }
      if (event.key === "Enter" && event.target.tagName === "INPUT") {
        event.preventDefault();
        if (event.target === search) rows.querySelector("button")?.click();
        else create?.querySelector("button").click();
      }
    };
    if (create)
      create.querySelector("button").onclick = () => {
        const input = create.querySelector("input");
        const name = paths([input.value])[0];
        if (!name) return input.focus();
        const path = folder ? folder + " / " + name : name;
        choose(path);
        input.value = "";
      };
    el.addEventListener("focusout", (event) => {
      if (event.relatedTarget && !el.contains(event.relatedTarget)) close();
    });
  }
}
