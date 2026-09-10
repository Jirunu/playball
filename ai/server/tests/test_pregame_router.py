import httpx
import pytest
from fastapi.testclient import TestClient

from kbo_ai_server.main import app
from kbo_ai_server.routers import pregame as pregame_module

client = TestClient(app)


def test_pregame_endpoint_returns_404_for_unknown_team(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        pregame_module, "_fetch_teamrank_data", lambda: {"teams": [], "head_to_head": []}
    )

    response = client.get("/api/pregame", params={"team_a": "존재하지않는가상팀", "team_b": "LG"})

    assert response.status_code == 404


def test_pregame_endpoint_returns_502_when_kbo_scraper_unreachable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fake_get(*_args: object, **_kwargs: object) -> None:
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(pregame_module.httpx, "get", fake_get)

    response = client.get("/api/pregame", params={"team_a": "두산", "team_b": "LG"})

    assert response.status_code == 502


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("두산", "두산"),
        ("두산 베어스", "두산"),
        ("OB", "두산"),
        ("LG", "LG"),
        ("LG 트윈스", "LG"),
        ("존재하지않는가상팀", "존재하지않는가상팀"),
        # S15P21A503-428: BE의 BettingOption.label은 "{팀명} 승" 형태로 저장된다 -
        # 완전일치가 아니라 포함 검사여야 아래 케이스들을 찾아낸다.
        ("두산 베어스 승", "두산"),
        ("LG 트윈스 승", "LG"),
        ("두산 승", "두산"),
        ("OB 승", "두산"),
        ("무승부", "무승부"),
    ],
)
def test_normalize_team_name(raw: str, expected: str) -> None:
    assert pregame_module._normalize_team_name(raw) == expected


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
    fake_teamrank_data = {
        "teams": [
            {"team": "LG", "rank": "2", "w": "10", "l": "5", "d": "0", "wpct": "0.667", "gb": "0.0"},
            {"team": "한화", "rank": "7", "w": "5", "l": "10", "d": "0", "wpct": "0.333", "gb": "5.0"},
        ],
        "head_to_head": [
            {"team": "LG", "vs": {"한화": "8-4-0"}},
            {"team": "한화", "vs": {"LG": "4-8-0"}},
        ],
    }

    monkeypatch.setattr(pregame_module, "_fetch_teamrank_data", lambda: fake_teamrank_data)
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


def test_pregame_endpoint_accepts_full_name_and_kbo_code(monkeypatch: pytest.MonkeyPatch) -> None:
    """BE의 BettingOption.label(정식 전체명)이나 KBO 레거시 코드로 호출해도 축약명과
    동일하게 동작해야 한다 (S15P21A503-422)."""
    fake_teamrank_data = {
        "teams": [
            {"team": "두산", "rank": "3", "w": "8", "l": "7", "d": "0", "wpct": "0.533", "gb": "2.0"},
            {"team": "LG", "rank": "2", "w": "10", "l": "5", "d": "0", "wpct": "0.667", "gb": "0.0"},
        ],
        "head_to_head": [
            {"team": "두산", "vs": {"LG": "5-0-5"}},
            {"team": "LG", "vs": {"두산": "5-0-5"}},
        ],
    }

    monkeypatch.setattr(pregame_module, "_fetch_teamrank_data", lambda: fake_teamrank_data)
    monkeypatch.setattr(pregame_module, "_recent_form", lambda team: f"{team} 최근 폼")
    monkeypatch.setattr(pregame_module, "_team_news", lambda team: [])
    monkeypatch.setattr(
        pregame_module,
        "extract_team_info",
        lambda team_name, recent_form, rank_line, news: (f"{team_name} 요약", None, []),
    )

    response = client.get("/api/pregame", params={"team_a": "두산 베어스", "team_b": "LG"})

    assert response.status_code == 200
    body = response.json()
    assert body["team_a"]["team"] == "두산"
    assert body["team_b"]["team"] == "LG"


def test_pregame_endpoint_accepts_betting_option_label(monkeypatch: pytest.MonkeyPatch) -> None:
    """실제 BE의 BettingOption.label 형태("{팀명} 승")로 호출해도 동작해야 한다
    (S15P21A503-428)."""
    fake_teamrank_data = {
        "teams": [
            {"team": "두산", "rank": "3", "w": "8", "l": "7", "d": "0", "wpct": "0.533", "gb": "2.0"},
            {"team": "LG", "rank": "2", "w": "10", "l": "5", "d": "0", "wpct": "0.667", "gb": "0.0"},
        ],
        "head_to_head": [
            {"team": "두산", "vs": {"LG": "5-0-5"}},
            {"team": "LG", "vs": {"두산": "5-0-5"}},
        ],
    }

    monkeypatch.setattr(pregame_module, "_fetch_teamrank_data", lambda: fake_teamrank_data)
    monkeypatch.setattr(pregame_module, "_recent_form", lambda team: f"{team} 최근 폼")
    monkeypatch.setattr(pregame_module, "_team_news", lambda team: [])
    monkeypatch.setattr(
        pregame_module,
        "extract_team_info",
        lambda team_name, recent_form, rank_line, news: (f"{team_name} 요약", None, []),
    )

    response = client.get(
        "/api/pregame", params={"team_a": "두산 베어스 승", "team_b": "LG 트윈스 승"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["team_a"]["team"] == "두산"
    assert body["team_b"]["team"] == "LG"
