"""Exercise the actual MV3 panel, content script, API and fixture in Chromium."""
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import tempfile
import threading
import time
import unittest
from uuid import uuid4

import httpx
import uvicorn
from playwright.sync_api import sync_playwright

# Import the isolated test database before loading the server.
from test_workflow import app, ROOT

class ExtensionTest(unittest.TestCase):
    def setUp(self):
        server=uvicorn.Server(uvicorn.Config(app,host="127.0.0.1",port=8000,log_level="error"))
        thread=threading.Thread(target=server.run,daemon=True)
        thread.start()
        self.addCleanup(lambda: thread.join(5))
        self.addCleanup(setattr,server,"should_exit",True)
        for _ in range(60):
            if server.started:
                break
            time.sleep(.1)
        self.assertTrue(server.started,"Port 8000 must be available for this test")
        base="http://localhost:8000"
        http=httpx.Client(base_url=base,trust_env=False)
        self.addCleanup(http.close)
        email=uuid4().hex+"@example.test"
        passwd="fixture-password"
        http.headers["Authorization"]="Bearer "+http.post("/auth/register",json={"email":email,"password":passwd}).raise_for_status().json()["token"]
        self.http, self.email, self.passwd = http, email, passwd
        doc=http.post("/documents",files={"file":("resume.txt",b"Synthetic","text/plain")}).raise_for_status().json()
        http.put("/profile",json={"Personal":{"First name":"Ava","Last name":"Example","Email":email,"Phone":"+12025550123"},
            "Employment":[{"Employer name":"Test A","Job designation":"Engineer","Start date":"2021-05-01"},
                          {"Employer name":"Test B","Job designation":"Developer","Start date":"2019-05-01"}],
            "Education":[{"University":"Test school","Degree":"BS"}],"defaultResume":doc["id"],
            "Eligibility":{"United States":{"Legally authorized to work":"Yes","Currently require sponsorship":"No"}},
            "declineUnanswered":True}).raise_for_status()

    def test_workspace_click_starts_autofill(self):
        workspace_url = "http://localhost:3000/"
        workspace = """<button data-fieldwork-apply data-board="fixture" data-job-id="123"
            data-title="Engineer" data-country="United States" data-company="Fixture">AI Apply</button>"""
        employer = """<form>
            <label>Preferred interview time<input required></label>
            <label>First name<input id="first" required></label>
            <label>Last name<input id="last" required></label>
            <label>Email<input id="email" type="email" required></label>
            <label>Full name<input id="full-name" required></label>
            <div id="upload-label-resume">Resume/CV</div>
            <label for="resume">Attach</label><input id="resume" type="file">
            <button>Submit application</button></form>"""
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp, sync_playwright() as playwright:
            directory = Path(temp) / "employer"
            directory.mkdir()
            (directory / "apply.html").write_text(employer, encoding="utf-8")
            handler = functools.partial(SimpleHTTPRequestHandler, directory=directory)
            server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
            url = f"http://127.0.0.1:{server.server_port}/apply.html"
            target = url + "?for=fixture&token=123"
            extension = Path(temp) / "extension"
            shutil.copytree(ROOT / "extension", extension)
            background = extension / "background.js"
            background.write_text(background.read_text("utf-8").replace("https://job-boards.greenhouse.io/embed/job_app", url), encoding="utf-8")
            manifest = extension / "manifest.json"
            manifest.write_text(manifest.read_text().replace("https://job-boards.greenhouse.io/*", "http://127.0.0.1/*"))
            browser = playwright.chromium.launch_persistent_context(str(Path(temp)/"profile"), executable_path=os.getenv("BROWSER_EXECUTABLE"),
                channel="chromium", headless=True, args=["--disable-extensions-except="+str(extension),"--load-extension="+str(extension)])
            try:
                browser.route(workspace_url, lambda route: route.fulfill(content_type="text/html", body=workspace))
                page = browser.new_page()
                page.goto(workspace_url)
                page.evaluate("token => sessionStorage.setItem('fieldwork', token)", self.http.headers["Authorization"][7:])
                page.evaluate("document.addEventListener('fieldwork:apply-status', event => document.title = event.detail.message)")
                page.get_by_text("AI Apply").click()
                page.wait_for_function("document.title.length > 0", timeout=15000)
                self.assertIn("Application opened", page.title())
                deadline = time.monotonic() + 10
                while not any(tab.url == target for tab in browser.pages) and time.monotonic() < deadline:
                    page.wait_for_timeout(50)
                self.assertIn(target, [tab.url for tab in browser.pages])
                career = next(tab for tab in browser.pages if tab.url == target)
                career.wait_for_function("document.querySelector('#resume')?.files[0]?.name === 'resume.txt'", timeout=20000)
                self.assertEqual(career.locator("#first").input_value(), "Ava")
                self.assertEqual(career.locator("#last").input_value(), "Example")
                self.assertEqual(career.locator("#email").input_value(), self.email)
                self.assertEqual(career.locator("#full-name").input_value(), "Ava Example")
                self.assertIsNone(career.evaluate("sessionStorage.getItem('fieldwork')"))
                for _ in range(60):
                    sessions = self.http.get("/sessions").raise_for_status().json()
                    if sessions and sessions[0]["stage"] == "USER_INPUT_REQUIRED":
                        break
                    time.sleep(.1)
                self.assertEqual(len(sessions), 1)
                self.assertEqual(sessions[0]["pending"], "Preferred interview time")
                self.assertEqual(sessions[0]["title"], "Engineer")
                self.assertEqual(sessions[0]["country"], "United States")
            finally:
                browser.close()

    def test_panel_on_direct_career_page(self):
        http, email, passwd = self.http, self.email, self.passwd
        handler=functools.partial(SimpleHTTPRequestHandler,directory=ROOT/"fixture")
        fixture=ThreadingHTTPServer(("127.0.0.1",0),handler)
        threading.Thread(target=fixture.serve_forever,daemon=True).start()
        self.addCleanup(fixture.server_close)
        self.addCleanup(fixture.shutdown)
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp,sync_playwright() as pw:
            extension=Path(tmp)/"extension"
            shutil.copytree(ROOT/"extension",extension)
            manifest=json.loads((extension/"manifest.json").read_text())
            # Grant the test fixture origin in place of the toolbar's manual activeTab gesture.
            manifest["host_permissions"].append("http://127.0.0.1/*")
            (extension/"manifest.json").write_text(json.dumps(manifest))
            browser=pw.chromium.launch_persistent_context(str(Path(tmp)/"profile"),executable_path=os.getenv("BROWSER_EXECUTABLE"),
                channel="chromium",headless=True,args=["--disable-extensions-except="+str(extension),"--load-extension="+str(extension)])
            try:
                worker=browser.service_workers[0] if browser.service_workers else browser.wait_for_event("serviceworker",timeout=15000)
                panel=browser.new_page()
                panel.goto(worker.url.rsplit("/",1)[0]+"/panel.html")
                panel.locator("#email").fill(email)
                panel.locator("#password").fill(passwd)
                panel.locator("#login button").click()
                panel.locator("#start").wait_for()
                career=browser.new_page()
                career.goto(f"http://127.0.0.1:{fixture.server_port}")
                career.bring_to_front()
                panel.evaluate("document.querySelector('#start').click()")
                try:
                    panel.locator("#answer").wait_for(timeout=45000)
                except Exception:
                    self.fail("Panel state: "+panel.locator("#status").inner_text())
                self.assertIn("Preferred interview time",panel.locator("#prompt").inner_text())
                panel.locator("#answer").fill("Morning")
                panel.locator("#reuse").check()
                panel.locator("#confirm").click()
                panel.locator("#approve").wait_for(timeout=15000)
                self.assertTrue(career.url.endswith("step=4"))
                self.assertIn("Test B",career.locator("dl").inner_text())
                self.assertEqual(http.get("/sessions").json()[0]["stage"],"READY_FOR_REVIEW")
                panel.locator("#approve").click()
                career.wait_for_url("**/?step=5")
                panel.locator("#controls").wait_for(state="hidden")
                self.assertEqual(http.get("/sessions").json()[0]["stage"],"SUBMITTED")
            finally:
                browser.close()

