import unittest

from src.demo_profiles import (
    DEMO_NOTE,
    MAX_PROFILES,
    add_demo_profiles,
    cv_filename,
    cv_markdown,
    cv_text,
    fictional_profile,
)
from src.resume_matcher import blind_screen_results, rank_structured_resumes


def record(number: int, text: str = "Python developer with SQL and machine learning experience.") -> dict:
    return {
        "candidate_id": f"Candidate {number:04d}",
        "primary_role": "Python Developer",
        "skills": ["Python", "SQL"],
        "experience": ["Python Developer"],
        "certifications": ["AWS Cloud Practitioner"],
        "text": text,
    }


class DemoProfileTests(unittest.TestCase):
    def test_every_candidate_gets_a_different_name_email_and_phone(self):
        profiles = [fictional_profile(number) for number in range(1, MAX_PROFILES + 1)]
        for field in ("name", "email", "phone"):
            values = [profile[field] for profile in profiles]
            self.assertEqual(len(values), len(set(values)), f"{field} repeats")

    def test_contacts_cannot_reach_a_real_person(self):
        for number in (1, 212, 1500, MAX_PROFILES):
            profile = fictional_profile(number)
            self.assertTrue(profile["email"].endswith("@example.com"))
            self.assertTrue(profile["phone"].startswith("+1 555-"))
            self.assertNotIn(profile["phone"], {"+1 555-1212"})
            self.assertFalse(profile["phone"].startswith("+1 555-01"))

    def test_profile_is_stable_for_the_same_candidate(self):
        first = add_demo_profiles([record(12)])[0]
        again = add_demo_profiles([record(1), record(12)])[1]
        self.assertEqual(first["name"], again["name"])
        self.assertEqual(first["name"], fictional_profile(12)["name"])

    def test_existing_name_is_kept(self):
        named = {**record(3), "name": "Given Name"}
        self.assertEqual(add_demo_profiles([named])[0]["name"], "Given Name")

    def test_ranking_shows_name_and_contacts_but_blind_screening_hides_them(self):
        candidates = add_demo_profiles([record(1), record(2, "Java developer with Spring.")])
        results = rank_structured_resumes(candidates, "Python developer with SQL.")
        top = results[0]
        self.assertEqual(top["Candidate"], candidates[0]["name"])
        self.assertTrue(top["Email"].endswith("@example.com"))
        blind = blind_screen_results(results)[0]
        self.assertEqual(blind["Candidate"], "Candidate 0001")
        for hidden in ("Email", "Phone", "Candidate ID"):
            self.assertNotIn(hidden, blind)

    def test_contacts_do_not_change_the_score(self):
        plain = rank_structured_resumes([record(1)], "Python developer with SQL.")[0]
        named = rank_structured_resumes(add_demo_profiles([record(1)]), "Python developer with SQL.")[0]
        self.assertEqual(plain["Match score"], named["Match score"])

    def test_cv_shows_details_and_hides_them_in_blind_mode(self):
        candidate = add_demo_profiles([record(7)])[0]
        shown = cv_markdown(candidate)
        self.assertIn(candidate["name"], shown)
        self.assertIn(candidate["email"], shown)
        self.assertIn("AWS Cloud Practitioner", shown)
        hidden = cv_markdown(candidate, blind=True)
        self.assertNotIn(candidate["name"], hidden)
        self.assertNotIn(candidate["email"], hidden)
        self.assertIn(DEMO_NOTE, cv_text(candidate))
        self.assertEqual(cv_filename(candidate), "candidate_0007_cv.txt")


if __name__ == "__main__":
    unittest.main()
