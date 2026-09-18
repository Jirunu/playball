from types import SimpleNamespace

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

    assert line is None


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

    assert pregame_module._recent_form("LG") is None


def test_recent_form_returns_none_when_no_games(monkeypatch: pytest.MonkeyPatch) -> None:
    class _FakeResponse:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"games": []}

    monkeypatch.setattr(pregame_module.httpx, "get", lambda *_a, **_k: _FakeResponse())

    assert pregame_module._recent_form("LG") is None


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
    monkeypatch.setattr(pregame_module, "_find_todays_game", lambda team_a, team_b: None)
    monkeypatch.setattr(pregame_module, "_fetch_starters", lambda team_a, team_b, game: (None, None))
    monkeypatch.setattr(
        pregame_module,
        "_fetch_pregame_preview",
        lambda team_a, team_b: pregame_module._EMPTY_PREGAME_PREVIEW,
    )
    monkeypatch.setattr(
        pregame_module,
        "extract_team_info",
        lambda team_name, recent_form, rank_line, news, starter=None: f"{team_name} 요약",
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
    assert "key_absence_a" not in body
    assert "notable_facts_a" not in body


def test_pregame_endpoint_returns_null_for_missing_recent_form_and_head_to_head(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """S15P21A503-518: 값이 없으면 문자열("정보 없음")이 아니라 null로 응답해야
    BE가 재시도 여부를 null 체크로 판단할 수 있다. 단 news_summary 생성 LLM
    프롬프트에는 기존과 동일하게 "정보 없음" 폴백이 그대로 들어가야 한다(-474
    회귀 방지)."""
    fake_teamrank_data = {
        "teams": [
            {"team": "LG", "rank": "2", "w": "10", "l": "5", "d": "0", "wpct": "0.667", "gb": "0.0"},
            {"team": "한화", "rank": "7", "w": "5", "l": "10", "d": "0", "wpct": "0.333", "gb": "5.0"},
        ],
        "head_to_head": [],
    }
    captured_recent_form: list[str] = []

    monkeypatch.setattr(pregame_module, "_fetch_teamrank_data", lambda: fake_teamrank_data)
    monkeypatch.setattr(pregame_module, "_recent_form", lambda team: None)
    monkeypatch.setattr(pregame_module, "_team_news", lambda team: [])
    monkeypatch.setattr(pregame_module, "_find_todays_game", lambda team_a, team_b: None)
    monkeypatch.setattr(pregame_module, "_fetch_starters", lambda team_a, team_b, game: (None, None))
    monkeypatch.setattr(
        pregame_module,
        "_fetch_pregame_preview",
        lambda team_a, team_b: pregame_module._EMPTY_PREGAME_PREVIEW,
    )

    def fake_extract_team_info(
        team_name: str, recent_form: str, rank_line: str, news: list, starter: str | None = None
    ) -> str:
        captured_recent_form.append(recent_form)
        return f"{team_name} 요약"

    monkeypatch.setattr(pregame_module, "extract_team_info", fake_extract_team_info)

    response = client.get("/api/pregame", params={"team_a": "LG", "team_b": "한화"})

    assert response.status_code == 200
    body = response.json()
    assert body["recent_form_a"] is None
    assert body["recent_form_b"] is None
    assert body["head_to_head_a"] is None
    assert body["head_to_head_b"] is None
    assert captured_recent_form == ["정보 없음", "정보 없음"]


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
    monkeypatch.setattr(pregame_module, "_find_todays_game", lambda team_a, team_b: None)
    monkeypatch.setattr(pregame_module, "_fetch_starters", lambda team_a, team_b, game: (None, None))
    monkeypatch.setattr(
        pregame_module,
        "_fetch_pregame_preview",
        lambda team_a, team_b: pregame_module._EMPTY_PREGAME_PREVIEW,
    )
    monkeypatch.setattr(
        pregame_module,
        "extract_team_info",
        lambda team_name, recent_form, rank_line, news, starter=None: f"{team_name} 요약",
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
    monkeypatch.setattr(pregame_module, "_find_todays_game", lambda team_a, team_b: None)
    monkeypatch.setattr(pregame_module, "_fetch_starters", lambda team_a, team_b, game: (None, None))
    monkeypatch.setattr(
        pregame_module,
        "_fetch_pregame_preview",
        lambda team_a, team_b: pregame_module._EMPTY_PREGAME_PREVIEW,
    )
    monkeypatch.setattr(
        pregame_module,
        "extract_team_info",
        lambda team_name, recent_form, rank_line, news, starter=None: f"{team_name} 요약",
    )

    response = client.get(
        "/api/pregame", params={"team_a": "두산 베어스 승", "team_b": "LG 트윈스 승"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["team_a"]["team"] == "두산"
    assert body["team_b"]["team"] == "LG"


def test_find_todays_game_returns_game_when_found(monkeypatch: pytest.MonkeyPatch) -> None:
    class _FakeResponse:
        def __init__(self, data: dict) -> None:
            self._data = data

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return self._data

    def fake_get(url: str, **_kwargs: object) -> "_FakeResponse":
        if url.endswith("/schedule/games"):
            return _FakeResponse(
                {
                    "result": {
                        "games": [
                            {
                                "gameId": "G1",
                                "categoryId": "kbo",
                                "homeTeamName": "두산",
                                "awayTeamName": "키움",
                            }
                        ]
                    }
                }
            )
        return _FakeResponse(
            {
                "result": {
                    "game": {
                        "homeTeamName": "두산",
                        "homeStarterName": "벤자민",
                        "awayStarterName": "박준현",
                    }
                }
            }
        )

    monkeypatch.setattr(pregame_module.httpx, "get", fake_get)

    game = pregame_module._find_todays_game("두산", "키움")

    assert game is not None
    assert game["homeStarterName"] == "벤자민"


def test_find_todays_game_returns_none_when_no_game_today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        pregame_module.httpx,
        "get",
        lambda *_a, **_k: SimpleNamespace(
            raise_for_status=lambda: None, json=lambda: {"result": {"games": []}}
        ),
    )

    assert pregame_module._find_todays_game("두산", "키움") is None


def test_find_todays_game_returns_none_on_http_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_get(*_args: object, **_kwargs: object) -> None:
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(pregame_module.httpx, "get", fake_get)

    assert pregame_module._find_todays_game("두산", "키움") is None


def test_fetch_starters_maps_home_and_away_correctly() -> None:
    """실제 경기(두산=홈=벤자민, 키움=원정=박준현)를 재현 - team_a/team_b 순서와
    무관하게 각 팀이 자기 자신의 선발투수를 받아야 한다(홈/원정 뒤바뀜 방지).
    `game`은 호출부(`get_pregame_brief`)가 `_find_todays_game()`으로 미리 찾아
    넘긴다는 전제라 여기서는 httpx를 mock할 필요가 없다(S15P21A503-607)."""
    game = {
        "homeTeamName": "두산",
        "homeStarterName": "벤자민",
        "awayStarterName": "박준현",
    }

    assert pregame_module._fetch_starters("두산", "키움", game) == ("벤자민", "박준현")
    # team_a/team_b 순서를 뒤집어도 각자 자기 선발투수를 받아야 한다.
    assert pregame_module._fetch_starters("키움", "두산", game) == ("박준현", "벤자민")


def test_fetch_starters_returns_none_when_game_is_none() -> None:
    assert pregame_module._fetch_starters("두산", "키움", None) == (None, None)


def test_fetch_pregame_preview_maps_home_and_away_correctly(monkeypatch: pytest.MonkeyPatch) -> None:
    """team_a/team_b 순서와 무관하게 각 팀이 자기 자신의 라인업·키플레이어를
    받아야 한다(_fetch_starters의 홈/원정 뒤바뀜 방지 테스트와 같은 취지).
    홈/원정 판단을 kbo-scraper 자체 스케줄로 하도록 바뀌어서(S15P21A503-790)
    `/schedule-today`와 `/pregame-preview` 둘 다 mock한다."""

    class _FakeResponse:
        def __init__(self, data: dict) -> None:
            self._data = data

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return self._data

    def fake_get(url: str, **_kwargs: object) -> "_FakeResponse":
        if url.endswith("/schedule-today"):
            return _FakeResponse({"games": [{"awayTeam": "키움", "homeTeam": "두산"}]})
        return _FakeResponse(
            {
                "recentLineupAway": [{"order": 1, "position": "중견수", "player": "키움선수", "war": 1.0}],
                "recentLineupHome": [{"order": 1, "position": "포수", "player": "두산선수", "war": 2.0}],
                "keyPlayersAway": [
                    {"category": "avg", "rank": "1위", "player": "키움선수", "value": "0.300", "detail": None}
                ],
                "keyPlayersHome": [
                    {"category": "avg", "rank": "1위", "player": "두산선수", "value": "0.320", "detail": None}
                ],
                "teamRecordAway": {
                    "team": "키움", "seasonRecord": "4승 11패", "recentForm": "패패패패승",
                    "era": 5.0, "avg": 0.250, "avgRunsScored": 3.0, "avgRunsAllowed": 6.0,
                },
                "teamRecordHome": {
                    "team": "두산", "seasonRecord": "8승 7패", "recentForm": "승승패승패",
                    "era": 3.5, "avg": 0.280, "avgRunsScored": 5.0, "avgRunsAllowed": 4.0,
                },
                "starterAway": {
                    "pitcher": {
                        "player": "키움선발", "style": "우투우타", "record": "시즌 1승 3패",
                        "era": 4.5, "war": 0.5, "games": 10, "avgInnings": 4.5, "qs": 2, "whip": 1.4,
                    },
                    "pitches": [{"type": "직구", "usageRate": "40.0%", "avgSpeed": "140km/h"}],
                },
                "starterHome": {
                    "pitcher": {
                        "player": "두산선발", "style": "좌투좌타", "record": "시즌 5승 2패",
                        "era": 3.0, "war": 2.0, "games": 15, "avgInnings": 6.0, "qs": 8, "whip": 1.1,
                    },
                    "pitches": [{"type": "슬라이더", "usageRate": "30.0%", "avgSpeed": "130km/h"}],
                },
            }
        )

    monkeypatch.setattr(pregame_module.httpx, "get", fake_get)

    preview = pregame_module._fetch_pregame_preview("두산", "키움")
    assert preview.lineup_a[0].player == "두산선수"
    assert preview.lineup_b[0].player == "키움선수"
    assert preview.key_players_a[0].player == "두산선수"
    assert preview.key_players_b[0].player == "키움선수"
    assert preview.team_record_a.team == "두산"
    assert preview.team_record_b.team == "키움"
    assert preview.starter_analysis_a.pitcher.player == "두산선발"
    assert preview.starter_analysis_b.pitcher.player == "키움선발"

    # team_a/team_b 순서를 뒤집어도 각자 자기 데이터를 받아야 한다.
    preview2 = pregame_module._fetch_pregame_preview("키움", "두산")
    assert preview2.lineup_a[0].player == "키움선수"
    assert preview2.lineup_b[0].player == "두산선수"
    assert preview2.key_players_a[0].player == "키움선수"
    assert preview2.key_players_b[0].player == "두산선수"
    assert preview2.team_record_a.team == "키움"
    assert preview2.team_record_b.team == "두산"
    assert preview2.starter_analysis_a.pitcher.player == "키움선발"
    assert preview2.starter_analysis_b.pitcher.player == "두산선발"


def test_fetch_pregame_preview_returns_none_when_no_game_today(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        pregame_module, "_find_todays_game_via_scraper", lambda team_a, team_b: None
    )
    assert (
        pregame_module._fetch_pregame_preview("두산", "키움")
        == pregame_module._EMPTY_PREGAME_PREVIEW
    )


def test_fetch_pregame_preview_returns_none_when_kbo_scraper_unreachable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """오늘 경기 조회(/schedule-today)는 성공하지만 /pregame-preview 자체가
    실패하는 경우 - S15P21A503-790 이전엔 Naver 실패만 테스트했는데, 이제
    kbo-scraper 프리뷰 호출 실패도 별도로 테스트해야 한다."""
    monkeypatch.setattr(
        pregame_module,
        "_find_todays_game_via_scraper",
        lambda team_a, team_b: {"awayTeam": "키움", "homeTeam": "두산"},
    )

    def fake_get(*_args: object, **_kwargs: object) -> None:
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(pregame_module.httpx, "get", fake_get)

    assert (
        pregame_module._fetch_pregame_preview("두산", "키움")
        == pregame_module._EMPTY_PREGAME_PREVIEW
    )


def test_find_todays_game_via_scraper_returns_game_when_found(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        pregame_module.httpx,
        "get",
        lambda *_a, **_k: SimpleNamespace(
            raise_for_status=lambda: None,
            json=lambda: {"games": [{"awayTeam": "키움", "homeTeam": "두산"}]},
        ),
    )
    game = pregame_module._find_todays_game_via_scraper("두산", "키움")
    assert game == {"awayTeam": "키움", "homeTeam": "두산"}


def test_find_todays_game_via_scraper_returns_none_when_no_game_today(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        pregame_module.httpx,
        "get",
        lambda *_a, **_k: SimpleNamespace(raise_for_status=lambda: None, json=lambda: {"games": []}),
    )
    assert pregame_module._find_todays_game_via_scraper("두산", "키움") is None


def test_find_todays_game_via_scraper_returns_none_on_http_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fake_get(*_args: object, **_kwargs: object) -> None:
        raise httpx.ConnectError("boom")

    monkeypatch.setattr(pregame_module.httpx, "get", fake_get)
    assert pregame_module._find_todays_game_via_scraper("두산", "키움") is None


def test_team_news_filters_out_snippets_without_team_name_in_title(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """S15P21A503-474: 국가대표 발표처럼 여러 팀 선수가 나열되는 기사가 검색에
    섞여 들어와도, 제목에 팀 이름이 없으면 LLM에 넘기지 않아야 한다(실측 재현된
    오탐 - "두산" 이름이 본문 끝에만 걸린 기사가 두산의 부상자 정보로 잘못 추출됨)."""
    fake_items = [
        SimpleNamespace(
            title="[AI프리뷰] 10일 잠실 두산-키움전",
            description="두산 베어스 vs 키움 히어로즈...",
            link="http://example.com/1",
            pub_date="2026-09-10",
        ),
        SimpleNamespace(
            title="류지현호 비상, 김도영 코뼈 수술-문보경 허리 통증",
            description="...나머지 엔트리 가운데 김주원(NC 다이노스)과 이재현(삼성 라이온즈) 박준순(두산",
            link="http://example.com/2",
            pub_date="2026-09-10",
        ),
    ]
    monkeypatch.setattr(pregame_module, "search_news", lambda query, display: fake_items)

    news = pregame_module._team_news("두산")

    assert len(news) == 1
    assert news[0].title == "[AI프리뷰] 10일 잠실 두산-키움전"
