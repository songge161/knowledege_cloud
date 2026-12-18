import assert from "node:assert/strict";
import test from "node:test";
import {
  linkedNoteId,
  noteLocationsFollowingCards,
} from "../../src/features/notebook/placement.js";

test("笔记来源只匹配直接制卡或同轮保存，不把阅览引用认作来源", () => {
  assert.equal(linkedNoteId({ sourceNoteId: "note:direct" }), "note:direct");
  assert.equal(
    linkedNoteId(
      { sourceTurn: "chat:demo:0" },
      { "chat:demo:0": "note:answer" },
    ),
    "note:answer",
  );
  assert.equal(
    linkedNoteId({ references: [{ id: "note:legacy", title: "旧笔记" }] }),
    "note:legacy",
  );
  assert.equal(
    linkedNoteId({
      references: [{ id: "note:cite", title: "资料", kind: "note" }],
    }),
    undefined,
  );
});

test("同目录的关联卡片一致迁移时保留笔记原始标识和资料库", () => {
  const note = {
    id: "note:tree",
    scope: "数据结构",
    book: "notebook:material",
  };
  const cards = ["card:one", "card:two"].map((id) => ({
    id,
    sourceNoteId: note.id,
    subjects: ["数据结构", "其他"],
  }));
  const moves = cards.map(({ id }) => ({
    id,
    from: ["数据结构"],
    to: "数据结构 / 二叉树",
  }));
  assert.deepEqual(noteLocationsFollowingCards([note], cards, moves), {
    "note:tree": { scope: "数据结构 / 二叉树", book: "notebook:material" },
  });
  assert.deepEqual(noteLocationsFollowingCards([note], cards, [moves[0]]), {});
  assert.deepEqual(
    noteLocationsFollowingCards([note], cards, [
      moves[0],
      { ...moves[1], to: "数据结构 / 查找" },
    ]),
    {},
  );
});
