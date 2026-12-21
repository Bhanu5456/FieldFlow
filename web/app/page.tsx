"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BriefcaseBusiness, ContactRound, Files, Globe2, GraduationCap, ListChecks,
  LogOut, Menu, MessagesSquare, Search, ShieldCheck, SlidersHorizontal, X,
} from "lucide-react";
import {
  createClient, errorText, mergeRecords, type Answer, type Client, type DocumentInfo,
  type Draft, type Profile, type Schema, type Section,
} from "./data";
import { Auth, Brand, Guide, Notice, Spinner } from "./ui";
import { ResumeImport } from "./import-resume";
import { ProfileEditor } from "./profile";
import { JobSearch } from "./jobs";
import { Tracker } from "./tracker";

const sections = [
  ["Personal", ContactRound], ["Education", GraduationCap], ["Employment", BriefcaseBusiness],
  ["Eligibility", Globe2], ["Disclosure", ShieldCheck], ["Preferences", SlidersHorizontal],
  ["Screening", MessagesSquare], ["Documents", Files],
] as const;
const tools = [["Job search", Search], ["Applications", ListChecks]] as const;
type View = Section | typeof tools[number][0];
interface WorkspaceData {
  schema: Schema;
  profile: Profile;
  documents: DocumentInfo[];
  answers: Answer[];
}

export default function Workspace() {
  const [token, setToken] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [data, setData] = useState<WorkspaceData>();
  const [attempt, setAttempt] = useState(0);

  function signOut(reason = "") {
    sessionStorage.removeItem("fieldwork");
    setToken("");
    setData(undefined);
    setMessage(reason);
  }
  const request = useMemo(() => createClient(token || "", () => signOut("Your session expired. Sign in again.")), [token]);
  useEffect(() => setToken(sessionStorage.getItem("fieldwork") || ""), []);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const get = <Result,>(path: string) => request<Result>(path, "GET", undefined, controller.signal);
    Promise.all([get<Schema>("/schema"), get<Profile>("/profile"), get<DocumentInfo[]>("/documents"), get<Answer[]>("/library")])
      .then(([schema, profile, documents, answers]) => {
        if (!controller.signal.aborted) setData({ schema, profile, documents, answers });
      })
      .catch(error => {
        if (!controller.signal.aborted) setMessage(errorText(error));
      });
    return () => controller.abort();
  }, [request, token, attempt]);

  if (token === "") return <Auth message={message} submit={async (action, form) => {
    const result = await request<{ token: string }>(`/auth/${action}`, "POST", Object.fromEntries(form));
    sessionStorage.setItem("fieldwork", result.token);
    setMessage("");
    setToken(result.token);
  }}/>;
  if (!data) return (
    <main className="loading">
      <Brand/>
      {message ? <>
        <Notice error>{message}</Notice>
        <button onClick={() => { setMessage(""); setAttempt(attempt + 1); }}>Retry</button>
        <button className="link" onClick={() => signOut()}>Sign out</button>
      </> : <span role="status"><Spinner/>Loading workspace…</span>}
    </main>
  );
  return <Dashboard initial={data} request={request} signOut={() => signOut()}/>;
}

