import asyncio
import base64
import hmac
import io
import json
import re
import secrets
import time
from pathlib import Path
from typing import Annotated
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from pypdf import PdfReader
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from typing_extensions import TypedDict

from . import matching as m
from .adapters import identify
from . import discovery
import httpx
from .storage import *

migrate()
app = FastAPI(title="Fieldwork application workspace",version="0.1")
app.add_middleware(CORSMiddleware,allow_origins=["http://localhost:3000","http://127.0.0.1:3000"],
    allow_methods=["GET","PUT","POST","DELETE"],allow_headers=["Authorization","Content-Type"])


class Login(BaseModel):
    email: str = Field(min_length=3,max_length=254)
    password: str = Field(min_length=10,max_length=128)


def user(auth: Annotated[HTTPAuthorizationCredentials,Depends(HTTPBearer())]):
    with db.connect() as con:
        owner = con.execute(text("SELECT owner FROM tokens WHERE token_hash=:h AND expires>:t"),
                            dict(h=digest(auth.credentials),t=int(time.time()))).scalar()
    if not owner:
        raise HTTPException(401,"Sign in again")
    return owner


Owner = Annotated[str,Depends(user)]


def one(uid,kind,key):
    found = records(uid,kind,key)
    if not found:
        raise HTTPException(404,"Record not found")
    return found[0]


@app.post("/auth/{action}")
def authenticate(action:str, data:Login):
    email = data.email.strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+",email):
        raise HTTPException(422,"Enter a valid email address")
    login = digest(email)
    with db.begin() as con:
        if action=="register":
            uid,salt = uuid4().hex,secrets.token_hex(16)
            try:
                con.execute(text("INSERT INTO users VALUES (:id,:h,:s,:v)"),dict(id=uid,h=login,s=salt,v=password(data.password,salt)))
            except IntegrityError:
                raise HTTPException(409,"Email already registered")
        elif action=="login":
            row = con.execute(text("SELECT * FROM users WHERE login_hash=:h"),dict(h=login)).first()
            if not row or not hmac.compare_digest(row.verifier,password(data.password,row.salt)):
                raise HTTPException(401,"Invalid credentials")
            uid = row.id
        else:
            raise HTTPException(404)
        token = secrets.token_urlsafe(48)
        con.execute(text("INSERT INTO tokens VALUES (:h,:u,:t)"),dict(h=digest(token),u=uid,t=int(time.time())+86400))
    return {"token":token}


@app.get("/schema")
def schema():
    return {k:getattr(m,v) for k,v in dict(statusHints="STATUS_HINTS",Personal="PERSONAL",Education="EDUCATION",Employment="EMPLOYMENT",
        Eligibility="ELIGIBILITY",Disclosure="DISCLOSURE",Preferences="PREFERENCES",countries="COUNTRIES",screening="SCREENING").items()}


@app.get("/profile")
def profile(uid:Owner):
    rows = records(uid,"profile","profile")
    return rows[0] if rows else {}


@app.put("/profile")
def update(uid:Owner,data:dict):
    save(uid,"profile",data,"profile")
    return {"saved":True}


@app.get("/library")
def library(uid:Owner):
    return records(uid,"answer")


@app.get("/record-counts")
def record_counts(uid:Owner):
    data = profile(uid)
    return {key:len(data.get(key,[])) for key in ("Education","Employment")}


class Answer(BaseModel):
    question:str = Field(min_length=1,max_length=500)
    answer:str = Field(min_length=1,max_length=4000)
    aliases:list[str] = []
    country:str = ""
    employer:str = ""
    reuse:bool = False
    answer_type:str = "text"
    sensitivity:str = "user-confirmed"


@app.post("/library")
def add(uid:Owner,data:Answer):
    answer = data.model_dump()
    if m.LEGAL.search(data.question):
        answer.update(reuse=False,sensitivity="requires fresh confirmation")
    canonical = m.norm(data.question).replace(" ","_")
    key = digest(str((canonical,data.country,data.employer)))
    save(uid,"answer",dict(answer,canonical=canonical,confirmed=m.stamp()),key)
    return {"id":key}


@app.get("/documents")
def documents(uid:Owner):
    return records(uid,"document")


