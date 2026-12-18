import { getMaterial } from "../library/library.js";
import { attachMarks } from "./reading-marks.js";
import {
  markdown,
  inlineMarkdown,
  notebookMarkup,
} from "../../shared/markdown.js";

// Open above either editor without replacing the modal or its unsaved draft.
export async function showNoteReference(ref) {
  const panel = document.createElement("dialog");
  panel.className = "reference-reader";
  panel.setAttribute("aria-label", "引用原文");
  panel.innerHTML =
    '<header><h2></h2><button type="button" class="outline">关闭</button></header><small></small><article class="markdown">正在读取原文…</article>';
  const title = panel.querySelector("h2");
  const body = panel.querySelector("article");
  title.textContent = ref.title || "引用原文";
  panel.querySelector("small").textContent = ref.scope || "";
  panel.querySelector("button").onclick = () => panel.close();
  panel.onclose = () => panel.remove();
  document.body.append(panel);
  panel.showModal();
  try {
    const source = await getMaterial(ref.id);
    if (!panel.open) return;
    title.textContent = source.title || title.textContent;
    if (ref.kind === "card") {
      const card = JSON.parse(source.content);
      if (!["homecc-v0", "homecc-v1"].includes(card?.schema)) {
        body.textContent = "这张卡片已不可用。";
        return;
      }
      title.textContent = card.title || title.textContent;
      panel.querySelector("small").textContent = [
        "知识卡片",
        ...(card.subjects || []),
      ].join(" · ");
      const question = document.createElement("h3");
      question.innerHTML = inlineMarkdown(card.question);
      body.before(question);
      const { html, links } = notebookMarkup(
        card.answer,
        card.references || [],
      );
      body.innerHTML = html;
      body.onclick = (e) => {
        const id = e.target.closest("[data-note-ref]")?.dataset.noteRef;
        const target = links.find((r) => r.id === id);
        if (target) {
          e.stopPropagation();
          void showNoteReference(target);
        }
      };
      attachMarks(panel.querySelector("header"), source, {
        question,
        answer: body,
      });
      return;
    }
    const text = ref.id.startsWith("source:")
      ? source.full_text
      : source.content;
    body.innerHTML = text ? markdown(text) : "这份资料暂时没有可读正文。";
    if (text && ref.id.startsWith("note:"))
      attachMarks(panel.querySelector("header"), source, { content: body });
  } catch (error) {
    body.textContent =
      error.status === 404 ? "引用的资料已删除或不可用。" : error.message;
  }
}
