"""Local checks for Shortcut input classification, with no Keychain or network calls."""
import runpy
import tempfile
import unittest
from pathlib import Path

payload = runpy.run_path(str(Path(__file__).with_name("bookorbit-share.py")))["payload"]


class ShareInput(unittest.TestCase):
    def test_markdown_and_html(self):
        with tempfile.TemporaryDirectory() as temp:
            for name, fmt in [("report.md", "markdown"), ("report.html", "html")]:
                document = Path(temp) / name
                document.write_text("Complete body", encoding="utf-8")
                confirmed = []
                path, data = payload(str(document), confirmed.append)
                self.assertEqual(confirmed, [document])
                self.assertEqual(path, "import")
                self.assertEqual(data["format"], fmt)
                self.assertEqual(data["body"], "Complete body")

    def test_text_and_conversation(self):
        self.assertEqual(payload("A selected passage")[0], "import")
        self.assertEqual(payload("User: question\nAssistant: answer")[0], "drafts")
        self.assertEqual(payload("https://example.org/article"), ("drafts", {"sourceUrl": "https://example.org/article"}))

    def test_limit(self):
        for value in ["", "\0", "a" * 524289]:
            with self.assertRaises(ValueError):
                payload(value)


if __name__ == "__main__":
    unittest.main()
