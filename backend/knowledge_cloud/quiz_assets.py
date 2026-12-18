"""Share immutable quiz content across papers, saved mistakes and retries."""

import base64
import io
import json
import re

from hashlib import sha256

from fastapi import HTTPException
from PIL import Image


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS quiz_assets (
            digest TEXT PRIMARY KEY, content TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS quiz_links (
            note_id TEXT REFERENCES objects(id) ON DELETE CASCADE,
            digest TEXT REFERENCES quiz_assets(digest),
            PRIMARY KEY(note_id, digest)
        );
        CREATE INDEX IF NOT EXISTS quiz_links_by_asset ON quiz_links(digest);
        CREATE TRIGGER IF NOT EXISTS discard_unused_quiz_assets AFTER DELETE ON quiz_links
        BEGIN
            DELETE FROM quiz_assets WHERE digest = OLD.digest
                AND NOT EXISTS (SELECT 1 FROM quiz_links WHERE digest = OLD.digest);
        END;
    """)


def question_slots(document):
    schema = document.get("schema")
    papers = []
    if schema == "homecc-settings-v1":
        for entry in document.get("settings", {}).get("mistakes", []):
            yield entry, "question"
    elif schema == "homecc-scope-quiz-v1":
        papers = [document["quiz"]]
    elif schema == "homecc-v1":
        papers = document.get("quizSets", [])
    for paper in papers:
        questions = paper.get("questions", [])
        for index in range(len(questions)):
            yield questions, index


def validate(question):
    kind = question.get("type")
    if not isinstance(question.get("question"), str) or not question["question"].strip():
        raise HTTPException(422, "题干不能为空。")
    if kind in ("reading", "single", "multiple"):
        options = question.get("options")
        correct = question.get("correct")
        if not (
            isinstance(options, list) and 3 <= len(options) <= 6
            and all(isinstance(o, str) and o.strip() for o in options)
            and len({o.strip().casefold() for o in options}) == len(options)
            and isinstance(correct, list)
            and all(type(i) is int and 0 <= i < len(options) for i in correct)
            and len(set(correct)) == len(correct)
            and (2 <= len(correct) < len(options) if kind == "multiple" else len(correct) == 1)
        ):
            raise HTTPException(422, "请检查选项和正确答案。")
        if kind == "reading":
            passage = question.get("passage")
            if not isinstance(passage, str) or not passage.strip() or (question.get("evidence") or "") not in passage:
                raise HTTPException(422, "阅读原文或引用依据无效。")
    elif kind == "fill":
        blanks = question.get("blanks")
        if not isinstance(blanks, list) or not blanks or len(blanks) != question["question"].count("___") or not all(
            isinstance(group, list) and group and all(isinstance(s, str) and s.strip() for s in group)
            for group in blanks
        ):
            raise HTTPException(422, "请检查填空题答案。")
    elif kind not in ("written", "dictation") or not isinstance(question.get("answer"), str) or not question["answer"].strip():
        raise HTTPException(422, "题型或参考答案无效。")


JPEG_PREFIX = "data:image/jpeg;base64,"


def image_bytes(data):
    if not isinstance(data, str) or not data.startswith(JPEG_PREFIX) or len(data) > 2_000_000:
        raise HTTPException(422, "请使用编辑器处理后的题图。")
    try:
        raw = base64.b64decode(data[len(JPEG_PREFIX):], validate=True)
        with Image.open(io.BytesIO(raw), formats=["JPEG"]) as image:
            if max(image.size) > 2000:
                raise HTTPException(413, "题图长边不能超过 2000 像素。")
            image.load()
        return raw
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "题图损坏或格式不正确。") from error


def get_image(db, digest):
    if not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
        raise HTTPException(422, "题图标识无效。")
    row = db.execute("SELECT content FROM quiz_assets WHERE digest=? AND content LIKE 'jpeg:%'", (digest,)).fetchone()
    if not row:
        raise HTTPException(404, "题图已不存在，请重新上传。")
    return JPEG_PREFIX + row[0][5:]


def pack(value):
    """Only extract complete objects. Input references never resolve to another note's data."""
    assets = {}
    value.pop("_packed_quiz", None)
    content = value.get("content")
    if not isinstance(content, str) or '"uid"' not in content:
        return assets

    def intern(data):
        encoded = json.dumps(data, ensure_ascii=False, sort_keys=True)
        digest = sha256(encoded.encode()).hexdigest()
        assets[digest] = encoded
        return digest

    try:
        document = json.loads(content)
    except ValueError:
        return assets
    if not isinstance(document, dict):
        return assets
    try:
        for parent, key in question_slots(document):
            question = parent[key]
            if isinstance(question, dict) and "_quiz_ref" in question:
                raise HTTPException(422, "请提交完整题目。")
            if not isinstance(question, dict) or not question.get("uid"):
                continue
            validate(question)
            if "image" in question:
                data = question["image"]
                if isinstance(data, str) and data.startswith(JPEG_PREFIX):
                    digest = sha256(image_bytes(data)).hexdigest()
                    assets[digest] = "jpeg:" + data[len(JPEG_PREFIX):]
                    question["image"] = digest
                elif isinstance(data, str) and re.fullmatch("[a-f0-9]{64}", data):
                    assets.setdefault(data, None)
                else:
                    raise HTTPException(422, "题图格式无效。")
            if question.get("passage"):
                question["passage"] = intern(question["passage"])
            parent[key] = {"_quiz_ref": intern(question)}
    except (TypeError, AttributeError, KeyError, ValueError) as error:
        raise HTTPException(422, "题目结构无效。") from error
    if assets:
        value["content"] = json.dumps(document, ensure_ascii=False, separators=(",", ":"))
        value["_packed_quiz"] = True
    return assets


def sync(db, note_id, assets):
    previous = {r[0] for r in db.execute("SELECT digest FROM quiz_links WHERE note_id=?", (note_id,))}
    for digest in assets.keys() - previous:
        if assets[digest] is None:
            get_image(db, digest)
        else:
            db.execute("INSERT OR IGNORE INTO quiz_assets VALUES (?, ?)", (digest, assets[digest]))
        db.execute("INSERT INTO quiz_links VALUES (?, ?)", (note_id, digest))
    for digest in previous - assets.keys():
        db.execute("DELETE FROM quiz_links WHERE note_id=? AND digest=?", (note_id, digest))


def unpack(db, value):
    if not value.pop("_packed_quiz", False):
        return
    assets = dict(db.execute(
        "SELECT digest, content FROM quiz_links JOIN quiz_assets USING(digest) WHERE note_id=? AND content NOT LIKE 'jpeg:%'",
        (value["id"],),
    ))
    document = json.loads(value["content"])
    for parent, key in question_slots(document):
        ref = parent[key]
        if not isinstance(ref, dict) or ref.get("_quiz_ref") not in assets:
            continue
        question = json.loads(assets[ref["_quiz_ref"]])
        if question.get("passage"):
            question["passage"] = json.loads(assets[question["passage"]])
        parent[key] = question
    value["content"] = json.dumps(document, ensure_ascii=False, separators=(",", ":"))

