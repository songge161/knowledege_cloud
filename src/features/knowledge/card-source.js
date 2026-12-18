import { esc } from "../../shared/dom.js";

export function cardSource(title, content, proposed) {
  const text = content.trim();
  const quote = typeof proposed === "string" ? proposed.trim() : "";
  const verified = quote.length > 0 && quote.length <= 600 && text.includes(quote);
  return {
    version: 1,
    title,
    label: verified ? "原文摘录" : text.length > 6000 ? "来源开头" : "整理时的原文",
    text: verified ? quote : text.slice(0, 6000),
  };
}

export function sourceView(source) {
  if (!source?.text) return "";
  return `<details class="card-source"><summary>${esc(source.label)} · ${esc(source.title)}</summary><blockquote>${esc(source.text)}</blockquote></details>`;
}

export function locatedSourceView(content, snapshot) {
  if (!snapshot?.text) return "";
  content = content || "";
  const start = content.indexOf(snapshot.text);
  if (start < 0) return "<p>当前正文中未找到完全相同的片段，可展开查看收录时的内容。</p>" + sourceView(snapshot);
  const end = start + snapshot.text.length;
  const repeated = content.indexOf(snapshot.text, start + 1) >= 0;
  return `<div class="source-location"><small>${repeated ? "原文中有多处相同片段，显示第一处" : "原文位置"} · 第 ${content.slice(0, start).split("\n").length} 行</small>
    <blockquote>${esc(content.slice(Math.max(0, start - 160), start))}<mark>${esc(snapshot.text)}</mark>${esc(content.slice(end, end + 160))}</blockquote></div>`;
}
