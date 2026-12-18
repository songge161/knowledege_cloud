import { similarCards } from "../knowledge/similarity.js";
import { createEmptyCard, fsrs } from "ts-fsrs";
const scheduler = fsrs();
export function day(date = new Date()) {
  return (
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
  );
}
export function status(events, today = day()) {
  const outcomes = new Map();
  for (const e of events) {
    if (e.voided || e.day > today) continue;
    if (!["忘记了", "困难", "记得", "简单"].includes(e.kind)) continue;
    outcomes.set(
      e.day,
      outcomes.get(e.day) === false ? false : e.kind !== "忘记了",
    );
  }
  let streak = 0,
    failures = [];
  for (const [when, ok] of [...outcomes].sort(([a], [b]) => a - b)) {
    if (ok) {
      streak++;
      if (streak >= 3) failures = [];
    } else {
      streak = 0;
      if (when > today - 30) failures.push(when);
    }
  }
  return {
    count: failures.length,
    label:
      failures.length >= 3
        ? "高频遗忘"
        : streak >= 3
          ? "已掌握"
          : outcomes.size
            ? "待巩固"
            : "待验证",
  };
}
export function rankByForgetting(items, now = new Date()) {
  return items
    .map((item) => ({
      item,
      recall:
        item.card?.last_review && item.card.stability > 0
          ? scheduler.get_retrievability(item.card, now, false)
          : 1,
      failures: status(item.events, day(now)).count,
      due: item.card?.due ? new Date(item.card.due).getTime() : Infinity,
    }))
    .sort(
      (a, b) => a.recall - b.recall || b.failures - a.failures || a.due - b.due,
    )
    .map(({ item }) => item);
}

export function record(item, kind, now = new Date(), detail = {}) {
  if (item.scheduleBaseline === undefined) {
    item.scheduleBaseline = {
      card: item.card || null,
      offset: item.events.length,
    };
  }
  item.events.push({
    ...detail,
    id: crypto.randomUUID(),
    kind,
    day: day(now),
    at: now.toISOString(),
  });
  rebuildSchedule(item);
}
export function rebuildSchedule(item) {
  const baseline = item.scheduleBaseline;
  if (!baseline) return;
  let card = baseline.card ? structuredClone(baseline.card) : null;
  for (const event of item.events.slice(baseline.offset)) {
    if (event.voided) continue;
    const rating = ["忘记了", "困难", "记得", "简单"].indexOf(event.kind) + 1;
    if (rating) {
      const time = new Date(event.at);
      card = scheduler.repeat(card || createEmptyCard(time), time)[rating].card;
    }
  }
  item.card = card;
}
export function removeStudyEvents(item, shouldRemove) {
  const original = item.events;
  item.events = original.filter((event) => !shouldRemove(event));
  if (item.scheduleBaseline) {
    item.scheduleBaseline.offset = original
      .slice(0, item.scheduleBaseline.offset)
      .filter((event) => !shouldRemove(event)).length;
    rebuildSchedule(item);
  }
}
export function match(question, items) {
  return similarCards({ question }, items, 1)[0];
}
