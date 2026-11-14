"""Fictional names, contact details and CVs for the structured demo dataset.

The demo resumes carry no names or contact details, so Lens invents them to make
the dashboard read like a real review. None of it belongs to a real person:

- names are built from a fixed list and are unique for every candidate number;
- emails use example.com, a domain reserved for examples that cannot receive mail;
- phone numbers are Australian landline numbers in the 5550 xxxx ranges that the
  ACMA (Australian Communications and Media Authority) reserves for fiction,
  so they look real but are never connected to anyone.

Profiles are derived from the candidate number, so the same candidate always gets
the same name. They are display-only and never part of the score.
"""

from __future__ import annotations

import random
import re
from typing import Any, Iterable

DEMO_NOTE = (
    "* All names, emails, phone numbers and CVs in the demo dataset are fictional. "
    "No real personal information is shown."
)
# Same note for Streamlit captions, where a leading "* " would become a bullet.
DEMO_NOTE_MARKDOWN = "\\" + DEMO_NOTE

FIRST_NAMES = (
    "Alex", "Priya", "Daniel", "Mei", "Omar", "Sofia", "Liam", "Aisha", "Noah", "Chloe",
    "Ravi", "Emma", "Mateo", "Yuki", "Grace", "Lucas", "Fatima", "Ethan", "Hana", "Samuel",
    "Zara", "Ben", "Leila", "Jack", "Nina", "Arjun", "Olivia", "Kwame", "Ivy", "Tom",
)
LAST_NAMES = (
    "Walker", "Patel", "Chen", "Garcia", "Khan", "Rossi", "Nguyen", "Brown", "Singh", "Kim",
    "Murphy", "Silva", "Okafor", "Tanaka", "Lee", "Novak", "Haddad", "Clarke", "Moreau",
    "Reyes", "Ahmed", "Fischer", "Costa", "Wright", "Mehta", "Young",
)
MIDDLE_INITIALS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_SEED = 2026
# ACMA fiction ranges: (02|03|07|08) 5550 0000-9999. The four digits come from the
# candidate number, so every candidate has a different number.
_AREA_CODES = ("2", "3", "7", "8")  # NSW/ACT, VIC/TAS, QLD, SA/WA/NT

# Every first / middle / last combination in a fixed shuffled order, so each
# candidate number maps to a different name (20,280 possible names).
_NAMES = [
    (first, middle, last)
    for first in FIRST_NAMES
    for middle in MIDDLE_INITIALS
    for last in LAST_NAMES
]
random.Random(_SEED).shuffle(_NAMES)
MAX_PROFILES = min(len(_NAMES), 10_000)


def candidate_number(candidate_id: object) -> int | None:
    """Return 12 for "Candidate 0012", or None when the id has no number."""
    match = re.search(r"(\d+)\s*$", str(candidate_id or ""))
    return int(match.group(1)) if match else None


def fictional_profile(number: int) -> dict[str, str]:
    """Return a unique fictional name, email and phone for a candidate number (from 1)."""
    if not 1 <= number <= MAX_PROFILES:
        raise ValueError(f"Candidate number must be between 1 and {MAX_PROFILES}.")
    first, middle, last = _NAMES[number - 1]
    return {
        "name": f"{first} {middle}. {last}",
        "email": f"{first}.{middle}.{last}.{number}@example.com".lower(),
        "phone": f"+61 {_AREA_CODES[number % len(_AREA_CODES)]} 5550 {number - 1:04d}",
    }


