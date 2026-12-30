#!/usr/bin/env python3
"""Configure once, then run from the macOS Share menu or Finder."""
import getpass
import json
import os
import re
import ssl
import subprocess
import sys
import uuid
from http.client import HTTPSConnection
from pathlib import Path
from urllib.parse import unquote, urlsplit

HOME = Path.home() / "Library/Application Support/BookOrbit"
CONFIG = HOME / "share-origin"
LIMIT = 512 * 1024
SERVICE = "BookOrbit Article Import"


def configure():
    origin = input("BookOrbit HTTPS origin (such as https://books.example.org) ").strip().rstrip("/")
    parsed = urlsplit(origin)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
        raise SystemExit("Use the HTTPS origin without a path, credentials or query.")
    token = getpass.getpass("Paste a dedicated, unrestricted-destination article credential ")
    if not re.fullmatch(r"bo_report_[A-Za-z0-9_-]{43}", token):
        raise SystemExit("Invalid article credential.")
    if not re.fullmatch(r"https://[a-zA-Z0-9.:-]+", origin):
        raise SystemExit("Use a DNS hostname and optional port.")
    HOME.mkdir(mode=0o700, parents=True, exist_ok=True)
    subprocess.run(["/usr/bin/security", "-i"], text=True, check=True,
                   input=f'add-generic-password -U -s "{SERVICE}" -a "{origin}" -w "{token}"\n',
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if credential(origin) != token:
        raise SystemExit("Could not save credential to Keychain.")
    CONFIG.write_text(origin, encoding="utf-8")
    (HOME / "share.py").write_bytes(Path(__file__).read_bytes())
    print("Configured Save to BookOrbit. Open the signed shortcut to install it.")


def credential(origin):
    return subprocess.check_output(["/usr/bin/security", "find-generic-password",
                                    "-s", SERVICE, "-a", origin, "-w"], text=True).strip()


def confirm_file(path):
    subprocess.run(["/usr/bin/osascript", "-e", "on run argv", "-e",
                    'display dialog ("Save this file to BookOrbit?" & return & item 1 of argv) buttons {"Cancel", "Save"} default button "Save"',
                    "-e", "end run", str(path)], check=True, stdout=subprocess.DEVNULL)


def payload(text, confirm=confirm_file):
    value = text.strip()
    if not value or len(value.encode()) > LIMIT or "\0" in value:
        raise ValueError("Select a single UTF-8 document up to 512 KiB.")
    if re.fullmatch(r"https?://\S+", value, re.I):
        return "drafts", {"sourceUrl": value}
    title = value.splitlines()[0].lstrip("# ").strip()[:180] or "Shared article"
    fmt = "markdown"
    if len(value) < 4096 and "\n" not in value and value.startswith(("/", "file://")):
        path = Path(unquote(urlsplit(value).path) if value.startswith("file://") else value)
        if path.suffix.lower() in (".md", ".markdown", ".htm", ".html") and path.is_file():
            confirm(path)
            with path.open("rb") as handle:
                value = handle.read(LIMIT + 1).decode("utf-8-sig")
            if not value.strip() or len(value.encode()) > LIMIT or "\0" in value:
                raise ValueError("File must contain 1 to 524288 UTF-8 bytes.")
            title = path.stem[:180]
            if path.suffix.lower() in (".htm", ".html"):
                fmt = "html"
        else:
            raise ValueError("Choose a Markdown or HTML file.")
    if re.search(r"^(?:#{1,6} )?(?:\*\*)?(?:User|Assistant|Claude|ChatGPT|Human|You)(?:\*\*)?(?::| said:|$)", value, re.M | re.I) or re.search(r'"role"\s*:\s*"(assistant|user)"', value):
        return "drafts", {"body": value}
    return "import", {"title": title, "source": "macOS", "body": value,
                      "format": fmt, "deliveryId": str(uuid.uuid4())}


def send(text):
    route, data = payload(text)
    origin = CONFIG.read_text(encoding="utf-8")
    parsed = urlsplit(origin)
    token = credential(origin)
    for attempt in range(2):
        conn = HTTPSConnection(parsed.hostname, parsed.port, timeout=30, context=ssl.create_default_context())
        try:
            conn.request("POST", "/api/v1/articles/" + route, json.dumps(data, ensure_ascii=False).encode(),
                         {"Content-Type": "application/json", "Authorization": "Bearer " + token})
            response = conn.getresponse()
            if response.status not in (200, 201, 202):
                raise ValueError(f"BookOrbit returned {response.status}. Check your credential and document.")
            link = json.loads(response.read(8192))["url"]
            if not re.fullmatch(r"/articles(?:/issues/\d+|\?draft=[a-f0-9-]{36})", link):
                raise ValueError("Unexpected BookOrbit response.")
            subprocess.run(["/usr/bin/open", origin + link], check=True)
            print(origin + link)
            return
        except (TimeoutError, ConnectionError):
            if attempt:
                raise
        finally:
            conn.close()


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--configure"]:
            configure()
        elif len(sys.argv) == 1:
            send(sys.stdin.buffer.read(LIMIT + 1).decode("utf-8-sig"))
        else:
            raise ValueError("Use --configure or send a document on standard input.")
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc) if type(exc) is ValueError else "Share failed or cancelled. Check BookOrbit settings and Keychain.")
