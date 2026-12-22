import asyncio
import html
import os
import re
import ssl
import json
import time
from collections import OrderedDict
from functools import lru_cache
from hashlib import sha256
from urllib.parse import urlsplit

import httpx
from langgraph.graph import END, START, StateGraph
from typing_extensions import TypedDict

DEFAULT_BOARDS = "stripe,airbnb,gitlab,mongodb,okta,datadog,rubrik,twilio,truecaller,zscaler,toast,elastic,deliveroo,purestorage"
COUNTRY_LOCATIONS = {
    "United States": r"United States|U\.?S\.?A?|New York|San Francisco|Seattle|Chicago|Austin|Boston|Denver|San Jose|Los Angeles|Atlanta|San Diego|Washington DC|San Mateo|California",
    "United Kingdom": r"United Kingdom|UK|England|Scotland|Wales|London|Manchester|Edinburgh|Bristol|Belfast|Cambridge, UK",
    "Canada": r"Canada|Toronto|Montr[eé]al|Vancouver|Ottawa|Calgary|Ontario|Qu[eé]bec",
    "India": r"India|Bengaluru|Bangalore|Hyderabad|Navi Mumbai|Mumbai|Pune|Chennai|Noida|Gurugram|Gurgaon|Delhi|Kolkata|Ahmedabad|Kochi|Coimbatore",
    "Germany": r"Germany|Deutschland|Berlin|Munich|München|Hamburg|Frankfurt|Cologne|Stuttgart",
    "Australia": r"Australia|Sydney|Melbourne|Brisbane|Perth|Adelaide|Canberra",
    "United Arab Emirates": r"United Arab Emirates|UAE|Dubai|Abu Dhabi|Sharjah",
    "Singapore": r"Singapore"
}
LOCATION_PATTERNS = {name: re.compile(r"\b(?:" + places + r")\b", re.I) for name, places in COUNTRY_LOCATIONS.items()}
WORLDWIDE = re.compile(r"(?:remote[\s,(-]+)?(?:worldwide|anywhere in the world|anywhere)(?:[\s,(-]+remote)?\)?|globally remote", re.I)


def title_terms(title):
    normalized = re.sub(r"\b(full|front|back)[\s-]*(stack|end)\b", r"\1 \2", title.casefold())
    normalized = re.sub(r"\b(sde|swe|software development engineer)\b", "software engineer", normalized)
    normalized = re.sub(r"\bqa\b", "quality assurance", normalized)
    aliases = {"developer": "engineer", "developers": "engineer", "engineers": "engineer",
               "sr": "senior", "jr": "junior"}
    return {aliases.get(word, word) for word in re.findall(r"[^\W_]+(?:\+\+|#)?", normalized)}


def configured_boards():
    names = os.getenv("GREENHOUSE_BOARDS", DEFAULT_BOARDS).split(",")
    return list(dict.fromkeys(name.strip() for name in names if re.fullmatch(r"[\w-]+", name.strip())))


BOARD_TIMEOUT = 8
INDEX_TTL = 120
_indexes = OrderedDict()
_inflight = {}


@lru_cache(maxsize=1)
def tls_context():
    return ssl.create_default_context()


def plain_text(content):
    return " ".join(html.unescape(re.sub("<[^>]+>", " ", html.unescape(content or ""))).split())


async def greenhouse(board, job_id=None, full=False):
    path = f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs"
    if job_id is not None:
        path += f"/{job_id}"
    async with httpx.AsyncClient(verify=tls_context(), timeout=BOARD_TIMEOUT) as client:
        response = await client.get(path, params={"content": "true"} if full else {})
        response.raise_for_status()
        return response.json()


async def refresh_index(board):
    payload = await asyncio.wait_for(greenhouse(board), BOARD_TIMEOUT)
    rows = payload.get("jobs") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise ValueError("Invalid board response")
    _indexes[board] = (time.monotonic() + INDEX_TTL, rows)
    _indexes.move_to_end(board)
    if len(_indexes) > 64:
        _indexes.popitem(last=False)
    return rows


async def board_index(board):
    entry = _indexes.get(board)
    if entry and entry[0] > time.monotonic():
        return entry[1]
    key = (asyncio.get_running_loop(), board)
    if key not in _inflight:
        task = asyncio.create_task(refresh_index(board))
        _inflight[key] = task

        def finished(result):
            _inflight.pop(key, None)
            if not result.cancelled():
                result.exception()

        task.add_done_callback(finished)
    return await asyncio.shield(_inflight[key])


