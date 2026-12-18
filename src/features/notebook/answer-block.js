import { noteBlocks } from "../../shared/markdown.js";

export function insertionPoints(text) {
  const lines = text.split(/\r\n?|\n/);
  const offsets = [0];
  for (const match of text.matchAll(/\r\n?|\n/g))
    offsets.push(match.index + match[0].length);
  const blocks = noteBlocks(text);
  const points = [{ label: "笔记末尾", offset: text.length }];
  if (!text.trim()) return points;
  points.push({ label: "笔记开头", offset: 0 });
  const sections = [];
  for (const [i, block] of blocks.entries()) {
    const label =
      block.title || lines.slice(block.start, block.end).join(" ").trim();
    const excerpt = label.replace(/\s+/g, " ").slice(0, 56);
    if (block.depth) {
      // A heading ends its preceding siblings and any nested sections.
      while (sections.length && sections.at(-1).depth >= block.depth)
        sections.pop().point.offset = offsets[block.start];
      const point = { label: "章节末尾 · " + excerpt, offset: text.length };
      sections.push({ depth: block.depth, point });
      points.push(point);
    }
    if (i < blocks.length - 1) {
      points.push({
        label: (block.depth ? "标题下方" : "段落之后") + " · " + excerpt,
        offset: offsets[block.end] ?? text.length,
      });
    }
  }
  return points;
}

export function answerBlock(question, answer, tile) {
  const body = answer.trim().replace(/\r\n?/g, "\n");
  if (!body) throw Error("请填写要插入的内容。");
  if (!tile) return body;
  const title = question
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>]/g, "\\$&");
  return (
    `> **问答补充** · ${title}\n>\n` +
    body
      .split("\n")
      .map((line) => "> " + line)
      .join("\n")
  );
}

export function insertBlock(text, offset, block) {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length)
    throw Error("插入位置已失效，请重新选择。");
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const before = text.slice(0, offset),
    after = text.slice(offset);
  const pad = (edge) => newline.repeat(Math.max(0, 2 - edge.length));
  const left = before
    ? pad(before.replace(/\r\n/g, "\n").match(/\n*$/)[0])
    : "";
  const right = after ? pad(after.replace(/\r\n/g, "\n").match(/^\n*/)[0]) : "";
  return before + left + block.replace(/\n/g, newline) + right + after;
}
