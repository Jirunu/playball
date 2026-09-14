from datetime import datetime

import httpx
import pytest
from fastapi.testclient import TestClient

from kbo_ai_server.main import app
from kbo_ai_server.routers import schedule as schedule_module

client = TestClient(app)


def _fake_scraper_response(games: list[dict]) -> "_FakeResponse":
    return _FakeResponse({"date": "2026-09-11", "count": len(games), "games": games})


class _FakeResponse:
    def __init__(self, data: dict) -> None:
        self._data = data

    def raise_for_status(self) -> None:
        return None

    def json(self) -> dict:
        return self._data


@pytest.mark.parametrize(
    ("ko_status", "en_status"),
    [("예정", "SCHEDULED"), ("완료", "FINISHED"), ("취소", "CANCELLED")],
)
def test_schedule_maps_status_to_english(
    monkeypatch: pytest.MonkeyPatch, ko_status: str, en_status: str
) -> None:
    game = {
        "date": "2026-09-11",
        "time": "18:30",
        "awayTeam": "두산",
        "homeTeam": "키움",
        "awayScore": None,
        "homeScore": None,
        "stadium": "고척",
        "status": ko_status,
        "note": None,
    }
    monkeypatch.setattr(
        schedule_module.httpx, "get", lambda *_a, **_k: _fake_scraper_response([game])
    )

    response = client.get("/api/schedule", params={"date": "2026-09-11"})

    assert response.status_code == 200
    body = response.json()
    assert body["games"][0]["status"] == en_status


def test_schedule_converts_stadium_abbreviation_to_full_name(monkeypatch: pytest.MonkeyPatch) -> None:
    game = {
        "date": "2026-09-11",
        "time": "18:30",
        "awayTeam": "두산",
        "homeTeam": "키움",
        "awayScore": None,
        "homeScore": None,
        "stadium": "고척",
        "status": "예정",
        "note": None,
    }
    monkeypatch.setattr(
        schedule_module.httpx, "get", lambda *_a, **_k: _fake_scraper_response([game])
    )

    response = client.get("/api/schedule", params={"date": "2026-09-11"})

    assert response.json()["games"][0]["stadium"] == "고척스카이돔"


def test_schedule_passes_through_unknown_stadium_abbreviation(monkeypatch: pytest.MonkeyPatch) -> None:
    """S15P21A503-550: 변환표에 없는 구장명(개명·신설 등)은 null이 아니라 축약명을
    그대로 내보내야 한다 - 화면이 조용히 비거나 에러 나면 안 됨."""
    game = {
        "date": "2026-09-11",
        "time": "18:30",
        "awayTeam": "두산",
        "homeTeam": "키움",
        "awayScore": None,
        "homeScore": None,
        "stadium": "어딘가새로생긴구장",
        "status": "예정",
        "note": None,
    }
    monkeypatch.setattr(
        schedule_module.httpx, "get", lambda *_a, **_k: _fake_scraper_response([game])
    )

    response = client.get("/api/schedule", params={"date": "2026-09-11"})

    assert response.json()["games"][0]["stadium"] == "어딘가새로생긴구장"


def test_schedule_combines_date_and_time_into_kst_timestamp(monkeypatch: pytest.MonkeyPatch) -> None:
    game = {
        "date": "2026-09-11",
        "time": "18:30",
        "awayTeam": "두산",
        "homeTeam": "키움",
        "awayScore": None,
        "homeScore": None,
        "stadium": "고척",
        "status": "예정",
        "note": None,
    }
    monkeypatch.setattr(
        schedule_module.httpx, "get", lambda *_a, **_k: _fake_scraper_response([game])
    )

    response = client.get("/api/schedule", params={"date": "2026-09-11"})

    assert response.json()["games"][0]["starts_at"] == "2026-09-11T18:30:00+09:00"


def test_schedule_starts_at_null_when_time_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    game = {
        "date": "2026-09-11",
        "time": None,
        "awayTeam": "두산",
        "homeTeam": "키움",
        "awayScore": None,
        "homeScore": None,
        "stadium": "고척",
        "status": "취소",
        "note": "우천취소",
    }
    monkeypatch.setattr(
        schedule_module.httpx, "get", lambda *_a, **_k: _fake_scraper_response([game])
    )

    response = client.get("/api/schedule", params={"date": "2026-09-11"})

    assert response.json()["games"][0]["starts_at"] is None


def test_schedule_returns_empty_games_on_rest_day(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        schedule_module.httpx, "get", lambda *_a, **_k: _fake_scraper_response([])
    )

    response = client.get("/api/schedule", params={"date": "2026-09-14"})

    assert response.status_code == 200
    assert response.json()["games"] == []


def test_schedule_defaults_to_today_when_date_omitted(monkeypatch: pytest.MonkeyPatch) -> None:
    captured_url = {}

    def fake_get(url: str, **_kwargs: object) -> "_FakeResponse":
        captured_url["url"] = url
        return _fake_scraper_response([])

    monkeypatch.setattr(schedule_module.httpx, "get", fake_get)

    response = client.get("/api/schedule")

    # 앱과 같은 기준(KST 명시)으로 기대값을 구한다 - 시스템 타임존에 기대는
    # date_cls.today()로 비교하면 이 테스트 자체가 자정 근처에 흔들릴 수 있다
    # (S15P21A503-560과 같은 종류의 문제).
    today_kst = datetime.now(schedule_module._KST).date().isoformat()
    assert response.status_code == 200
    assert response.json()["date"] == today_kst
    assert today_kst in captured_url["url"]


def test_schedule_rejects_invalid_date_format() -> None:
    response = client.get("/api/schedule", params={"date": "2026/09/11"})

    assert response.status_code == 400


def test_schedule_returns_502_when_kbo_scraper_unreachable(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_get(*_args: object, **_kwargs: object) -> None:
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(schedule_module.httpx, "get", fake_get)

    response = client.get("/api/schedule", params={"date": "2026-09-11"})

    assert response.status_code == 502
