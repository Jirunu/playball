import httpx
import pytest
from fastapi.testclient import TestClient

from kbo_ai_server.main import app
from kbo_ai_server.routers import recap as recap_module

client = TestClient(app)

_REQUEST_BODY = {
    "game_date": "2026-09-10",
    "away_team": "SSG",
    "home_team": "두산",
    "away_score": 1,
    "home_score": 0,
}


class _FakeResponse:
    def __init__(self, data: dict) -> None:
        self._data = data

    def raise_for_status(self) -> None:
        return None

    def json(self) -> dict:
        return self._data


def _mock_scraper(monkeypatch: pytest.MonkeyPatch, summary: str) -> None:
    box_score = {"awayTeam": "SSG", "homeTeam": "두산", "awayScore": 1, "homeScore": 0}

    def fake_get(*_args: object, **_kwargs: object) -> _FakeResponse:
        return _FakeResponse(box_score)

    def fake_post(*_args: object, **_kwargs: object) -> _FakeResponse:
        return _FakeResponse({"summary": summary})

    monkeypatch.setattr(recap_module.httpx, "get", fake_get)
    monkeypatch.setattr(recap_module.httpx, "post", fake_post)


def test_recap_returns_summary_on_success(monkeypatch: pytest.MonkeyPatch) -> None:
    _mock_scraper(monkeypatch, "SSG가 두산 원정에서 1-0으로 승리했다.")

    response = client.post("/api/recap", json=_REQUEST_BODY)

    assert response.status_code == 200
    assert response.json()["summary"] == "SSG가 두산 원정에서 1-0으로 승리했다."


@pytest.mark.parametrize(
    "failure_summary",
    [
        "GMS_API_KEY가 설정되지 않아 요약을 생성할 수 없습니다.",
        "요약 생성에 실패했습니다 (빈 응답).",
        "요약 생성 실패: Connection timeout",
    ],
)
def test_recap_converts_known_failure_placeholders_to_502(
    monkeypatch: pytest.MonkeyPatch, failure_summary: str
) -> None:
    _mock_scraper(monkeypatch, failure_summary)

    response = client.post("/api/recap", json=_REQUEST_BODY)

    assert response.status_code == 502


def test_recap_returns_502_when_boxscore_fetch_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_get(*_args: object, **_kwargs: object) -> None:
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(recap_module.httpx, "get", fake_get)

    response = client.post("/api/recap", json=_REQUEST_BODY)

    assert response.status_code == 502


def test_recap_returns_502_when_recap_generation_call_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    box_score = {"awayTeam": "SSG", "homeTeam": "두산", "awayScore": 1, "homeScore": 0}
    monkeypatch.setattr(recap_module.httpx, "get", lambda *_a, **_k: _FakeResponse(box_score))

    def fake_post(*_args: object, **_kwargs: object) -> None:
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(recap_module.httpx, "post", fake_post)

    response = client.post("/api/recap", json=_REQUEST_BODY)

    assert response.status_code == 502
