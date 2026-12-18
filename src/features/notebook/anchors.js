// Anchor in rendered text, not Markdown syntax or mutable DOM node paths.
function matches(text, quote) {
  const found = [];
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
    found.push(i);
  }
  return found;
}
export function anchor(text, start, end) {
  const quote = text.slice(start, end);
  if (!quote.trim() || quote.length > 2000)
    throw Error("请选择 1 至 2000 个字。");
  if (quote.includes("\uFFFC"))
    throw Error("请在链接、引用或公式两侧分别划选。");
  // Keep surrogate pairs intact at the context boundaries.
  return {
    quote,
    start,
    before: text
      .slice(Math.max(0, start - 32), start)
      .replace(/^[\uDC00-\uDFFF]/, ""),
    after: text.slice(end, end + 32).replace(/[\uD800-\uDBFF]$/, ""),
    unique: text.indexOf(quote) === text.lastIndexOf(quote),
  };
}
export function locate(text, mark) {
  const { quote, before, after } = mark;
  if (!quote) return -1;
  const positions = matches(text, quote);
  if (!positions.length) return -1;
  if (positions.length === 1 && mark.unique) return positions[0];
  let best = -1,
    high = 0;
  for (const pos of positions) {
    let left = 0,
      right = 0;
    while (
      left < before.length &&
      text[pos - left - 1] === before[before.length - left - 1]
    )
      left++;
    while (
      right < after.length &&
      text[pos + quote.length + right] === after[right]
    )
      right++;
    // A repeated phrase may have been deleted, leaving just a different copy.
    if (
      !mark.unique &&
      positions.length === 1 &&
      ((before && !left) ||
        (after && !right) ||
        (!before && pos !== 0) ||
        (!after && pos + quote.length !== text.length))
    )
      continue;
    const exact = left === before.length && right === after.length;
    if (exact && pos === mark.start) return pos;
    const score = left + right;
    if (!exact && score < Math.min(6, before.length + after.length)) continue;
    if (score > high) {
      best = pos;
      high = score;
    } else if (score === high) best = -1;
  }
  return best;
}

// Do not split interactive links, KaTeX's parallel MathML tree or citation buttons.
export function indexText(root) {
  const nodes = [];
  let text = "";
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.length)
        nodes.push({
          node,
          start: text.length,
          end: text.length + node.length,
        });
      text += node.data;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches("button,a,svg,img,.katex,math,[hidden]")) {
      text += "\uFFFC";
      return;
    }
    if (node.matches("br")) {
      text += "\n";
      return;
    }
    for (const child of node.childNodes) visit(child);
    if (node.matches("p,li,td,th,pre,h1,h2,h3,h4,h5,h6")) text += "\n";
  }
  visit(root);
  return { nodes, text };
}

export function selectionBounds(index, range) {
  const selected = index.nodes.filter(({ node }) => range.intersectsNode(node));
  if (!selected.length) return;
  const first = selected[0],
    last = selected.at(-1);
  let start =
    first.start + (range.startContainer === first.node ? range.startOffset : 0);
  let end =
    last.start +
    (range.endContainer === last.node ? range.endOffset : last.node.length);
  while (start < end && /\s/.test(index.text[start])) start++;
  while (start < end && /\s/.test(index.text[end - 1])) end--;
  if (start < end) return { start, end };
}

export function paintMarks(root, marks) {
  const oldMarks = root.querySelectorAll("mark[data-reading-mark]");
  if (!oldMarks.length && !marks.length) return [];
  for (const old of oldMarks) old.replaceWith(...old.childNodes);
  root.normalize();
  const { text, nodes } = indexText(root);
  const ranges = marks
    .map((mark) => {
      const start = locate(text, mark);
      return { mark, start, end: start + mark.quote.length };
    })
    .filter((r) => r.start >= 0)
    .sort((a, b) => a.start - b.start);
  const visible = [];
  for (const r of ranges) {
    if (!visible.length || visible.at(-1).end <= r.start) visible.push(r);
  }
  // Split from the right so earlier offsets in the same text node remain valid.
  let i = nodes.length - 1;
  for (const { mark, start, end } of visible.slice().reverse()) {
    let last = true;
    while (i >= 0 && nodes[i].start >= end) i--;
    for (let k = i; k >= 0 && nodes[k].end > start; k--) {
      const part = nodes[k];
      const node = part.node;
      const to = Math.min(node.length, end - part.start);
      if (to < node.length) node.splitText(to);
      const chunk =
        start > part.start ? node.splitText(start - part.start) : node;
      const tag = document.createElement("mark");
      tag.dataset.readingMark = mark.id;
      tag.dataset.color = mark.color;
      if (last && (mark.comment || mark.references.length))
        tag.className = "has-comment";
      if (part.start <= start) {
        tag.tabIndex = 0;
        tag.setAttribute("role", "button");
        tag.setAttribute("aria-label", "查看标注 · " + mark.quote.slice(0, 60));
      }
      chunk.replaceWith(tag);
      tag.append(chunk);
      last = false;
    }
  }
  return visible;
}
