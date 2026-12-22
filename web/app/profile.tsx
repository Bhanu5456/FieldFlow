import { useState } from "react";
import {
  ArrowRight, Check, ChevronRight, FileText, FileUp, Plus, Trash2, type LucideIcon,
} from "lucide-react";
import {
  errorText, type Answer, type Client, type DocumentInfo, type Draft, type Fields,
  type Profile, type ProfileSection, type Schema, type Section,
} from "./data";
import { Documents, Screening } from "./library";
import { Notice, PageTitle, Spinner } from "./ui";

interface EditorProps {
  section: Section;
  next?: Section;
  Icon: LucideIcon;
  schema: Schema;
  profile: Profile;
  name: string;
  initials: string;
  initialAnswers: Answer[];
  documents: DocumentInfo[];
  request: Client;
  feedback: string;
  dirty: boolean;
  change: (patch: Profile) => void;
  save: (advance: boolean) => Promise<void>;
  upload: (data: FormData) => Promise<Draft>;
  openDocuments: () => void;
  importResume: () => void;
}

const titles: Record<Section, string> = {
  Personal: "Personal information", Education: "Education", Employment: "Work experience",
  Eligibility: "Work eligibility", Disclosure: "Voluntary disclosures", Preferences: "Job preferences",
  Screening: "Screening answers", Documents: "Documents",
};

const groups: Partial<Record<ProfileSection, [string, number][]>> = {
  Personal: [["Name", 4], ["Contact details", 7], ["Home address", 12], ["Professional links", 15]],
  Preferences: [["Compensation", 5], ["Availability and work arrangements", 13], ["Job search", 16]],
};

const placeholders: Fields = {
  "First name": "First name", "Middle name": "Middle name", "Last name": "Last name",
  "Preferred name": "Name you go by", Email: "you@example.com", "Alternate email": "Other email address",
  Phone: "Include country code", "LinkedIn URL": "https://linkedin.com/in/", "GitHub URL": "https://github.com/",
  "Portfolio website": "https://", "Salary currency": "USD, INR, GBP…", "Work arrangement": "Remote, hybrid or on-site",
};

type FormProps = Pick<EditorProps, "schema" | "profile" | "change"> & { section: ProfileSection };

