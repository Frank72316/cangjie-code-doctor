"""Checks for the offline questionnaire summary, using aggregate data only."""
import json
from pathlib import Path
import runpy
import subprocess
import sys
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/check-practice-survey.py"
SURVEY = runpy.run_path(str(SCRIPT))


def cli(*args):
    return json.loads(subprocess.check_output(
        [sys.executable, "-I", "-S", str(SCRIPT), *args], cwd=SCRIPT.parent))


class SurveyTest(unittest.TestCase):
    def setUp(self):
        self.first = json.loads(SURVEY["SUMMARY"].read_text(encoding="utf8"))
        self.second = json.loads(SURVEY["FOLLOWUP"].read_text(encoding="utf8"))

    def test_default_cli_still_returns_first_round(self):
        self.assertEqual(cli(), {
            "navigation": dict(valid=8, notExperienced=0, rated4or5=6, median=4, scoreSum=32),
            "documentation": dict(valid=8, notExperienced=0, rated4or5=6, median=4, scoreSum=31),
            "output": dict(valid=7, notExperienced=1, rated4or5=5, median=5, scoreSum=30),
        })

    def test_compare_cli_uses_item_denominators(self):
        report = cli("--compare")
        self.assertEqual(set(report), {"round1", "round2"})
        self.assertEqual(report["round1"]["items"]["output"]["rated4or5Percent"], 71.43)
        second = report["round2"]
        self.assertEqual(second["items"], {
            "navigation": dict(valid=8, notExperienced=0, rated4or5=6, median=4,
                               scoreSum=32, rated4or5Percent=75),
            "documentation": dict(valid=6, notExperienced=2, rated4or5=3, median=3.5,
                                  scoreSum=21, rated4or5Percent=50),
            "output": dict(valid=7, notExperienced=1, rated4or5=6, median=5,
                           scoreSum=31, rated4or5Percent=85.71),
        })
        for key in ("experienceChange", "selfReportedRun"):
            self.assertEqual(second[key]["denominator"], 8)
            self.assertEqual(second[key]["counts"], self.second[key])
        self.assertEqual(second["experienceChange"]["percent"]["记不清"], 12.5)
        self.assertEqual(second["selfReportedRun"]["percent"]["运行成功"], 87.5)

    def test_invalid_scores_and_missing_counts(self):
        for scores, missing in [([0, 1, 2, 2, 1], 0), ([0, 0, 0, 0, 0], 8),
                                ([0, -1, 4, 2, 1], 2), ([0, True, 2, 2, 1], 2),
                                ([0, 1, 2, 2, 1], 2.0), ([0, 1, 2, 3], 2)]:
            self.second["items"]["documentation"] = dict(
                scores1To5=scores, notExperienced=missing)
            with self.subTest(scores=scores, missing=missing), self.assertRaises(ValueError):
                SURVEY["compare"](self.first, self.second)

    def test_invalid_categories(self):
        for key, label, value in [("experienceChange", "记不清", 0),
                                  ("experienceChange", "略有改善", 3.0),
                                  ("selfReportedRun", "运行失败", True),
                                  ("selfReportedRun", "未知选项", 0)]:
            bad = {**self.second, key: {**self.second[key], label: value}}
            with self.subTest(key=key, label=label), self.assertRaises(ValueError):
                SURVEY["compare"](self.first, bad)


if __name__ == "__main__":
    unittest.main()
