"""Build the optional read-only fallback for Free Dictionary API v2."""

import hashlib
import json
import sqlite3
import sys
import unicodedata
from pathlib import Path

import duckdb


SHA256 = "1c3606021eec5a015387eae31eba7cc8c92ab836c18cb0cb2c20971f10ae4283"


def convert(source, target):
    digest = hashlib.sha256()
    with source.open("rb") as data:
        for block in iter(lambda: data.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != SHA256:
        raise SystemExit("Expected entries.parquet from MattDodsonEnglish/english-dictionary v1.0.0")
    if target.exists():
        raise SystemExit("Choose a new output file")

    with duckdb.connect(config={"threads": 1, "memory_limit": "512MB"}) as src:
        rows = src.execute("SELECT word, entries FROM read_parquet(?)", [str(source)])
        with sqlite3.connect(target) as db:
            db.execute("CREATE TABLE dictionary (word TEXT PRIMARY KEY, entries TEXT NOT NULL) WITHOUT ROWID")
            while batch := rows.fetchmany(500):
                for word, raw in batch:
                    entries = []
                    for entry in json.loads(raw):
                        if (entry.get("license") or {}).get("name") != "CC BY-SA 3.0":
                            continue
                        if "https://en.wiktionary.org/wiki/" + word not in (entry.get("sourceUrls") or []):
                            continue
                        entries.append({
                            "license": entry["license"],
                            "sourceUrls": entry["sourceUrls"],
                            "meanings": [{
                                "partOfSpeech": meaning.get("partOfSpeech"),
                                "definitions": [{"definition": d["definition"]} for d in meaning["definitions"]],
                            } for meaning in entry["meanings"]],
                        })
                    if entries:
                        key = unicodedata.normalize("NFC", word.strip()).lower()
                        db.execute("INSERT INTO dictionary VALUES (?, ?)", (key, json.dumps(entries, ensure_ascii=False, separators=(",", ":"))))
            print("Indexed", db.execute("SELECT count(*) FROM dictionary").fetchone()[0], "English words")
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise SystemExit("SQLite integrity check failed")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: build-free-dictionary.py entries.parquet free-dictionary-v1.sqlite")
    convert(Path(sys.argv[1]), Path(sys.argv[2]))
