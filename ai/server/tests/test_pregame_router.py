import httpx
import pytest
from fastapi.testclient import TestClient

from kbo_ai_server.main import app
from kbo_ai_server.routers import pregame as pregame_module

client = TestClient(app)


def test_pregame_endpoint_returns_404_for_unknown_team() -> None:
    response = client.get("/api/pregame", params={"team_a": "존재하지않는가상팀", "team_b": "LG"})

    assert response.status_code == 404


def test_head_to_head_line_formats_win_draw_loss_in_order() -> None:
    h2h = {"LG": {"team": "LG", "vs": {"한화": "9-3-1"}}}

    line = pregame_module._head_to_head_line(h2h, "LG", "한화")

    assert line == "9승 1무 3패"


def test_head_to_head_line_falls_back_when_missing() -> None:
    line = pregame_module._head_to_head_line({}, "LG", "한화")

    assert line == "정보 없음"


def test_rank_line_formats_expected_fields() -> None:
    team = pregame_module.TeamRankInfo(team="LG", rank="2", w="10", l="5", d="1", wpct="0.667", gb="0.0")

    line = pregame_module._rank_line(team)

    assert line == "2위 · 10승 5패 1무 · 승률 0.667 · 게임차 0.0"


def test_rank_line_falls_back_when_rank_missing() -> None:
    team = pregame_module.TeamRankInfo(team="LG")

    line = pregame_module._rank_line(team)

    assert line == "순위 정보 없음"


def test_recent_form_falls_back_when_kbo_scraper_unreachable(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_get(*_args: object, **_kwargs: object) -> None:
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(pregame_module.httpx, "get", fake_get)

    assert pregame_module._recent_form("LG") == "정보 없음"


def test_recent_form_counts_wins_losses_draws(monkeypatch: pytest.MonkeyPatch) -> None:
    games = [
        {"awayTeam": "LG", "homeTeam": "한화", "awayScore": 5, "homeScore": 2},
        {"awayTeam": "한화", "homeTeam": "LG", "awayScore": 3, "homeScore": 1},
        {"awayTeam": "LG", "homeTeam": "KIA", "awayScore": 4, "homeScore": 4},
    ]

    class _FakeResponse:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"games": games}

    monkeypatch.setattr(pregame_module.httpx, "get", lambda *_a, **_k: _FakeResponse())

    assert pregame_module._recent_form("LG") == "최근 3경기 1승 1패 1무"


def test_pregame_endpoint_assembles_response_from_dependencies(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_teams = {
        "LG": {"team": "LG", "rank": "2", "w": "10", "l": "5", "d": "0", "wpct": "0.667", "gb": "0.0"},
        "한화": {"team": "한화", "rank": "7", "w": "5", "l": "10", "d": "0", "wpct": "0.333", "gb": "5.0"},
    }
    fake_h2h = {
        "LG": {"team": "LG", "vs": {"한화": "8-4-0"}},
        "한화": {"team": "한화", "vs": {"LG": "4-8-0"}},
    }

    monkeypatch.setattr(pregame_module, "_load_teamrank", lambda: fake_teams)
    monkeypatch.setattr(pregame_module, "_load_head_to_head", lambda: fake_h2h)
    monkeypatch.setattr(pregame_module, "_recent_form", lambda team: f"{team} 최근 폼")
    monkeypatch.setattr(pregame_module, "_team_news", lambda team: [])
    monkeypatch.setattr(
        pregame_module,
        "extract_team_info",
        lambda team_name, recent_form, rank_line, news: (f"{team_name} 요약", None, []),
    )

    response = client.get("/api/pregame", params={"team_a": "LG", "team_b": "한화"})

    assert response.status_code == 200
    body = response.json()
    assert body["team_a"]["team"] == "LG"
    assert body["team_b"]["team"] == "한화"
    assert body["recent_form_a"] == "LG 최근 폼"
    assert body["recent_form_b"] == "한화 최근 폼"
    assert body["head_to_head_a"] == "8승 0무 4패"
    assert body["head_to_head_b"] == "4승 0무 8패"
    assert body["news_summary_a"] == "LG 요약"
    assert body["news_summary_b"] == "한화 요약"
    assert body["key_absence_a"] is None
    assert body["notable_facts_a"] == []
