"""Browser smoke test for the running frontend using a disposable backend and synthetic resume.
Run from the repository root with .venv/Scripts/python -m tests.ui_onboarding.
Set LIVE_RESUME_TEST=1 to exercise the configured extraction model.
"""
import os
import socket
import tempfile
import threading
import time
from pathlib import Path
from unittest.mock import patch

import uvicorn
from playwright.sync_api import sync_playwright

SAMPLE = """Avery Carter
avery@example.test
+1 202 555 0146
Professional Experience
Software Engineer | Example Systems | 2020-2024
Education
BSc Computer Science | Example University | 2019
"""


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
        os.environ["DATABASE_URL"]="sqlite:///"+str(Path(temp)/"smoke.db")
        from api import storage
        storage.STATE=Path(temp)
        from api.main import app
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            endpoint="http://127.0.0.1:"+str(sock.getsockname()[1])
            server=uvicorn.Server(uvicorn.Config(app,log_level="error"))
            thread=threading.Thread(target=server.run,kwargs={"sockets":[sock]},daemon=True)
            thread.start()
            try:
                for _ in range(100):
                    if server.started:break
                    time.sleep(.05)
                from contextlib import nullcontext
                parser=nullcontext() if os.getenv("LIVE_RESUME_TEST")=="1" else patch("api.resume.extract_history",return_value={
                    "Personal":[{"First name":"Avery","Last name":"Carter"}],
                    "Employment":[{"Employer name":"Example Systems"}],"Education":[{"University":"Example University"}]})
                with parser,sync_playwright() as pw:
                    browser=pw.chromium.launch(executable_path=os.getenv("BROWSER_EXECUTABLE"),headless=True)
                    page=browser.new_page(viewport={"width":1360,"height":840})
                    page.route("http://localhost:8000/**",lambda route:route.continue_(url=route.request.url.replace("http://localhost:8000",endpoint)))
                    page.goto("http://localhost:3000")
                    page.get_by_role("button",name="Create account").click()
                    page.get_by_label("Email address").fill("candidate@example.test")
                    page.get_by_label("Password").fill("synthetic-password")
                    page.get_by_role("button",name="Create account").click()
                    page.get_by_role("heading",name="Start with your resume").wait_for()
                    page.get_by_label("Resume file").set_input_files({"name":"sample.txt","mimeType":"text/plain","buffer":SAMPLE.encode()})
                    page.get_by_role("heading",name="Review your details").wait_for(timeout=60000)
                    page.reload()
                    page.get_by_role("heading",name="Review your details").wait_for()
                    assert page.get_by_label("First name",exact=True).input_value()=="Avery"
                    assert page.get_by_label("Employer name").input_value()=="Example Systems"
                    assert page.get_by_label("University",exact=True).input_value()=="Example University"
                    page.get_by_label("First name",exact=True).fill("Ava")
                    page.get_by_role("button",name="Confirm and save profile").click()
                    page.get_by_role("heading",name="Candidate profile").wait_for()
                    page.reload()
                    page.get_by_role("heading",name="Candidate profile").wait_for()
                    assert page.get_by_label("First name",exact=True).input_value()=="Ava"
                    page.get_by_role("button",name="Documents",exact=True).click()
                    assert page.get_by_role("button",name="Default resume").is_visible()
                    page.set_viewport_size({"width":390,"height":844})
                    page.get_by_role("button",name="Import resume").click()
                    assert page.get_by_role("heading",name="Start with your resume").is_visible()
                    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                    browser.close()
                    print("PASS: registration, resume-first onboarding, review recovery, corrected profile, default document and mobile layout")
            finally:
                server.should_exit=True
                thread.join(5)
                storage.db.dispose()


if __name__=="__main__":
    main()