class BoardState(TypedDict, total=False):
    board: str
    role: str
    country: str
    rows: list
    jobs: list
    unavailable: bool


async def discovery_agent(state):
    try:
        return {"rows": await board_index(state["board"])}
    except (httpx.HTTPError, TimeoutError, ValueError):
        return {"unavailable": True, "rows": []}


def validation_agent(state):
    matches = []
    country = state["country"]
    role = state["role"].strip()
    wanted = title_terms(role)
    for row in state["rows"]:
        if not isinstance(row, dict) or not isinstance(row.get("location"), dict):
            continue
        title = row.get("title")
        location = row["location"].get("name")
        url = row.get("absolute_url")
        job_id = row.get("id")
        if not all(isinstance(value, str) and value.strip() for value in (title, location, url)):
            continue
        title = html.unescape(title)
        if role and (not wanted or not wanted.issubset(title_terms(title))):
            continue
        if country and not LOCATION_PATTERNS[country].search(location) and not WORLDWIDE.fullmatch(location.strip()):
            continue
        try:
            parsed = urlsplit(url)
            if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
                continue
        except ValueError:
            continue
        if type(job_id) is not int or job_id <= 0 or ("internal_job_id" in row and row["internal_job_id"] is None):
            continue
        matches.append(dict(id=job_id, board=state["board"], title=title, location=location,
                            url=url.split("#", 1)[0], country=country, ats="Greenhouse",
                            company=row.get("company_name") or state["board"], updated=row.get("updated_at") or "",
                            posted=row.get("first_published"), salary=row.get("pay_input_ranges"),
                            description=plain_text(row.get("content"))))
    return {"jobs": matches}


workflow = StateGraph(BoardState)
workflow.add_node("discovery_agent", discovery_agent)
workflow.add_node("validation_agent", validation_agent)
workflow.add_edge(START, "discovery_agent")
workflow.add_edge("discovery_agent", "validation_agent")
workflow.add_edge("validation_agent", END)
board_agents = workflow.compile()


async def search_updates(role, country):
    boards = configured_boards()
    yield {"type": "start", "boards": boards}
    limit = asyncio.Semaphore(8)
    seen = set()

    async def investigate(board):
        async with limit:
            return await board_agents.ainvoke({"board": board, "role": role, "country": country})

    tasks = [asyncio.create_task(investigate(board)) for board in boards]
    try:
        for task in asyncio.as_completed(tasks):
            state = await task
            unique = []
            for job in state["jobs"]:
                if job["url"] not in seen:
                    seen.add(job["url"])
                    unique.append(job)
            yield {"type": "board", "board": state["board"], "jobs": unique,
                   "unavailable": state.get("unavailable", False)}
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    yield {"type": "done"}


async def search(role, country):
    if not role or not country:
        jobs, unavailable = [], []
        async for event in search_updates(role, country):
            if event["type"] == "board":
                jobs.extend(event["jobs"])
                if event["unavailable"]:
                    unavailable.append(event["board"])
        return {"jobs": jobs, "unavailable": unavailable}
    cache = None
    cache_key = "jobs:v2:"+sha256(json.dumps([role.casefold(),country,configured_boards()]).encode()).hexdigest()
    if os.getenv("REDIS_URL"):
        import redis.asyncio as redis
        cache = redis.from_url(os.environ["REDIS_URL"],socket_connect_timeout=1,socket_timeout=1)
        try:
            cached = await cache.get(cache_key)
            if cached:
                await cache.aclose()
                return json.loads(cached)
        except redis.RedisError:
            await cache.aclose()
            cache = None
    full_board_limit = asyncio.Semaphore(3)
    async def board(name):
        async with full_board_limit:
            payload = await asyncio.wait_for(greenhouse(name, full=True), 25)
            state = {"board": name, "role": role, "country": country, "rows": payload["jobs"]}
            return validation_agent(state)["jobs"]

    boards = configured_boards()
    results = await asyncio.gather(*(board(name) for name in boards), return_exceptions=True)
    jobs = {j["url"]:j for group in results if isinstance(group,list) for j in group}
    result = {"jobs":list(jobs.values()),"unavailable":[b for b,r in zip(boards,results) if isinstance(r,Exception)]}
    if cache is not None:
        try:
            if not result["unavailable"]:
                await cache.setex(cache_key,60,json.dumps(result))
        except redis.RedisError:
            pass
        finally:
            await cache.aclose()
    return result

