"""Driving LinkedIn in Chrome for the collector (Playwright).

Opens your installed Google Chrome with its own profile folder (keywords/.chrome-profile), so your normal
Chrome is not touched. The first time, you log in to LinkedIn in that window; the login is remembered.
All page reading is done by page.js (window.__kw); this file only loads it and waits for things.
"""
import os
import random
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PAGE_JS = open(os.path.join(HERE, "page.js"), encoding="utf-8").read()
PROFILE = os.path.join(os.path.dirname(HERE), ".chrome-profile")


def pause(a, b):
    time.sleep(random.uniform(a, b))


class LinkedIn:
    def __init__(self, profile_dir=PROFILE, browser="chrome", headless=False):
        from playwright.sync_api import sync_playwright
        self._pw = sync_playwright().start()
        opts = dict(headless=headless, no_viewport=True,
                    args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
                    ignore_default_args=["--enable-automation"])
        if browser == "chrome":
            opts["channel"] = "chrome"
        self.ctx = self._pw.chromium.launch_persistent_context(profile_dir, **opts)
        self.page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()

    # ---- page helpers ----
    def js(self, expr, arg=None):
        for _ in range(2):
            try:
                if not self.page.evaluate("() => !!window.__kw"):
                    self.page.evaluate(PAGE_JS)
                return self.page.evaluate(expr, arg) if arg is not None else self.page.evaluate(expr)
            except Exception as e:                       # page navigated while evaluating: try once more
                last = e
                time.sleep(1)
        raise last

    def open(self, url):
        self.page.goto(url, wait_until="domcontentloaded", timeout=60000)
        pause(3, 4.5)

    def logged_out(self):
        return self.js("() => __kw.loggedOut()")

    def wait_for_login(self, url, minutes=10):
        print("\n  Please log in to LinkedIn in the Chrome window that opened (only needed the first time).")
        print("  The collector continues by itself once you are logged in.\n")
        end = time.time() + minutes * 60
        while time.time() < end:
            time.sleep(3)
            try:
                if "/feed" in self.page.url or ("/jobs" in self.page.url and not self.logged_out()):
                    self.open(url)
                    if not self.logged_out():
                        return True
            except Exception:
                pass
        return False

    def wait_for_cards(self, seconds=20):
        end = time.time() + seconds
        while time.time() < end:
            if self.js("() => __kw.cards().length"):
                return True
            time.sleep(1)
        return False

    # ---- job list ----
    def cards(self):
        return self.js("() => __kw.cards()")

    def click(self, key):
        return self.js("k => __kw.clickCard(k)", key)

    def scroll(self):
        ok = self.js("() => __kw.scrollList()")
        pause(1.2, 2.0)
        return ok

    def next_page(self):
        n = self.js("() => __kw.nextPage()")
        if n:
            pause(3.5, 5)
        return n

    # ---- the open job ----
    def wait_detail(self, title, seconds=8):
        end = time.time() + seconds
        while time.time() < end:
            if self.js("t => __kw.detailIs(t)", title):
                pause(0.4, 0.8)
                return True
            time.sleep(0.3)
        return False

    def read_job(self, card):
        if self.js("() => __kw.expand()"):
            pause(0.6, 1.0)
        return self.js("() => __kw.about()"), self.js("c => __kw.meta(c)", card)

    def close(self):
        try:
            self.ctx.close()
        finally:
            self._pw.stop()
