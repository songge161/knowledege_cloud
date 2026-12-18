import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient

from knowledge_cloud import model, storage
from knowledge_cloud.app import app
from knowledge_cloud.model_settings import ModelSettings
from knowledge_cloud.chat_budget import (
    LOW_HISTORY_CHARS,
    LOW_HISTORY_ENTRY_CHARS,
    LOW_OUTPUT_TOKENS,
    LOW_QUESTION_CHARS,
    LOW_REFERENCE_CHARS,
    chat_messages,
)


class ChatBudgetTest(unittest.TestCase):
    def setUp(self):
        self.thread = [
            {"type": "human" if i % 2 == 0 else "ai", "content": f"{i:02}" + "历史" * 950}
            for i in range(12)
        ]
        self.context = {
            "notes": [{"id": "note:short", "title": "短资料", "content": "核心定义"}],
            "sources": [
                {"id": "source:first", "title": "第一份", "full_text": "正文一" * 4000},
                {"id": "source:last", "title": "最后一份", "full_text": "正文二" * 4000},
            ],
        }

    def test_low_mode_keeps_latest_question_and_references_with_budgets(self):
        message = "请结合之前的推导和参考资料回答。"
        standard = chat_messages(message, self.context, self.thread)
        low = chat_messages(message, self.context, self.thread, low=True)
        self.assertEqual(low[-1], standard[-1])
        self.assertEqual(low[-1]["content"], message)
        low_references = json.loads(low[0]["content"].splitlines()[-1])
        standard_references = json.loads(standard[0]["content"].splitlines()[-1])
        self.assertEqual([r["id"] for r in low_references], [r["id"] for r in standard_references])
        self.assertEqual(low_references[0]["text"], "核心定义")
        self.assertEqual(sum(len(r["text"]) for r in low_references), LOW_REFERENCE_CHARS)
        self.assertLess(len(low), len(standard))
        self.assertEqual(sum(len(m["content"]) for m in low[1:-1]), LOW_HISTORY_CHARS)
        self.assertTrue(all(len(m["content"]) <= LOW_HISTORY_ENTRY_CHARS for m in low[1:-1]))
        self.assertTrue(low[-2]["content"].startswith("11"))

    def test_chat_mode_caps_model_output_and_preserves_the_stored_history(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(
            os.environ, HCC_DATABASE=str(Path(directory) / "chat-budget.sqlite3")
        ), TestClient(app) as client:
            book = client.post("/api/notebooks", json={"name": "试验"}).json()
            session = client.post("/api/chat/sessions", json={"notebook_id": book["id"], "title": "会话"}).json()
            with storage.transaction(write=True) as db:
                storage.store(db, "chat_session", {**session, "messages": self.thread}, update=True)
            payload = {"session_id": session["id"], "message": "新的提问", "context": self.context}
            with patch.object(model, "complete", AsyncMock(return_value="测试回答")) as completion:
                too_long = client.post("/api/chat/execute", json={
                    **payload, "message": "问" * (LOW_QUESTION_CHARS + 1), "strength": "low",
                })
                self.assertEqual(too_long.status_code, 422)
                completion.assert_not_awaited()
                low = client.post("/api/chat/execute", json={**payload, "strength": "low"})
                self.assertEqual(low.status_code, 200, low.text)
                self.assertEqual(completion.await_args.kwargs, {"max_output_tokens": LOW_OUTPUT_TOKENS})
                self.assertEqual(low.json()["messages"][:len(self.thread)], self.thread)
                self.assertEqual(low.json()["messages"][-2]["content"], "新的提问")
                standard = client.post("/api/chat/execute", json={**payload, "strength": "standard"})
                self.assertEqual(standard.status_code, 200, standard.text)
                self.assertEqual(completion.await_args.kwargs, {})
                default = client.post("/api/chat/execute", json=payload)
                self.assertEqual(default.status_code, 200, default.text)
                self.assertEqual(completion.await_args.kwargs, {})


class ProviderLimitTest(unittest.IsolatedAsyncioTestCase):
    async def test_low_budget_reaches_supported_provider_parameter(self):
        messages = [{"role": "user", "content": "问题"}]
        for host, limit_field in [
            ("api.openai.com", "max_completion_tokens"),
            ("api.deepseek.com", "max_tokens"),
        ]:
            with self.subTest(host=host):
                requests = []

                def respond(request):
                    requests.append(json.loads(request.content))
                    return httpx.Response(200, json={"choices": [{"message": {"content": "回答"}}]})

                def mock_client(**kwargs):
                    return native_client(**kwargs, transport=httpx.MockTransport(respond))

                native_client = httpx.AsyncClient
                with patch.object(model, "configuration", return_value=ModelSettings(baseUrl=f"https://{host}/v1", modelId="fixture")), patch.object(httpx, "AsyncClient", side_effect=mock_client):
                    self.assertEqual(await model.complete(messages, max_output_tokens=LOW_OUTPUT_TOKENS), "回答")
                    self.assertEqual(await model.complete(messages), "回答")
                self.assertEqual(requests[0][limit_field], LOW_OUTPUT_TOKENS)
                self.assertNotIn("max_tokens", requests[1])
                self.assertNotIn("max_completion_tokens", requests[1])
