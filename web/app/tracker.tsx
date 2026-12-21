import { useEffect, useState } from "react";
import { Activity, ArrowRight, ChevronDown, CircleCheck, Clock3, Inbox, ListChecks, MapPin, Radio } from "lucide-react";
import { errorText, type Application, type Checkpoint, type Client } from "./data";
import { Notice, PageTitle, Spinner } from "./ui";

const filters = [
  ["All applications", ListChecks], ["In progress", Activity], ["Needs attention", Clock3], ["Submitted", CircleCheck],
] as const;
type Filter = typeof filters[number][0];

function group(stage: string): Filter | "Cancelled" {
  if (stage === "SUBMITTED") return "Submitted";
  if (stage === "CANCELLED") return "Cancelled";
  if (["PAUSED", "FAILED", "CAPTCHA_DETECTED", "AUTHENTICATION_REQUIRED", "USER_INPUT_REQUIRED", "READY_FOR_REVIEW"].includes(stage)) return "Needs attention";
  return "In progress";
}

function statusLabel(stage: string) {
  return stage.charAt(0) + stage.slice(1).toLowerCase().replaceAll("_", " ").replace("Captcha", "CAPTCHA");
}

function timestamp(value: string) {
  return new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function Timeline({ request, session }: { request: Client; session: Application }) {
  const [events, setEvents] = useState<Checkpoint[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    request<Checkpoint[]>(`/sessions/${session.id}/history`, "GET", undefined, controller.signal)
      .then(rows => { setEvents(rows.reverse()); setError(""); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [request, session.id, session.updated]);
  return (
    <div className="timeline">
      <h3>Agent activity</h3>
      <Notice error>{error}</Notice>
      {!events && !error && <Spinner/>}
      {events?.length === 0 && <p>Waiting for the first update from the extension.</p>}
      <ol>{events?.map(item => <li key={item.id}>
        <span>{statusLabel(item.stage)}{item.page ? ` · Page ${item.page}` : ""}</span>
        <time dateTime={item.updated}>{timestamp(item.updated)}</time>
      </li>)}</ol>
    </div>
  );
}

function ApplicationRow({ session, request }: { session: Application; request: Client }) {
  const [expanded, setExpanded] = useState(false);
  const category = group(session.stage);
  return (
    <article className="application panel">
      <div className="session-main">
        <div>
          <small>{session.company || session.origin}</small>
          <h2>{session.title || session.company || "Application"}</h2>
          <div className="metadata"><span><MapPin/>{session.country}</span><span><Clock3/>{timestamp(session.updated)}</span></div>
        </div>
        <span className="stage" data-group={category}>{statusLabel(session.stage)}</span>
      </div>
      {session.pending && <p className="pending">{session.pending}</p>}
      <Notice error>{session.error}</Notice>
      <Notice>{session.evidence}</Notice>
      <div className="session-foot">
        <span>Page {session.page || 1}</span>
        {!!session.detected && <><progress aria-label="Fields completed" max={session.detected} value={session.completed || 0}/>
          <span>{session.completed || 0} of {session.detected} fields</span></>}
        <button className="plain" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>Activity<ChevronDown/></button>
      </div>
      {expanded && <Timeline {...{ request, session }}/>}
    </article>
  );
}

export function Tracker({ request, findJobs }: { request: Client; findJobs: () => void }) {
  const [sessions, setSessions] = useState<Application[]>();
  const [filter, setFilter] = useState<Filter>("All applications");
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const rows = await request<Application[]>("/sessions", "GET", undefined, controller.signal);
        setSessions(rows);
        setError("");
      } catch (reason) {
        if (!controller.signal.aborted) setError(errorText(reason));
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 2000);
      }
    }
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [request]);

  function matches(label: Filter) {
    return label === "All applications" ? sessions : sessions.filter(row => group(row.stage) === label);
  }
  const visible = sessions && matches(filter);
  return (
    <>
      <PageTitle title="Application tracker" description="Follow your applications and review requests from the browser extension.">
        {sessions && !error && <span className="live"><Radio/>Live updates</span>}
      </PageTitle>
      <Notice error>{error && `${error} Reconnecting…`}</Notice>
      {!sessions && !error && <div className="loading" role="status"><Spinner/>Loading applications…</div>}
      {sessions && <>
        <div className="filters" aria-label="Filter applications">
          {filters.map(([label, Icon]) => <button className="panel" key={label} aria-pressed={label === filter} onClick={() => setFilter(label)}>
            <span><Icon/>{label}</span><strong>{matches(label).length}</strong>
          </button>)}
        </div>
        {visible.map(session => <ApplicationRow key={session.id} {...{ session, request }}/>)}
        {!sessions.length ? <section className="empty panel">
          <span className="tile"><Inbox/></span><h2>No applications yet</h2>
          <p>Start AI Apply in the Fieldwork extension to follow the application here.</p>
          <button onClick={findJobs}>Find jobs<ArrowRight/></button>
        </section> : !visible.length && <section className="empty panel">
          <h2>No applications in this view</h2><button className="link" onClick={() => setFilter("All applications")}>Show all applications</button>
        </section>}
      </>}
    </>
  );
}