function Dashboard({ initial, request, signOut }: { initial: WorkspaceData; request: Client; signOut: () => void }) {
  const firstRun = !Object.keys(initial.profile).some(key => key !== "id");
  const [view, setView] = useState<View>("Personal");
  const [importing, setImporting] = useState(firstRun);
  const [profile, setProfile] = useState(initial.profile);
  const [saved, setSaved] = useState(initial.profile);
  const [documents, setDocuments] = useState(initial.documents);
  const [searchMounted, setSearchMounted] = useState(false);
  const [feedback, setFeedback] = useState("");
  const drawer = useRef<HTMLDialogElement>(null);
  const names = [profile.Personal?.["First name"], profile.Personal?.["Last name"]].filter(Boolean);
  const name = names.join(" ") || "Candidate";
  const initials = names.map(part => part.charAt(0).toUpperCase()).join("") || "C";
  const current = sections.findIndex(([section]) => section === view);
  const newAccount = firstRun && !saved.onboardingStarted;

  function navigate(next: View) {
    drawer.current?.close();
    setFeedback("");
    if (next === "Job search") setSearchMounted(true);
    setView(next);
    window.scrollTo(0, 0);
  }

  async function upload(data: FormData) {
    const result = await request<Draft>("/documents", "POST", data);
    setDocuments(previous => [result, ...previous]);
    return result;
  }

  async function save(next: Profile) {
    await request("/profile", "PUT", next);
    setSaved(next);
  }

  async function finishImport(data: Profile) {
    const next = { ...profile, ...data };
    if (data.Personal) next.Personal = { ...profile.Personal, ...data.Personal };
    for (const section of ["Employment", "Education"] as const) {
      if (data[section]) next[section] = mergeRecords(profile[section], data[section]);
    }
    await save(next);
    setProfile(next);
    setImporting(false);
    navigate("Personal");
    if (data.defaultResume) setFeedback("Resume imported. Your confirmed details are saved.");
  }

  const logout = <button className="plain icon" aria-label="Sign out" title="Sign out" onClick={signOut}><LogOut/></button>;
  if (importing) {
    const draft = newAccount ? initial.documents.filter(doc => doc.importDraft)
      .sort((left, right) => (right.importedAt || "").localeCompare(left.importedAt || ""))[0]?.importDraft : undefined;
    return (
      <div className="onboarding">
        <header className="setup-header"><Brand/>{logout}</header>
        <ResumeImport initial={draft} upload={upload} finish={finishImport}
          cancel={newAccount ? undefined : () => setImporting(false)}/>
      </div>
    );
  }

  function navigation(mobile = false) {
    return (
      <div className="rail">
        <div className="spread"><Brand/>{mobile && <button className="plain icon" aria-label="Close menu" onClick={() => drawer.current?.close()}><X/></button>}</div>
        <nav aria-label="Workspace navigation">
          <h2>Workspace</h2>
          {tools.map(([label, Icon]) => <button key={label} aria-current={label === view} onClick={() => navigate(label)}><Icon/>{label}</button>)}
          <h2>My profile</h2>
          {sections.map(([label, Icon]) => (
            <button key={label} aria-current={label === view} onClick={() => navigate(label)}>
              <Icon/>{label}{label === "Documents" && documents.length > 0 && <span aria-hidden="true">{documents.length}</span>}
            </button>
          ))}
        </nav>
        <div className="rail-bottom">
          <Guide/>
          <div className="account"><span className="avatar">{initials}</span><strong>{name}</strong>{logout}</div>
        </div>
      </div>
    );
  }

  const [section, Icon] = sections[current] || sections[0];
  return (
    <div className="dashboard">
      <aside className="sidebar">{navigation()}</aside>
      <header className="mobile-head">
        <button className="plain icon" aria-label="Open menu" onClick={() => drawer.current?.showModal()}><Menu/></button>
        <Brand/><span className="avatar">{initials}</span>
      </header>
      <dialog ref={drawer} className="drawer" aria-label="Navigation" onClick={event => {
        if (event.target === drawer.current) drawer.current.close();
      }}>{navigation(true)}</dialog>
      <main className="content">
        <div hidden={current < 0}>
          <ProfileEditor {...{ section, Icon, profile, initials, name, documents, upload, request, feedback }}
            schema={initial.schema} initialAnswers={initial.answers} dirty={saved !== profile}
            change={patch => { setProfile(previous => ({ ...previous, ...patch })); setFeedback(""); }}
            importResume={() => { setImporting(true); window.scrollTo(0, 0); }}
            openDocuments={() => navigate("Documents")}
            next={sections[current + 1]?.[0]} save={async advance => {
              await save(profile);
              if (advance && sections[current + 1]) navigate(sections[current + 1][0]);
              setFeedback("Profile saved.");
            }}/>
        </div>
        {searchMounted && <div hidden={view !== "Job search"}><JobSearch request={request} profile={profile} countries={initial.schema.countries}/></div>}
        {view === "Applications" && <Tracker request={request} findJobs={() => navigate("Job search")}/>}
      </main>
    </div>
  );
}
