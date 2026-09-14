"""Run the unchanged AI tests with a temporary, synthetic ranking dataset."""

import signal
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def prepare_dataset(target: Path, fixture: Path):
    payload = fixture.read_bytes()
    try:
        dataset = target.open("xb")
    except FileExistsError:
        print("AI CI: using existing ranking dataset (left untouched)", flush=True)
        yield
        return

    try:
        with dataset:
            dataset.write(payload)
        print("AI CI: using synthetic test-only ranking dataset", flush=True)
        yield
    finally:
        target.unlink(missing_ok=True)


def main():
    import pytest

    def terminate(signum, _frame):
        raise SystemExit(128 + signum)

    signal.signal(signal.SIGTERM, terminate)
    repo = Path(__file__).resolve().parents[2]
    target = repo / "ai/dataset/kbo_2026_teamrank.json"
    fixture = Path(__file__).resolve().parent / "fixtures/teamrank.json"
    with prepare_dataset(target, fixture):
        return pytest.main([str(repo / "ai/server/tests")])


if __name__ == "__main__":
    raise SystemExit(main())
