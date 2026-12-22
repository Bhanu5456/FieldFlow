import { useRef, useState } from "react";
import { Check, FilePlus2, FileText, FolderOpen, Plus, Star } from "lucide-react";
import {
  errorText, fileSize, mergeRecords, type Answer, type Client, type DocumentInfo, type Draft,
  type Fields, type Profile, type Schema,
} from "./data";
import { Notice, Spinner } from "./ui";

interface ScreeningProps {
  request: Client;
  schema: Schema;
  answers: Answer[];
  setAnswers: (answers: Answer[]) => void;
}

export function Screening({ request, schema, answers, setAnswers }: ScreeningProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError("");
    try {
      await request("/library", "POST", { ...Object.fromEntries(data), reuse: data.has("reuse") });
      setAnswers(await request<Answer[]>("/library"));
      form.reset();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <form className="answer-form" onSubmit={save}>
        <div className="fields">
          <label>Question<input name="question" list="questions" maxLength={500} required placeholder="Select or enter a question"/></label>
          <datalist id="questions">{schema.screening.map(option => <option key={option} value={option}/>)}</datalist>
          <label>Country<select name="country">{schema.countries.map(item => <option key={item}>{item}</option>)}</select></label>
          <label className="wide">Answer<textarea name="answer" maxLength={4000} required placeholder="Enter your confirmed answer" rows={3}/></label>
        </div>
        <div className="spread">
          <label className="check"><input type="checkbox" name="reuse"/>Reuse this answer for this country</label>
          <button className="secondary" disabled={busy}>{busy ? <Spinner/> : <Plus/>}Save answer</button>
        </div>
        <Notice error>{error}</Notice>
      </form>
      <h3>Saved answers ({answers.length})</h3>
      {answers.map(item => <article className="answer" key={item.id}>
        <strong>{item.question}</strong><p>{item.answer}</p>
        <small>{[item.country, item.employer, item.reuse ? "Reuse enabled" : "Confirm each time"].filter(Boolean).join(" · ")}</small>
      </article>)}
    </>
  );
}

interface DocumentsProps {
  profile: Profile;
  documents: DocumentInfo[];
  change: (patch: Profile) => void;
  upload: (data: FormData) => Promise<Draft>;
}

const kinds = ["Resume", "Cover letter", "Certification", "Education document", "Supporting document"];

function Suggestions({ records, label, accept }: { records: Fields[]; label: string; accept: () => void }) {
  if (!records?.length) return null;
  return (
    <section className="suggestions">
      <h3>Review {label.toLowerCase()}</h3>
      {records.map((record, index) => <dl key={index}>
        {Object.entries(record).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
      </dl>)}
      <button className="secondary" onClick={accept}><Plus/>Add to profile</button>
    </section>
  );
}

export function Documents({ profile, documents, change, upload }: DocumentsProps) {
  const [kind, setKind] = useState(kinds[0]);
  const [parse, setParse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft>();
  const input = useRef<HTMLInputElement>(null);
  async function add(file?: File) {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const data = new FormData();
      data.append("file", file);
      data.append("kind", kind);
      data.append("parse_history", String(kind === "Resume" && parse));
      setDraft(await upload(data));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="library-upload">
        <label>Document type<select disabled={busy} value={kind} onChange={event => setKind(event.target.value)}>
          {kinds.map(option => <option key={option}>{option}</option>)}
        </select></label>
        <input type="file" hidden aria-label="Upload document (up to 10 MB)" ref={input}
          onChange={event => { add(event.target.files?.[0]); event.target.value = ""; }}/>
        <button className="secondary" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Spinner/> : <FilePlus2/>}Upload document</button>
        <small>Up to 10 MB</small>
      </div>
      {kind === "Resume" && <label className="check"><input type="checkbox" checked={parse} onChange={event => setParse(event.target.checked)}/>
        Send resume text to OpenAI to extract work experience and education for review.
      </label>}
      <Notice error>{error || draft?.warning}</Notice>
      {draft && <>
        {Object.keys(draft.suggestions).length > 0 && <Suggestions label="Contact details" records={[draft.suggestions]} accept={() => {
          change({ Personal: { ...profile.Personal, ...draft.suggestions } });
          setDraft({ ...draft, suggestions: {} });
        }}/>}
        {(["Employment", "Education"] as const).map(section => <Suggestions key={section} label={section} records={draft.history[section]} accept={() => {
          change({ [section]: mergeRecords(profile[section], draft.history[section]) });
          setDraft({ ...draft, history: { ...draft.history, [section]: [] } });
        }}/>) }
      </>}
      <h3>Files ({documents.length})</h3>
      {!documents.length && <p className="hint"><FolderOpen/>Your uploaded documents will appear here.</p>}
      {documents.map(doc => {
        const active = profile.defaultResume === doc.id;
        return <div className="file-line" key={doc.id}>
          <span className="tile"><FileText/></span>
          <div><strong>{doc.name}</strong><small>{doc.kind} · {fileSize(doc.size)}</small></div>
          {doc.kind === "Resume" && <button className={active ? "selected-file" : "secondary"} disabled={active} onClick={() => change({ defaultResume: doc.id })}>
            {active ? <><Check/>Default resume</> : <><Star/>Set as default</>}
          </button>}
        </div>;
      })}
    </>
  );
}