function ProfileFields({ section, schema, profile, change }: FormProps) {
  const [country, setCountry] = useState(schema.countries[0]);
  const repeating = section === "Education" || section === "Employment";
  const rows = repeating ? profile[section] || [{}] : [section === "Eligibility" ? profile.Eligibility?.[country] || {} : profile[section] || {}];
  const fields = schema[section];
  const sections = groups[section] || [["", fields.length]];

  function edit(index: number, key: string, value: string) {
    const record = { ...rows[index], [key]: value };
    if (repeating) change({ [section]: rows.map((row, position) => position === index ? record : row) });
    else if (section === "Eligibility") change({ Eligibility: { ...profile.Eligibility, [country]: record } });
    else change({ [section]: record });
  }

  function renderField(key: string, index: number, record: Fields) {
    const value = record[key] || "";
    const placeholder = placeholders[key] || key;
    const expanded = ["Responsibilities", "Achievements", "Technical skills", "Certifications"].includes(key);
    const date = /date/i.test(key) && (!value || /^\d{4}-\d{2}-\d{2}$/.test(value));
    const onChange = (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => edit(index, key, event.target.value);
    let control = <input type={date ? "date" : "text"} {...{ value, onChange, placeholder }}/>;
    if (expanded) control = <textarea rows={3} {...{ value, onChange, placeholder }}/>;
    if (section === "Eligibility" && key !== "Work authorization status") {
      control = <select {...{ value, onChange }}><option value="">Select an answer</option>
        {["Yes", "No", "Unknown", "Not Applicable"].map(option => <option key={option}>{option}</option>)}</select>;
    }
    return <label key={key} className={expanded ? "wide" : ""}>{key}{control}</label>;
  }

  return (
    <>
      {section === "Eligibility" && <div className="form-intro">
        <label>Country of employment
          <select value={country} onChange={event => setCountry(event.target.value)}>{schema.countries.map(item => <option key={item}>{item}</option>)}</select>
        </label>
        <p>Enter your confirmed status for {country}. Examples include {schema.statusHints[country]?.join(", ")}.</p>
      </div>}
      {section === "Disclosure" && <div className="form-intro">
        <label className="check"><input type="checkbox" checked={!!profile.declineUnanswered} onChange={event => change({ declineUnanswered: event.target.checked })}/>Choose “Decline to answer” for disclosures I leave blank when available.</label>
        <label className="check"><input type="checkbox" checked={!!profile.reuseDisclosure} onChange={event => change({ reuseDisclosure: event.target.checked })}/>Reuse the voluntary answers I provide.</label>
      </div>}
      {rows.map((row, index) => (
        <div className="record" key={index}>
          {repeating && <div className="spread">
            <h3>{section === "Education" ? "Qualification" : "Position"} {index + 1}</h3>
            <button className="plain remove" onClick={() => change({ [section]: rows.filter((_, position) => index !== position) })}><Trash2/>Remove</button>
          </div>}
          {sections.map(([title, end], group) => (
            <div className="field-group" key={title}>
              {title && <h3>{title}</h3>}
              <div className="fields">
                {fields.slice(group ? sections[group - 1][1] : 0, group === sections.length - 1 ? undefined : end).map(key => renderField(key, index, row))}
              </div>
            </div>
          ))}
        </div>
      ))}
      {repeating && <button className="secondary" onClick={() => change({ [section]: [...rows, {}] })}>
        <Plus/>Add {section === "Education" ? "education" : "position"}
      </button>}
    </>
  );
}

export function ProfileEditor(props: EditorProps) {
  const { section, Icon, profile, schema, documents, change, name, initials, feedback, dirty } = props;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [answers, setAnswers] = useState(props.initialAnswers);
  const resume = documents.find(document => document.id === profile.defaultResume);
  const detail = [profile.Employment?.[0]?.["Job designation"], profile.Personal?.City].filter(Boolean).join(" · ");
  async function save(advance: boolean) {
    setSaving(true);
    setError("");
    try {
      await props.save(advance);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <PageTitle title="Candidate profile" description="Manage the information Fieldwork uses to fill applications.">
        <button disabled={saving} onClick={props.importResume}><FileUp/>Import resume</button>
      </PageTitle>
      <section className="profile-summary panel">
        <span className="avatar">{initials}</span>
        <div><h2>{name}</h2><p>{detail || profile.Personal?.Email || "Add your details below"}</p></div>
        <button className="resume-shortcut" aria-label="Manage resume files" onClick={props.openDocuments}>
          <span className="tile"><FileText/></span>
          <span><small>{resume ? "Default resume" : "Document library"}</small><strong>{resume?.name || "Manage files"}</strong></span>
          <ChevronRight/>
        </button>
      </section>
      <section className="panel editor">
        <div className="editor-title"><span className="tile"><Icon/></span><h2>{titles[section]}</h2></div>
        <fieldset className="editor-body" disabled={saving}>
          {section === "Screening" ? <Screening request={props.request} {...{ schema, answers, setAnswers }}/>
            : section === "Documents" ? <Documents upload={props.upload} {...{ documents, profile, change }}/>
            : <ProfileFields {...{ section, schema, profile, change }}/>}
        </fieldset>
        <footer className="save-bar">
          <div role="status">
            {error ? <Notice error>{error}</Notice> : dirty ? <span className="unsaved">Unsaved changes</span> : feedback && <span className="saved"><Check/>{feedback}</span>}
          </div>
          <button className={props.next ? "secondary" : ""} disabled={saving} onClick={() => save(false)}>{saving && <Spinner/>}Save profile</button>
          {props.next && <button disabled={saving} onClick={() => save(true)}>Save and continue<ArrowRight/></button>}
        </footer>
      </section>
    </>
  );
}
