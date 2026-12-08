"""Every code element of a written page is marked translate="no": the pages say
a reader may read them through a translator, and a translated command or
snippet is no longer one."""

import sys
import unittest
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DOCS / "tools"))

from rmpdocs import site  # noqa: E402


class UntranslatedTest(unittest.TestCase):

    def test_every_code_element_is_marked(self):
        for tag in ("pre", "code", "samp", "kbd"):
            with self.subTest(tag=tag):
                self.assertEqual(site.untranslated(f"<{tag}>rmp new</{tag}>"),
                                 f'<{tag} translate="no">rmp new</{tag}>')
                self.assertEqual(site.untranslated(f'<{tag} data-lang="shell">x</{tag}>'),
                                 f'<{tag} translate="no" data-lang="shell">x</{tag}>')

    def test_nothing_else_is(self):
        for text in ("<p>code</p>", "<precise>", "<codex>", "<sample>", "<kbdx>",
                     "<a href=\"pre.html\">pre</a>", "text with &lt;code&gt; in it"):
            with self.subTest(text=text):
                self.assertEqual(site.untranslated(text), text)

    def test_a_mark_already_there_is_kept_and_not_doubled(self):
        for text in ('<code translate="no">x</code>', '<pre data-x translate="yes">x</pre>'):
            with self.subTest(text=text):
                self.assertEqual(site.untranslated(text), text)

    def test_the_build_writes_it(self):
        # The one place pages reach the disk.
        source = (DOCS / "tools" / "rmpdocs" / "site.py").read_text(encoding="utf-8")
        self.assertIn("text = untranslated(text)", source)


if __name__ == "__main__":
    unittest.main()
