"""Offline static evidence checks; no network, live DB or private data."""
import unittest

from basins.coverage_review import (
    DATE, GAUGES, PATH, REPORT, ROOT, SEED, UNRESOLVED, load, path_codes,
    read, render, zone_codes,
)


class CoverageReview(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.reviews = load()

    def test_every_baseline_retained(self):
        for gauge, rows in self.reviews.items():
            _, filename, zone_id, baseline, path_count = GAUGES[gauge]
            self.assertEqual({r.code for r in rows},
                             zone_codes(read(ROOT, SEED + filename), zone_id, baseline))
            self.assertEqual(len(rows), baseline)
            self.assertEqual(sum(r.status == PATH for r in rows), path_count)
            self.assertEqual(sum(r.status == UNRESOLVED for r in rows), baseline - path_count)
            self.assertTrue(all(r.first_path_km is None for r in rows if r.status == UNRESOLVED))
            self.assertTrue(all(r.whole_tambon_hazard_km2 is not None for r in rows))
            self.assertTrue(all(r.rings and r.name_th and r.name_en for r in rows))

    def test_no_reduction_or_external_dependencies(self):
        report = render(self.reviews)
        self.assertIn("All baseline tambons retained", report)
        self.assertIn("86", str(sum(map(len, self.reviews.values()))))
        self.assertIn("60 retained", report)
        self.assertIn("26 retained", report)
        self.assertIn("31 unresolved", report)
        self.assertIn("17 unresolved", report)
        self.assertEqual(report.count("<path d=\"M "), 86)
        self.assertNotIn("<script", report)
        self.assertNotIn("https://", report)
        self.assertIn("not a narrowed warning-area proposal", report)

    def test_changed_source_counts_and_date_fail_closed(self):
        source = read(ROOT, REPORT)
        with self.assertRaises(ValueError):
            path_codes(source.replace(DATE, "2028-01-01"), "SKN003", 29)
        with self.assertRaises(ValueError):
            path_codes(source, "SKN003", 28)
        _, filename, zone, _, _ = GAUGES["X.274"]
        with self.assertRaises(ValueError):
            zone_codes(read(ROOT, SEED + filename), zone, 25)


if __name__ == "__main__":
    unittest.main()
