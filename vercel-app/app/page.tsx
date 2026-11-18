"use client";

import { ChangeEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { DEMO_NOTE, Candidate, Evidence, RankedCandidate, demoCandidates, findEvidence, rankCandidates, recogniseSkills } from "../lib/matcher";
import { extractPdfText } from "../lib/pdf";
import { BLANK_ROLE, DEFAULT_TEMPLATE, EDITED_ROLE, EMPLOYMENT_TYPES, EXPERIENCE_OPTIONS, EmploymentType, ROLE_TEMPLATES, SENIORITIES, SENIORITY_MIN_YEARS, SavedRole, Seniority, findTemplate, isSavedRoleId } from "../lib/templates";
import { ExperienceEstimate, ExperienceStatus, estimateExperience, experienceStatus, formatYears, requiredYearsFromJob } from "../lib/experience";
import { inferRole } from "../lib/roleInfer";
import { HIGHLIGHT_LABELS, Highlight, HighlightCategory, findHighlights } from "../lib/highlights";
import { DEFAULT_RULES, EmailKind, Pipeline, RejectRules, SCORE_THRESHOLDS, STAGES, STAGE_LABELS, Stage, emptyEntry, logged, moveTo, parsePipeline, rejectionReasons } from "../lib/pipeline";
import { BoardItem, CandidatePanel, EmailComposer, PipelineBoard, ReviewQueue, Toast } from "./Pipeline";

type Mode = "manual" | "automated";
type View = "shortlist" | "review" | "pipeline";
type StepState = "done" | "active" | "pending";

const STORAGE_KEY = "lens-form-v1";
const ROLES_KEY = "lens-saved-roles-v1";
const PIPELINE_KEY = "lens-pipeline-v1";
const RULES_KEY = "lens-reject-rules-v1";
const MIN_JOB_CHARS = 40; // a couple of sentences, enough to detect skills and keywords
const SHORTLIST_SIZES = [3, 5, 8];
const STEPS = [
  { id: "role", label: "Role brief" },
  { id: "skills", label: "Must-haves" },
  { id: "candidates", label: "Candidates" },
  { id: "shortlist", label: "Shortlist" },
] as const;
// Automated-run phases, in order. Each maps onto one of the four visible steps.
const RUN_PHASES = [
  { step: 0, text: "Choosing the role template…" },
  { step: 0, text: "Writing the job description…" },
  { step: 1, text: "Selecting must-have skills…" },
  { step: 2, text: "Loading candidate resumes…" },
  { step: 3, text: "Ranking candidates and building the shortlist…" },
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const EXPERIENCE_STATUS_TEXT: Record<ExperienceStatus, string> = {
  meets: "Meets requirement",
  below: "Below requirement - review",
  unclear: "Unclear - review",
  "not-required": "No requirement set",
};

function exportCsv(rows: RankedCandidate[], label: (candidate: RankedCandidate) => string, experience: (candidate: RankedCandidate) => { estimate: ExperienceEstimate; status: ExperienceStatus }, highlights: (candidate: RankedCandidate) => Highlight[]) {
  const header = ["Rank", "Candidate", "Role", "Match score", "Matched skills", "Missing skills", "Must-have status", "Estimated experience (years)", "Experience status", "Highlights"];
  const lines = rows.map((row, index) => {
    const { estimate, status } = experience(row);
    return [index + 1, label(row), row.role ?? "", row.score, row.matchedSkills.join("; "), row.missingSkills.join("; "), row.meetsMustHaves ? "All must-haves met" : "Review required", estimate.years ?? "unclear", EXPERIENCE_STATUS_TEXT[status], highlights(row).map((item) => `${HIGHLIGHT_LABELS[item.category].label}: ${item.text}`).join(" | ")];
  });
  const csv = [header, ...lines].map((line) => line.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "resume-match-results.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}

function downloadCv(candidate: RankedCandidate, name: string, withContact: boolean) {
  const contact = withContact ? [candidate.email && `${candidate.email}*`, candidate.phone && `${candidate.phone}*`].filter(Boolean).join(" · ") : "";
  const parts = [name, contact, candidate.role ?? "", "", candidate.text];
  if (candidate.name || candidate.email) parts.push("", DEMO_NOTE);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([parts.filter((part, index) => part || index >= 3).join("\n")], { type: "text/plain" }));
  link.download = `${candidate.id.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_cv.txt`;
  link.click();
  URL.revokeObjectURL(link.href);
}

/** Give uploaded files unique ids (their file names), so blind screening has something to hide. */
function uniqueIds(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name} (${count})`;
  });
}

/** Counts up to a number once, unless the viewer prefers reduced motion. */
function useCountUp(target: number, duration = 900) {
  const [value, setValue] = useState(target);
  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setValue(target); return; }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      setValue(t < 1 ? Math.round(target * (1 - Math.pow(1 - t, 3)) * 10) / 10 : target);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);
  return value;
}

/** Circular gauge for a 0–100 match score; the arc draws in and the number counts up. */
function ScoreRing({ score, size = 84 }: { score: number; size?: number }) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const filled = (Math.max(0, Math.min(score, 100)) / 100) * circumference;
  const shown = useCountUp(score);
  return (
    <svg className="ring" width={size} height={size} viewBox="0 0 84 84" role="img" aria-label={`Match score ${score} out of 100`}>
      <circle cx="42" cy="42" r={radius} className="ring-track" />
      <circle cx="42" cy="42" r={radius} className="ring-value" strokeDasharray={`${filled} ${circumference}`} style={{ "--filled": `${filled}px`, "--circ": `${circumference}px` } as React.CSSProperties} transform="rotate(-90 42 42)" />
      <text x="42" y="44" textAnchor="middle" className="ring-score">{shown}</text>
      <text x="42" y="58" textAnchor="middle" className="ring-out">/100</text>
    </svg>
  );
}

/** Stacked bar showing how many points each score component added (out of 100). */
function Breakdown({ candidate }: { candidate: RankedCandidate }) {
  const parts = [
    { name: "Skills", value: candidate.points.skills, className: "seg-skills" },
    { name: "Keywords", value: candidate.points.keywords, className: "seg-keywords" },
    { name: "Text", value: candidate.points.text, className: "seg-text" },
  ].filter((part) => candidate.formula === "skills" || part.name !== "Skills");
  return (
    <div className="breakdown">
      <div className="stack" role="img" aria-label={parts.map((part) => `${part.name} ${part.value} points`).join(", ")}>
        {parts.map((part) => <i key={part.name} className={part.className} style={{ width: `${part.value}%` }} title={`${part.name}: ${part.value} points`} />)}
      </div>
      <div className="legend">
        {parts.map((part) => <span key={part.name}><b className={part.className} />{part.name} {part.value}</span>)}
      </div>
    </div>
  );
}

/** Resume text with counted skill mentions highlighted and negated ones struck through. */
function highlightResume(text: string, evidence: Evidence[]): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const item of evidence) {
    if (item.start < cursor) continue; // overlapping span already highlighted
    if (item.start > cursor) nodes.push(text.slice(cursor, item.start));
    nodes.push(
      <mark key={`${item.start}-${item.skill}`} className={item.negated ? "neg" : "hit"} title={item.negated ? `${item.skill}: mentioned but negated, so not counted` : `${item.skill}: counted`}>
        {text.slice(item.start, item.end)}
      </mark>,
    );
    cursor = item.end;
  }
  nodes.push(text.slice(cursor));
  return nodes;
}

/** The Lens mark: six aperture blades that open on page load and turn while Auto-run works. */
function Aperture({ busy = false, size = 64 }: { busy?: boolean; size?: number }) {
  return (
    <svg className={`aperture${busy ? " busy" : ""}`} width={size} height={size} viewBox="-50 -50 100 100" aria-hidden="true">
      <circle r="47" className="ap-rim" />
      <g className="ap-blades">
        {Array.from({ length: 6 }, (_, index) => (
          <path key={index} className="ap-blade" style={{ "--i": index } as React.CSSProperties} transform={`rotate(${index * 60})`} d="M0 -44 A44 44 0 0 1 38.1 -22 L8 4 Z" />
        ))}
      </g>
      <circle r="11" className="ap-iris" />
    </svg>
  );
}

export default function Home() {
  // --- Form state, prefilled with sensible defaults -------------------------
  const [mode, setMode] = useState<Mode>("manual");
  const [templateId, setTemplateId] = useState(DEFAULT_TEMPLATE.id);
  const [title, setTitle] = useState(DEFAULT_TEMPLATE.title);
  const [seniority, setSeniority] = useState<Seniority>(DEFAULT_TEMPLATE.seniority);
  const [location, setLocation] = useState(DEFAULT_TEMPLATE.location);
  const [job, setJob] = useState(DEFAULT_TEMPLATE.description);
  const [selectedSkills, setSelectedSkills] = useState<string[]>(recogniseSkills(DEFAULT_TEMPLATE.description));
  const [additionalSkills, setAdditionalSkills] = useState<string[]>([]);
  const [newSkill, setNewSkill] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>(demoCandidates);
  const [usingDemoCandidates, setUsingDemoCandidates] = useState(true);
  const [strictMustHaveFilter, setStrictMustHaveFilter] = useState(true);
  const [blind, setBlind] = useState(false);
  const [shortlistSize, setShortlistSize] = useState(5);
  const [minYears, setMinYears] = useState<number | null>(requiredYearsFromJob(DEFAULT_TEMPLATE.description) ?? SENIORITY_MIN_YEARS[DEFAULT_TEMPLATE.seniority]);
  const [experienceFilter, setExperienceFilter] = useState(false);
  const [restored, setRestored] = useState(false);
  const [employmentType, setEmploymentType] = useState<EmploymentType>("Full-time");
  const [savedRoles, setSavedRoles] = useState<SavedRole[]>([]);
  const [roleNote, setRoleNote] = useState("");
  const [ownRun, setOwnRun] = useState(false); // Auto-run is using the recruiter's own role text
  const titleRef = useRef<HTMLInputElement>(null);
  const jobRef = useRef<HTMLTextAreaElement>(null);
  // In "Write my own role", fields the recruiter has changed by hand; the rest follow the job description.
  const [touched, setTouched] = useState<string[]>([]);

  // --- Hiring pipeline (per browser) -------------------------------------------
  const [pipeline, setPipeline] = useState<Pipeline>({});
  const [rules, setRules] = useState<RejectRules>(DEFAULT_RULES);
  const [view, setView] = useState<View>("shortlist");
  const [panelId, setPanelId] = useState<string | null>(null);
  const [email, setEmail] = useState<{ kind: EmailKind; id: string } | null>(null);
  const [toast, setToast] = useState({ text: "", n: 0 });
  const pipelineLoaded = useRef(false);

  // --- Automated run state ---------------------------------------------------
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState(-1); // index into RUN_PHASES, -1 when idle
  const [runMessage, setRunMessage] = useState("");
  const [revealed, setRevealed] = useState(true); // results hidden while an automated run builds up
  const [evidenceId, setEvidenceId] = useState<string | null>(null); // candidate shown in the evidence panel
  const [cvId, setCvId] = useState<string | null>(null); // candidate whose CV is open
  const [uploading, setUploading] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const runId = useRef(0);
  const resultsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!evidenceId) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setEvidenceId(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [evidenceId]);

  // --- Restore the last-used form (per browser) -------------------------------
  useEffect(() => {
    try {
      setPipeline(parsePipeline(JSON.parse(window.localStorage.getItem(PIPELINE_KEY) ?? "{}")));
      const savedRules = JSON.parse(window.localStorage.getItem(RULES_KEY) ?? "null");
      if (savedRules && typeof savedRules === "object") {
        setRules({
          missingMustHave: typeof savedRules.missingMustHave === "boolean" ? savedRules.missingMustHave : DEFAULT_RULES.missingMustHave,
          minScore: (SCORE_THRESHOLDS as readonly (number | null)[]).includes(savedRules.minScore) ? savedRules.minScore : DEFAULT_RULES.minScore,
          belowExperience: typeof savedRules.belowExperience === "boolean" ? savedRules.belowExperience : DEFAULT_RULES.belowExperience,
        });
      }
      const roles = JSON.parse(window.localStorage.getItem(ROLES_KEY) ?? "[]");
      if (Array.isArray(roles)) setSavedRoles(roles.filter((role) => role && typeof role.id === "string" && typeof role.title === "string" && typeof role.description === "string"));
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
      if (saved && typeof saved === "object") {
        if (typeof saved.templateId === "string") setTemplateId(saved.templateId);
        if (typeof saved.title === "string") setTitle(saved.title);
        if (SENIORITIES.includes(saved.seniority)) setSeniority(saved.seniority);
        if (typeof saved.location === "string") setLocation(saved.location);
        if (typeof saved.job === "string") setJob(saved.job);
        if (Array.isArray(saved.selectedSkills)) setSelectedSkills(saved.selectedSkills.filter((s: unknown) => typeof s === "string"));
        if (Array.isArray(saved.additionalSkills)) setAdditionalSkills(saved.additionalSkills.filter((s: unknown) => typeof s === "string"));
        if (typeof saved.strict === "boolean") setStrictMustHaveFilter(saved.strict);
        // Saved under a new key: the old "blind" value dates from when blind screening
        // was on by default, and restoring it would keep hiding the demo names.
        if (typeof saved.blindScreening === "boolean") setBlind(saved.blindScreening);
        if (SHORTLIST_SIZES.includes(saved.shortlistSize)) setShortlistSize(saved.shortlistSize);
        if (EXPERIENCE_OPTIONS.includes(saved.minYears)) setMinYears(saved.minYears);
        if (typeof saved.experienceFilter === "boolean") setExperienceFilter(saved.experienceFilter);
        if (saved.mode === "manual" || saved.mode === "automated") setMode(saved.mode);
        if (Array.isArray(saved.touched)) setTouched(saved.touched.filter((field: unknown) => typeof field === "string"));
        if (EMPLOYMENT_TYPES.includes(saved.employmentType)) setEmploymentType(saved.employmentType);
        setRestored(true);
      }
    } catch {
      /* storage unavailable: keep defaults */
    }
  }, []);

  useEffect(() => {
    if (running) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ templateId, title, seniority, location, job, selectedSkills, additionalSkills, strict: strictMustHaveFilter, blindScreening: blind, shortlistSize, mode, minYears, experienceFilter, employmentType, touched }));
    } catch {
      /* storage unavailable: nothing to save */
    }
  }, [templateId, title, seniority, location, job, selectedSkills, additionalSkills, strictMustHaveFilter, blind, shortlistSize, mode, minYears, experienceFilter, employmentType, touched, running]);

  useEffect(() => {
    if (!pipelineLoaded.current) { pipelineLoaded.current = true; return; } // skip the first render, before restore
    try {
      window.localStorage.setItem(PIPELINE_KEY, JSON.stringify(pipeline));
      window.localStorage.setItem(RULES_KEY, JSON.stringify(rules));
    } catch {
      /* storage unavailable */
    }
  }, [pipeline, rules]);

  useEffect(() => {
    if (!toast.text) return;
    const timer = setTimeout(() => setToast((current) => ({ ...current, text: "" })), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  // Saved roles live in this browser only, under their own key.
  const rolesLoaded = useRef(false);
  useEffect(() => {
    if (!rolesLoaded.current) { rolesLoaded.current = true; return; } // skip the first render, before restore
    try {
      window.localStorage.setItem(ROLES_KEY, JSON.stringify(savedRoles));
    } catch {
      /* storage unavailable */
    }
  }, [savedRoles]);

  // --- Ranking ----------------------------------------------------------------
  const detected = useMemo(() => recogniseSkills(job), [job]);
  const inferred = useMemo(() => inferRole(job), [job]);
  const autoFilling = templateId === BLANK_ROLE;
  const mustHaves = useMemo(() => [...new Set([...selectedSkills, ...additionalSkills])], [selectedSkills, additionalSkills]);
  const allRanked = useMemo(() => rankCandidates(candidates, job, mustHaves), [candidates, job, mustHaves]);
  const rankOf = useMemo(() => new Map(allRanked.map((candidate, index) => [candidate.id, index + 1])), [allRanked]);
  // Experience is estimated per resume and compared with the role minimum. It is never scored.
  const experienceOf = useMemo(() => new Map(candidates.map((candidate) => [candidate.id, estimateExperience(candidate.text)])), [candidates]);
  const experience = (candidate: RankedCandidate) => {
    const estimate = experienceOf.get(candidate.id) ?? { years: null, method: "none" as const, evidence: [] };
    return { estimate, status: experienceStatus(estimate, minYears) };
  };
  const jobYears = useMemo(() => requiredYearsFromJob(job), [job]);
  // Awards, competitions, certifications and internships: shown for review, never scored.
  const highlightMap = useMemo(() => new Map(candidates.map((candidate) => [candidate.id, findHighlights(candidate.text)])), [candidates]);
  const highlightsOf = (candidate: RankedCandidate) => highlightMap.get(candidate.id) ?? [];
  const strict = strictMustHaveFilter && mustHaves.length > 0;
  const experienceFilterOn = experienceFilter && minYears !== null;
  // Candidates with unclear experience stay visible (flagged) rather than being filtered out.
  const passes = (candidate: RankedCandidate) =>
    (!strict || candidate.meetsMustHaves) && (!experienceFilterOn || experience(candidate).status !== "below");
  const entryOf = (id: string) => pipeline[id] ?? emptyEntry();
  const isRejected = (candidate: RankedCandidate) => entryOf(candidate.id).stage === "rejected";
  const ranked = allRanked.filter((candidate) => passes(candidate) && !isRejected(candidate));
  const shortlist = ranked.slice(0, shortlistSize);
  const alternatives = strict || experienceFilterOn ? allRanked.filter((candidate) => !passes(candidate) && !isRejected(candidate)).slice(0, 3) : [];
  const rejectedCount = allRanked.filter(isRejected).length;
  const meetsExperience = allRanked.filter((candidate) => experience(candidate).status === "meets").length;
  // One label per candidate everywhere (cards, table, CSV), based on overall rank.
  const label = (candidate: RankedCandidate) =>
    blind ? `Candidate ${String(rankOf.get(candidate.id) ?? 0).padStart(4, "0")}` : candidate.name ? `${candidate.name}*` : candidate.id;
  const showContact = (candidate: RankedCandidate) => !blind && Boolean(candidate.email || candidate.phone);

  // --- Suggested rejections and pipeline moves ------------------------------------------
  const reasonsOf = (candidate: RankedCandidate) => {
    const { estimate, status } = experience(candidate);
    return rejectionReasons({
      score: candidate.score,
      missingMustHaves: candidate.missingMustHaves,
      experienceStatus: status,
      experienceText: `${formatYears(estimate.years)} experience`,
      minYears,
    }, rules);
  };
  const boardItem = (candidate: RankedCandidate): BoardItem => ({
    id: candidate.id,
    label: label(candidate),
    role: candidate.role ?? "Candidate",
    score: candidate.score,
    entry: entryOf(candidate.id),
    reasons: reasonsOf(candidate),
    email: showContact(candidate) ? candidate.email : undefined,
  });
  const boardItems = allRanked.map(boardItem);
  const reviewItems = boardItems.filter((item) => item.reasons.length > 0 && item.entry.stage === "new" && !item.entry.kept);
  const inPipeline = boardItems.filter((item) => item.entry.stage !== "new").length;

  function notify(text: string) {
    setToast((current) => ({ text, n: current.n + 1 }));
  }
  function updateEntry(id: string, change: (entry: ReturnType<typeof emptyEntry>) => ReturnType<typeof emptyEntry>) {
    setPipeline((current) => ({ ...current, [id]: change(current[id] ?? emptyEntry()) }));
  }
  function moveCandidate(id: string, stage: Stage, reason?: string) {
    const item = boardItems.find((candidate) => candidate.id === id);
    if (!item || item.entry.stage === stage) return;
    updateEntry(id, (entry) => moveTo(entry, stage, reason));
    notify(stage === "hired" ? `${item.label} hired 🎉` : `${item.label} moved to ${STAGE_LABELS[stage]}`);
  }
  function confirmRejection(id: string) {
    const item = reviewItems.find((candidate) => candidate.id === id);
    if (!item) return;
    updateEntry(id, (entry) => moveTo(entry, "rejected", `Confirmed suggested rejection: ${item.reasons.join("; ")}`));
    notify(`${item.label} moved to Rejected`);
  }
  function keepCandidate(id: string) {
    const item = reviewItems.find((candidate) => candidate.id === id);
    if (!item) return;
    updateEntry(id, (entry) => logged({ ...entry, kept: true }, `Kept despite: ${item.reasons.join("; ")}`));
    notify(`${item.label} kept in the running`);
  }
  function confirmAll() {
    setPipeline((current) => {
      const next = { ...current };
      for (const item of reviewItems) next[item.id] = moveTo(next[item.id] ?? emptyEntry(), "rejected", `Confirmed suggested rejection: ${item.reasons.join("; ")}`);
      return next;
    });
    notify(`${reviewItems.length} candidate${reviewItems.length === 1 ? "" : "s"} moved to Rejected`);
  }
  function clearPipeline() {
    setPipeline({});
    notify("Pipeline cleared: everyone is back in New");
  }

  // --- Step tracker -----------------------------------------------------------
  const jobReady = title.trim().length > 0 && job.trim().length >= MIN_JOB_CHARS;
  const stepDone = [
    jobReady,
    mustHaves.length > 0,
    candidates.length > 0,
    revealed && allRanked.length > 0,
  ];
  const stepState = (index: number): StepState => {
    if (running) {
      const activeStep = RUN_PHASES[phase]?.step ?? -1;
      return index < activeStep ? "done" : index === activeStep ? "active" : "pending";
    }
    if (stepDone[index]) return "done";
    return stepDone.slice(0, index).every(Boolean) ? "active" : "pending";
  };
  const highlight = (stepIndex: number) => (running && RUN_PHASES[phase]?.step === stepIndex ? " flash" : "");

  // --- Manual actions ---------------------------------------------------------
  function updateJob(value: string) {
    setJob(value);
    setSelectedSkills(recogniseSkills(value));
    const years = requiredYearsFromJob(value);
    if (years !== null) setMinYears(years); // "3+ years of experience" in the text prefills the field
  }

  function updateSeniority(value: Seniority) {
    setSeniority(value);
    // Choosing a seniority sets its usual minimum (Senior = 5+ years), even if the job text
    // says otherwise; the hint below the field points out any difference.
    setMinYears(SENIORITY_MIN_YEARS[value]);
  }

  function applyTemplate(id: string) {
    setRoleNote("");
    setTemplateId(id);
    if (id === EDITED_ROLE) return; // keep whatever the recruiter typed
    if (id === BLANK_ROLE) {
      // "Write my own role": clear the brief so the recruiter starts from scratch.
      setTitle("");
      setSeniority("Mid-level");
      setLocation("");
      setEmploymentType("Full-time");
      setJob("");
      setSelectedSkills([]);
      setAdditionalSkills([]);
      setMinYears(null);
      setTouched([]);
      setTimeout(() => jobRef.current?.focus(), 0);
      return;
    }
    const saved = savedRoles.find((role) => role.id === id);
    if (saved) {
      setTitle(saved.title);
      setSeniority(saved.seniority);
      setLocation(saved.location);
      setEmploymentType(saved.employmentType);
      setJob(saved.description);
      setSelectedSkills(recogniseSkills(saved.description));
      setAdditionalSkills(saved.extraMustHaves);
      setMinYears(saved.minYears);
      return;
    }
    const template = findTemplate(id);
    if (!template) return;
    setTitle(template.title);
    setSeniority(template.seniority);
    setLocation(template.location);
    setEmploymentType("Full-time");
    updateJob(template.description);
    setMinYears(requiredYearsFromJob(template.description) ?? SENIORITY_MIN_YEARS[template.seniority]);
    setAdditionalSkills([]);
  }

  /**
   * Any edit to a ready-made or saved role turns it into the recruiter's own version.
   * In "Write my own role", a field changed by hand stops following the job description.
   */
  function markEdited(field?: string) {
    if (templateId === BLANK_ROLE) {
      if (field && !touched.includes(field)) setTouched((list) => [...list, field]);
    } else if (templateId !== EDITED_ROLE) setTemplateId(EDITED_ROLE);
    setRoleNote("");
  }

  /** Job description edits. In "Write my own role" the other fields are filled from it. */
  function onJobInput(value: string) {
    if (templateId !== BLANK_ROLE) {
      updateJob(value);
      markEdited();
      return;
    }
    setJob(value);
    setSelectedSkills(recogniseSkills(value));
    const guess = inferRole(value);
    const free = (field: string) => !touched.includes(field);
    if (free("title")) setTitle(guess.title ?? "");
    if (free("employmentType")) setEmploymentType(guess.employmentType ?? "Full-time");
    if (free("location")) setLocation(guess.location ?? "");
    if (free("seniority")) setSeniority(guess.seniority ?? "Mid-level");
    if (free("minYears")) setMinYears(guess.minYears ?? (guess.seniority ? SENIORITY_MIN_YEARS[guess.seniority] : null));
  }

  /** "auto" tag for a field filled from the job description. */
  function autoTag(field: keyof typeof inferred, filled: boolean) {
    if (!autoFilling || touched.includes(field) || !filled) return null;
    return <em className="auto" title="Filled from the job description. Change it and Lens leaves it alone.">auto</em>;
  }

  function saveRole() {
    if (!jobReady) return;
    const existing = savedRoles.find((role) => role.title.trim().toLowerCase() === title.trim().toLowerCase());
    const role: SavedRole = {
      id: existing?.id ?? `mine-${Date.now()}`,
      title: title.trim(),
      seniority,
      location: location.trim(),
      description: job.trim(),
      employmentType,
      minYears,
      extraMustHaves: additionalSkills,
      savedAt: new Date().toISOString(),
    };
    setSavedRoles((list) => (existing ? list.map((item) => (item.id === role.id ? role : item)) : [...list, role]));
    setTemplateId(role.id);
    setRoleNote(existing ? `Updated “${role.title}” in your saved roles.` : `Saved “${role.title}”. Pick it any time from Role template.`);
  }

  function deleteRole() {
    if (!isSavedRoleId(templateId)) return;
    const removed = savedRoles.find((role) => role.id === templateId);
    setSavedRoles((list) => list.filter((role) => role.id !== templateId));
    setTemplateId(EDITED_ROLE);
    setRoleNote(`Removed “${removed?.title ?? "role"}” from your saved roles. The form keeps its text.`);
  }

  function addMustHaveSkill() {
    const skill = newSkill.trim();
    if (!skill || mustHaves.some((item) => item.toLowerCase() === skill.toLowerCase())) return;
    setAdditionalSkills((current) => [...current, skill]);
    setNewSkill("");
  }

  async function addResumes(event: ChangeEvent<HTMLInputElement>) {
    // Windows sometimes reports an empty MIME type for .txt files, so check the extension too.
    const files = Array.from(event.target.files ?? []).filter((file) => /\.(pdf|txt)$/i.test(file.name) || file.type === "text/plain" || file.type === "application/pdf");
    event.target.value = "";
    if (!files.length) return;
    setUploading(true);
    setUploadNote("");
    const ids = uniqueIds(files.map((file) => file.name.replace(/\.(pdf|txt)$/i, "")));
    const loaded: Candidate[] = [];
    const skipped: string[] = [];
    for (const [index, file] of files.entries()) {
      try {
        const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
        const text = (isPdf ? await extractPdfText(file) : await file.text()).trim();
        if (text.length < 20) skipped.push(`${file.name} (no readable text — it may be a scanned image)`);
        else loaded.push({ id: ids[index], text, role: isPdf ? "Uploaded PDF" : "Uploaded text" });
      } catch {
        skipped.push(`${file.name} (could not be read)`);
      }
    }
    setUploading(false);
    if (loaded.length) {
      setCandidates(loaded);
      setUsingDemoCandidates(false);
    }
    setUploadNote(skipped.length ? `Skipped ${skipped.length}: ${skipped.join("; ")}` : "");
  }

  function resetForm() {
    stopRun();
    applyTemplate(DEFAULT_TEMPLATE.id);
    setCandidates(demoCandidates);
    setUsingDemoCandidates(true);
    setStrictMustHaveFilter(true);
    setBlind(false);
    setShortlistSize(5);
    setRules(DEFAULT_RULES);
    setExperienceFilter(false);
    setRoleNote("");
    setTouched([]);
    setRestored(false);
    setRevealed(true);
  }

  // --- Automated run ------------------------------------------------------------
  function stopRun() {
    runId.current += 1;
    setOwnRun(false);
    setRunning(false);
    setPhase(-1);
    setRevealed(true);
  }

  async function autoRun() {
    const id = ++runId.current;
    const alive = () => runId.current === id;
    const template = findTemplate(templateId);
    // A blank, edited or saved role is the recruiter's own: Auto-run keeps their text.
    const own = !template;
    if (own && !jobReady) {
      setMode("automated");
      setRunMessage("Auto-run needs a job title and a job description of a couple of sentences. Fill them in, or pick a ready-made role from Role template.");
      titleRef.current?.focus();
      return;
    }
    const started = performance.now();
    setMode("automated");
    setRunning(true);
    setOwnRun(own);
    setRevealed(false);
    setRunMessage("");
    let text = job;

    if (template) {
      // 1. Role template
      setPhase(0);
      setTemplateId(template.id);
      setTitle(template.title);
      setSeniority(template.seniority);
      setLocation(template.location);
      setEmploymentType("Full-time");
      setSelectedSkills([]);
      setAdditionalSkills([]);
      setJob("");
      await sleep(500);
      if (!alive()) return;

      // 2. Type the job description
      setPhase(1);
      text = template.description;
      for (let end = 6; end < text.length + 6; end += 6) {
        setJob(text.slice(0, end));
        await sleep(14);
        if (!alive()) return;
      }
      setMinYears(requiredYearsFromJob(text) ?? SENIORITY_MIN_YEARS[template.seniority]);
    } else {
      // 1–2. Use the recruiter's own brief as written
      setPhase(0);
      await sleep(350);
      if (!alive()) return;
      setPhase(1);
      setSelectedSkills([]);
      await sleep(450);
      if (!alive()) return;
      const stated = requiredYearsFromJob(text);
      if (stated !== null) setMinYears(stated);
    }

    // 3. Tick must-haves one by one
    setPhase(2);
    const skills = recogniseSkills(text);
    for (const skill of skills) {
      setSelectedSkills((current) => [...current, skill]);
      await sleep(260);
      if (!alive()) return;
    }

    // 4. Candidates: keep uploads if the recruiter added some, otherwise use the demo set
    setPhase(3);
    if (usingDemoCandidates || !candidates.length) {
      setCandidates(demoCandidates);
      setUsingDemoCandidates(true);
    }
    await sleep(500);
    if (!alive()) return;

    // 5. Rank and reveal
    setPhase(4);
    await sleep(700);
    if (!alive()) return;
    setRevealed(true);
    setRunning(false);
    setPhase(-1);
    setOwnRun(false);
    setRunMessage(`Done in ${((performance.now() - started) / 1000).toFixed(1)} s${own ? " using your own role brief" : ""}. Every field stays editable, so switch to Manual to fine-tune.`);
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // --- Rendering ----------------------------------------------------------------
  function experienceBadge(candidate: RankedCandidate) {
    const { estimate, status } = experience(candidate);
    const years = formatYears(estimate.years);
    const text = {
      meets: `✓ ${years} experience · meets ${minYears}+`,
      below: `⚠ ${years} experience · below ${minYears}+`,
      unclear: `? Experience unclear · role asks ${minYears}+`,
      "not-required": estimate.years === null ? "Experience not stated" : `${years} experience`,
    }[status];
    return <p className={`exp exp-${status}`}>{text}</p>;
  }

  function highlightChips(candidate: RankedCandidate) {
    const items = highlightsOf(candidate);
    if (!items.length) return null;
    const shown = items.slice(0, 2);
    return (
      <div className="highlights">
        <b>Highlights</b>
        {shown.map((item) => (
          <span key={item.text} className={`hl hl-${item.category}`} title={`${HIGHLIGHT_LABELS[item.category].label}: ${item.text}`}>
            <i aria-hidden="true">{HIGHLIGHT_LABELS[item.category].icon}</i>{item.text.length > 46 ? `${item.text.slice(0, 44).trim()}…` : item.text}
          </span>
        ))}
        {items.length > shown.length && <button type="button" className="hl-more" onClick={() => setEvidenceId(candidate.id)}>+{items.length - shown.length} more</button>}
      </div>
    );
  }

  function candidateCard(candidate: RankedCandidate, reviewOnly = false, index = 0) {
    const stage = entryOf(candidate.id).stage;
    return (
      <article className={reviewOnly ? "review-card" : ""} key={candidate.id} style={{ "--i": index } as React.CSSProperties}>
        <div className="card-head">
          <div>
            <div className="rank">#{rankOf.get(candidate.id)}</div>
            <h3>{label(candidate)}</h3>
            <p>{candidate.role ?? "Candidate"}</p>
            {showContact(candidate) && (
              <p className="contact" title="Fictional demo details. No real personal information.">
                {candidate.email && <span>✉ <a href={`mailto:${candidate.email}`}>{candidate.email}</a>*</span>}
                {candidate.phone && <span>☎ {candidate.phone}*</span>}
              </p>
            )}
          </div>
          <ScoreRing score={candidate.score} />
        </div>
        <Breakdown candidate={candidate} />
        <p className={candidate.meetsMustHaves ? "good" : "warn"}>{candidate.meetsMustHaves ? "✓ All must-haves met" : "⚠ Review required"}</p>
        {experienceBadge(candidate)}
        {highlightChips(candidate)}
        <div className="skills"><b>Matched</b>{candidate.matchedSkills.length ? candidate.matchedSkills.map((skill) => <span key={skill}>{skill}</span>) : <em>None shown</em>}</div>
        <div className="skills missing"><b>Missing</b>{candidate.missingMustHaves.length ? candidate.missingMustHaves.map((skill) => <span key={skill}>{skill}</span>) : <em>None</em>}</div>
        <label className={`stage-select st-${stage}`}>
          <span>Stage</span>
          <select value={stage} onChange={(event) => moveCandidate(candidate.id, event.target.value as Stage)} aria-label={`Stage for ${label(candidate)}`}>
            {STAGES.map((value) => <option key={value} value={value}>{STAGE_LABELS[value]}</option>)}
          </select>
          <button type="button" className="open-panel" onClick={() => setPanelId(candidate.id)}>Notes &amp; email</button>
        </label>
        <div className="card-actions">
          <button type="button" className="cv-btn" onClick={() => setCvId(candidate.id)}>View CV</button>
          <button type="button" className="evidence-btn" onClick={() => setEvidenceId(candidate.id)}>Evidence →</button>
        </div>
      </article>
    );
  }

  const requiredSkills = [...new Set([...detected, ...mustHaves])];
  const evidenceCandidate = evidenceId ? allRanked.find((candidate) => candidate.id === evidenceId) : undefined;
  const cvCandidate = cvId ? allRanked.find((candidate) => candidate.id === cvId) : undefined;
  const anyDemoContact = !blind && allRanked.some((candidate) => candidate.email || candidate.phone);
  const evidence = evidenceCandidate ? findEvidence(evidenceCandidate.text, requiredSkills) : [];
  const panelItem = panelId ? boardItems.find((item) => item.id === panelId) : undefined;
  const emailItem = email ? boardItems.find((item) => item.id === email.id) : undefined;

  const locked = running; // fields are read-only while the automated run is filling them
  const phaseText = (index: number) =>
    ownRun && index === 0 ? "Using your role brief…" : ownRun && index === 1 ? "Reading your job description…" : RUN_PHASES[index]?.text;
  const jobBlock = (
    <>
      <label>Job description <em className="req">required</em>
        <textarea ref={jobRef} className={autoFilling ? "lead-input" : ""} value={job} readOnly={locked} onChange={(event) => onJobInput(event.target.value)} placeholder={autoFilling
          ? "Paste or write the job description, for example:\n\nWe are seeking a data analyst with 2+ years of experience in Python, SQL, data visualization, statistics, and stakeholder communication. Full-time, hybrid, based in Sydney."
          : "Describe the role in a few sentences, for example:\n• Must-have skills (e.g. SQL, Excel, Tableau)\n• Years of experience (e.g. 3+ years of experience)\n• Main responsibilities and what success looks like"} />
      </label>
      <p className={`helper field-hint${job.trim().length > 0 && job.trim().length < MIN_JOB_CHARS ? " warn-text" : ""}`}>
        {job.trim().length >= MIN_JOB_CHARS
          ? `${job.trim().length} characters · ${detected.length} skill${detected.length === 1 ? "" : "s"} detected${jobYears !== null ? ` · ${jobYears}+ years detected` : ""}`
          : `Write at least a couple of sentences (${job.trim().length}/${MIN_JOB_CHARS} characters) so Lens can detect skills and keywords.`}
      </p>
      {autoFilling && job.trim().length >= MIN_JOB_CHARS && !title.trim() && (
        <p className="helper field-hint warn-text">Lens could not find a job title in the description. Type it in below, or start with “We are hiring a …”.</p>
      )}
    </>
  );
  const roleHint =
    templateId === BLANK_ROLE
      ? "Write or paste the job description first. Lens fills the job title, seniority, experience, employment type, location and must-have skills from it. Anything you change by hand stays as you set it."
      : templateId === EDITED_ROLE
        ? "Your own version. Save it to reuse it later."
        : isSavedRoleId(templateId)
          ? "One of your saved roles."
          : "Ready-made role. Edit anything, or choose “Write my own role” to start blank."

  return (
    <main>
      <header className="topbar">
        <div>
          <h1 className="brand"><Aperture busy={running} />Lens</h1>
          <p className="tagline">See who fits — and exactly why.</p>
          <p className="intro">Drop in a role and a stack of resumes. Lens surfaces the strongest matches and traces every score back to the skills it found, so the final call stays yours. Work through it step by step, or let Auto-run handle it in one click.</p>
        </div>
        <div className="controls">
          <div className="mode-switch" role="radiogroup" aria-label="Mode">
            {(["manual", "automated"] as Mode[]).map((value) => (
              <button key={value} type="button" role="radio" aria-checked={mode === value} className={mode === value ? "on" : ""} disabled={running} onClick={() => setMode(value)}>
                {value === "manual" ? "Manual" : "Automated"}
              </button>
            ))}
          </div>
          {running
            ? <button type="button" className="run stop" onClick={stopRun}>■ Stop</button>
            : <button type="button" className="run" onClick={autoRun}>⚡ Auto-run all steps</button>}
        </div>
      </header>

      <ol className="stepper" aria-label="Progress">
        {STEPS.map((step, index) => (
          <li key={step.id} className={stepState(index)}>
            <span className="dot">{stepState(index) === "done" ? "✓" : index + 1}</span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>

      <p className="run-status" aria-live="polite">
        {running ? phaseText(phase) : runMessage || (mode === "automated"
          ? "Automated mode: pick a ready-made role or write your own, then press Auto-run. Ready-made roles are typed in for you; your own brief is used exactly as written. Lens then ticks must-haves, loads candidates and ranks them."
          : restored ? "Your last entries were restored. Use Reset to go back to the defaults." : "Manual mode: every field is prefilled with a sensible default — edit anything you like.")}
      </p>

      <section className="workspace">
        <aside>
          {/* Step 1: role brief */}
          <section className={`panel${highlight(0)}`}>
            <div className="section-title"><span>1</span>Role brief</div>
            <label>Role template
              <select value={templateId} disabled={locked} onChange={(event) => applyTemplate(event.target.value)}>
                <option value={BLANK_ROLE}>✍️ Write my own role (blank form)</option>
                <optgroup label="Ready-made roles">
                  {ROLE_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.title}</option>)}
                </optgroup>
                {savedRoles.length > 0 && (
                  <optgroup label="My saved roles">
                    {savedRoles.map((role) => <option key={role.id} value={role.id}>{role.title}</option>)}
                  </optgroup>
                )}
                {templateId === EDITED_ROLE && <option value={EDITED_ROLE}>Edited (your own text)</option>}
              </select>
            </label>
            <p className="helper field-hint">{roleHint}</p>
            {autoFilling && jobBlock}
            <label>Job title <em className="req">required</em>{autoTag("title", !!title)}
              <input ref={titleRef} value={title} readOnly={locked} onChange={(event) => { setTitle(event.target.value); markEdited("title"); }} placeholder="e.g. Marketing Analyst" />
            </label>
            <div className="row">
              <label>Seniority{autoTag("seniority", inferred.seniority !== null)}
                <select value={seniority} disabled={locked} onChange={(event) => { updateSeniority(event.target.value as Seniority); markEdited("seniority"); }}>
                  {SENIORITIES.map((level) => <option key={level}>{level}</option>)}
                </select>
              </label>
              <label>Min. years{autoTag("minYears", minYears !== null)}
                <select value={minYears ?? ""} disabled={locked} onChange={(event) => { setMinYears(event.target.value === "" ? null : Number(event.target.value)); markEdited("minYears"); }}>
                  {(minYears === null || EXPERIENCE_OPTIONS.includes(minYears) ? EXPERIENCE_OPTIONS : [...EXPERIENCE_OPTIONS, minYears].sort((x, y) => (x ?? -1) - (y ?? -1))).map((years) => <option key={years ?? "any"} value={years ?? ""}>{years === null ? "Any" : `${years}+ years`}</option>)}
                </select>
              </label>
            </div>
            <p className="helper field-hint">
              {jobYears !== null && minYears === jobYears
                ? `Detected “${jobYears}+ years” in the job description.`
                : minYears !== null && minYears === SENIORITY_MIN_YEARS[seniority]
                  ? `Usual minimum for ${seniority.toLowerCase()} roles.`
                  : minYears === null ? "No minimum: experience is shown on each card but not checked." : "Set by you."}
              {jobYears !== null && minYears !== jobYears && <> The job description says {jobYears}+ years.</>}
            </p>
            <label className="toggle exp-toggle"><input type="checkbox" disabled={locked || minYears === null} checked={experienceFilter && minYears !== null} onChange={(event) => setExperienceFilter(event.target.checked)} /> Only show candidates who meet {minYears === null ? "the minimum" : `${minYears}+ years`}</label>
            <div className="row">
              <label>Employment type{autoTag("employmentType", inferred.employmentType !== null)}
                <select value={employmentType} disabled={locked} onChange={(event) => { setEmploymentType(event.target.value as EmploymentType); markEdited("employmentType"); }}>
                  {EMPLOYMENT_TYPES.map((type) => <option key={type}>{type}</option>)}
                </select>
              </label>
              <label>Location{autoTag("location", !!location)}
                <input value={location} readOnly={locked} onChange={(event) => { setLocation(event.target.value); markEdited("location"); }} placeholder="e.g. Sydney (hybrid)" />
              </label>
            </div>
            {!autoFilling && jobBlock}
            <div className="role-actions">
              <button type="button" className="secondary" disabled={locked || !jobReady} onClick={saveRole}>💾 Save as my role</button>
              {isSavedRoleId(templateId) && <button type="button" className="link-danger" disabled={locked} onClick={deleteRole}>Remove saved role</button>}
            </div>
            {roleNote && <p className="helper role-note" role="status">{roleNote}</p>}
          </section>

          {/* Step 2: must-haves */}
          <section className={`panel${highlight(1)}`}>
            <div className="section-title"><span>2</span>Must-have skills</div>
            <p className="helper">Detected from the job description and ticked for you. Untick any that are only “nice to have”.</p>
            <div className="checks">
              {detected.length === 0 && <em className="helper">No known skills found in the description yet. Add your own must-have skills below; Lens will look for them in every resume.</em>}
              {detected.map((skill) => (
                <label key={skill}>
                  <input type="checkbox" disabled={locked} checked={selectedSkills.includes(skill)} onChange={() => setSelectedSkills((current) => current.includes(skill) ? current.filter((item) => item !== skill) : [...current, skill])} /> {skill}
                </label>
              ))}
            </div>
            <div className="add-skill">
              <input aria-label="Additional must-have skill" value={newSkill} readOnly={locked} onChange={(event) => setNewSkill(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addMustHaveSkill(); } }} placeholder="Add a skill, e.g. Snowflake" />
              <button type="button" disabled={locked} onClick={addMustHaveSkill}>Add</button>
            </div>
            {additionalSkills.length > 0 && (
              <div className="custom-skills">
                {additionalSkills.map((skill) => <span key={skill}>{skill}<button type="button" aria-label={`Remove ${skill}`} onClick={() => setAdditionalSkills((current) => current.filter((item) => item !== skill))}>×</button></span>)}
              </div>
            )}
          </section>

          {/* Step 3: candidates */}
          <section className={`panel${highlight(2)}`}>
            <div className="section-title"><span>3</span>Candidates</div>
            <label className="upload">Upload resumes (PDF or .txt)
              <input type="file" accept=".pdf,.txt,application/pdf,text/plain" multiple disabled={locked || uploading} onChange={addResumes} />
            </label>
            <p className="helper source-note">
              {uploading ? "Reading resumes in your browser…" : usingDemoCandidates ? `Prefilled with the built-in demo set: ${demoCandidates.length} candidate resumes.` : `${candidates.length} uploaded resume(s) loaded. Files are read in your browser and never uploaded to a server.`}
            </p>
            {uploadNote && <p className="helper upload-note">{uploadNote}</p>}
            {!usingDemoCandidates && <button type="button" className="secondary" disabled={locked} onClick={() => { setCandidates(demoCandidates); setUsingDemoCandidates(true); }}>Use demo candidates instead</button>}
          </section>

          {/* Step 4: review options */}
          <section className={`panel${highlight(3)}`}>
            <div className="section-title"><span>4</span>Review options</div>
            <label>Shortlist size
              <select value={shortlistSize} disabled={locked} onChange={(event) => setShortlistSize(Number(event.target.value))}>
                {SHORTLIST_SIZES.map((size) => <option key={size} value={size}>Top {size}</option>)}
              </select>
            </label>
            <label className="toggle"><input type="checkbox" disabled={locked} checked={strictMustHaveFilter} onChange={(event) => setStrictMustHaveFilter(event.target.checked)} /> Only candidates meeting all must-haves</label>
            <p className="helper">Experience is estimated from the resume and never added to the score. To show only candidates with enough experience, use the switch under Min. years in step 1; candidates whose experience is unclear stay visible, flagged for review.</p>
            <label className="toggle"><input type="checkbox" disabled={locked} checked={blind} onChange={(event) => setBlind(event.target.checked)} /> Blind screening (hide names)</label>
            <div className="rules">
              <p className="rules-title">Suggest rejection when a candidate…</p>
              <label className="toggle"><input type="checkbox" disabled={locked} checked={rules.missingMustHave} onChange={(event) => setRules({ ...rules, missingMustHave: event.target.checked })} /> is missing a must-have skill</label>
              <label className="toggle rule-score">has a match score below
                <select value={rules.minScore ?? ""} disabled={locked} onChange={(event) => setRules({ ...rules, minScore: event.target.value === "" ? null : Number(event.target.value) })}>
                  {SCORE_THRESHOLDS.map((value) => <option key={value ?? "off"} value={value ?? ""}>{value === null ? "Off" : value}</option>)}
                </select>
              </label>
              <label className="toggle"><input type="checkbox" disabled={locked || minYears === null} checked={rules.belowExperience && minYears !== null} onChange={(event) => setRules({ ...rules, belowExperience: event.target.checked })} /> has clearly less than {minYears === null ? "the minimum" : `${minYears}+ years`}</label>
              <p className="helper">Suggestions appear in the Review queue with their reasons. Nobody is rejected until you confirm.</p>
            </div>
            <button type="button" className="secondary" disabled={locked} onClick={resetForm}>Reset to defaults</button>
          </section>
        </aside>

        <section className={`results${revealed ? "" : " pending"}`} ref={resultsRef}>
          {!revealed ? (
            <div className="placeholder">
              <Aperture busy size={56} />
              <p>{phaseText(phase) ?? "Preparing…"}</p>
              <span>The shortlist appears here when the automated run finishes.</span>
            </div>
          ) : !jobReady ? (
            <div className="placeholder brief-needed">
              <p>Describe the role to see the shortlist</p>
              <ul>
                <li className={title.trim() ? "ok" : ""}>{title.trim() ? "✓" : "○"} Job title</li>
                <li className={job.trim().length >= MIN_JOB_CHARS ? "ok" : ""}>{job.trim().length >= MIN_JOB_CHARS ? "✓" : "○"} Job description ({Math.min(job.trim().length, MIN_JOB_CHARS)}/{MIN_JOB_CHARS} characters)</li>
                <li className="ok">✓ Candidates ({candidates.length} loaded)</li>
              </ul>
              <span>Or pick a ready-made role from Role template to try it straight away.</span>
            </div>
          ) : (
            <>
              <div className="summary">
                <div><span>Resumes analysed</span><strong>{allRanked.length}</strong></div>
                <div><span>Meet all must-haves</span><strong>{allRanked.filter((c) => c.meetsMustHaves).length}</strong></div>
                <div><span>Top evidence match</span><strong>{allRanked[0]?.score ?? 0}%</strong></div>
                <div><span>{minYears === null ? "Experience requirement" : `Meet ${minYears}+ years`}</span><strong>{minYears === null ? "Any" : meetsExperience}</strong></div>
              </div>
              <div className="tabs" role="tablist" aria-label="Results view" style={{ "--tab": ["shortlist", "review", "pipeline"].indexOf(view) } as React.CSSProperties}>
                {([
                  ["shortlist", "Shortlist", shortlist.length],
                  ["review", "Review queue", reviewItems.length],
                  ["pipeline", "Pipeline", inPipeline],
                ] as [View, string, number][]).map(([value, text, count]) => (
                  <button key={value} type="button" role="tab" aria-selected={view === value} className={view === value ? "on" : ""} onClick={() => setView(value)}>
                    <span>{text}</span><em className={value === "review" && count > 0 ? "hot" : ""}>{count}</em>
                  </button>
                ))}
                <span className="tab-ink" aria-hidden="true" />
              </div>
              {view === "review" && (
                <div className="view" key="review">
                  <ReviewQueue items={reviewItems} onConfirm={confirmRejection} onKeep={keepCandidate} onConfirmAll={confirmAll} onOpen={setPanelId} />
                </div>
              )}
              {view === "pipeline" && (
                <div className="view" key="pipeline">
                  <div className="pipeline-head">
                    <h2>{title.trim() ? `${title.trim()} pipeline` : "Pipeline"}</h2>
                    {inPipeline > 0 && <button type="button" className="text-btn" onClick={clearPipeline}>Clear pipeline</button>}
                  </div>
                  <PipelineBoard items={boardItems} onMove={(id, stage) => moveCandidate(id, stage)} onOpen={setPanelId} />
                  {anyDemoContact && <p className="helper demo-note">{DEMO_NOTE}</p>}
                </div>
              )}
              {view === "shortlist" && (<div className="view" key="shortlist">
              <div className="shortlist-heading">
                <div>
                  <p className="eyebrow">RECOMMENDED SHORTLIST</p>
                  <h2>{title.trim() ? `${seniority} ${title.trim()}` : "Top candidates to review"}</h2>
                  <p>{[location.trim(), employmentType, minYears !== null ? `${minYears}+ years${experienceFilterOn ? " required" : " preferred"}` : ""].filter(Boolean).map((part) => `${part} · `).join("")}{strict ? "Showing candidates who meet every selected must-have." : "Showing the highest evidence-based matches for recruiter review."}</p>
                </div>
                <button type="button" onClick={() => exportCsv(ranked, label, experience, highlightsOf)}>Download CSV</button>
              </div>
              {ranked.length === 0
                ? <div className="empty">No candidate passes the current filters. To review the full pool, untick “Only show candidates who meet …” under Min. years in step 1, or “Only candidates meeting all must-haves” in step 4.</div>
                : <div className="cards top" key={`${title}-${mustHaves.join()}-${shortlistSize}`}>{shortlist.map((candidate, index) => candidateCard(candidate, false, index))}</div>}
              {anyDemoContact && ranked.length > 0 && <p className="helper demo-note">{DEMO_NOTE}</p>}
              {ranked.length > 0 && shortlist.length < shortlistSize && (
                <p className="helper short-note" role="status">
                  Showing {shortlist.length} of the top {shortlistSize}:{" "}
                  {ranked.length < candidates.length
                    ? `only ${ranked.length} of ${candidates.length} candidates pass the current filters.`
                    : `only ${candidates.length} candidate${candidates.length === 1 ? " is" : "s are"} loaded. Upload more resumes in step 3 to fill the shortlist.`}
                </p>
              )}
              {alternatives.length > 0 && (
                <section className="alternatives">
                  <p className="eyebrow">ADDITIONAL CANDIDATES FOR REVIEW</p>
                  <h2>Strongest alternatives</h2>
                  <p>These candidates have strong evidence-match scores but are missing a selected must-have{experienceFilterOn ? " or fall below the experience requirement" : ""}.</p>
                  <div className="cards">{alternatives.map((candidate, index) => candidateCard(candidate, true, index))}</div>
                </section>
              )}
              {ranked.length > 0 && (
                <section className="table-wrap">
                  <h2>Evidence ranking</h2>
                  <table>
                    <thead><tr><th>Rank</th><th>Candidate</th><th>Score</th><th>Matched skills</th><th>Review status</th></tr></thead>
                    <tbody>{ranked.map((candidate) => (
                      <tr key={candidate.id}><td>{rankOf.get(candidate.id)}</td><td>{label(candidate)}</td><td>{candidate.score}%</td><td>{candidate.matchedSkills.join(", ") || "—"}</td><td>{candidate.meetsMustHaves ? "All must-haves met" : "Review required"}</td></tr>
                    ))}</tbody>
                  </table>
                </section>
              )}
              {rejectedCount > 0 && <p className="helper short-note">{rejectedCount} rejected candidate{rejectedCount === 1 ? " is" : "s are"} hidden from the shortlist. See Pipeline.</p>}
              </div>)}
            </>
          )}
        </section>
      </section>
      {evidenceCandidate && (
        <div className="drawer-backdrop" onClick={() => setEvidenceId(null)}>
          <aside className="drawer" role="dialog" aria-modal="true" aria-label={`Evidence for ${label(evidenceCandidate)}`} onClick={(event) => event.stopPropagation()}>
            <div className="drawer-head">
              <div>
                <p className="eyebrow">EVIDENCE</p>
                <h2>{label(evidenceCandidate)}</h2>
                <p>{evidenceCandidate.role ?? "Candidate"} · Rank #{rankOf.get(evidenceCandidate.id)}</p>
              </div>
              <button type="button" className="close" aria-label="Close evidence panel" onClick={() => setEvidenceId(null)} autoFocus>×</button>
            </div>
            <div className="drawer-score">
              <ScoreRing score={evidenceCandidate.score} size={96} />
              <div>
                <Breakdown candidate={evidenceCandidate} />
                <p className="formula">{evidenceCandidate.formula === "skills" ? "65% skill coverage + 20% keyword coverage + 15% text similarity" : "75% keyword coverage + 25% text similarity (no catalogue skills in the job)"}</p>
              </div>
            </div>
            <h3>Required skills</h3>
            <ul className="skill-checks">
              {requiredSkills.map((skill) => {
                const mentions = evidence.filter((item) => item.skill === skill);
                const counted = mentions.find((item) => !item.negated);
                const negated = mentions.find((item) => item.negated);
                const state = counted ? "found" : negated ? "negated" : "missing";
                const quote = (counted ?? negated)?.snippet;
                return (
                  <li key={skill} className={state}>
                    <span className="mark">{state === "found" ? "✓" : state === "negated" ? "⊘" : "✕"}</span>
                    <div>
                      <b>{skill}</b>{mustHaves.includes(skill) && <em className="must">must-have</em>}
                      <span>{state === "found" ? `“${quote}”` : state === "negated" ? `Mentioned but negated, so not counted: “${quote}”` : "Not found in this resume"}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <h3>Highlights</h3>
            {(() => {
              const items = highlightsOf(evidenceCandidate);
              if (!items.length) return <p className="helper drawer-empty">No awards, competition results, certifications or internships were found in this resume.</p>;
              const groups = (Object.keys(HIGHLIGHT_LABELS) as HighlightCategory[])
                .map((category) => ({ category, items: items.filter((item) => item.category === category) }))
                .filter((group) => group.items.length);
              return (
                <div className="hl-groups">
                  {groups.map((group) => (
                    <div key={group.category} className={`hl-group hl-${group.category}`}>
                      <p className="hl-title"><i aria-hidden="true">{HIGHLIGHT_LABELS[group.category].icon}</i>{HIGHLIGHT_LABELS[group.category].label}</p>
                      <ul>{group.items.map((item) => <li key={item.text}>{item.text}</li>)}</ul>
                    </div>
                  ))}
                  <p className="helper">Pulled from the resume as written so you can see what stands out. Shown for review; never added to the score.</p>
                </div>
              );
            })()}
            <h3>Experience</h3>
            {(() => {
              const { estimate, status } = experience(evidenceCandidate);
              return (
                <div className={`exp-box exp-${status}`}>
                  <p className="exp-line">
                    <b>{estimate.years === null ? "Experience unclear" : `Estimated ${formatYears(estimate.years)}`}</b>
                    {minYears !== null && <span> · role asks {minYears}+ years · {EXPERIENCE_STATUS_TEXT[status].toLowerCase()}</span>}
                  </p>
                  {estimate.evidence.length > 0 ? (
                    <ul>
                      {estimate.evidence.map((item) => (
                        <li key={`${item.start}-${item.kind}`}><em>{item.kind === "dates" ? "Dates" : "Stated"}</em>“{item.snippet}”</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="helper">No work dates or stated years of experience were found. Education dates are ignored.</p>
                  )}
                  <p className="helper">Estimated from the resume and rounded down to the half year. Shown for review; never added to the score.</p>
                </div>
              );
            })()}
            <h3>Resume text</h3>
            <p className="key"><mark className="hit">counted</mark> <mark className="neg">negated, not counted</mark></p>
            <div className="resume-text">{highlightResume(evidenceCandidate.text, evidence)}</div>
            {blind && <p className="helper drawer-note">Blind screening hides names and file names in the results, but resume text is shown as written.</p>}
          </aside>
        </div>
      )}
      {cvCandidate && (
        <div className="drawer-backdrop" onClick={() => setCvId(null)}>
          <aside className="drawer cv-drawer" role="dialog" aria-modal="true" aria-label={`CV for ${label(cvCandidate)}`} onClick={(event) => event.stopPropagation()}>
            <div className="drawer-head">
              <div>
                <p className="eyebrow">CV</p>
                <h2>{label(cvCandidate)}</h2>
                <p>{cvCandidate.role ?? "Candidate"} · Rank #{rankOf.get(cvCandidate.id)}</p>
                {showContact(cvCandidate) && (
                  <p className="contact">
                    {cvCandidate.email && <span>✉ <a href={`mailto:${cvCandidate.email}`}>{cvCandidate.email}</a>*</span>}
                    {cvCandidate.phone && <span>☎ {cvCandidate.phone}*</span>}
                  </p>
                )}
              </div>
              <button type="button" className="close" aria-label="Close CV" onClick={() => setCvId(null)} autoFocus>×</button>
            </div>
            <div className="cv-text">{cvCandidate.text}</div>
            <button type="button" className="cv-download" onClick={() => downloadCv(cvCandidate, label(cvCandidate), showContact(cvCandidate))}>Download CV (.txt)</button>
            {(cvCandidate.name || cvCandidate.email) && <p className="helper drawer-note">{DEMO_NOTE}</p>}
            {blind && <p className="helper drawer-note">Blind screening hides names and contact details, but resume text is shown as written.</p>}
          </aside>
        </div>
      )}
      {panelItem && (
        <CandidatePanel
          item={panelItem}
          blind={blind}
          onClose={() => setPanelId(null)}
          onMove={(stage) => moveCandidate(panelItem.id, stage)}
          onChange={(patch, log) => updateEntry(panelItem.id, (entry) => (log ? logged({ ...entry, ...patch }, log) : { ...entry, ...patch }))}
          onEmail={(kind) => setEmail({ kind, id: panelItem.id })}
          onOpenCv={() => setCvId(panelItem.id)}
        />
      )}
      {emailItem && email && (
        <EmailComposer
          kind={email.kind}
          item={emailItem}
          role={title.trim()}
          onClose={() => setEmail(null)}
          onSent={(stage) => {
            updateEntry(emailItem.id, (entry) => logged(entry, `Drafted email: ${email.kind === "invite" ? "interview invitation" : email.kind === "offer" ? "offer" : "application outcome"}`));
            if (stage) moveCandidate(emailItem.id, stage);
            setEmail(null);
          }}
        />
      )}
      <div className="toast-slot" key={toast.n}><Toast text={toast.text} /></div>
      <footer>
        <p>Lens shows its working; people make the hiring decision.</p>
        <p>Designed and built by <a href="https://github.com/Mohit1473" target="_blank" rel="noreferrer">Mohit</a></p>
      </footer>
    </main>
  );
}