@app.post("/documents")
async def upload(uid:Owner,file:UploadFile=File(),kind:str=Form("Resume"),parse_history:bool=Form(False)):
    content = await file.read(10*1024*1024+1)
    if len(content)>10*1024*1024:
        raise HTTPException(413,"10 MB maximum")
    key = uuid4().hex
    filename = Path((file.filename or "document").replace("\\","/")).name
    document_bytes(uid,key,content)
    data = dict(name=filename,kind=kind,size=len(content),mime=file.content_type or "application/octet-stream")
    save(uid,"document",data,key)
    suggestions = {}
    proposed_history = {}
    resume = ""
    if kind=="Resume":
        try:
            if filename.lower().endswith(".pdf"):
                resume = "\n".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(content)).pages[:12])
            elif filename.lower().endswith(".docx"):
                import zipfile
                from xml.etree import ElementTree
                with zipfile.ZipFile(io.BytesIO(content)) as archive:
                    info = archive.getinfo("word/document.xml")
                    resume = " ".join(ElementTree.fromstring(archive.read(info)).itertext()) if info.file_size<5_000_000 else ""
            else:
                resume = content.decode() if filename.lower().endswith(".txt") else ""
            for k,pattern in {"Email":r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}","Phone":r"\+\d[\d ()-]{7,18}\d","LinkedIn URL":r"https://(?:www\.)?linkedin\.com/in/[\w-]+"}.items():
                match = re.search(pattern,resume,re.I)
                if match:
                    suggestions[k]=match[0]
            for label in ("First name","Last name","Middle name","City","Postal code"):
                match = re.search(r"(?im)^"+label+r"[ \t]*:[ \t]*([^\r\n|]{1,100})$",resume)
                if match:
                    suggestions[label]=match[1].strip()
            github = re.search(r"https://(?:www\.)?github\.com/[\w-]+",resume,re.I)
            if github:
                suggestions["GitHub URL"]=github[0]
        except Exception:
            pass
    warning = "This file has no readable text. Try a text-based PDF, DOCX or TXT file." if kind=="Resume" and not resume.strip() else ""
    if parse_history and resume:
        from .resume import extract_history
        try:
            proposed_history = await asyncio.to_thread(extract_history,resume)
            for personal in proposed_history.pop("Personal",[]):
                suggestions.update(personal)
        except Exception:
            warning = "History extraction was unavailable. The uploaded resume is saved."
    result = dict(data,id=key,suggestions=suggestions,history=proposed_history,warning=warning)
    if kind=="Resume":
        save(uid,"document",dict(data,importDraft=result,importedAt=m.stamp()),key)
    return result


@app.get("/documents/{key}")
def download(key:str,uid:Owner):
    doc = one(uid,"document",key)
    return dict(name=doc["name"],mime=doc["mime"],data=base64.b64encode(document_bytes(uid,key)).decode())


def validate_search(country):
    if country and country not in m.COUNTRIES:
        raise HTTPException(422,"Choose a supported country or all countries")


@app.get("/jobs")
async def jobs(uid: Owner, role: str = "", country: str = ""):
    validate_search(country)
    return await discovery.search(role.strip(), country)


