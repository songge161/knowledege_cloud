import test from "node:test";
import assert from "node:assert/strict";
import { status, match, record, day } from "../../src/features/study/study.js";
test("同日去重、跨日高频、过期及连续成功解除", () => {
  const events = [1, 1, 2, 3].map((day) => ({ day, kind: "忘记了" }));
  assert.equal(status(events, 3).label, "高频遗忘");
  assert.equal(status(events, 31).count, 2);
  for (const day of [4, 5, 6]) events.push({ day, kind: "记得" });
  assert.equal(status(events, 6).label, "已掌握");
  assert.equal(status(events, 6).count, 0);
});
test("换问法、确认意图与 FSRS 存储往返", () => {
  const item = { title: "缓存穿透", question: "什么是缓存穿透", events: [] };
  assert.equal(match("缓存穿透是什么来着？", [item]), item);
  assert.equal(match("缓存击穿", [item]), undefined);
  record(item, "深入了解");
  assert.equal(status(item.events).count, 0);
  record(item, "记得", new Date(2026, 10, 1));
  const restored = JSON.parse(JSON.stringify(item));
  record(restored, "困难", new Date(2026, 10, 5));
  assert.equal(restored.card.reps, 2);
});

test("撤销误判重放 FSRS，保留 V0 卡片调度", async () => {
  const { rebuildSchedule } = await import("../../src/features/study/study.js");
  const item = { events: [] };
  record(item, "记得", new Date(2026, 11, 1));
  const baseline = structuredClone(item.card);
  // 模拟 V0 记录，没有 V1 的回放基线。
  delete item.scheduleBaseline;
  record(item, "忘记了", new Date(2026, 11, 2));
  record(item, "记得", new Date(2026, 11, 5));
  item.events[1].voided = true;
  rebuildSchedule(item);
  assert.equal(item.card.reps, baseline.reps + 1);
  assert.equal(status(item.events, day(new Date(2026, 11, 5))).count, 0);
  item.events[2].voided = true;
  rebuildSchedule(item);
  assert.deepEqual(item.card, baseline);
});

test("删除一次自测自评会重算复习，保留其他评价", async () => {
  const { removeStudyEvents } =
    await import("../../src/features/study/study.js");
  const item = { events: [] };
  record(item, "记得", new Date(2026, 11, 1));
  record(item, "忘记了", new Date(2026, 11, 2), { quizId: "delete-this-set" });
  record(item, "困难", new Date(2026, 11, 4));
  removeStudyEvents(item, (event) => event.quizId === "delete-this-set");
  assert.deepEqual(
    item.events.map((e) => e.kind),
    ["记得", "困难"],
  );
  assert.equal(item.card.reps, 2);
  assert.equal(status(item.events, day(new Date(2026, 11, 4))).count, 0);
});
