export type Fields = Record<string, string>;
export type HistorySection = "Employment" | "Education";
export type ProfileSection = HistorySection | "Personal" | "Eligibility" | "Disclosure" | "Preferences";
export type Section = ProfileSection | "Screening" | "Documents";
export type Schema = Record<ProfileSection, string[]> & {
  countries: string[];
  statusHints: Record<string, string[]>;
  screening: string[];
};

export interface Profile {
  id?: string;
  onboardingStarted?: boolean;
  defaultResume?: string;
  Personal?: Fields;
  Employment?: Fields[];
  Education?: Fields[];
  Eligibility?: Record<string, Fields>;
  Disclosure?: Fields;
  Preferences?: Fields;
  declineUnanswered?: boolean;
  reuseDisclosure?: boolean;
}

export interface DocumentInfo {
  id: string;
  name: string;
  size: number;
  kind: string;
  importedAt?: string;
  importDraft?: Draft;
}

export interface Draft extends DocumentInfo {
  suggestions: Fields;
  history: Partial<Record<HistorySection, Fields[]>>;
  warning?: string;
}

export interface Answer {
  id: string;
  question: string;
  answer: string;
  employer: string;
  country: string;
  reuse: boolean;
}

export interface Checkpoint {
  id: string;
  stage: string;
  updated: string;
  page?: number;
  detected?: number;
  completed?: number;
  error?: string;
  pending?: string;
  evidence?: string;
}

export interface Application extends Checkpoint {
  title: string;
  country: string;
  origin: string;
  company: string;
  url: string;
}

export interface Job {
  country: string;
  id: number;
  board: string;
  title: string;
  company: string;
  location: string;
  description: string;
  ats: string;
  updated: string;
  posted?: string;
  url: string;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function createClient(token: string, expired: () => void) {
  async function fetchResponse(path: string, method = "GET", data?: object, signal?: AbortSignal) {
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const body = data instanceof FormData ? data : JSON.stringify(data);
    if (typeof body === "string") headers.set("Content-Type", "application/json");
    const response = await fetch(`http://localhost:8000${path}`, { method, headers, body, signal }).catch(error => {
      if (signal?.aborted) throw error;
      throw Error("Unable to connect to Fieldwork. Check your connection and try again.");
    });
    if (!response.ok) {
      if (token && response.status === 401) expired();
      const { detail } = await response.json().catch(() => ({}));
      throw Error(typeof detail === "string" ? detail : `Request failed (${response.status}). Please try again.`);
    }
    return response;
  }
  async function request<Result>(path: string, method = "GET", data?: object, signal?: AbortSignal): Promise<Result> {
    return (await fetchResponse(path, method, data, signal)).json();
  }
  async function stream<Result>(path: string, signal: AbortSignal, receive: (event: Result) => void) {
    const response = await fetchResponse(path, "GET", undefined, signal);
    if (!response.body) throw Error("Unable to read search progress. Search again to retry.");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (pending + value).split("\n");
        pending = lines.pop() || "";
        for (const line of lines) if (line.trim()) receive(JSON.parse(line));
      }
      if (pending.trim()) receive(JSON.parse(pending));
    } finally {
      reader.releaseLock();
    }
  }
  return Object.assign(request, { stream });
}

export type Client = ReturnType<typeof createClient>;

export function mergeRecords(previous: Fields[] = [], incoming: Fields[]) {
  const records = [...previous];
  for (const record of incoming) {
    const keys = Object.keys(record);
    if (keys.length && !records.some(saved => keys.every(key => saved[key] === record[key]))) records.push(record);
  }
  return records;
}

export function fileSize(bytes: number) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}
