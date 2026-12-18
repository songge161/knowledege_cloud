"""Read the explicitly supplied instructions from prior card-generation sessions."""

import json

POLISH_PREFIX = "润色一张知识卡。"
DRAFT_PREFIX = "根据知识点生成一张知识卡草稿。"
EXTRACT_PREFIX = "按用户提示词拆成 1 至 5 个"


def extract_usage(message):
    if not isinstance(message, str):
        return None
    if message.startswith((POLISH_PREFIX, DRAFT_PREFIX)):
        kind = "polish"
        payload = message.rsplit("\n", 1)[-1]
    elif message.startswith(EXTRACT_PREFIX):
        kind = "extract"
        start = message.find("{")
        if start < 0:
            return None
        payload = message[start:]
    else:
        return None
    try:
        decoded = json.loads(payload)
    except json.JSONDecodeError:
        return None
    if not isinstance(decoded, dict) or not isinstance(decoded.get("source"), dict):
        return None
    text = decoded.get("instructions")
    if not isinstance(text, str) or not text.strip():
        return None
    return kind, text.strip()


def prompt_history(db, notebook_id):
    rows = db.execute(
        """
        SELECT json_extract(o.body, '$.messages[0].content') AS request, o.updated
        FROM books AS b JOIN objects AS o ON o.id = b.object_id
        WHERE b.book_id = ? AND o.kind = 'chat_session'
          AND json_extract(o.body, '$.messages[0].type') = 'human'
          AND json_extract(o.body, '$.messages[1].type') = 'ai'
          AND (
            json_extract(o.body, '$.title') LIKE ? OR
            json_extract(o.body, '$.title') LIKE ? OR
            json_extract(o.body, '$.title') LIKE ?
          )
        """,
        (notebook_id, POLISH_PREFIX + "%", DRAFT_PREFIX + "%", EXTRACT_PREFIX + "%"),
    )
    history = {}
    for row in rows:
        entry = extract_usage(row["request"])
        if entry is None:
            continue
        kind, text = entry
        usage = history.setdefault(
            entry, {"kind": kind, "text": text, "count": 0, "updated": row["updated"]}
        )
        usage["count"] += 1
        usage["updated"] = max(usage["updated"], row["updated"])
    return list(history.values())
