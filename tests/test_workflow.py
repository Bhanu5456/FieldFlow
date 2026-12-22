import base64
import functools
import http.server
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
temp=tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"]="sqlite:///"+str(Path(temp.name)/"test.db")
os.environ["DATA_KEY"]=Fernet.generate_key().decode()
from api import storage
storage.STATE=Path(temp.name)
from api.main import app
from api.matching import resolve

def tearDownModule():
    storage.db.dispose()
    temp.cleanup()

class WorkflowTests(unittest.TestCase):
    def test_browser_workflow(self):
        client=TestClient(app)
        token=client.post("/auth/register",json={"email":"fixture@example.test","password":"fixture-password"}).json()["token"]
        client.headers["Authorization"]="Bearer "+token
        doc=client.post("/documents",files={"file":("resume.txt",b"fixture@example.test","text/plain")}).json()
        self.assertEqual(doc["suggestions"]["Email"],"fixture@example.test")
        profile={"Personal":{"First name":"Ava","Last name":"Example","Email":"fixture@example.test","Phone":"+12025550123"},
                 "Employment":[{"Employer name":"One","Job designation":"Engineer","Start date":"2020-03-01"},
                               {"Employer name":"Two","Job designation":"Developer","Start date":"2018-01-01"}],
                 "Education":[{"University":"Fixture University","Degree":"BS"}],
                 "Eligibility":{"United States":{"Legally authorized to work":"Yes","Currently require sponsorship":"Yes","Work authorization status":"User-confirmed fixture status"}},
                 "Disclosure":{"Protected veteran status":"Decline to answer"},"reuseDisclosure":True,"defaultResume":doc["id"]}
        self.assertEqual(client.put("/profile",json=profile).status_code,200)
        handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=ROOT/"fixture")
        server=http.server.ThreadingHTTPServer(("127.0.0.1",0),handler)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        origin="http://127.0.0.1:"+str(server.server_port)
        session=client.post("/sessions",json={"country":"United States","url":origin}).json()["id"]
        route="/sessions/"+session
        def event(stage,**rest):
            return client.post(route+"/event",json=dict(stage=stage,**rest))
        self.assertEqual(event("SUBMITTING",approved=True).status_code,409)
        self.assertEqual(event("SUBMITTED").status_code,409)
        with sync_playwright() as pw:
            exe=os.getenv("BROWSER_EXECUTABLE")
            browser=pw.chromium.launch(executable_path=exe,headless=True)
            page=browser.new_page()
            page.add_init_script(path=ROOT/"extension/engine.js")
            page.goto(origin)
            for step in range(1,4):
                if step==2:
                    page.evaluate("fieldwork.click('Employment')")
                for _ in range(25):
                    snap=page.evaluate("fieldwork.inspect()")
                    pending=[(i,f) for i,f in enumerate(snap["fields"]) if f["required"] and not f["filled"]]
                    if not pending:
                        break
                    i,f=pending[0]
                    result=client.post(route+"/resolve",json={"fields":[f],"origin":origin}).json()[0]
                    val=result["value"]
                    file=client.get("/documents/"+val).json() if result["source"]=="document" else None
                    if result["confirm"]:
                        self.assertEqual(f["label"],"Preferred interview time")
                        val="Morning"
                        event("USER_INPUT_REQUIRED",pending=f["label"])
                    if f["label"]=="Phone":
                        self.assertFalse(page.evaluate("args=>fieldwork.fill(...args)",[i,f,"x",None]))
                    self.assertTrue(page.evaluate("args=>fieldwork.fill(...args)",[i,f,val,file]),f)
                self.assertTrue(page.evaluate("document.querySelector('form').checkValidity()"))
                self.assertTrue(page.evaluate("fieldwork.click('next')"))
                page.wait_for_url("**/?step="+str(step+1))
            self.assertTrue(page.evaluate("fieldwork.inspect().submit"))
            self.assertIn("Two",page.locator("dl").inner_text())
            self.assertIn("resume.txt",page.locator("dl").inner_text())
            self.assertEqual(event("READY_FOR_REVIEW").status_code,200)
            self.assertEqual(event("SUBMITTING",approved=True).status_code,200)
            page.evaluate("fieldwork.click('submit')")
            page.wait_for_url("**/?step=5")
            evidence=page.evaluate("fieldwork.inspect().evidence")
            self.assertTrue(evidence)
            self.assertEqual(event("SUBMITTED",evidence=evidence).status_code,200)
            browser.close()
        other=client.post("/auth/register",json={"email":"other@example.test","password":"another-password"}).json()["token"]
        self.assertEqual(client.get("/documents/"+doc["id"],headers={"Authorization":"Bearer "+other}).status_code,404)

    def test_sensitive_answers(self):
        p={"Eligibility":{"United States":{"Currently require sponsorship":"No","Require future sponsorship":"Yes"}},"Disclosure":{"Gender":"Example"}}
        s={"origin":"https://example.org","country":"Canada"}
        def match(q):
            return resolve({"label":q},p,[],s)
        self.assertTrue(match("Currently require sponsorship")["confirm"])
        self.assertTrue(match("Gender")["confirm"])
        self.assertTrue(match("Electronic signature")["confirm"])
        s["country"]="United States"
        self.assertEqual(match("Will you now or in the future require sponsorship?")["value"],"Yes")

if __name__=="__main__":
    unittest.main()