@app.get("/jobs/stream")
async def stream_jobs(uid: Owner, role: str = "", country: str = ""):
    validate_search(country)

    async def updates():
        async for event in discovery.search_updates(role.strip(), country):
            yield json.dumps(event, separators=(",", ":")) + "\n"

    return StreamingResponse(updates(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@app.get("/jobs/detail/{board}/{job_id}")
async def job_detail(board: str, job_id: int, uid: Owner):
    if board not in discovery.configured_boards() or job_id <= 0:
        raise HTTPException(404, "Unknown listing")
    try:
        row = await asyncio.wait_for(discovery.greenhouse(board, job_id), discovery.BOARD_TIMEOUT)
        if not isinstance(row, dict) or row.get("id") != job_id:
            raise HTTPException(502, "The employer returned an unexpected listing.")
        return {"available": True, "description": discovery.plain_text(row.get("content"))}
    except httpx.HTTPStatusError as error:
        if error.response.status_code in (404, 410):
            return {"available": False, "description": ""}
        raise HTTPException(502, "The employer could not provide this description.")
    except (httpx.HTTPError, TimeoutError, ValueError):
        raise HTTPException(503, "The description is temporarily unavailable.")


class Application(BaseModel):
    url:str
    country:str
    company:str=""
    title:str=""
    semantic:bool=False


@app.post("/sessions")
def start(data:Application,uid:Owner):
    url = urlsplit(data.url)
    if data.country not in m.COUNTRIES or not url.hostname or not (url.scheme=="https" or url.scheme=="http" and url.hostname in ("localhost","127.0.0.1")):
        raise HTTPException(422,"Choose an HTTPS employer URL and country")
    ats,employer = identify(data.url)
    key = save(uid,"session",dict(data.model_dump(),ats=ats,employer=employer,origin=f"{url.scheme}://{url.netloc}",stage="JOB_SELECTED",updated=m.stamp()))
    return {"id":key,"employer":employer,"ats":ats}


@app.get("/sessions")
def sessions(uid:Owner):
    return sorted(records(uid,"session"),key=lambda x:x["updated"],reverse=True)


class Workflow(TypedDict):
    fields:list
    profile:dict
    library:list
    session:dict
    results:list


def resolve_page(state):
    return {"results":[m.resolve(f,state["profile"],state["library"],state["session"]) for f in state["fields"]]}


graph = StateGraph(Workflow)
graph.add_node("answer_resolution",resolve_page)
graph.add_edge(START,"answer_resolution")
graph.add_edge("answer_resolution",END)
resolver = graph.compile()


@app.post("/sessions/{key}/resolve")
def resolve(key:str,uid:Owner,data:dict):
    session = one(uid,"session",key)
    if session["origin"]!=data.get("origin") or session["stage"] in ("CANCELLED","SUBMITTED","PAUSED"):
        raise HTTPException(409,"Inactive session or changed origin")
    fields = data.get("fields",[])
    if len(fields)>200:
        raise HTTPException(422,"Page too large")
    result = resolver.invoke(dict(fields=fields,profile=profile(uid),library=library(uid),session=session))
    return result["results"]


@app.post("/sessions/{key}/event")
def event(key:str,uid:Owner,data:dict):
    session = one(uid,"session",key)
    stage = data.get("stage")
    if stage not in "BROWSER_OPENED FORM_DETECTED FIELDS_ANALYZED ANSWERS_RESOLVED FORM_FILLING VALIDATING_PAGE NAVIGATING_NEXT_PAGE USER_INPUT_REQUIRED CAPTCHA_DETECTED READY_FOR_REVIEW SUBMITTING SUBMITTED FAILED PAUSED CANCELLED AUTHENTICATION_REQUIRED".split():
        raise HTTPException(422,"Invalid stage")
    if session["stage"] in ("CANCELLED","SUBMITTED"):
        raise HTTPException(409,"Session closed")
    if session["stage"]=="SUBMITTING" and stage not in ("SUBMITTED","CANCELLED"):
        raise HTTPException(409,"Submission already attempted. Verify the employer confirmation.")
    if stage=="SUBMITTING" and (session["stage"]!="READY_FOR_REVIEW" or data.get("approved") is not True):
        raise HTTPException(409,"Review and approve first")
    if stage=="SUBMITTED" and (session["stage"]!="SUBMITTING" or not data.get("evidence")):
        raise HTTPException(409,"Employer confirmation required")
    checkpoint = {k:data[k] for k in ("page","detected","completed","pending","error","evidence") if k in data}
    now = m.stamp()
    prior = session["updated"]
    session.update(checkpoint,stage=stage,updated=now)
    with db.begin() as con:
        # The ciphertext is unique on each write. Compare-and-swap also protects
        # SQLite deployments where SELECT FOR UPDATE is unavailable.
        params = dict(u=uid,i=key)
        previous = con.execute(text("SELECT payload FROM records WHERE owner=:u AND id=:i AND kind='session'"),params).scalar_one()
        if decrypt(previous)["updated"]!=prior:
            raise HTTPException(409,"Session changed; refresh before continuing")
        changed = con.execute(text("UPDATE records SET payload=:p WHERE owner=:u AND id=:i AND kind='session' AND payload=:old"),
                              dict(params,p=encrypt(session),old=previous))
        if changed.rowcount!=1:
            raise HTTPException(409,"Session changed; refresh before continuing")
        events = [("checkpoint:"+key,dict(stage=stage,updated=now,**checkpoint))]
        if stage=="SUBMITTING":
            events.append(("approval",dict(session=key,at=now)))
        if stage=="SUBMITTED":
            events.append(("confirmation",dict(session=key,at=now,evidence=checkpoint["evidence"])))
        for kind,payload in events:
            con.execute(text("INSERT INTO records(owner,kind,id,payload) VALUES (:u,:k,:i,:p)"),
                        dict(u=uid,k=kind,i=uuid4().hex,p=encrypt(payload)))
    return session


@app.get("/sessions/{key}/history")
def history(key:str,uid:Owner):
    one(uid,"session",key)
    return sorted(records(uid,"checkpoint:"+key),key=lambda x:x["updated"])


@app.get("/events")
def stream(uid:Owner):
    async def updates():
        previous = None
        while True:
            rows = sessions(uid)
            if rows != previous:
                yield "data: "+json.dumps(rows)+"\n\n"
                previous = rows
            await asyncio.sleep(1)
    return StreamingResponse(updates(),media_type="text/event-stream")

