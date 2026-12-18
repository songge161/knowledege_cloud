const questionExpressions =
  /是什么意思|什么意思|(?:的)?(?:读音|发音|释义)(?:是什么|是啥)|怎么(?:读|念|发音)|如何(?:读|念|发音)|什么是|是什么|为什么|怎么|如何|请问|解释一下|来着|请选择|下列|以下/gu;

function normalizedSource(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(
      /^(?:请(?:你)?解释|帮我解释|(?:please\s+)?(?:define|explain)\s+|what\s+(?:is|are)\s+)/u,
      "",
    )
    .replace(questionExpressions, "");
}

function compact(value) {
  return value.replace(/([a-z])(?:\+\+|#)|[^\p{L}\p{N}]/gu, (match, name) =>
    name ? match : "",
  );
}

function text(value) {
  const source = normalizedSource(String(value || "").slice(0, 420));
  const key = compact(source);
  const points = [...key];
  return {
    source,
    key,
    length: points.length,
    grams: new Set(
      points.slice(1).map((point, index) => points[index] + point),
    ),
  };
}

const wordSegmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : undefined;

function quotedTerms(source) {
  const terms = [];
  for (const match of source.matchAll(
    /「([^「」\n]{1,60})」|『([^『』\n]{1,60})』|“([^“”\n]{1,60})”|`([^`\n]{1,60})`|"([^"\n]{1,60})"/gu,
  )) {
    const term = compact(match.slice(1).find(Boolean));
    if (term) terms.push(term);
  }
  return terms;
}

function containsWholeTerm(term, phrase) {
  if (term.length < 2 || !phrase.key.includes(term.key)) return false;
  if (
    term.key !== phrase.key &&
    /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(phrase.source.trim())
  )
    return false;
  if (!phrase.words) {
    const words = wordSegmenter
      ? [...wordSegmenter.segment(phrase.source)]
          .filter((entry) => entry.isWordLike)
          .map((entry) => entry.segment)
      : phrase.source.match(/[\p{L}\p{N}]+/gu) || [];
    const symbolic = phrase.source.match(/\b[a-z](?:\+\+|#)/gu) || [];
    // A grammar expression can contain several dictionary words.
    const kana =
      phrase.source.match(/[\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu) ||
      [];
    phrase.words = new Set([
      ...words.map(compact),
      ...symbolic,
      ...kana,
      ...quotedTerms(phrase.source),
    ]);
  }
  return phrase.words.has(term.key);
}

function similarity(a, b) {
  if (!a.key || !b.key) return 0;
  if (a.key === b.key) return 1;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length < 4) return containsWholeTerm(shorter, longer) ? 0.78 : 0;
  if (
    longer.key.includes(shorter.key) &&
    /^[a-z][a-z0-9_]+$/u.test(shorter.source.trim()) &&
    !containsWholeTerm(shorter, longer)
  )
    return 0;
  if (longer.key.includes(shorter.key))
    return shorter.length / longer.length >= 0.3 ? 0.91 : 0.66;
  const overlap = [...b.grams].filter((pair) => a.grams.has(pair)).length;
  return (2 * overlap) / (a.grams.size + b.grams.size);
}

function focusQuestion(value) {
  const source = String(value || "").trim();
  const explicit = [
    ...source.matchAll(
      /(?:^|[。！？!?；;\n])\s*(?:(?:我的|用户的)?(?:问题|疑问)(?:是)?|我想问)\s*[：:]\s*/gu,
    ),
  ].at(-1);
  if (explicit) return source.slice(explicit.index + explicit[0].length);
  if (source.length <= 160 || !/[？?]$/u.test(source)) return source;
  const sentences = source.slice(-500, -1).split(/[。！？!?\n]+|\.\s+/u);
  const lastQuestion = sentences.length > 1 ? sentences.at(-1).trim() : "";
  return lastQuestion && lastQuestion.length <= 420 ? lastQuestion : source;
}

function namedIdentifiers(value) {
  const source = String(value || "")
    .normalize("NFKC")
    .toLowerCase();
  const groups = new Map();
  const collect = (group, name) => {
    if (!groups.has(group)) groups.set(group, new Set());
    groups.get(group).add(name);
  };
  const statusInContext =
    /(?:\bhttp(?:\s*(?:status(?:\s*code)?|状态码|响应码))?|状态码|响应码)\s*[:：]?\s*([1-5]\d{2}(?:\s*(?:[、,，/]|和|与|或|and\b|or\b|vs\.?)\s*(?:http\s*)?[1-5]\d{2})*)(?!\d)/gu;
  for (const [, codes] of source.matchAll(statusInContext))
    for (const code of codes.match(/[1-5]\d{2}/gu))
      collect("http-status", code);
  for (const [, code] of source.matchAll(
    /(?<!\d)([1-5]\d{2})\s*(?:http\s*)?(?:状态码|响应码)/gu,
  ))
    collect("http-status", code);
  for (const [identifier] of source.matchAll(/\b[a-z_]\w*(?:\.[a-z_]\w*)+/gu)) {
    const member = identifier.split(".").slice(-2);
    collect("member:" + member[0], member[1]);
  }
  for (const [language, base] of source.matchAll(
    /\b([cf])(?:\+\+|#)?(?=$|[^\w+#])/gu,
  ))
    collect("language:" + base, language);
  return groups;
}

function hasDifferentIdentifiers(query, card) {
  for (const [group, terms] of query) {
    const known = card.get(group);
    if (known && ![...terms].some((term) => known.has(term))) return true;
  }
  return false;
}

function explicitAliases(answer) {
  return String(answer || "")
    .slice(0, 1200)
    .split("\n")
    .flatMap((line) => {
      const plain = line
        .trim()
        .replace(/^(?:[-+*]\s+|\d+\.\s+)/u, "")
        .replace(/\*\*|__/gu, "");
      const value = plain.match(
        /^(?:别名|又名|又称|也叫|英文名|aliases?|also known as)\s*[:：]\s*(.+)$/iu,
      )?.[1];
      return value ? value.split(/[、,，;；|]/u) : [];
    })
    .map((value) => value.trim())
    .filter(
      (value) =>
        value &&
        value.length <= 60 &&
        !/^(?:无|暂无|none|n\/a)[。.]?$/iu.test(value),
    )
    .slice(0, 8);
}

const thresholds = { strict: 0.76, balanced: 0.55, broad: 0.48 };

export function matchingPreferences(values = {}) {
  return {
    matchMode: Object.hasOwn(thresholds, values?.matchMode)
      ? values.matchMode
      : "balanced",
    matchLimit: [1, 3, 5].includes(Number(values?.matchLimit))
      ? Number(values.matchLimit)
      : 3,
  };
}

// Read only labeled values and a headword's parenthesized reading, never example sentences.
function lookupTerms(card) {
  const lines = String(card.answer || "")
    .slice(0, 1200)
    .replace(/\*\*|__/gu, "")
    .trim()
    .split("\n");
  const terms = new Set();
  const heading = lines[0]
    .normalize("NFKC")
    .match(/^(.+?)\s*\(([\p{Script=Hiragana}\p{Script=Katakana}ー]+)\)$/u);
  if (
    heading &&
    [card.title, card.question].some(
      (value) => value?.trim() === heading[1].trim(),
    )
  )
    terms.add(heading[2]);
  for (const line of lines) {
    const fields = line.match(
      /^\s*(?:[-*•]\s*)?(?:读音|假名|释义|含义|读法|reading|meaning|pronunciation)\s*[:：]\s*(.+)$/iu,
    );
    if (!fields) continue;
    for (const value of fields[1].split(/[、,，;；]/u)) {
      const term = value.trim().replace(/[。.]$/u, "");
      if (term.length >= 2 && term.length <= 40) terms.add(term);
    }
  }
  return [...terms].map(text);
}

const profiles = new WeakMap();
function profile(card) {
  let saved = profiles.get(card);
  if (!saved) {
    const aliases = [
      ...explicitAliases(card.answer),
      ...(card.events || [])
        .filter(
          (event) =>
            !event.voided &&
            event.question &&
            ["忘记了", "只是确认"].includes(event.kind),
        )
        .slice(-12)
        .map((event) => event.question),
    ].map(text);
    const title = String(card.title || "").slice(0, 420);
    const question = focusQuestion(card.question).slice(0, 420);
    saved = {
      prompts: [text(title), text(question), ...aliases],
      lookup: lookupTerms(card),
      terms: [
        ...new Set(
          quotedTerms(
            (title + "\n" + question).normalize("NFKC").toLowerCase(),
          ),
        ),
      ].map((key) => ({ key, length: [...key].length })),
      aliases,
      identifiers: namedIdentifiers(title + "\n" + question),
      answer: compact(
        normalizedSource(String(card.answer || "").slice(0, 1200)),
      ),
    };
    profiles.set(card, saved);
  }
  return saved;
}

function rank(draft, cards, { scope, reverseLookup = false } = {}) {
  const prompts = [draft.title || "", focusQuestion(draft.question)]
    .filter(Boolean)
    .map((value) => ({
      ...text(value),
      identifiers: namedIdentifiers(value.slice(0, 420)),
    }));
  const answer = compact(
    normalizedSource(String(draft.answer || "").slice(0, 1200)),
  );
  return cards
    .filter((card) => card.id !== draft.id || draft.id == null)
    .map((card) => {
      const existing = profile(card);
      let score = 0;
      let reason = "";
      let matchedTerms = 0;
      let context = 0;
      function evidence(value, label) {
        if (value > score) {
          score = value;
          reason = label;
        }
      }
      let compatible = !prompts.length;
      for (const prompt of prompts) {
        if (hasDifferentIdentifiers(prompt.identifiers, existing.identifiers)) {
          if (
            existing.aliases.some(
              (alias) => alias.key && alias.key === prompt.key,
            )
          )
            evidence(1, "已知问法");
          continue;
        }
        compatible = true;
        let count = 0;
        for (const term of existing.terms) {
          if (prompt.key === term.key || containsWholeTerm(term, prompt)) {
            count++;
            evidence(prompt.key === term.key ? 0.99 : 0.92, "术语命中");
          }
        }
        matchedTerms = Math.max(matchedTerms, count);
        if (reverseLookup) {
          for (const term of existing.lookup) {
            if (term.key === prompt.key || containsWholeTerm(term, prompt))
              evidence(0.89, "读音或释义命中");
          }
        }
        for (const [index, known] of existing.prompts.entries()) {
          evidence(
            similarity(prompt, known),
            index === 0 ? "标题相似" : index === 1 ? "题面相似" : "已知问法",
          );
        }
        if (score > 0) {
          // Extra wording such as “忠告” distinguishes cards that share the same term.
          let overlap = 0;
          for (const gram of prompt.grams) {
            if (
              existing.prompts[0].grams.has(gram) ||
              existing.prompts[1].grams.has(gram)
            )
              overlap++;
          }
          context = Math.max(context, overlap / Math.max(1, prompt.grams.size));
        }
      }
      if (compatible && answer.length >= 32 && answer === existing.answer)
        evidence(0.95, "答案相同");
      const nearby = Boolean(
        scope &&
        scope !== "待分类" &&
        card.subjects?.some(
          (path) => path === scope || path.startsWith(scope + " / "),
        ),
      );
      return {
        card,
        score,
        reason,
        matchedTerms,
        context,
        nearby,
        compatible: compatible || score > 0,
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.matchedTerms - a.matchedTerms ||
        b.context - a.context ||
        Number(b.nearby) - Number(a.nearby),
    );
}

export function similarCards(draft, cards, limit = 3) {
  return rank(draft, cards)
    .filter(({ score }) => score >= 0.55)
    .slice(0, limit)
    .map(({ card }) => card);
}

export function questionMatches(question, cards, preferences, scope) {
  const { matchMode, matchLimit } = matchingPreferences(preferences);
  return rank({ question }, cards, { scope, reverseLookup: true })
    .filter(({ score }) => score >= thresholds[matchMode])
    .slice(0, matchLimit)
    .map(({ card, reason }) => ({ ...card, matchReason: reason }));
}

const excerpt = (value, length) =>
  String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, length);

export function semanticCandidates(question, cards, scope) {
  const focusedQuestion = focusQuestion(question);
  const candidates = rank({ question }, cards, { scope, reverseLookup: true })
    .filter(
      ({ card, score, compatible }) =>
        compatible &&
        (score > 0 ||
          !scope ||
          scope === "待分类" ||
          (card.subjects || []).some(
            (path) =>
              path === scope ||
              path.startsWith(scope + " / ") ||
              scope.startsWith(path + " / "),
          )),
    )
    .slice(0, 6)
    .map(({ card }) => card);
  return {
    candidates,
    payload: {
      question: excerpt(focusedQuestion, 300),
      concepts: candidates.map((card, index) => ({
        number: index + 1,
        title: excerpt(card.title, 48),
        question: excerpt(focusQuestion(card.question), 100),
      })),
    },
  };
}
