import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from knowledge_cloud import storage
from knowledge_cloud.app import app
from knowledge_cloud.prompt_history import DRAFT_PREFIX, EXTRACT_PREFIX, POLISH_PREFIX


def stored_request(prefix, instructions):
    payload = json.dumps(
        {"instructions": instructions, "source": {"q": "原始资料正文", "a": "原文"}},
        ensure_ascii=False,
    )
    return prefix + "\n" + payload


class PromptHistoryTest(unittest.TestCase):
    def test_returns_only_authored_instructions_from_the_requested_notebook(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(
            os.environ, HCC_DATABASE=str(Path(directory) / "prompt-history.sqlite3")
        ), TestClient(app) as client:
            book = client.post("/api/notebooks", json={"name": "当前笔记本"}).json()
            other = client.post("/api/notebooks", json={"name": "其他笔记本"}).json()

            def store_session(owner, message, answered=True):
                messages = [{"type": "human", "content": message}]
                if answered:
                    messages.append({"type": "ai", "content": "模型的完整结果"})
                with storage.transaction(write=True) as db:
                    session = storage.store(db, "chat_session", {
                        "notebook_id": owner["id"],
                        "title": message[:45],
                        "messages": messages,
                    })
                    storage.link(db, owner["id"], session["id"])

            store_session(book, stored_request(POLISH_PREFIX, "解释时保留例句。"))
            store_session(book, stored_request(DRAFT_PREFIX, "解释时保留例句。"))
            store_session(book, stored_request(EXTRACT_PREFIX, "只保留定义。"))
            store_session(book, stored_request(EXTRACT_PREFIX, ""))
            store_session(book, stored_request(POLISH_PREFIX, "未完成的提示。"), answered=False)
            store_session(book, "普通聊天消息")
            store_session(book, POLISH_PREFIX + "\n{格式损坏")
            store_session(other, stored_request(POLISH_PREFIX, "另一笔记本的提示。"))

            response = client.get("/api/chat/prompt-history", params={"notebook_id": book["id"]})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(
                {(row["kind"], row["text"]): row["count"] for row in response.json()},
                {("polish", "解释时保留例句。"): 2, ("extract", "只保留定义。"): 1},
            )
            self.assertNotIn("原始资料正文", response.text)
            self.assertNotIn("模型的完整结果", response.text)
