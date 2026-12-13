#!/usr/bin/env python3
"""Read-only crawl of harambesystem.com public pages (sitemap-discovered only).

Policy: the store's own /agents.md permits read-only browsing of public HTML,
product pages, collections and sitemap-discovered pages; we identify ourselves.
No carts, no checkout, no account paths, no locale duplicates.
"""
import json
import os
import re
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser

BASE = "https://harambesystem.com"
UA = "ForgeAgent/1.0 (personal research assistant for a band-gym owner; read-only)"
ROOT = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(ROOT, "raw")
os.makedirs(RAW, exist_ok=True)

manifest = []


def get(url, tries=3):
    last = None
    for attempt in range(tries):
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/json"})
        try:
            with urllib.request.urlopen(req, timeout=45) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (429, 503):
                wait = int(e.headers.get("Retry-After") or 5) * (attempt + 1)
                time.sleep(wait)
                continue
            return e.code, ""
        except Exception as e:  # noqa: BLE001 - network flake
            last = e
            time.sleep(2)
    return getattr(last, "code", 0), ""


class Text(HTMLParser):
    """Strip to readable text: scripts/styles/noscript dropped, blocks newline-separated."""

    SKIP = {"script", "style", "noscript", "svg", "template"}
    BLOCK = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "td", "th", "table", "ul"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skip, self.title = [], 0, ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        if tag in self.BLOCK:
            self.out.append("\n")
        if tag == "title":
            self._in_title = True

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip:
            self.skip -= 1
        if tag == "title":
            self._in_title = False
        if tag in self.BLOCK:
            self.out.append("\n")

    def handle_data(self, data):
        if self.skip:
            return
        if self._in_title:
            self.title += data
        self.out.append(data)

    def text(self):
        t = "".join(self.out)
        t = re.sub(r"[ \t\u00a0]+", " ", t)
        t = re.sub(r"\n\s*\n\s*\n+", "\n\n", t)
        return "\n".join(line.strip() for line in t.splitlines()).strip()


def slug(url):
    s = url.replace(BASE, "").strip("/").replace("/", "__")
    s = re.sub(r"[?&=]", "_", s)
    return s or "home"


def record(kind, url, status, path, extra=None):
    manifest.append({"kind": kind, "url": url, "status": status, "file": os.path.relpath(path, ROOT), **(extra or {})})


def fetch_html(kind, url, name=None):
    status, body = get(url)
    if status != 200 or not body:
        record(kind, url, status, os.path.join(RAW, "_missing"))
        print(f"  {status} {url}")
        return None
    name = name or slug(url)
    p = os.path.join(RAW, f"{name}.html")
    with open(p, "w") as f:
        f.write(body)
    t = Text()
    t.feed(body)
    tp = os.path.join(RAW, f"{name}.txt")
    with open(tp, "w") as f:
        f.write(f"# {t.title.strip()}\n# source: {url}\n\n{t.text()}")
    ld = re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', body, re.S)
    lds = []
    for block in ld:
        try:
            lds.append(json.loads(block.strip()))
        except Exception:  # noqa: BLE001
            lds.append({"unparsed": block[:2000]})
    if lds:
        with open(os.path.join(RAW, f"{name}.jsonld.json"), "w") as f:
            json.dump(lds, f, indent=1)
    record(kind, url, status, p, {"chars": len(body), "text_chars": len(t.text()), "title": t.title.strip()})
    print(f"  {status} {url} ({len(body)}B)")
    return body


def locs(path):
    xml = open(os.path.join(RAW, path)).read()
    return [u for u in re.findall(r"<loc>([^<]+)</loc>", xml)]


def main():
    pages = locs("pages.xml")
    products = locs("products.xml")
    collections = locs("collections.xml")

    print(f"[pages] {len(pages)}")
    for u in pages:
        fetch_html("page", u)
        time.sleep(0.3)

    print(f"[products] {len(products)}")
    for u in products:
        if u.rstrip("/") == BASE:
            fetch_html("home", BASE, "home")
            continue
        fetch_html("product", u)
        handle = u.rsplit("/", 1)[-1]
        status, body = get(f"{BASE}/products/{handle}.json")
        if status == 200 and body:
            p = os.path.join(RAW, f"product__{handle}.json")
            with open(p, "w") as f:
                f.write(body)
            record("product_json", f"{BASE}/products/{handle}.json", status, p, {"chars": len(body)})
        else:
            record("product_json", f"{BASE}/products/{handle}.json", status, os.path.join(RAW, "_missing"))
            print(f"  {status} products/{handle}.json")
        time.sleep(0.3)

    print(f"[collections] {len(collections)}")
    for u in collections:
        fetch_html("collection", u)
        time.sleep(0.3)

    print("[blog]")
    body = fetch_html("blog_index", f"{BASE}/blogs/news")
    if body:
        arts = sorted(set(re.findall(r'href="(/blogs/news/[^"#?]+)"', body)))
        print(f"  {len(arts)} articles")
        for a in arts:
            fetch_html("article", BASE + a)
            time.sleep(0.3)

    with open(os.path.join(ROOT, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    ok = sum(1 for m in manifest if m["status"] == 200)
    print(f"\ndone: {ok}/{len(manifest)} fetched 200")


if __name__ == "__main__":
    main()
