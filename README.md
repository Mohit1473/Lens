# Lens

[![CI](https://github.com/Mohit1473/lens/actions/workflows/ci.yml/badge.svg)](https://github.com/Mohit1473/lens/actions/workflows/ci.yml)

**See who fits — and exactly why.**

Lens ranks a stack of resumes against a job description and traces every score back
to the skills it found, so a recruiter can see the evidence behind each shortlist
and the final call stays with a person.

**Live demo:** [lens-xr1e.vercel.app](https://lens-xr1e.vercel.app) (the web app; runs entirely in your browser)

![Lens in motion: the shortlist comes into focus, then a candidate moves through the pipeline](docs/screenshots/web-motion.gif)

## How it works

1. **Describe the role.** Pick a ready-made role, or choose **Write my own role** and
   just paste your own job description: Lens fills the job title, seniority, minimum
   experience, employment type and location from it. Required
   skills and the minimum years of experience ("3+ years") are detected automatically.
2. **Choose must-haves.** Untick any skill that is only "nice to have".
3. **Add candidates.** Upload resumes, or use the built-in demo set.
4. **Review the shortlist.** Every candidate shows a score ring out of 100, a bar
   showing how many points came from skills, keywords and text similarity, and
   whether all must-haves are met.

   ![Lens web app: ranked shortlist with evidence for each candidate](docs/screenshots/web-shortlist.png)
5. **See what stands out.** Awards, competition results (HackerRank, Kaggle,
   hackathons), certifications and internships are pulled out of each resume and shown
   on the card, so a recruiter can understand the candidate beyond the score.
6. **Check the evidence.** "View evidence" opens the resume with every counted skill
   highlighted, the exact sentence behind each match, and negated mentions such as
   "no Python experience" struck through so you can see what was *not* counted.

![Evidence panel: each required skill with the sentence that proves it](docs/screenshots/web-evidence.png)

Writing your own role? Choose **Write my own role** and paste the job description: Lens
fills the job title, seniority, minimum years, employment type and location for you
(marked **AUTO**), and the shortlist updates as you type.

![Write my own role: the brief filled in automatically from the job description](docs/screenshots/web-own-role.png)

Prefer one click? **Auto-run all steps** fills the form and builds the shortlist for you,
showing each step as it goes.

![Auto-run filling in the brief and ticking must-haves step by step](docs/screenshots/web-auto-run.png)

### Review queue: suggested rejections, confirmed by a person

Set the rules in step 4 (missing a must-have, score below a threshold, clearly short on
experience). Candidates who match appear in the **Review queue** with the reason for
each. Nobody is rejected until you click **Confirm rejection**; **Keep** leaves them in
the running, and both choices are recorded.

![Review queue listing each suggested rejection with its reasons](docs/screenshots/web-review-queue.png)

### Hiring pipeline

Drag candidates from **New** through **Shortlisted**, **Interview**, **Offer** and
**Hired** (or **Rejected**), or use the arrows on each card. Click a name to rate the
candidate, keep interview notes, see the activity history and open an email draft for an
interview invite, an offer or the outcome.

![Pipeline board with candidates in each stage](docs/screenshots/web-pipeline.png)

![Candidate panel with stage, star rating, notes, email drafts and activity](docs/screenshots/web-candidate-panel.png)

### Python dashboard

The Streamlit dashboard runs the same scoring over the 4,700-resume demo dataset, with
charts, filters by role, career level and employment type, and a recommended shortlist.

![Streamlit dashboard: KPIs, score breakdown, distribution and skills matrix](docs/screenshots/streamlit-dashboard.png)

![Streamlit recommended shortlist with fictional names and contact details](docs/screenshots/streamlit-shortlist.png)

## Features

- **Explainable scores**: every candidate shows matched and missing skills and how
  many points each score component added.
- **Must-have checks**: required skills are detected from the job description;
  missing must-haves are flagged for review, never auto-rejected.
- **Suggested rejection, confirmed by a person** (web app): set rules in step 4
  (missing a must-have, score below a threshold, clearly short on experience).
  Matching candidates appear in a **Review queue** with their reasons; nobody is
  rejected until a recruiter clicks **Confirm**, and every decision is logged.
- **Hiring pipeline** (web app): drag candidates through New, Shortlisted,
  Interview, Offer, Hired and Rejected. Each candidate has a star rating, interview
  notes, an activity history and email drafts (interview invite, offer, outcome).
  Saved in the browser only.
- **Candidate names, contacts and CVs**: demo candidates have a name, email and
  phone, and a **View CV** button opens their CV with a download option.
  All of these are fictional\* (emails use `example.com`, phones are Australian `5550` numbers that ACMA reserves for fiction).
- **Blind screening** (off by default, one switch to turn on): names, contact details
  and file names are hidden in results, CVs and exports.
- **Negation-aware skill detection**: "no Python experience" does not count as Python.
- **Dashboard results** (Streamlit): KPI cards, score-breakdown chart, score
  distribution, required-skills matrix, skill gaps and side-by-side comparison.
- **Privacy-sanitised demo dataset** of about 4,700 resumes across 61 tech roles, with role, career level and employment filters.

## Optional structured portfolio dataset

To add the privacy-sanitized structured demo data (skills, projects,
certifications, internships, and achievements), run:

```bat
.venv\Scripts\python scripts\import_structured_resumes.py
```

On macOS or Linux:

```bash
.venv/bin/python scripts/import_structured_resumes.py
```

The source is the `hehhe89/resumes` dataset on Hugging Face (`master_resumes.jsonl`).
Check the dataset card for its licence before redistributing anything derived from it.

The importer removes recognised contact, location, employer, date, and other
personal-data fields before saving local data. It also redacts common emails,
phone numbers, and web links from retained text.
When the app is hosted without this ignored local file, it downloads and
sanitizes the same approved dataset for the active session.

Each candidate also gets a **career level** (Intern to Lead), an **estimated experience
band** and **employment types**, read from the job tags in the source. These describe the
role rather than the person, so they are kept; they are shown for review and can be
filtered in the dashboard, but are never added to the score. Exact duplicates, very short
resumes and resumes with none of the recognised skills are removed.

Already have the file? Upgrade it without downloading again:

```bat
.venv\Scripts\python scripts\import_structured_resumes.py --from-existing
```

The source data is synthetic, so some tag combinations (for example a "senior"
internship) are not realistic. Treat it as demo data for trying the app.

## Run the tests

From the project root:

```bash
python -m unittest -v
```

The tests need no network access. One optional test is skipped when the local
`data/archive/` dataset is not present.

## How scoring works

This app supports human review; it does not make automated hiring decisions.

When the job description contains recognised catalogue skills, every candidate
is scored with the same formula:

- 65% skill coverage — recognised job skills found in candidate text.
- 20% keyword coverage — meaningful job-description words also found in the text.
- 15% TF-IDF text similarity — overall similarity between the resume and job description.

When no catalogue skills are found in the job description, the fallback score is
75% keyword coverage and 25% TF-IDF text similarity. The score breakdown is
shown in the app so reviewers can inspect the inputs rather than treating the
ranking as a decision.

## Known limitations

- Literal keyword coverage and TF-IDF similarity can reward keyword stuffing. In
  one probe, a bare keyword list scored 83.8 while a real analyst profile scored
  72.9. A labelled evaluation set is needed before tuning the weights further.
- Skill recognition is a fixed catalogue of roughly 20 skills, not a complete
  understanding of a resume. Related wording outside its patterns can be missed.
- To avoid wrongly hiding real skills, commas and `and` start a new negation
  clause. For example, “No experience with Python, SQL or Tableau” can still
  credit SQL and Tableau.
- Lowercase `excel` without nearby spreadsheet context can be missed.
- Large numbers such as `1200000` can be conservatively redacted as phone-like
  numbers.
- Structured demo data is privacy-reduced, not anonymous: names or employers
  written inside arbitrary free text cannot be removed reliably.
- Scanned or image-only PDFs need OCR before their text can be analysed.
- Experience estimates (web app) are approximate: unusual date formats are missed,
  and a negation after the phrase ("2 years of experience is not something I have")
  is not detected.
- Blind screening hides candidate and file identifiers in results, but resume
  text can still contain protected attributes or other bias-relevant signals.

\* All names, emails, phone numbers and CVs in the demo data are fictional. No real
personal information is shown.

## Contributing

Suggestions are welcome as issues or pull requests from a fork. Every change must pass the
automated tests and be approved by the maintainer before it is merged. Please report
security issues privately (see [SECURITY.md](SECURITY.md)).
