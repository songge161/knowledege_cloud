import MarkdownIt from "markdown-it";
import { katex } from "@mdit/plugin-katex";

const parser = new MarkdownIt({ html: false, breaks: true }).use(katex, {
  delimiters: "all",
  mathFence: true,
  trust: false,
  maxExpand: 250,
  maxSize: 40,
});
// Some AI responses put spaces inside bold delimiters. Handle those inline,
// after code spans have been tokenized so literal code keeps its source text.
parser.inline.ruler.before("emphasis", "spaced-bold", (state, silent) => {
  const start = state.pos;
  if (state.src.slice(start, start + 2) !== "**") return false;
  let end = -1;
  for (let cursor = start + 2; cursor < state.posMax; cursor++) {
    if (state.src[cursor] === "\\") {
      cursor++;
      continue;
    }
    if (state.src[cursor] === "`") {
      let length = 1;
      while (state.src[cursor + length] === "`") length++;
      const closing = state.src.indexOf("`".repeat(length), cursor + length);
      if (closing >= 0) {
        cursor = closing + length - 1;
        continue;
      }
    }
    if (state.src.slice(cursor, cursor + 2) === "**") {
      end = cursor;
      break;
    }
  }
  if (end < 0 || end + 2 > state.posMax) return false;
  const content = state.src.slice(start + 2, end);
  if (
    !content.trim() ||
    content.includes("\n") ||
    state.src[start + 2] === "*" ||
    state.src[start - 1] === "*"
  )
    return false;
  if (!silent) {
    state.push("strong_open", "strong", 1);
    const tokens = [];
    state.md.inline.parse(content.trim(), state.md, state.env, tokens);
    state.tokens.push(...tokens);
    state.push("strong_close", "strong", -1);
  }
  state.pos = end + 2;
  return true;
});
export const markdown = (value) => parser.render(String(value ?? ""));
export const inlineMarkdown = (value) =>
  parser.renderInline(String(value ?? ""));

// Answers cite the native document record, like [source:abc].
parser.inline.ruler.before("link", "notebook_citation", (state, silent) => {
  if (state.src[state.pos] !== "[" || state.linkLevel > 0) return false;
  const match = /^\[((?:source|note):[a-zA-Z0-9_-]+)\](?![([])/.exec(
    state.src.slice(state.pos),
  );
  if (!match || !state.env.references?.has(match[1])) return false;
  if (!silent)
    state.push("notebook_citation", "", 0).meta = state.env.references.get(
      match[1],
    );
  state.pos += match[0].length;
  return true;
});
parser.renderer.rules.notebook_citation = (tokens, index, options, env) => {
  const { id, title, number } = tokens[index].meta;
  const escape = parser.utils.escapeHtml;
  if (env.noteLinks) {
    env.noteLinks.set(id, tokens[index].meta);
    const name = escape(title || "未命名资料");
    return `<button type="button" class="note-link" data-note-ref="${escape(id)}" title="查看原文 · ${name}">${name}</button>`;
  }
  return `<button type="button" class="citation" data-act="citation:${escape(id)}" title="${escape(title)}" aria-label="查看引用资料 ${escape(title)}">${number}</button>`;
};

export function citedMarkdown(value, references) {
  const entries = references.map((ref, index) => [
    ref.id,
    { ...ref, number: index + 1 },
  ]);
  return parser.render(String(value ?? ""), { references: new Map(entries) });
}

export function notebookMarkup(value, references) {
  const noteLinks = new Map();
  const html = parser.render(String(value ?? ""), {
    references: new Map(references.map((ref) => [ref.id, ref])),
    noteLinks,
  });
  return { html, links: [...noteLinks.values()] };
}

parser.renderer.rules.blockquote_open = (
  tokens,
  index,
  options,
  env,
  renderer,
) => {
  if (tokens[index + 2]?.content.startsWith("**问答补充** · "))
    tokens[index].attrJoin("class", "answer-tile");
  return renderer.renderToken(tokens, index, options);
};

// The Markdown parser owns block boundaries. Never split a table, list, fence or quote.
export function noteBlocks(text) {
  return parser.parse(text, {}).flatMap((token, index, tokens) => {
    if (token.level || !token.map || token.nesting === -1) return [];
    const [start, end] = token.map;
    const heading = token.type === "heading_open";
    return [
      {
        start,
        end,
        depth: heading ? Number(token.tag[1]) : 0,
        title: heading ? tokens[index + 1].content : "",
        type: token.type,
      },
    ];
  });
}
