import { esc, icon, button } from "../../shared/dom.js";

export function similarQuestionPanel(cards, suffix = "", showControls = true) {
  const [first] = cards;
  const chooseTarget = showControls && cards.length > 1;
  const prefix = suffix === "" ? "intent:" : "turn-intent:" + suffix + ":";
  return `<section class="similar-question" aria-label="相似知识点">
    <header>${icon("layers")}<strong>可能已收录</strong>${showControls && suffix === "" ? button("dismiss", "忽略提示") : ""}</header>
    <ul>${cards
      .map(
        (card) => `<li>
      ${button("detail:" + card.id, esc(card.title), "similar-card-link")}
      <small>${[card.matchReason, ...card.subjects].filter(Boolean).map(esc).join(" · ")}</small>
      ${chooseTarget ? `<label class="similar-target"><input type="radio" name="similar-target-${esc(suffix || "draft")}" value="${esc(card.id)}" aria-label="选择 ${esc(card.title)}"> 为此卡记录意图</label><small class="similar-question-text">${esc(card.question)}</small>` : ""}</li>`,
      )
      .join("")}</ul>
    ${
      showControls
        ? `<div class="similar-intent" data-prefix="${esc(prefix)}" ${chooseTarget ? "hidden" : ""}>
      ${["忘记了", "深入了解", "只是确认"]
        .map((kind) =>
          chooseTarget
            ? `<button type="button" class="outline" data-intent-kind="${kind}">${kind}</button>`
            : button(prefix + kind + ":" + first.id, kind, "outline"),
        )
        .join("")}
    </div>`
        : ""
    }
  </section>`;
}

const fingerprints = new WeakMap();

export function paintDuplicateWarning(panel, draft, matches) {
  const fingerprint = JSON.stringify(
    matches.length
      ? [
          draft.title,
          draft.question,
          draft.answer,
          matches.map(({ id, title, question }) => [id, title, question]),
        ]
      : [],
  );
  if (fingerprints.get(panel) !== fingerprint) {
    fingerprints.set(panel, fingerprint);
    panel.innerHTML = matches.length
      ? `<section class="duplicate-warning">
      <strong>发现可能重复的知识点</strong>
      <ul>${matches
        .map(
          (card) => `<li><details>
        <summary>${esc(card.title)} <small>${esc(card.subjects.join(" · "))}</small></summary>
        <p>${esc(card.question)}</p>${card.answer ? `<small>${esc(card.answer.slice(0, 200))}</small>` : ""}
      </details></li>`,
        )
        .join("")}</ul>
      <label class="duplicate-confirm"><input type="checkbox"> 我确认仍要另存</label>
    </section>`
      : "";
  }
  return !matches.length || panel.querySelector("input").checked;
}
