"""Well-formedness check of HTML rendered by tests/test_frontend.js (tag balance + every <svg> parses as XML)
and of the static pages. usage: python3 tests/check_html.py <out-dir>"""
from __future__ import annotations

import re
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
SVG_EMPTY = {"path", "rect", "circle", "line", "polyline", "polygon", "stop"}


class Balance(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack, self.errors = [], []

    def handle_starttag(self, tag, attrs):
        if tag not in VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        pass

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.stack or self.stack[-1] != tag:
            self.errors.append(f"unexpected </{tag}> (open: {self.stack[-3:]})")
            if tag in self.stack:
                while self.stack and self.stack.pop() != tag:
                    pass
        else:
            self.stack.pop()


def check(path: Path) -> list[str]:
    html = path.read_text(encoding="utf-8")
    p = Balance()
    p.feed(html)
    errs = list(p.errors) + ([f"unclosed: {p.stack}"] if p.stack else [])
    for i, svg in enumerate(re.findall(r"<svg.*?</svg>", html, re.S)):
        try:
            ET.fromstring(svg)
        except ET.ParseError as e:
            errs.append(f"svg #{i}: {e}")
    return errs


out = Path(sys.argv[1])
files = sorted(out.glob("*.html")) + [Path(__file__).parent.parent / "static" / n for n in ("index.html", "admin.html")]
bad = 0
for f in files:
    errs = check(f)
    print(("FAIL " if errs else "ok   ") + f.name, "; ".join(errs[:3]))
    bad += bool(errs)
if bad:
    sys.exit(1)
print(f"\nALL {len(files)} HTML FILES WELL-FORMED")
