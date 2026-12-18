import base64
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from PIL import Image
from fastapi.testclient import TestClient

from knowledge_cloud import model, storage
from knowledge_cloud.app import app

PATH = "/api/settings/model"
LOCAL = "http://127.0.0.1:5180"
OLD_KEY = "fixture-existing-secret"
NEW_KEY = "fixture-replacement-secret"


class ModelSettingsTest(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(
            patch.dict(
                os.environ,
                HCC_DATABASE=str(Path(folder, "settings.sqlite3")),
                HCC_LLM_BASE_URL="https://previous.example/v1",
                HCC_LLM_MODEL="existing-model",
                HCC_LLM_API_KEY=OLD_KEY,
            )
        )
        self.client = self.enterContext(
            TestClient(app, base_url=LOCAL, client=("127.0.0.1", 12345))
        )
        self.payload = {
            "baseUrl": "https://previous.example/v1/chat/completions",
            "modelId": "configured-model",
            "protocol": "responses",
            "maxOutputTokens": 24,
            "expectedVersion": None,
        }

    def test_existing_config_is_available_and_saving_does_not_expose_key(self):
        initial = self.client.get(PATH).json()
        self.assertEqual(initial["modelId"], "existing-model")
        self.assertEqual(initial["protocol"], "chat_completions")
        self.assertIsNone(initial["version"])
        self.assertTrue(initial["hasApiKey"])
        self.assertNotIn("apiKey", initial)

        response = self.client.put(PATH, json=self.payload, headers={"Origin": LOCAL})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn(OLD_KEY, response.text)
        self.assertNotIn("apiKey", response.json())
        self.assertTrue(response.json()["hasApiKey"])
        self.assertEqual(model.configuration().apiKey, OLD_KEY)
        self.assertEqual(model.configuration().endpoint, "https://previous.example/v1/responses")
        self.assertEqual(self.client.get(PATH).json(), response.json())

        conflict = self.client.put(PATH, json={**self.payload, "modelId": "stale-model"})
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(model.configuration().modelId, "configured-model")

    def test_old_saved_connection_and_independent_keys_after_switch(self):
        old = {"modelId": "legacy", "baseUrl": "https://previous.example/v1", "apiKey": OLD_KEY}
        with storage.transaction(write=True) as db:
            db.execute("INSERT INTO model_settings VALUES(1, ?, ?)", (json.dumps(old), "old"))
        payload = {**self.payload, "action": "add", "name": "备用", "apiKey": NEW_KEY,
                   "expectedVersion": "old"}
        created = self.client.put(PATH, json=payload).json()
        first, second = created["connections"]
        self.assertEqual(created["activeId"], first["id"])
        self.assertEqual(model.configuration().apiKey, OLD_KEY)
        self.assertNotIn(NEW_KEY, json.dumps(created))
        selected = self.client.put(PATH, json={
            "action": "select", "id": second["id"], "expectedVersion": created["version"],
        }).json()
        self.assertEqual(model.configuration().apiKey, NEW_KEY)
        edited = self.client.put(PATH, json={
            **self.payload, "action": "edit", "id": first["id"], "name": "主连接",
            "expectedVersion": selected["version"],
        }).json()
        self.assertEqual(edited["activeId"], second["id"])
        self.client.put(PATH, json={
            "action": "select", "id": first["id"], "expectedVersion": edited["version"],
        }).raise_for_status()
        self.assertEqual(model.configuration().apiKey, OLD_KEY)

    def test_changing_providers_does_not_forward_old_key_and_key_can_be_removed(self):
        payload = {**self.payload, "baseUrl": "https://different.example/v1"}
        changed = self.client.put(PATH, json=payload).json()
        self.assertFalse(changed["hasApiKey"])
        self.assertIsNone(model.configuration().apiKey)
        response = self.client.put(
            PATH, json={**payload, "expectedVersion": changed["version"], "apiKey": NEW_KEY}
        )
        self.assertNotIn(NEW_KEY, response.text)
        self.assertEqual(model.configuration().apiKey, NEW_KEY)
        removed = self.client.put(
            PATH, json={**payload, "expectedVersion": response.json()["version"], "apiKey": None}
        )
        self.assertFalse(removed.json()["hasApiKey"])
        self.assertIsNone(model.configuration().apiKey)

    def test_refuses_remote_and_cross_origin_settings_and_redacts_validation(self):
        self.assertEqual(self.client.get(PATH, headers={"Host": "example.com"}).status_code, 403)
        self.assertEqual(
            self.client.put(PATH, json=self.payload, headers={"Origin": "https://example.com"}).status_code,
            403,
        )
        with TestClient(app, base_url=LOCAL, client=("192.0.2.1", 12345)) as remote:
            self.assertEqual(remote.get(PATH).status_code, 403)
        response = self.client.put(
            PATH,
            json={**self.payload, "baseUrl": "ftp://model.example", "apiKey": NEW_KEY},
        )
        self.assertEqual(response.status_code, 422)
        self.assertNotIn(NEW_KEY, response.text)
        self.assertEqual(model.configuration().apiKey, OLD_KEY)

    def test_question_image_requires_consent_and_both_model_protocols_receive_image_parts(self):
        url = "/api/quiz/images/analyze"
        raw = io.BytesIO()
        Image.new("RGB", (40, 20), "white").save(raw, "JPEG")
        data = {"prompt": "识别题目", "image": "data:image/jpeg;base64," + base64.b64encode(raw.getvalue()).decode()}
        with patch.object(model, "complete") as complete:
            self.assertEqual(self.client.post(url, json=data).status_code, 422)
            self.assertEqual(self.client.post(url, json={**data, "consent": False}).status_code, 422)
            self.assertEqual(self.client.post(url, json={**data, "image": "https://example.org", "consent": True}).status_code, 422)
            complete.assert_not_called()
        native_client = httpx.AsyncClient
        for protocol in ("chat_completions", "responses"):
            requests = []

            def mock(request):
                requests.append(json.loads(request.content))
                return httpx.Response(200, json={
                    "output": [{"type": "message", "content": [{"type": "output_text", "text": "ok"}]}],
                    "choices": [{"message": {"content": "ok"}}],
                })

            config = model.configuration().model_copy(update={"protocol": protocol})
            with self.subTest(protocol=protocol), patch.object(model, "configuration", return_value=config), patch.object(
                httpx, "AsyncClient", side_effect=lambda **kw: native_client(**kw, transport=httpx.MockTransport(mock))
            ):
                self.assertEqual(self.client.post(url, json={**data, "consent": True}).json(), {"content": "ok"})
                responses = protocol == "responses"
                parts = requests[0]["input" if responses else "messages"][-1]["content"]
                self.assertEqual(parts[0]["text"], data["prompt"])
                self.assertEqual(parts[1]["type"], "input_image" if responses else "image_url")
                self.assertEqual(parts[1]["image_url"], data["image"] if responses else {"url": data["image"]})

    def test_partial_text_survives_chat_but_cannot_complete_a_generation(self):
        partial = '{"questions":['
        variants = {
            "chat_completions": {"choices": [{"message": {"content": partial}, "finish_reason": "length"}]},
            "responses": {"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"},
                          "output": [{"type": "message", "content": [{"type": "output_text", "text": partial}]}]},
        }
        book = self.client.post("/api/notebooks", json={"name": "截断测试"}).json()
        native_client = httpx.AsyncClient
        for protocol, body in variants.items():
            session = self.client.post("/api/chat/sessions", json={
                "notebook_id": book["id"], "title": protocol,
            }).json()
            payload = {"session_id": session["id"], "message": "测试输入"}
            config = model.configuration().model_copy(update={"protocol": protocol})
            transport = httpx.MockTransport(lambda req: httpx.Response(200, json=body))
            with self.subTest(protocol=protocol), patch.object(model, "configuration", return_value=config), patch.object(
                httpx, "AsyncClient", side_effect=lambda **kw: native_client(**kw, transport=transport)
            ):
                failed = self.client.post("/api/chat/execute", json={**payload, "require_complete": True})
                self.assertEqual(failed.status_code, 502)
                self.assertIn("上限", failed.json()["detail"])
                read_url = "/api/chat/sessions/" + session["id"]
                self.assertEqual(self.client.get(read_url).json()["messages"], [])
                reply = self.client.post("/api/chat/execute", json=payload)
                self.assertEqual(reply.status_code, 200)
                expected = {"type": "ai", "content": partial, "truncated": True}
                self.assertEqual(reply.json()["messages"][-1], expected)
                self.assertEqual(self.client.get(read_url).json()["messages"][-1], expected)

    def test_chat_uses_saved_model_and_output_cap(self):
        self.assertEqual(self.client.put(PATH, json=self.payload).status_code, 200)
        book = self.client.post("/api/notebooks", json={"name": "模型验收"}).json()
        session = self.client.post(
            "/api/chat/sessions", json={"notebook_id": book["id"], "title": "会话"}
        ).json()
        requests = []

        def reply(request):
            requests.append(request)
            return httpx.Response(
                200, json={"status": "completed", "output": [
                    {"type": "reasoning"},
                    {"type": "message", "content": [{"type": "output_text", "text": "测试回复"}]},
                ]}
            )

        native_client = httpx.AsyncClient
        with patch.object(httpx, "AsyncClient", side_effect=lambda **options: native_client(
            **options, transport=httpx.MockTransport(reply)
        )):
            for strength in ("standard", "low"):
                turn = self.client.post("/api/chat/execute", json={
                    "session_id": session["id"], "message": "测试问题", "strength": strength,
                })
                self.assertEqual(turn.status_code, 200, turn.text)
                self.assertEqual(turn.json()["messages"][-1]["content"], "测试回复")
        for request in requests:
            self.assertEqual(str(request.url), "https://previous.example/v1/responses")
            self.assertEqual(request.headers["Authorization"], "Bearer " + OLD_KEY)
            body = json.loads(request.content)
            self.assertEqual(body["model"], "configured-model")
            self.assertEqual(body["max_output_tokens"], 24)
            self.assertFalse(body["store"])
            self.assertEqual(body["input"][-1]["content"], "测试问题")
