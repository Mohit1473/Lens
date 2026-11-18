// Hiring pipeline: stages, suggested rejections and email drafts.
// Lens never rejects anyone by itself. Rules only *suggest* a rejection, with the
// reasons spelled out; a person confirms or keeps each candidate, and every move is logged.

export const STAGES = ["new", "shortlisted", "interview", "offer", "hired", "rejected"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  new: "New",
  shortlisted: "Shortlisted",
  interview: "Interview",
  offer: "Offer",
  hired: "Hired",
  rejected: "Rejected",
};

export type HistoryItem = { at: string; text: string };

export type PipelineEntry = {
  stage: Stage;
  notes: string;
  rating: number; // 0 = not rated, 1–5 stars
  kept: boolean; // a person chose to keep this candidate despite a suggested rejection
  history: HistoryItem[];
};

export type Pipeline = Record<string, PipelineEntry>;

export const emptyEntry = (): PipelineEntry => ({ stage: "new", notes: "", rating: 0, kept: false, history: [] });

export type RejectRules = {
  missingMustHave: boolean;
  minScore: number | null; // suggest rejection below this score; null = off
  belowExperience: boolean;
};

export const DEFAULT_RULES: RejectRules = { missingMustHave: true, minScore: 25, belowExperience: false };
export const SCORE_THRESHOLDS = [null, 15, 25, 35, 50] as const;

type RuleInput = {
  score: number;
  missingMustHaves: string[];
  experienceStatus: "meets" | "below" | "unclear" | "not-required";
  experienceText: string;
  minYears: number | null;
};

/** Plain-language reasons this candidate matches the rejection rules (empty = no suggestion). */
export function rejectionReasons(candidate: RuleInput, rules: RejectRules): string[] {
  const reasons: string[] = [];
  if (rules.missingMustHave && candidate.missingMustHaves.length) {
    reasons.push(`Missing must-have${candidate.missingMustHaves.length > 1 ? "s" : ""}: ${candidate.missingMustHaves.join(", ")}`);
  }
  if (rules.minScore !== null && candidate.score < rules.minScore) {
    reasons.push(`Match score ${candidate.score} is below ${rules.minScore}`);
  }
  // Only a clear shortfall counts; unclear experience is never a reason to reject.
  if (rules.belowExperience && candidate.minYears !== null && candidate.experienceStatus === "below") {
    reasons.push(`${candidate.experienceText} is below the ${candidate.minYears}+ years asked`);
  }
  return reasons;
}

export function logged(entry: PipelineEntry, text: string): PipelineEntry {
  return { ...entry, history: [{ at: new Date().toISOString(), text }, ...entry.history].slice(0, 30) };
}

export function moveTo(entry: PipelineEntry, stage: Stage, reason?: string): PipelineEntry {
  if (entry.stage === stage) return entry;
  const text = `Moved from ${STAGE_LABELS[entry.stage]} to ${STAGE_LABELS[stage]}${reason ? ` · ${reason}` : ""}`;
  return logged({ ...entry, stage }, text);
}

/** Read a saved pipeline, dropping anything malformed. */
export function parsePipeline(raw: unknown): Pipeline {
  if (!raw || typeof raw !== "object") return {};
  const result: Pipeline = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const item = value as Partial<PipelineEntry> | null;
    if (!item || !STAGES.includes(item.stage as Stage)) continue;
    result[id] = {
      stage: item.stage as Stage,
      notes: typeof item.notes === "string" ? item.notes : "",
      rating: typeof item.rating === "number" && item.rating >= 0 && item.rating <= 5 ? Math.round(item.rating) : 0,
      kept: item.kept === true,
      history: Array.isArray(item.history)
        ? item.history.filter((h): h is HistoryItem => !!h && typeof h.at === "string" && typeof h.text === "string").slice(0, 30)
        : [],
    };
  }
  return result;
}

export type EmailKind = "invite" | "reject" | "offer";

export const EMAIL_LABELS: Record<EmailKind, string> = {
  invite: "Invite to interview",
  reject: "Let them know",
  offer: "Make an offer",
};

/** The stage an email naturally goes with, so sending it can move the candidate too. */
export const EMAIL_STAGE: Record<EmailKind, Stage> = { invite: "interview", reject: "rejected", offer: "offer" };

export function emailDraft(kind: EmailKind, details: { name: string; role: string }): { subject: string; body: string } {
  const first = details.name.replace(/\*$/, "").split(" ")[0] || "there";
  const role = details.role || "the role";
  if (kind === "invite") {
    return {
      subject: `Interview invitation: ${role}`,
      body: `Hi ${first},\n\nThank you for applying for the ${role} position. We enjoyed reading your application and would like to invite you to an interview.\n\nCould you reply with two or three times that suit you over the next week? The interview will take about 45 minutes, by video or in person.\n\nKind regards,\nHiring team`,
    };
  }
  if (kind === "offer") {
    return {
      subject: `Offer: ${role}`,
      body: `Hi ${first},\n\nThank you for your time through the interview process. We are delighted to offer you the ${role} position.\n\nThe formal offer, with salary, start date and conditions, is attached. Please let us know if you have any questions, and reply to accept by the end of next week.\n\nWe look forward to working with you.\n\nKind regards,\nHiring team`,
    };
  }
  // Rejection emails stay general on purpose: they never quote the screening rules.
  return {
    subject: `Your application: ${role}`,
    body: `Hi ${first},\n\nThank you for applying for the ${role} position and for the time you put into your application.\n\nAfter careful review, we have decided not to progress your application this time. This was a difficult decision with many strong applicants.\n\nWe wish you all the best in your search and hope you will consider future roles with us.\n\nKind regards,\nHiring team`,
  };
}
