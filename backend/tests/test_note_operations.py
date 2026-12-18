import base64
import io
import json
import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from knowledge_cloud import storage
from knowledge_cloud.app import app


class NoteOperationsTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        env = patch.dict(os.environ, {"HCC_DATABASE": str(Path(directory.name) / "test.sqlite3")})
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app, raise_server_exceptions=False)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.book = self.client.post("/api/notebooks", json={"name": "测试卡片"}).json()["id"]
        self.material_book = self.client.post("/api/notebooks", json={"name": "测试资料"}).json()["id"]
        self.note = self.create(self.material_book, "来源笔记", "初始正文")
        self.cards = [self.create(self.book, name, self.card_body(name, "原分类")) for name in ("甲", "乙")]
        self.settings = self.create(self.book, "知识云设置", self.settings_body("原分类"))

    def card_body(self, title, scope):
        return json.dumps({"schema": "homecc-v1", "title": title,
                           "subjects": [scope, "另一个学科"], "sourceNoteId": self.note["id"],
                           "events": [{"id": "review"}]}, ensure_ascii=False)

    def settings_body(self, scope, book=None):
        return json.dumps({"schema": "homecc-settings-v1", "settings": {
            "subjects": ["原分类", "目标分类"],
            "noteLocations": {self.note["id"]: {"scope": scope, "book": book or self.material_book}},
        }}, ensure_ascii=False)

    def create(self, book, title, content):
        response = self.client.post("/api/notes", json={"notebook_id": book, "title": title, "content": content})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def update(self, note, **extra):
        return self.client.put("/api/notes/" + note["id"], json=extra)

    def current(self, note):
        return self.client.get("/api/notes/" + note["id"]).json()

    def test_mark_revision_and_cleanup(self):
        path = "/api/notes/" + self.note["id"] + "/annotations"
        self.assertEqual(self.client.get(path).json(), {"revision": 0, "items": []})
        ref = self.create(self.material_book, "引用原文", "内容")
        change = {
            "expectedUpdated": self.note["updated"], "revision": 0, "id": "m1",
            "mark": {"field": "content", "start": 0, "unique": True,
                     "quote": "初始", "before": "", "after": "正文",
                     "color": "mint", "comment": "记住", "references": [ref["id"], ref["id"]]},
        }
        result = self.client.put(path, json=change)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["items"][0]["references"],
                         [{"id": ref["id"], "title": "引用原文"}])
        self.assertEqual(self.current(self.note), self.note)
        self.assertEqual(self.client.put(path, json=change).status_code, 409)
        change["revision"] = 1
        change["mark"]["references"] = [self.settings["id"]]
        self.assertEqual(self.client.put(path, json=change).status_code, 422)
        self.update(self.note, expectedUpdated=self.note["updated"], content="新正文")
        change["mark"] = None
        self.assertEqual(self.client.put(path, json=change).status_code, 409)
        self.assertEqual(self.client.get(path).json(), result.json())
        self.client.delete("/api/notes/" + self.note["id"])
        with storage.transaction() as db:
            self.assertIsNone(db.execute("SELECT 1 FROM reading_marks").fetchone())

    def test_annotation_mixes_cards_and_notes_without_copying_bodies(self):
        card = self.cards[0]
        path = "/api/notes/" + self.cards[1]["id"] + "/annotations"
        change = {
            "expectedUpdated": self.cards[1]["updated"], "revision": 0, "id": "m1",
            "mark": {"field": "answer", "start": 0, "unique": True,
                     "quote": "乙", "before": "", "after": "", "color": "mint",
                     "comment": "", "references": [card["id"], self.note["id"], card["id"]]},
        }
        expected = [{"id": card["id"], "kind": "card", "title": "甲"},
                    {"id": self.note["id"], "title": "来源笔记"}]
        self.client.put(path, json=change).raise_for_status()
        self.assertEqual(self.client.get(path).json()["items"][0]["references"], expected)
        self.assertEqual(self.current(card), card)
        self.client.delete("/api/notes/" + card["id"]).raise_for_status()
        change["revision"] = 1
        change["mark"]["comment"] = "仍可编辑"
        result = self.client.put(path, json=change)
        self.assertEqual(result.json()["items"][0]["references"], expected)
        change["revision"] = 2
        change["mark"]["references"] = [self.note["id"]]
        self.client.put(path, json=change).raise_for_status()
        change["revision"] = 3
        change["mark"]["references"] = [card["id"]]
        self.assertEqual(self.client.put(path, json=change).status_code, 422)

    def batch(self, key):
        return {"operationId": key, "notebookId": self.book, "updates": [
            *[{"id": row["id"], "expectedUpdated": row["updated"],
               "content": self.card_body(row["title"], "目标分类")} for row in self.cards],
            {"id": self.settings["id"], "expectedUpdated": self.settings["updated"],
             "content": self.settings_body("目标分类")},
        ]}

    def submit(self, payload):
        return self.client.post("/api/notes/transaction", json=payload)

    def test_reading_group_reference_lifetime_and_backup(self):
        passage = "原文开始。" + "完整阅读材料。" * 1200 + "原文结束。"
        questions = [
            {"uid": str(i), "type": "reading", "passage": passage, "question": f"第{i}题",
             "options": ["甲", "乙", "丙"], "correct": [1], "evidence": "原文结束。"}
            for i in range(1, 6)
        ]
        body = json.dumps({"schema": "homecc-scope-quiz-v1", "quiz": {"id": "test", "questions": questions}})
        paper = self.create(self.book, "阅读", body)
        self.assertEqual(self.create(self.book, "阅读", body)["id"], paper["id"])
        mistakes = [{"question": questions[i]} for i in (1, 3)]
        saved = json.dumps({"schema": "homecc-settings-v1", "settings": {"mistakes": mistakes}})
        self.assertEqual(self.update(self.settings, expectedUpdated=self.settings["updated"], content=saved).status_code, 200)
        with storage.transaction() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM quiz_assets").fetchone()[0], 6)
        self.client.delete("/api/notes/" + paper["id"]).raise_for_status()
        with storage.transaction() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM quiz_assets").fetchone()[0], 3)
            backup = storage.database_path().with_name("restore.sqlite3")
            with storage.transaction(backup) as target:
                db.backup(target)
        with storage.transaction(backup) as restored:
            settings = storage.get(restored, "note", self.settings["id"])
            self.assertEqual(json.loads(settings["content"])["settings"]["mistakes"], mistakes)
        self.client.delete("/api/notes/" + self.settings["id"]).raise_for_status()
        with storage.transaction() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM quiz_assets").fetchone()[0], 0)

    def test_question_image_is_shared_until_the_last_reference_is_removed(self):
        stream = io.BytesIO()
        Image.new("RGB", (32, 12), "white").save(stream, "JPEG")
        question = {"uid": "a", "type": "written", "question": "内容", "answer": "答案",
                    "image": "data:image/jpeg;base64," + base64.b64encode(stream.getvalue()).decode()}
        doc = {"schema": "homecc-settings-v1", "settings": {"mistakes": [{"question": question}]}}
        updated = self.update(self.settings, expectedUpdated=self.settings["updated"], content=json.dumps(doc))
        updated.raise_for_status()
        ref = json.loads(updated.json()["content"])["settings"]["mistakes"][0]["question"]
        digest = ref["image"]
        url = "/api/quiz/images/" + digest
        self.assertEqual(self.client.get(url).content, stream.getvalue())
        self.assertNotIn("base64", updated.text)
        paper = self.create(self.book, "题图", json.dumps({
            "schema": "homecc-scope-quiz-v1", "quiz": {"id": "reuse", "questions": [ref]}}))
        for invalid in ("https://example.org/img", "data:image/jpeg;base64,AAAA", "1" * 64):
            question["image"] = invalid
            result = self.update(self.settings, expectedUpdated=updated.json()["updated"], content=json.dumps(doc))
            self.assertIn(result.status_code, (404, 422))
        self.assertEqual(self.current(self.settings), updated.json())
        self.client.delete("/api/notes/" + self.settings["id"]).raise_for_status()
        self.assertEqual(self.client.get(url).content, stream.getvalue())
        self.client.delete("/api/notes/" + paper["id"]).raise_for_status()
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_expected_version_required_and_title_only_cannot_overwrite(self):
        note = self.note
        for value in (None, "", "   ", 12):
            with self.subTest(value=value):
                body = {} if value is None else {"expectedUpdated": value}
                self.assertEqual(self.update(note, title="旧标题", **body).status_code, 422)
                self.assertEqual(self.current(note), note)
        newer = self.update(note, expectedUpdated=note["updated"], content="新版正文").json()
        self.assertNotEqual(note["updated"], newer["updated"])
        self.assertEqual(self.update(note, expectedUpdated=note["updated"], title="旧窗口标题").status_code, 409)
        self.assertEqual(self.current(note), newer)
        self.assertEqual(self.update({"id": "note:missing"}, expectedUpdated=note["updated"], title="未建立").status_code, 404)
        merged = self.update(note, expectedUpdated=newer["updated"], title="合并名称").json()
        self.assertEqual(merged["content"], "新版正文")
        self.assertNotIn("expectedUpdated", merged)

    def test_two_competing_updates_share_only_one_success(self):
        def save(name):
            return self.update(self.note, expectedUpdated=self.note["updated"], title=name).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(save, ["A", "B"])), [200, 409])

    def test_each_failed_write_rolls_back_and_same_request_can_be_retried(self):
        for bad_row in (*self.cards, self.settings):
            with self.subTest(note=bad_row["id"]):
                request = self.batch("failure-" + bad_row["id"].split(":")[1])
                with storage.transaction(write=True) as db:
                    db.execute(
                        f"CREATE TRIGGER inject_failure BEFORE UPDATE ON objects "
                        f"WHEN NEW.id = '{bad_row['id']}' "
                        "BEGIN SELECT RAISE(ABORT, 'injected'); END"
                    )
                self.assertEqual(self.submit(request).status_code, 500)
                self.assertEqual([self.current(row) for row in self.cards], self.cards)
                self.assertEqual(self.current(self.settings), self.settings)
                with storage.transaction(write=True) as db:
                    self.assertIsNone(db.execute("SELECT 1 FROM note_operations").fetchone())
                    db.execute("DROP TRIGGER inject_failure")
        request = self.batch("committed")
        first = self.submit(request)
        self.assertEqual(first.status_code, 200, first.text)
        snapshot = [self.current(row) for row in (*self.cards, self.settings)]
        self.assertEqual(self.submit(request).json(), first.json())
        self.assertEqual([self.current(row) for row in (*self.cards, self.settings)], snapshot)
        self.assertEqual([json.loads(row["content"])["subjects"][0] for row in snapshot[:2]], ["目标分类"] * 2)
        self.assertEqual(self.current(self.note), self.note)
        request["updates"][0]["title"] = "不同的请求"
        self.assertEqual(self.submit(request).status_code, 409)

    def test_stale_or_invalid_ownership_cannot_commit_any_changes(self):
        request = self.batch("stale")
        newer = self.update(self.settings, expectedUpdated=self.settings["updated"], title="另一窗口").json()
        self.assertEqual(self.submit(request).status_code, 409)
        self.assertEqual([self.current(row) for row in self.cards], self.cards)
        request = self.batch("wrong-book")
        request["updates"][-1].update(expectedUpdated=newer["updated"], content=self.settings_body("目标分类", self.book))
        self.assertEqual(self.submit(request).status_code, 409)
        self.assertEqual(self.current(self.settings), newer)
        self.assertEqual([self.current(row) for row in self.cards], self.cards)

    def remove_legacy_owners(self, *notes):
        with storage.transaction(write=True) as db:
            db.executemany(
                "UPDATE objects SET body = json_remove(body, '$.notebook_id') WHERE id = ?",
                [(note["id"],) for note in notes],
            )

    def test_legacy_cards_settings_and_source_note_use_existing_memberships(self):
        self.remove_legacy_owners(*self.cards, self.settings, self.note)
        original_source = self.current(self.note)
        request = self.batch("legacy-membership")
        first = self.submit(request)
        self.assertEqual(first.status_code, 200, first.text)
        for card in self.cards:
            self.assertEqual(json.loads(self.current(card)["content"])["subjects"][0], "目标分类")
        settings = json.loads(self.current(self.settings)["content"])["settings"]
        self.assertEqual(settings["noteLocations"][self.note["id"]]["scope"], "目标分类")
        self.assertEqual(self.current(self.note), original_source)
        self.assertEqual(self.submit(request).json(), first.json())

    def test_missing_owner_does_not_allow_foreign_or_shared_legacy_notes(self):
        foreign = self.create(self.material_book, "外部卡片", self.card_body("外部卡片", "原分类"))
        self.remove_legacy_owners(foreign)
        request = self.batch("foreign-legacy")
        request["updates"][1] = {
            "id": foreign["id"], "expectedUpdated": foreign["updated"],
            "content": self.card_body("外部卡片", "目标分类"),
        }
        self.assertEqual(self.submit(request).status_code, 422)
        with storage.transaction(write=True) as db:
            storage.link(db, self.book, foreign["id"])
        self.assertEqual(self.submit(request).status_code, 422)
        self.assertEqual(self.current(self.cards[0]), self.cards[0])
        self.assertEqual(self.current(self.settings), self.settings)

    def test_explicit_owner_requires_a_matching_membership(self):
        with storage.transaction(write=True) as db:
            db.execute(
                "DELETE FROM books WHERE book_id = ? AND object_id = ?",
                (self.book, self.cards[1]["id"]),
            )
        self.assertEqual(self.submit(self.batch("missing-link")).status_code, 422)
        self.assertEqual(self.current(self.cards[0]), self.cards[0])

    def test_new_settings_are_created_once_with_the_other_updates(self):
        self.client.delete("/api/notes/" + self.settings["id"])
        request = self.batch("new-settings")
        request["newSettings"] = self.settings_body("目标分类")
        request["updates"].pop()
        first = self.submit(request)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(self.submit(request).json(), first.json())
        self.assertEqual(self.current(first.json()["settings"])["content"], request["newSettings"])
        self.assertEqual(self.client.post("/api/notes", json={
            "notebook_id": self.book, "title": "知识云设置", "content": request["newSettings"],
        }).status_code, 409)


if __name__ == "__main__":
    unittest.main()
