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
    def test_panel_on_direct_career_page(self):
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
        doc=http.post("/documents",files={"file":("resume.txt",b"Synthetic","text/plain")}).raise_for_status().json()
        http.put("/profile",json={"Personal":{"First name":"Ava","Last name":"Example","Email":email,"Phone":"+12025550123"},
            "Employment":[{"Employer name":"Test A","Job designation":"Engineer","Start date":"2021-05-01"},
                          {"Employer name":"Test B","Job designation":"Developer","Start date":"2019-05-01"}],
            "Education":[{"University":"Test school","Degree":"BS"}],"defaultResume":doc["id"],
            "Eligibility":{"United States":{"Legally authorized to work":"Yes","Currently require sponsorship":"No"}},
            "declineUnanswered":True}).raise_for_status()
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

