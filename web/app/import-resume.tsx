import { useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, BriefcaseBusiness, Check, CloudUpload, ContactRound,
  FileText, GraduationCap, LockKeyhole, PencilLine,
} from "lucide-react";
import { errorText, fileSize, type Draft, type Fields, type HistorySection, type Profile } from "./data";
import { Notice, Spinner } from "./ui";

type Props = {
  initial?: Draft;
  upload: (data: FormData) => Promise<Draft>;
  finish: (data: Profile) => Promise<void>;
  cancel?: () => void;
};

const groups = [
  ["Personal", ContactRound, "Contact details", "Name, phone, email and profile links"],
  ["Employment", BriefcaseBusiness, "Work experience", "Roles, employers and dates"],
  ["Education", GraduationCap, "Education", "Schools, degrees and qualifications"],
] as const;

function populated(record: Fields) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value.trim()));
}

export function ResumeImport({ initial, upload, finish, cancel }: Props) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function read(file?: File) {
    if (!file || busy) return;
    if (!/\.(docx|pdf|txt)$/i.test(file.name) || file.size > 10 * 1024 * 1024 || !file.size) {
      setError("Choose a non-empty PDF, DOCX or TXT file up to 10 MB.");
      return;
    }
    setError("");
    setBusy("Reading resume…");
    try {
      const data = new FormData();
      data.append("file", file);
      data.append("kind", "Resume");
      data.append("parse_history", "true");
      setDraft(await upload(data));
      window.scrollTo(0, 0);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy("");
    }
  }

  async function save(manual = false) {
    setBusy("Saving profile…");
    setError("");
    try {
      const result: Profile = { onboardingStarted: true };
      if (draft && !manual) {
        result.defaultResume = draft.id;
        result.Personal = populated(draft.suggestions);
        for (const section of ["Employment", "Education"] as const) {
          result[section] = (draft.history[section] || []).map(populated).filter(record => Object.keys(record).length);
        }
      }
      await finish(result);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy("");
    }
  }

  function edit(section: "Personal" | HistorySection, index: number, key: string, value: string) {
    if (section === "Personal") {
      setDraft({ ...draft, suggestions: { ...draft.suggestions, [key]: value } });
      return;
    }
    const rows = draft.history[section].map((row, position) => position === index ? { ...row, [key]: value } : row);
    setDraft({ ...draft, history: { ...draft.history, [section]: rows } });
  }

  const manual = <button className="plain" disabled={!!busy} onClick={cancel || (() => save(true))}>
    {cancel ? <><ArrowLeft/>Back to profile</> : <><PencilLine/>Enter details manually</>}
  </button>;
  const empty = draft && !Object.keys(draft.suggestions).length && !Object.values(draft.history).flat().length;
  return (
    <main className="setup">
      <div className="progress-steps" aria-label="Profile setup">
        <span className={draft ? "done" : "active"}><b>{draft ? <Check/> : 1}</b>Upload resume</span>
        <i/><span className={draft ? "active" : ""}><b>2</b>Review details</span>
      </div>
      <input ref={input} type="file" hidden aria-label="Resume file" accept=".pdf,.docx,.txt" disabled={!!busy}
        onChange={event => { read(event.target.files?.[0]); event.target.value = ""; }}/>
      {!draft ? (
        <div className="setup-panel panel">
          <section className="upload-start">
            <h1>Start with your resume</h1>
            <p>Upload your resume to fill in your profile. You’ll review the details before saving.</p>
            <button className={`drop ${dragging ? "dragging" : ""}`} disabled={!!busy} onClick={() => input.current?.click()}
              onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
              onDrop={event => { event.preventDefault(); setDragging(false); read(event.dataTransfer.files[0]); }}>
              <span className="drop-icon">{busy ? <Spinner/> : <CloudUpload/>}</span>
              <strong role="status">{busy || (dragging ? "Drop to import" : "Drag and drop your resume")}</strong>
              <small>PDF, DOCX or TXT · Up to 10 MB</small>
              {!busy && <span className="button">Choose file <ArrowRight/></span>}
            </button>
            <Notice error>{error}</Notice>
            <p className="privacy"><LockKeyhole/>Importing sends your resume text to OpenAI for extraction. Fieldwork saves the file in Documents.</p>
            {manual}
          </section>
          <aside className="import-info">
            <div className="folder-art"/>
            <div>
              <h2>What we’ll import</h2>
              {groups.map(([key, Icon, title, copy]) => (
                <div className="info" key={key}><span className="tile"><Icon/></span><div><strong>{title}</strong><p>{copy}</p></div></div>
              ))}
            </div>
          </aside>
        </div>
      ) : (
        <section className="panel review">
          <h1>Review your details</h1>
          <p>Edit any imported fields before saving. This file will become your default resume.</p>
          <div className="file-line">
            <span className="tile"><FileText/></span>
            <div><strong>{draft.name}</strong><small>{fileSize(draft.size)}</small></div>
            <button className="link" disabled={!!busy} onClick={() => input.current?.click()}>Replace</button>
          </div>
          <Notice error>{draft.warning}</Notice>
          {empty && <p>You can save this file as your default resume and add your details in the profile editor.</p>}
          <fieldset disabled={!!busy}>
            {groups.map(([section, Icon, title]) => {
              const rows = section === "Personal" ? [draft.suggestions] : draft.history[section] || [];
              return rows.map((row, index) => Object.keys(row).length > 0 && (
                <div className="review-group" key={section + index}>
                  <h2><Icon/>{title}{rows.length > 1 && ` · ${index + 1}`}</h2>
                  <div className="fields">
                    {Object.entries(row).map(([key, value]) => (
                      <label key={key} className={value.length > 80 ? "wide" : ""}>{key}
                        {value.length > 80 || /Responsibilities|Achievements|Technical skills/.test(key)
                          ? <textarea rows={3} value={value} onChange={event => edit(section, index, key, event.target.value)}/>
                          : <input value={value} onChange={event => edit(section, index, key, event.target.value)}/>}
                      </label>
                    ))}
                  </div>
                </div>
              ));
            })}
          </fieldset>
          <Notice error>{error}</Notice>
          <div className="spread review-actions">
            {manual}
            <button disabled={!!busy} onClick={() => save()}>{busy || "Confirm and save profile"}{busy ? <Spinner/> : <ArrowRight/>}</button>
          </div>
        </section>
      )}
    </main>
  );
}
