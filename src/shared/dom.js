export const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const icon = (name) => '<i data-lucide="' + name + '"></i>';

export const button = (action, label, cls = "") =>
  `<button type="button" class="${cls}" data-act="${esc(action)}">${label}</button>`;
