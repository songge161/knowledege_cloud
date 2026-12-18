// Adapted from Open Notebook's markdown-editor.tsx (ef2ef53, MIT).
// See LICENSE.open-notebook in this directory.
import React, {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import MDEditor, { EditorContext } from "@uiw/react-md-editor";
import {
  getCommands,
  getExtraCommands,
} from "@uiw/react-md-editor/commands-cn";
import "./editor.css";
import { attachMarks } from "./reading-marks.js";
import { showNoteReference } from "./references.js";
import { notebookMarkup } from "../../shared/markdown.js";

const viewLabels = {
  edit: "编辑",
  live: "双栏预览",
  preview: "阅读预览",
};
const modeKey = "homecc-notebook-view";
let savedMode;
try {
  const mode = localStorage.getItem(modeKey);
  if (Object.hasOwn(viewLabels, mode)) savedMode = mode;
} catch {}

// Read the actual editor state so toolbar and keyboard changes behave alike.
function ModeButton({ command, disabled, activate, initial }) {
  const { preview } = useContext(EditorContext);
  const active = preview === command.value;
  const previous = useRef(initial);
  useLayoutEffect(() => {
    if (preview === previous.current) return;
    previous.current = preview;
    if (!active) return;
    savedMode = preview;
    try {
      localStorage.setItem(modeKey, preview);
    } catch {}
  }, [active, preview, initial]);
  return (
    <button
      type="button"
      {...command.buttonProps}
      data-name={command.name}
      aria-pressed={active}
      disabled={disabled}
      onClick={() => activate(command)}
    >
      {command.icon}
    </button>
  );
}

const writingCommands = getCommands();
const viewCommands = getExtraCommands().map((command) => {
  const label =
    viewLabels[command.value] ||
    (command.keyCommand === "fullscreen" ? "切换全屏" : null);
  return label
    ? {
        ...command,
        buttonProps: {
          ...command.buttonProps,
          title: label,
          "aria-label": label,
        },
      }
    : command;
});

// The editor rerenders on every click. Keep the selected DOM range and marks intact.
const ReadingPreview = React.memo(function ReadingPreview({
  html,
  links,
  record,
}) {
  const article = useRef(null);
  useLayoutEffect(() => {
    if (!record) return;
    const toolbar = article.current
      .closest("#notebook-form")
      ?.querySelector(".notebook-toolbar");
    if (toolbar)
      return attachMarks(toolbar, record, { content: article.current });
  }, [record, html]);
  return (
    <article
      ref={article}
      className="markdown"
      onClick={(event) => {
        const id = event.target.closest("[data-note-ref]")?.dataset.noteRef;
        const ref = links.find((item) => item.id === id);
        if (ref) void showNoteReference(ref);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

function MarkdownEditor({
  initialValue,
  onChange,
  references,
  height,
  fieldName,
  notebook,
  newNote,
  markRecord,
}) {
  const [value, setValue] = useState(initialValue);
  const [initialMode] = useState(() => {
    const fallback = window.matchMedia("(max-width: 760px)").matches
      ? "edit"
      : "live";
    if (!notebook || !savedMode) return fallback;
    return newNote && savedMode === "preview" ? "edit" : savedMode;
  });
  const { html, links } = useMemo(
    () => notebookMarkup(value, references),
    [value, references],
  );
  return (
    <>
      {links.length > 0 && (
        <div className="note-links">
          <span>引用资料 · {links.length}</span>
          {links.map((ref) => (
            <button
              type="button"
              className="note-link"
              key={ref.id}
              title={ref.scope || ref.title}
              onClick={() => showNoteReference(ref)}
            >
              {ref.title || "未命名资料"}
            </button>
          ))}
        </div>
      )}
      <MDEditor
        value={value}
        onChange={(next = "") => {
          setValue(next);
          onChange?.(next);
        }}
        data-color-mode="light"
        preview={initialMode}
        commands={writingCommands}
        extraCommands={viewCommands}
        height={height}
        visibleDragbar={false}
        textareaProps={{
          name: fieldName || undefined,
          "aria-label": "笔记正文",
          placeholder: "在这里写笔记，支持 Markdown…",
          spellCheck: false,
        }}
        components={{
          toolbar: (command, disabled, activate) =>
            notebook && command.keyCommand === "preview" ? (
              <ModeButton
                command={command}
                disabled={disabled}
                activate={activate}
                initial={initialMode}
              />
            ) : null,
          preview: () => (
            <ReadingPreview
              html={html}
              links={links}
              record={value === initialValue ? markRecord : null}
            />
          ),
        }}
      />
    </>
  );
}

export function mountMarkdownEditor(
  host,
  {
    initialValue = "",
    references = [],
    height = 420,
    fieldName = "content",
    notebook = false,
    newNote = false,
    markRecord,
    onChange,
  } = {},
) {
  const root = createRoot(host);
  root.render(
    <MarkdownEditor
      initialValue={initialValue}
      references={references}
      height={height}
      fieldName={fieldName}
      notebook={notebook}
      newNote={newNote}
      markRecord={markRecord}
      onChange={onChange}
    />,
  );
  return () => root.unmount();
}
