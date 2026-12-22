"""Interactive, isolated Playwright worker for an explicitly selected application."""
import argparse
import getpass
import json
import os
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from playwright.sync_api import sync_playwright

ENGINE=(Path(__file__).resolve().parents[1]/"extension/engine.js").read_text(encoding="utf-8")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument("--country",required=True)
    parser.add_argument("--semantic",action="store_true")
    args=parser.parse_args()
    api=httpx.Client(base_url="http://localhost:8000",timeout=60)
    def post(path,data):
        response=api.post(path,json=data)
        response.raise_for_status()
        return response.json()
    token=post("/auth/login",{"email":input("Fieldwork account email: "),"password":getpass.getpass()})["token"]
    api.headers["Authorization"]="Bearer "+token
    sid=post("/sessions",dict(url=args.url,country=args.country,semantic=args.semantic))["id"]
    route="/sessions/"+sid
    origin="{0.scheme}://{0.netloc}".format(urlsplit(args.url))
    with sync_playwright() as pw:
        cdp=os.getenv("MANAGED_CDP_URL")
        browser=pw.chromium.connect_over_cdp(cdp) if cdp else pw.chromium.launch(headless=False,executable_path=os.getenv("BROWSER_EXECUTABLE"))
        context=browser.new_context()
        page=context.new_page()
        debugger=context.new_cdp_session(page)
        def action(name,*arguments):
            frame=debugger.send("Page.getFrameTree")["frameTree"]["frame"]["id"]
            world=debugger.send("Page.createIsolatedWorld",{"frameId":frame,"worldName":"Fieldwork"})["executionContextId"]
            # Origin is checked inside the same execution context as the action.
            expression="(async()=>{if(location.origin!=="+json.dumps(origin)+")throw Error('Origin changed');"+ENGINE+";return await fieldwork."+name+"(..."+json.dumps(arguments)+")})()"
            result=debugger.send("Runtime.evaluate",{"expression":expression,"contextId":world,"returnByValue":True,"awaitPromise":True})
            if "exceptionDetails" in result:
                raise RuntimeError("Browser action interrupted. Inspect the employer tab.")
            return result["result"].get("value")
        number=1
        def event(stage,**extra):
            post(route+"/event",dict(stage=stage,page=number,**extra))
        try:
            page.goto(args.url,wait_until="domcontentloaded")
            event("BROWSER_OPENED")
            seen=set()
            sizes=api.get("/record-counts").raise_for_status().json()
            for _ in range(350):
                snap=action("inspect")
                fields=snap["fields"]
                if snap["blocked"]:
                    event(snap["blocked"])
                    input("Complete the challenge or sign-in manually, then press Enter. ")
                    continue
                answers=post(route+"/resolve",dict(origin=origin,fields=fields))
                event("FORM_FILLING",detected=len(fields),completed=sum(f["filled"] and not f["invalid"] for f in fields))
                for i,(f,a) in enumerate(zip(fields,answers)):
                    if f["filled"] and not f["invalid"]:
                        continue
                    if not f["required"] and not a["value"]:
                        continue
                    doc=api.get("/documents/"+a["value"]).raise_for_status().json() if a["source"]=="document" else None
                    if a["confirm"] or f["invalid"] or not action("fill",i,f,a["value"],doc):
                        event("USER_INPUT_REQUIRED",pending=f["label"])
                        input("Complete this field manually and press Enter: "+f["label"]+" ")
                    break
                else:
                    if snap["errors"]:
                        event("USER_INPUT_REQUIRED",error="Check employer validation.")
                        input("Resolve validation messages, then press Enter. ")
                        continue
                    if snap["submit"]:
                        event("READY_FOR_REVIEW")
                        if input("Review the employer page. Type SUBMIT to approve: ")!="SUBMIT":
                            event("PAUSED")
                            return
                        if action("inspect")!=snap:
                            continue
                        event("SUBMITTING",approved=True)
                        action("click","submit")
                        for attempt in range(40):
                            page.wait_for_timeout(350)
                            ev=action("inspect")["evidence"]
                            if ev and not snap["evidence"]:
                                event("SUBMITTED",evidence=ev)
                                return
                        print("Confirmation unavailable. Check the employer page.")
                        input("Press Enter to close this context. ")
                        return
                    nav=next((s for s in snap["additions"] if len({f["index"] for f in fields if f["section"]==s})<sizes[s]),None)
                    nav=nav or ("next" if snap["next"] else "apply" if snap["apply"] and not fields else None)
                    signature=(snap["path"],tuple((f["label"],f["index"]) for f in fields))
                    if not nav or signature in seen:
                        event("PAUSED")
                        input("Inspect the application and navigate manually, then press Enter. ")
                        continue
                    seen.add(signature)
                    event("NAVIGATING_NEXT_PAGE")
                    action("click",nav)
                    page.wait_for_timeout(600)
                    if nav in ("next","apply"):
                        number+=1
            event("PAUSED",error="Action limit reached")
        finally:
            context.close()
            if not cdp:
                browser.close()
            api.close()


if __name__=="__main__":
    main()

