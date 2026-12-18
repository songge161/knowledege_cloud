const memory = new Map();

export function readStoredCardDraft(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    return JSON.parse(sessionStorage.getItem(key));
  } catch {
    return null;
  }
}

export function storeCardDraft(key, draft) {
  memory.set(key, draft);
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {}
}

export function clearCardDraft(key) {
  memory.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch {}
}

function formDraft(form) {
  const data = new FormData(form);
  return {
    title: data.get("title"),
    q: data.get("q"),
    a: data.get("a"),
    subjects: data.getAll("subjects"),
    relations: data.getAll("relations"),
  };
}

export function bindCardDraft(form, key, remoteUpdated) {
  let initial = JSON.stringify(formDraft(form));
  const previous = readStoredCardDraft(key);
  let version = previous ? previous.remoteUpdated : remoteUpdated;
  if (previous) {
    for (const name of ["title", "q", "a"])
      form.elements[name].value = previous[name];
    for (const name of ["subjects", "relations"]) {
      for (const input of form.querySelectorAll(`[name="${name}"]`)) {
        input.checked = previous[name].includes(input.value);
        if (input.checked && input.closest("details"))
          input.closest("details").open = true;
      }
    }
  }
  const update = () => {
    const draft = formDraft(form);
    if (JSON.stringify(draft) === initial) {
      clearCardDraft(key);
      return;
    }
    storeCardDraft(key, { ...draft, remoteUpdated: version });
  };
  form.addEventListener("input", update);
  return {
    key,
    restored: Boolean(previous),
    dirty: () => JSON.stringify(formDraft(form)) !== initial,
    update,
    get remoteUpdated() {
      return version;
    },
    rebase(remote) {
      version = remote.remoteUpdated;
      initial = JSON.stringify({
        title: remote.title,
        q: remote.question,
        a: remote.answer,
        subjects: remote.subjects,
        relations: remote.relations,
      });
      update();
    },
  };
}
