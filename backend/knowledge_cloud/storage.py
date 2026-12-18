"""SQLite storage shared by the native API and the one-time import."""

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

from . import quiz_assets

DEFAULT_DB = Path(__file__).resolve().parents[2] / "data" / "knowledge-cloud.sqlite3"


def database_path() -> Path:
    return Path(os.environ.get("HCC_DATABASE") or DEFAULT_DB).expanduser()


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds")


def new_id(kind: str) -> str:
    return f"{kind}:{uuid4().hex}"


@contextmanager
def transaction(path=None, *, write=False):
    path = Path(path or database_path())
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=15)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        with db:
            if write:
                db.execute("BEGIN IMMEDIATE")
            yield db
    finally:
        db.close()


def initialize(path=None):
    path = Path(path or database_path())
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        pass
    else:
        os.close(fd)
    with transaction(path) as db:
        db.executescript("""
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS objects (
          id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL,
          created TEXT NOT NULL, updated TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS objects_kind ON objects(kind, created);
        CREATE TABLE IF NOT EXISTS books (
          book_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
          object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
          PRIMARY KEY (book_id, object_id)
        );
        CREATE INDEX IF NOT EXISTS books_object ON books(object_id);
        CREATE TABLE IF NOT EXISTS reading_marks (
          note_id TEXT PRIMARY KEY REFERENCES objects(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL, marks TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS note_operations (
          id TEXT PRIMARY KEY, digest TEXT NOT NULL, receipt TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS model_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          config TEXT NOT NULL, updated TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS attachments (
          source_id TEXT PRIMARY KEY REFERENCES objects(id) ON DELETE CASCADE,
          filename TEXT NOT NULL, content BLOB NOT NULL
        );
        """)
        quiz_assets.initialize(db)


def object_value(db, row):
    value = (
        {
            **json.loads(row["body"]),
            "id": row["id"],
            "created": row["created"],
            "updated": row["updated"],
        }
        if row
        else None
    )

    if value and row["kind"] == "note":
        quiz_assets.unpack(db, value)
    return value


def get(db, kind, object_id):
    return object_value(
        db,
        db.execute(
            "SELECT * FROM objects WHERE kind = ? AND id = ?", (kind, object_id)
        ).fetchone()
    )


def list_objects(db, kind, book_id=None, *, limit=-1, offset=0):
    return [
        object_value(db, row)
        for row in db.execute(
            """
        SELECT o.* FROM objects o
        WHERE o.kind = ? AND (? IS NULL OR EXISTS (
            SELECT 1 FROM books b WHERE b.object_id = o.id AND b.book_id = ?
        ))
        ORDER BY o.updated DESC, o.id
        LIMIT ? OFFSET ?
    """,
            (kind, book_id, book_id, limit, offset),
        )
    ]


def store(db, kind, value, *, update=False):
    value = dict(value)
    object_id = value.pop("id", None) or new_id(kind)
    stamp = now()
    created = value.pop("created", None) or stamp
    updated = value.pop("updated", None) or stamp
    if update:
        previous = db.execute(
            "SELECT updated FROM objects WHERE kind = ? AND id = ?", (kind, object_id)
        ).fetchone()
        if previous and stamp <= previous["updated"]:
            stamp = (datetime.fromisoformat(previous["updated"]) + timedelta(microseconds=1)).isoformat(
                timespec="microseconds"
            )
    if kind == "note":
        assets = quiz_assets.pack(value)
    body = json.dumps(value, ensure_ascii=False)
    if update:
        db.execute(
            "UPDATE objects SET body = ?, updated = ? WHERE kind = ? AND id = ?",
            (body, stamp, kind, object_id),
        )
    else:
        db.execute(
            "INSERT INTO objects VALUES (?, ?, ?, ?, ?)",
            (object_id, kind, body, created, updated),
        )
    if kind == "note" and (assets or update):
        quiz_assets.sync(db, object_id, assets)
    return get(db, kind, object_id)


def link(db, book_id, object_id):
    db.execute("INSERT OR IGNORE INTO books VALUES (?, ?)", (book_id, object_id))
