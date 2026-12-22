import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, CircleAlert, CircleCheck, Eye, EyeOff, FileUser,
  KeyRound, LoaderCircle, LockKeyhole, Mail, MousePointerClick, Puzzle,
  Search, ShieldCheck, X,
} from "lucide-react";
import { errorText } from "./data";

export function Brand() {
  return <span className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span>Fieldwork</span>;
}

export function Spinner() {
  return <LoaderCircle className="spin" aria-hidden="true"/>;
}

export function Notice({ error = false, children }: { error?: boolean; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className={error ? "notice error" : "notice"} role={error ? "alert" : "status"}>
      {error ? <CircleAlert/> : <CircleCheck/>}<span>{children}</span>
    </div>
  );
}

export function PageTitle({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return (
    <header className="page-title">
      <div><h1>{title}</h1><p>{description}</p></div>
      {children}
    </header>
  );
}

const instructions = [
  [FileUser, "Prepare your profile", "Import a resume and confirm the details you want to use on applications."],
  [Puzzle, "Enable the extension", "Load the Fieldwork extension in Chrome or Edge, then reload your workspace."],
  [Search, "Choose an opening", "Select AI Apply to open the employer’s application. The agent fills supported fields from your confirmed profile and attaches your default resume."],
  [MousePointerClick, "Review and submit", "Answer any questions the extension flags. Check your application and approve the final submission in the side panel."],
] as const;

const privacy = [
  [LockKeyhole, "Your saved information", "Fieldwork encrypts saved profiles, documents, answers and application records. Remember my email stores your email address on this device."],
  [FileUser, "Resume import", "When you import a resume, Fieldwork sends its text to OpenAI to extract your information. You can review and edit the results before saving your profile."],
  [ShieldCheck, "Application approval", "The browser extension uses your saved details to fill forms. It asks for your approval before submitting an application."],
] as const;

export function Guide({ security = false }: { security?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = security ? "Privacy & security" : "How to apply";
  return (
    <>
      <button type="button" className="plain guide-trigger" onClick={() => dialog.current?.showModal()}>
        {security ? <ShieldCheck/> : <Puzzle/>}{title}
      </button>
      <dialog aria-label={title} ref={dialog} onClick={event => {
        if (event.target === dialog.current) dialog.current.close();
      }}>
        <div className="guide">
          <div className="spread"><h2>{title}</h2><button className="plain icon" aria-label="Close" onClick={() => dialog.current?.close()}><X/></button></div>
          {(security ? privacy : instructions).map(([Icon, label, copy]) => (
            <div className="info" key={label}>
              <span className="tile"><Icon/></span><div><strong>{label}</strong><p>{copy}</p></div>
            </div>
          ))}
        </div>
      </dialog>
    </>
  );
}

const scenes = [
  { photo: "skyline", heading: "Find your next role.", copy: "Search open positions by role and country, then apply directly on the employer’s site." },
  { photo: "resume-desk", heading: "Start with one resume.", copy: "Review your imported details once and let Fieldwork fill out repetitive application forms." },
  { photo: "atrium", heading: "Follow every application.", copy: "Keep track of progress, see which questions need your input and review each submission." },
];

function Showcase() {
  const [index, setIndex] = useState(0);
  const scene = scenes[index];
  return (
    <aside className="showcase" aria-label="Explore Fieldwork" aria-roledescription="carousel">
      <div className={`scene ${scene.photo}`} key={scene.photo} />
      <div className="caption" aria-live="polite">
        <h2>{scene.heading}</h2>
        <p>{scene.copy}</p>
      </div>
      <div className="slide-controls spread">
        <div>{scenes.map(({ heading }, position) => (
          <button key={heading} aria-label={heading} aria-current={index === position} onClick={() => setIndex(position)} />
        ))}</div>
        <div>
          <button aria-label="Previous slide" onClick={() => setIndex((index + scenes.length - 1) % scenes.length)}><ArrowLeft/></button>
          <button aria-label="Next slide" onClick={() => setIndex((index + 1) % scenes.length)}><ArrowRight/></button>
        </div>
      </div>
    </aside>
  );
}

type AuthProps = {
  submit: (action: string, data: FormData) => Promise<void>;
  message: string;
};

export function Auth({ submit, message }: AuthProps) {
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState(message);
  const [email, setEmail] = useState("");
  const [remember, setRemember] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem("fieldwork.email");
    setRemember(!!saved);
    setEmail(saved || "");
  }, []);

  async function authenticate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await submit(create ? "register" : "login", data);
      if (remember) localStorage.setItem("fieldwork.email", email);
      else localStorage.removeItem("fieldwork.email");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="access">
      <section className="auth-side">
        <Brand/>
        <div className="auth-form">
          <h1>{create ? "Create your account" : "Welcome back"}</h1>
          <p>{create ? "Get started with your email, then import your resume." : "Sign in to your Fieldwork account."}</p>
          <form onSubmit={authenticate}>
            <label htmlFor="email">Email address</label>
            <div className="input-icon">
              <Mail/><input id="email" name="email" type="email" autoComplete="email" placeholder="you@example.com"
                required maxLength={254} value={email} onChange={event => setEmail(event.target.value)}/>
            </div>
            <label htmlFor="password">Password</label>
            <div className="input-icon">
              <LockKeyhole/><input id="password" key={create ? "new" : "current"} name="password" type={visible ? "text" : "password"}
                autoComplete={create ? "new-password" : "current-password"} placeholder={create ? "At least 10 characters" : "Enter your password"}
                minLength={10} maxLength={128} required/>
              <button type="button" className="plain icon" aria-label={visible ? "Hide characters" : "Show characters"}
                aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff/> : <Eye/>}</button>
            </div>
            {create && <small className="password-hint"><KeyRound/>Use at least 10 characters.</small>}
            <label className="check"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)}/>Remember my email</label>
            <Notice error>{error}</Notice>
            <button className="auth-submit" disabled={busy}>
              {busy ? <Spinner/> : <>{create ? "Create account" : "Sign in"}<ArrowRight/></>}
            </button>
          </form>
          <div className="mode-switch">
            {create ? "Already have an account?" : "New to Fieldwork?"}
            <button className="link" disabled={busy} onClick={() => {
              setError("");
              setVisible(false);
              setCreate(!create);
            }}>{create ? "Sign in" : "Create account"}</button>
          </div>
        </div>
        <footer><span>© {new Date().getFullYear()} Fieldwork</span><Guide security/></footer>
      </section>
      <Showcase/>
    </main>
  );
}
