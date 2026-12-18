// Only explicit drill-down actions start a new level. Repainting a card,
// flipping an answer or submitting a form must not create an extra return step.
const drillDown = new Set([
  "detail",
  "citation",
  "card-origin",
  "practice",
  "edit",
  "material-card",
  "material-edit",
  "existing-sources",
  "book",
  "session",
  "clip",
]);

export function dialogTrail(dialog, snapshot) {
  const parents = [];
  let pending;
  function clear() {
    pending = undefined;
    parents.length = 0;
  }
  async function follow(target, run) {
    const type = target.dataset.act.split(":")[0];
    if (!dialog.open || !dialog.contains(target) || !drillDown.has(type))
      return run();
    const next = { target, restore: snapshot() };
    pending = next;
    try {
      return await run();
    } finally {
      if (pending === next) pending = undefined;
    }
  }
  function beforeRender() {
    if (!dialog.open) clear();
    if (pending && dialog.contains(pending.target)) {
      const nodes = document.createDocumentFragment();
      const scroll = [dialog, ...dialog.querySelectorAll("*")]
        .filter((el) => el.scrollTop || el.scrollLeft)
        .map((el) => [el, el.scrollTop, el.scrollLeft]);
      const parent = { ...pending, nodes, scroll, size: dialog.dataset.size };
      pending = undefined;
      nodes.append(...dialog.childNodes);
      parents.push(parent);
    }
    return parents.length > 0;
  }
  function back() {
    const parent = parents.pop();
    if (!parent) return false;
    parent.restore();
    dialog.dataset.size = parent.size;
    dialog.replaceChildren(parent.nodes);
    dialog.scrollTop = 0;
    for (const [element, top, left] of parent.scroll) {
      element.scrollTop = top;
      element.scrollLeft = left;
    }
    parent.target.focus({ preventScroll: true });
    return true;
  }
  return { follow, beforeRender, back, clear };
}
