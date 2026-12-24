export type FileStatus = "added" | "deleted" | "modified" | "renamed";

export interface Hunk {
  id: number;
  file: string;
  line: number;
  section: string;
  added: string[];
  removed: string[];
  lines: string[];
}

export interface FileChange {
  path: string;
  oldPath: string | null;
  status: FileStatus;
  binary: boolean;
  hunks: Hunk[];
}

export type Scope = "task" | "support" | "unclear" | "outside" | "formatting";

export interface Placed {
  hunk: Hunk;
  scope: Scope;
  why: string;
  score: number;
}

export interface Risk {
  level: "high" | "medium";
  kind: string;
  where: string;
  detail: string;
  mentioned: boolean;
}

export type ClaimStatus = "backed" | "partly" | "missing" | "contradicted" | "uncheckable";

export interface Claim {
  text: string;
  status: ClaimStatus;
  why: string;
}

export interface HunkVerdict {
  id: number;
  verdict: "belongs" | "not_needed" | "unsure";
  reason: string;
}

export interface ClaimVerdict {
  index: number;
  verdict: "true" | "false" | "unsure";
  reason: string;
}

export interface Review {
  model: string;
  hunks: HunkVerdict[];
  claims: ClaimVerdict[];
}

export interface Report {
  compared: string;
  hasTask: boolean;
  hasDescription: boolean;
  files: number;
  added: number;
  removed: number;
  placed: Placed[];
  risks: Risk[];
  claims: Claim[];
  notes: string[];
  review: Review | null;
}
