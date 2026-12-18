import { esc } from "../../shared/dom.js";

const escapePattern = (term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function cardSearch(query) {
  const words = [
    ...new Set(query.normalize("NFKC").trim().split(/\s+/u).filter(Boolean)),
  ];
  const patterns = words.map(escapePattern);
  return {
    terms: patterns.map((pattern) => new RegExp(pattern, "iu")),
    highlights: patterns.length ? new RegExp(patterns.join("|"), "giu") : null,
  };
}

export function answerSearchExcerpt(answer, highlights) {
  if (!highlights) return "";
  const text = answer.normalize("NFKC").replace(/\s+/gu, " ");
  const firstMatch = text.search(highlights);
  if (firstMatch < 0) return "";

  const start = Math.max(0, firstMatch - 24);
  const end = Math.min(text.length, start + 110);
  const excerpt = text.slice(start, end);
  let html = start ? "…" : "";
  let offset = 0;
  for (const match of excerpt.matchAll(highlights)) {
    html +=
      esc(excerpt.slice(offset, match.index)) +
      "<mark>" +
      esc(match[0]) +
      "</mark>";
    offset = match.index + match[0].length;
  }
  return html + esc(excerpt.slice(offset)) + (end < text.length ? "…" : "");
}

export function matchesCardSearch(card, terms) {
  if (!terms.length) return true;
  const text = [card.title, card.question, card.answer]
    .join(" ")
    .normalize("NFKC");
  return terms.every((term) => term.test(text));
}
