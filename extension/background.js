chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});

const launching = new Set();
const workspaceOrigins = ["http://localhost:3000", "http://127.0.0.1:3000"];
const apiBase = "http://localhost:8000";

async function launch(job, windowId, opened) {
  await opened;
  const key = "run" + windowId;
  if ((await chrome.storage.session.get(key))[key]) {
    throw Error("Finish or end the current application in the Fieldwork panel before starting another.");
  }
  if (!job.token) throw Error("Sign in to the workspace and try again.");
  const target = new URL("https://job-boards.greenhouse.io/embed/job_app");
  target.search = new URLSearchParams({ for: job.board, token: job.jobId }).toString();
  const headers = { Authorization: "Bearer " + job.token, "Content-Type": "application/json" };
  async function request(path, body) {
    const response = await fetch(apiBase + path, {
      headers, method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    });
    if (!response.ok) throw Error(response.status === 401 ? "Sign in to Fieldwork again." : "Fieldwork could not start this application.");
    return response.json();
  }
  const sizes = await request("/record-counts");
  const record = await request("/sessions", {
    url: target.href, country: job.country, title: job.title, company: job.company,
  });
  try {
    const tab = await chrome.tabs.create({ windowId, url: target.href, active: true });
    await chrome.storage.session.set({ [key]: {
      id: record.id, employer: record.employer, origin: target.origin, tab: tab.id,
      page: 1, sizes, country: job.country, workspaceToken: job.token,
      applicationUrl: target.href, autoStart: true,
    } });
  } catch (error) {
    await request("/sessions/" + record.id + "/event", {stage: "FAILED", error: "Could not open the employer application."});
    throw error;
  }
}

chrome.runtime.onMessage.addListener((job, sender, respond) => {
  if (job?.type !== "launch-application" || sender.frameId !== 0 || !sender.tab ||
      !workspaceOrigins.includes(sender.origin) || !/^[\w-]+$/.test(job.board || "") ||
      !/^[1-9]\d*$/.test(job.jobId || "")) return;
  const windowId = sender.tab.windowId;
  if (launching.has(windowId)) {
    respond({ error: "An application is already opening in this window." });
    return;
  }
  launching.add(windowId);
  const opened = chrome.sidePanel.open({ windowId });
  launch(job, windowId, opened)
    .then(() => respond({ ok: true }), error => respond({ error: error.message }))
    .finally(() => launching.delete(windowId));
  return true;
});