def add_demo_profiles(records: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Give each record a fictional name, email and phone, keeping any it already has."""
    updated = []
    for position, record in enumerate(records, start=1):
        number = candidate_number(record.get("candidate_id")) or position
        if number > MAX_PROFILES:
            updated.append(dict(record))
            continue
        merged = dict(record)
        for key, value in fictional_profile(number).items():
            if not merged.get(key):
                merged[key] = value
        updated.append(merged)
    return updated


def _items(record: dict[str, Any], key: str) -> list[str]:
    values = record.get(key) or []
    if isinstance(values, str):
        values = [values]
    return list(dict.fromkeys(str(value).strip() for value in values if str(value).strip()))


# Level and job-type tags that the source mixes into skill and experience lists;
# the CV shows them once in its headline instead.
_TAG_WORDS = {
    "beginner", "intermediate", "advanced", "expert", "fluent", "native", "basic", "proficient",
    "intern", "entry", "junior", "mid", "mid-level", "senior", "lead", "full-time", "part-time",
    "internship", "contract", "freelance", "temporary",
}


def _is_sentence(item: str) -> bool:
    return item.endswith(".") or len(item.split()) > 6


def _split(items: list[str]) -> tuple[list[str], list[str]]:
    """Separate full sentences from short tags such as tools, dropping level words."""
    sentences = [item for item in items if _is_sentence(item)]
    tags = [item for item in items if not _is_sentence(item) and item.lower() not in _TAG_WORDS]
    return sentences, tags


def _summary(text: str, sentences: int = 2) -> str:
    """The opening sentences of the resume text, before its keyword list."""
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    return " ".join(parts[:sentences]).strip()


def _md(text: object) -> str:
    """Escape characters that Markdown would treat as formatting."""
    return re.sub(r"([\\`*_{}\[\]<>#|~])", r"\\\1", str(text))


def cv_markdown(record: dict[str, Any], blind: bool = False) -> str:
    """A readable CV built from the record's fields, for the "View CV" dialog.

    With blind screening on, the name and contact details are left out.
    """
    name = "Name hidden (blind screening)" if blind else f"{_md(record.get('name') or record.get('candidate_id'))}\\*"
    lines = [f"### {name}"]
    if not blind and (record.get("email") or record.get("phone")):
        lines.append(f"✉ {_md(record.get('email', ''))}\\* · ☎ {_md(record.get('phone', ''))}\\*")
    headline = " · ".join(
        _md(part)
        for part in (record.get("primary_role"), record.get("career_level"),
                     ", ".join(record.get("employment_types") or []))
        if part and str(part) != "Unknown"
    )
    if headline:
        lines.append(f"**{headline}**")

    summary = _summary(str(record.get("text") or ""))
    if summary:
        lines += ["#### Summary", _md(summary)]

    _, skills = _split(_items(record, "skills"))
    if skills:
        lines += ["#### Skills", ", ".join(_md(skill) for skill in skills)]

    duties, tools = _split(_items(record, "experience"))
    role = record.get("primary_role")
    tools = [tool for tool in tools if tool != role]
    if duties or tools:
        lines.append("#### Experience")
        if role:
            lines.append(f"**{_md(role)}**")
        lines += [f"- {_md(duty)}" for duty in duties]
        if tools:
            lines.append(f"Tools: {', '.join(_md(tool) for tool in tools)}")

    for title, key in (("Projects", "projects"), ("Certifications", "certifications"),
                       ("Internships", "internships"), ("Achievements", "achievements")):
        details, tags = _split(_items(record, key))
        tags = [tag for tag in tags if tag != role]
        name = ""
        if key == "projects" and tags and tags[0].lower().endswith("project"):
            name, tags = tags[0], tags[1:]
        if key != "projects":
            details, tags = details + tags, []
        if details or tags:
            lines.append(f"#### {title}")
            if name:
                lines.append(f"**{_md(name)}**")
            lines += [f"- {_md(detail)}" for detail in details]
            if tags:
                lines.append(f"Tech: {', '.join(_md(tag) for tag in tags)}")
    return "\n\n".join(lines)


def cv_text(record: dict[str, Any], blind: bool = False) -> str:
    """Plain-text version of the CV, for downloading."""
    text = re.sub(r"^#+\s*", "", cv_markdown(record, blind), flags=re.MULTILINE)
    text = re.sub(r"\\([\\`*_{}\[\]<>#|~])", r"\1", text.replace("**", ""))
    return f"{text}\n\n{DEMO_NOTE}\n"


def cv_filename(record: dict[str, Any]) -> str:
    """File name for a downloaded CV, e.g. candidate_0012_cv.txt."""
    base = re.sub(r"[^a-z0-9]+", "_", str(record.get("candidate_id") or "candidate").lower()).strip("_")
    return f"{base}_cv.txt"
