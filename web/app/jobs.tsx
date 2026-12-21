import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowUpRight, Building2, CalendarDays, ChevronRight, MapPin,
  Puzzle, Search, SearchX, Sparkles,
} from "lucide-react";
import { errorText, type Client, type Job, type Profile } from "./data";
import { Notice, PageTitle, Spinner } from "./ui";

type SearchProps = { request: Client; profile: Profile; countries: string[] };
type Results = { jobs: Job[]; unavailable: string[]; checked: number; total: number; done: boolean };
type Update = { type: "start"; boards: string[] } | { type: "board"; board: string; jobs: Job[]; unavailable: boolean } | { type: "done" };
const initialResults: Results = { jobs: [], unavailable: [], checked: 0, total: 0, done: false };

function Employer({ company }: { company: string }) {
  const letters = company.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0)).join("").toUpperCase();
  return <span className={`company color-${company.length % 4}`} aria-hidden="true">{letters || <Building2/>}</span>;
}

function JobDetail({ job, request, back }: { job: Job; request: Client; back: () => void }) {
  const [description, setDescription] = useState<string>();
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    request<{ available: boolean; description: string }>(`/jobs/detail/${encodeURIComponent(job.board)}/${job.id}`, "GET", undefined, controller.signal)
      .then(detail => {
        if (!controller.signal.aborted) {
          setDescription(detail.description);
          setAvailable(detail.available);
        }
      })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [job.board, job.id, request, attempt]);
  return (
    <article className="job-detail panel" aria-label="Job details">
      <button className="plain back" onClick={back}><ArrowLeft/>All results</button>
      <div className="employer"><Employer company={job.company}/><strong>{job.company}</strong></div>
      <h2>{job.title}</h2>
      <div className="metadata">
        <span><MapPin/>{job.location}</span>
        {job.updated && <span><CalendarDays/>{job.posted ? "Posted" : "Updated"} {new Date(job.posted || job.updated).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>}
        <span><Building2/>{job.ats}</span>
      </div>
      {available && <div className="apply-row">
        <a className="button" href={job.url} target="_blank" rel="noreferrer"><Sparkles/>AI Apply<ArrowUpRight/></a>
        <p><Puzzle/>Start Fieldwork in the employer tab to autofill this application.</p>
      </div>}
      <h3>About the role</h3>
      {!available ? <Notice error>The employer has removed this listing.</Notice>
        : error ? <><Notice error>{error}</Notice><button className="link" onClick={() => setAttempt(attempt + 1)}>Retry description</button></>
        : description === undefined ? <p role="status">Loading description…</p>
        : <p className="description">{description || "Open the employer’s listing for the full job description."}</p>}
    </article>
  );
}

export function JobSearch({ request, profile, countries }: SearchProps) {
  const preferred = profile.Preferences?.["Preferred countries"]?.split(",")[0].trim() || profile.Personal?.["Country of residence"];
  const [country, setCountry] = useState(countries.find(item => item.toLowerCase() === preferred?.toLowerCase()) || countries[0]);
  const [role, setRole] = useState(profile.Preferences?.["Preferred roles"]?.split(",")[0].trim() || profile.Employment?.[0]?.["Job designation"] || "Software Engineer");
  const [query, setQuery] = useState({ role, country });
  const [results, setResults] = useState(initialResults);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [sort, setSort] = useState("Recently updated");
  const [detailOpen, setDetailOpen] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setResults(initialResults);
    setError("");
    setSelected("");
    setDetailOpen(false);
    let complete = false;
    request.stream<Update>(`/jobs/stream?${new URLSearchParams(query)}`, controller.signal, event => {
      if (controller.signal.aborted) return;
      if (event.type === "start") setResults({ ...initialResults, total: event.boards.length });
      if (event.type === "board") {
        setResults(previous => ({
          ...previous, checked: previous.checked + 1, jobs: [...previous.jobs, ...event.jobs],
          unavailable: event.unavailable ? [...previous.unavailable, event.board] : previous.unavailable,
        }));
        if (event.jobs.length) setSelected(previous => previous || event.jobs[0].url);
      }
      if (event.type === "done") {
        complete = true;
        setResults(previous => ({ ...previous, done: true }));
      }
    }).then(() => { if (!complete && !controller.signal.aborted) setError("Search was interrupted. Search again to check the remaining boards."); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [query, request]);

  const jobs = [...(results?.jobs || [])].sort((left, right) => sort === "Company"
    ? left.company.localeCompare(right.company) : Date.parse(right.updated) - Date.parse(left.updated));
  const current = jobs.find(job => job.url === selected) || jobs[0];
  const loading = !results.done && !error;
  function showDetails(open: boolean, url?: string) {
    if (url) setSelected(url);
    setDetailOpen(open);
    if (window.matchMedia("(max-width: 1050px)").matches) resultsRef.current?.scrollIntoView({ block: "start" });
  }

  return (
    <>
      <PageTitle title="Job search" description="Explore openings published directly by employers."/>
      <form className="finder panel" onSubmit={event => {
        event.preventDefault();
        if (role.trim()) setQuery({ role: role.trim(), country });
      }}>
        <div className="input-icon"><Search/>
          <input aria-label="Job designation" placeholder="Job title or keyword" value={role} required onChange={event => setRole(event.target.value)}/>
        </div>
        <div className="input-icon"><MapPin/>
          <select aria-label="Country" value={country} onChange={event => setCountry(event.target.value)}>{countries.map(item => <option key={item}>{item}</option>)}</select>
        </div>
        <button disabled={!role.trim() || (loading && role.trim() === query.role && country === query.country)}>{loading && <Spinner/>}Search jobs</button>
      </form>
      <Notice error>{error}</Notice>
      {!!results?.unavailable.length && <Notice error>Unable to reach these job boards — {results.unavailable.join(", ")}. Search again to retry.</Notice>}
      {loading && <div className="search-loading" role="status">
        <p><Spinner/>{results.total ? `Search and validation agents checked ${results.checked} of ${results.total} employer boards.` : "Contacting employer boards…"}</p>
        {!current && <><div className="skeleton panel"/><div className="skeleton panel"/></>}
      </div>}
      {results.done && results.total === 0 && <Notice error>No employer boards are configured for this workspace.</Notice>}
      {results.done && results.total > results.unavailable.length && !current && <section className="empty panel" role="status">
        <span className="tile"><SearchX/></span><h2>No matching openings found</h2>
        <p>Try a shorter job title or search another country.</p>
      </section>}
      {current && <div ref={resultsRef} className={detailOpen ? "results showing-detail" : "results"}>
        <div className="job-list">
          <div className="spread result-count">
            <strong role="status">{jobs.length} {jobs.length === 1 ? "opening" : "openings"}</strong>
            <select aria-label="Sort by" value={sort} onChange={event => { setSort(event.target.value); setSelected(""); }}>
              <option>Recently updated</option><option>Company</option>
            </select>
          </div>
          <div className="job-rows" key={sort}>
            {jobs.map(job => <button className="job-row" key={job.url} aria-current={current.url === job.url} onClick={() => showDetails(true, job.url)}>
              <Employer company={job.company}/>
              <span><small>{job.company}</small><strong>{job.title}</strong><small><MapPin/>{job.location}</small></span>
              <ChevronRight/>
            </button>)}
          </div>
        </div>
        <JobDetail key={current.url} job={current} request={request} back={() => showDetails(false)}/>
      </div>}
    </>
  );
}
