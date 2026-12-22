import asyncio
import unittest
from collections import Counter
from unittest.mock import patch

import httpx

from api import discovery


def listing(number, **fields):
    return dict({
        "id": number, "title": "Software Engineer", "location": {"name": "New York"},
        "absolute_url": f"https://jobs.example.test/{number}", "updated_at": "2026-11-01",
    }, **fields)


class DiscoveryTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        discovery._indexes.clear()
        self.addCleanup(discovery._indexes.clear)

    def test_title_variants_and_country_filters(self):
        rows = [listing(1, title="Senior Software Engineer", location={"name":"Chennai"}),
                listing(2, title="Developer, Full-Stack", location={"name":"Gurugram"}),
                listing(3, title="QA Engineer", location={"name":"Remote"}),
                listing(4, title="Senior Software Engineer", location={"name":"Remote - Worldwide"}),
                listing(5, title="Senior Software Engineer", location={"name":"Paris, France"})]
        def matches(role, country):
            return discovery.validation_agent({"board":"test","rows":rows,"role":role,"country":country})["jobs"]
        for query in ("Software Developer", "sr. software engineer", "SWE"):
            self.assertEqual([job["id"] for job in matches(query,"India")], [1,4])
        self.assertEqual([job["id"] for job in matches("fullstack engineer","India")], [2])
        self.assertEqual([job["id"] for job in matches("Quality Assurance","")], [3])
        self.assertEqual(matches("QA","India"), [])
        self.assertEqual(matches("Data Analyst",""), [])
        self.assertEqual(len(matches("","")), 5)
        self.assertEqual({job["country"] for job in matches("","")}, {""})
        self.assertEqual({job["country"] for job in matches("","India")}, {"India"})

    def test_explicit_board_configuration_takes_precedence(self):
        with patch.dict("os.environ", {"GREENHOUSE_BOARDS":"stripe,other,stripe"}):
            self.assertEqual(discovery.configured_boards(), ["stripe","other"])

    async def test_partial_results_before_slow_board_and_validation(self):
        release = asyncio.Event()

        async def provider(board):
            if board == "slow":
                await release.wait()
                return {"jobs": [listing(1), listing(5)]}
            if board == "offline":
                raise httpx.ConnectError("unreachable")
            return {"jobs": [listing(1), listing(2, absolute_url="http://example.test/2"),
                             listing(3, location={"name": "Singapore"}), listing(4, title="Designer"),
                             listing(6, internal_job_id=None), None]}

        with patch.object(discovery, "configured_boards", return_value=["slow", "fast", "offline"]), \
             patch.object(discovery, "greenhouse", side_effect=provider):
            stream = discovery.search_updates("software engineer", "United States")
            self.assertEqual((await anext(stream))["type"], "start")
            first = [await asyncio.wait_for(anext(stream), 3) for _ in range(2)]
            by_board = {event["board"]: event for event in first}
            self.assertEqual([job["id"] for job in by_board["fast"]["jobs"]], [1])
            self.assertTrue(by_board["offline"]["unavailable"])
            release.set()
            last = [event async for event in stream]
            self.assertEqual([job["id"] for job in last[0]["jobs"]], [5])
            self.assertEqual(last[-1]["type"], "done")

    async def test_concurrent_queries_share_fetch_and_cache_expires(self):
        calls = Counter()

        async def provider(board):
            calls[board] += 1
            await asyncio.sleep(0.01)
            return {"jobs": [listing(1), listing(2, title="Designer")]}

        async def ids(role):
            return [job["id"] async for event in discovery.search_updates(role, "United States")
                    for job in event.get("jobs", [])]

        with patch.object(discovery, "configured_boards", return_value=["fast"]), \
             patch.object(discovery, "greenhouse", side_effect=provider):
            self.assertEqual(await asyncio.gather(ids("Engineer"), ids("Designer")), [[1], [2]])
            self.assertEqual(await ids("Missing"), [])
            self.assertEqual(calls["fast"], 1)
            discovery._indexes["fast"] = (0, [])
            self.assertEqual(await ids("Designer"), [2])
            self.assertEqual(calls["fast"], 2)

    async def test_timed_out_board_can_be_retried(self):
        async def stalled(board):
            await asyncio.Event().wait()

        with patch.object(discovery, "BOARD_TIMEOUT", .02), patch.object(discovery, "greenhouse", side_effect=stalled):
            state = await discovery.discovery_agent({"board": "slow"})
            self.assertTrue(state["unavailable"])
        with patch.object(discovery, "greenhouse", return_value={"jobs": [listing(1)]}):
            self.assertEqual(await discovery.board_index("slow"), [listing(1)])
