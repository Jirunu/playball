"""Regression checks for CI fixture ownership and cleanup; no AI source edits."""

import importlib.util
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "ai_runner", Path(__file__).with_name("run-ai-tests.py")
)
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class DatasetTests(unittest.TestCase):
    def test_created_dataset_is_removed_on_success(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "ranking.json"
            fixture = Path(__file__).parent / "fixtures/teamrank.json"
            with runner.prepare_dataset(target, fixture):
                self.assertEqual(target.read_bytes(), fixture.read_bytes())
            self.assertFalse(target.exists())

    def test_created_dataset_is_removed_on_failure_and_termination(self):
        for failure in (RuntimeError("test failed"), SystemExit(143)):
            with (
                self.subTest(failure=type(failure).__name__),
                tempfile.TemporaryDirectory() as directory,
            ):
                target = Path(directory) / "ranking.json"
                fixture = Path(__file__).parent / "fixtures/teamrank.json"
                with self.assertRaises(type(failure)), runner.prepare_dataset(target, fixture):
                    raise failure
                self.assertFalse(target.exists())

    def test_existing_dataset_is_preserved_on_success_and_failure(self):
        for fail in (False, True):
            with self.subTest(fail=fail), tempfile.TemporaryDirectory() as directory:
                target = Path(directory) / "ranking.json"
                target.write_bytes(b"existing data")
                fixture = Path(__file__).parent / "fixtures/teamrank.json"
                try:
                    with runner.prepare_dataset(target, fixture):
                        self.assertEqual(target.read_bytes(), b"existing data")
                        if fail:
                            raise RuntimeError("test failed")
                except RuntimeError:
                    pass
                self.assertEqual(target.read_bytes(), b"existing data")


if __name__ == "__main__":
    unittest.main()
