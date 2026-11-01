"""Download and sanitise the structured Hugging Face resume demo dataset.

The importer filters recognised identifying fields and redacts common contact
identifiers in retained text. Arbitrary free text can still contain personal
information, so the output remains demo data for human-reviewed use only.
"""

from __future__ import annotations

from collections import Counter
import json
from pathlib import Path
import re
import sys
from typing import Any, Iterable

from huggingface_hub import hf_hub_download


PROJECT_ROOT = Path(__file__).resolve().parents[1]
OUTPUT_PATH = PROJECT_ROOT / "data" / "structured" / "structured_resumes.json"
if str(PROJECT_ROOT) not in sys.path:  # lets `python scripts/import_structured_resumes.py` import src/
    sys.path.insert(0, str(PROJECT_ROOT))
UNKNOWN_VALUES = {"", "unknown", "not provided", "not available", "n/a", "null"}
SENSITIVE_KEY_TOKENS = {
    "address",
    "age",
    "birth",
    "city",
    "college",
    "company",
    "contact",
    "country",
    "date",
    "dates",
    "dob",
    "duration",
    "email",
    "employer",
    "gender",
    "graduation",
    "github",
    "institution",
    "linkedin",
    "link",
    "location",
    "mail",
    "mobile",
    "name",
    "nationality",
    "organisation",
    "organization",
    "period",
    "phone",
    "postal",
    "postcode",
    "profile",
    "reference",
    "references",
    "referee",
    "school",
    "state",
    "supervisor",
    "university",
    "url",
    "website",
    "year",
    "zip",
}
SENSITIVE_COMPACT_FIELD_NAMES = {
    "companyname",
    "contactmobile",
    "emailaddress",
    "enddate",
    "fullname",
    "graduationyear",
    "joblocation",
    "linkedinurl",
    "phonenumber",
    "startdate",
}
TITLE_KEYS = frozenset({"name", "title"})
EMAIL_PATTERN = re.compile(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b")
URL_PATTERN = re.compile(
    r"\b(?:https?://|www\.)\S+|\b(?:linkedin|github|gitlab|twitter|x|behance|medium)\.com/\S*",
    re.I,
)
PHONE_PATTERN = re.compile(r"(?<!\w)(?:\(?\+?\d[\d().\s-]{5,}\d\)?)(?!\w)")
DATE_RANGE_PATTERN = re.compile(r"(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}")


def normalized_field_name(value: object) -> str:
    """Return a comparable field name from mixed dataset naming conventions."""
    return re.sub(r"[^a-z0-9]", "", str(value).lower())


def is_sensitive_field(key: object) -> bool:
    """Return whether a mixed-format field name contains identifying data."""
    parts = re.split(r"[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])", str(key))
    tokens = {part.lower() for part in parts if part}
    return bool(tokens & SENSITIVE_KEY_TOKENS) or (
        normalized_field_name(key) in SENSITIVE_COMPACT_FIELD_NAMES
    )


def redact_sensitive_text(value: str) -> str:
    """Remove contact identifiers while preserving ordinary text and date ranges."""
    redacted = EMAIL_PATTERN.sub("[redacted email]", value)
    redacted = URL_PATTERN.sub("[redacted link]", redacted)

    def redact_phone(match: re.Match[str]) -> str:
        candidate = match.group(0)
        if DATE_RANGE_PATTERN.fullmatch(candidate):
            return candidate
        digit_count = sum(character.isdigit() for character in candidate)
        return "[redacted phone]" if digit_count >= 7 else candidate

    return PHONE_PATTERN.sub(redact_phone, redacted)


def strings(value: Any, allowed_keys: frozenset[str] = frozenset()) -> list[str]:
    """Flatten privacy-safe text, preserving selected safe object field names."""
    if isinstance(value, str):
        cleaned = redact_sensitive_text(value).strip()
        return [] if cleaned.lower() in UNKNOWN_VALUES else [cleaned]
    if isinstance(value, list):
        return [
            item for value_item in value for item in strings(value_item, allowed_keys)
        ]
    if isinstance(value, dict):
        return [
            item
            for key, value_item in value.items()
            if normalized_field_name(key) in allowed_keys or not is_sensitive_field(key)
            for item in strings(value_item, allowed_keys)
        ]
    return []


def certification_names(value: Any) -> list[str]:
    """Extract only human-readable certificate titles from mixed source formats."""
    if isinstance(value, str):
        cleaned = value.strip()
        if cleaned.startswith(("{", "[")):
            try:
                return certification_names(json.loads(cleaned))
            except json.JSONDecodeError:
                names = re.findall(r'"name"\s*:\s*"([^"]+)"', cleaned)
                if names:
                    return names
        return strings(cleaned)
    if isinstance(value, list):
        return [item for value_item in value for item in certification_names(value_item)]
    if isinstance(value, dict):
        for field in ("name", "title", "certification_name", "certificate"):
            if value.get(field):
                return certification_names(value[field])
        return []
    return []


def unique(values: list[str], limit: int = 12) -> list[str]:
    """Return de-duplicated display values without unbounded cards."""
    return list(dict.fromkeys(values))[:limit]


# --- Career level and employment type ------------------------------------------
# The source tags each job with a level ("senior") and an employment type ("full-time").
# They are kept as their own fields: they describe the role, not the person, so they are
# privacy-safe, unlike the dates and employers removed above.
CAREER_LEVELS = ("Intern", "Entry", "Junior", "Mid-level", "Senior", "Lead")
LEVEL_TAGS = {
    "intern": "Intern", "trainee": "Intern",
    "entry": "Entry", "entry-level": "Entry", "entry level": "Entry", "fresher": "Entry", "graduate": "Entry",
    "junior": "Junior", "jr": "Junior", "jr.": "Junior",
    "mid": "Mid-level", "mid-level": "Mid-level", "mid level": "Mid-level", "intermediate": "Mid-level",
    "senior": "Senior", "sr": "Senior", "sr.": "Senior",
    "lead": "Lead", "principal": "Lead", "staff": "Lead", "manager": "Lead", "director": "Lead",
    "executive": "Lead", "head": "Lead",
}
# Level words in a job title, used when the source has no level tag ("Jr. Java Developer").
TITLE_LEVEL_PATTERNS = (
    (re.compile(r"\bintern(?:ship)?\b", re.I), "Intern"),
    (re.compile(r"\b(?:entry[- ]level|graduate|fresher|trainee)\b", re.I), "Entry"),
    (re.compile(r"\b(?:junior|jr\.?)(?=\s|$)", re.I), "Junior"),
    (re.compile(r"\b(?:senior|sr\.?)(?=\s|$)", re.I), "Senior"),
    (re.compile(r"\b(?:lead|principal|head\s+of)\b", re.I), "Lead"),
)
EMPLOYMENT_TAGS = {
    "full-time": "Full-time", "full time": "Full-time", "fulltime": "Full-time", "permanent": "Full-time",
    "part-time": "Part-time", "part time": "Part-time",
    "contract": "Contract", "contractor": "Contract", "freelance": "Contract", "temporary": "Contract",
    "internship": "Internship",
}
# Rough experience band for each career level. The source has no dates, so this is an
# estimate from the level, labelled as such in the app, and never added to the score.
EXPERIENCE_BANDS = {
    "Intern": "0-1 years", "Entry": "0-1 years", "Junior": "1-2 years",
    "Mid-level": "3-5 years", "Senior": "5+ years", "Lead": "5+ years",
}
# Words kept in their usual capitals when tidying role names ("Devops Engineer" -> "DevOps Engineer").
ROLE_WORDS = {
    "ai": "AI", "ml": "ML", "nlp": "NLP", "qa": "QA", "sql": "SQL", "nosql": "NoSQL", "ios": "iOS",
    "devops": "DevOps", "mlops": "MLOps", "node.js": "Node.js", "sap": "SAP", "rpa": "RPA", "api": "API",
    "restful": "RESTful", "bi": "BI", "ui": "UI", "ux": "UX",
}
MIN_TEXT_LENGTH = 150


def tidy_role(role: str) -> str:
    """Normalise capitalisation so the same role is not listed twice."""
    return " ".join(ROLE_WORDS.get(word.lower(), word) for word in role.split())


def career_fields(experience: Iterable[str], role: str = "") -> dict[str, Any]:
    """Career level, estimated experience band and employment types from job tags."""
    tags = [str(value).strip().lower() for value in experience]
    levels = [LEVEL_TAGS[tag] for tag in tags if tag in LEVEL_TAGS]
    if not levels:
        levels = [level for pattern, level in TITLE_LEVEL_PATTERNS if pattern.search(role)]
    level = max(levels, key=CAREER_LEVELS.index) if levels else None
    employment = list(dict.fromkeys(EMPLOYMENT_TAGS[tag] for tag in tags if tag in EMPLOYMENT_TAGS))
    if level == "Intern" and "Internship" not in employment:
        employment.append("Internship")
    return {
        "career_level": level,
        "experience_band": EXPERIENCE_BANDS.get(level) if level else None,
        "employment_types": employment,
    }


def prepare_candidates(records: Iterable[dict[str, Any]]) -> tuple[list[dict[str, Any]], Counter]:
    """Add career fields, tidy roles and drop records Lens cannot use.

    Removes exact duplicates, very short resumes, and resumes that mention none of the
    skills Lens recognises (usually off-topic roles). Candidate ids are renumbered.
    Returns the kept records and a count of what was removed and why.
    """
    from src.resume_matcher import recognize_skills  # imported here to keep the importer light

    removed: Counter = Counter()
    seen: set[str] = set()
    kept: list[dict[str, Any]] = []
    for record in records:
        text = str(record.get("text", "")).strip()
        key = re.sub(r"\s+", " ", text.lower())
        if key in seen:
            removed["duplicate"] += 1
            continue
        if len(text) < MIN_TEXT_LENGTH:
            removed["too short"] += 1
            continue
        if not recognize_skills(text):
            removed["no recognised skills"] += 1
            continue
        seen.add(key)
        role = tidy_role(str(record.get("primary_role") or "General candidate"))
        kept.append({**record, "primary_role": role, **career_fields(record.get("experience") or [], role)})
    for index, record in enumerate(kept):
        record["candidate_id"] = f"Candidate {index + 1:04d}"
    return kept, removed


def sanitize_candidate_record(row: dict[str, Any], index: int) -> dict[str, Any] | None:
    """Keep only approved, de-identified candidate fields from one source record."""
    experience_records = row.get("experience") or []
    experience = unique(strings(experience_records))
    role_titles = unique(
        [
            redact_sensitive_text(str(record.get("title", "")).strip())
            for record in experience_records
            if isinstance(record, dict) and record.get("title")
        ],
        1,
    )
    projects = unique(strings(row.get("projects"), TITLE_KEYS))
    skills = unique(strings(row.get("skills"), TITLE_KEYS), limit=30)
    certifications = unique(certification_names(row.get("certifications")))
    internships = unique(strings(row.get("internships")))
    achievements = unique(strings(row.get("achievements")))
    personal_info = row.get("personal_info") or {}
    summary = unique(strings(personal_info.get("summary", "")), 1)
    text = " ".join(
        summary + experience + projects + skills + certifications + internships + achievements
    )
    if not text.strip():
        return None
    return {
        "candidate_id": f"Candidate {index + 1:04d}",
        "primary_role": role_titles[0] if role_titles else "General candidate",
        "skills": skills,
        "experience": experience,
        "projects": projects,
        "certifications": certifications,
        "internships": internships,
        "achievements": achievements,
        "text": text,
        **career_fields(experience, role_titles[0] if role_titles else ""),
    }


def load_sanitized_candidates() -> list[dict[str, Any]]:
    """Download source records and return only privacy-safe candidate fields."""
    source_path = hf_hub_download(
        repo_id="hehhe89/resumes",
        repo_type="dataset",
        filename="master_resumes.jsonl",
    )
    candidates = []
    with Path(source_path).open(encoding="utf-8") as source_file:
        rows = (json.loads(line) for line in source_file if line.strip())
        for index, row in enumerate(rows):
            candidate = sanitize_candidate_record(row, index)
            if candidate:
                candidates.append(candidate)

    return candidates


def summarise(candidates: list[dict[str, Any]], removed: Counter) -> str:
    """Short report of what the dataset contains."""
    levels = Counter(candidate.get("career_level") or "Unknown" for candidate in candidates)
    employment = Counter(kind for candidate in candidates for kind in candidate.get("employment_types") or [])
    roles = Counter(candidate.get("primary_role") for candidate in candidates)
    order = [*CAREER_LEVELS, "Unknown"]
    lines = [
        f"Kept {len(candidates):,} candidates across {len(roles)} roles.",
        "Removed: " + (", ".join(f"{count} {reason}" for reason, count in removed.items()) or "none"),
        "Career level: " + ", ".join(f"{level} {levels[level]}" for level in order if levels[level]),
        "Employment: " + ", ".join(f"{kind} {count}" for kind, count in employment.most_common()),
    ]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> None:
    """Download and sanitise the dataset, or upgrade an existing file with --from-existing."""
    args = sys.argv[1:] if argv is None else argv
    if "--from-existing" in args:
        if not OUTPUT_PATH.is_file():
            raise SystemExit(f"No dataset at {OUTPUT_PATH}. Run without --from-existing to download it.")
        source = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    else:
        source = load_sanitized_candidates()
    candidates, removed = prepare_candidates(source)
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(candidates, indent=2), encoding="utf-8")
    print(f"Saved to {OUTPUT_PATH}")
    print(summarise(candidates, removed))


if __name__ == "__main__":
    main()
