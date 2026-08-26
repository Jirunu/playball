from fastapi.testclient import TestClient

from kbo_ai_server.main import app

client = TestClient(app)


def _payload(**overrides: object) -> dict:
    payload = {
        "game_id": "20260825-LG-HANWHA-1",
        "team_a": {"name": "LG 트윈스", "recent_form": "3승 2패", "rank": 2, "key_absence": None},
        "team_b": {
            "name": "한화 이글스",
            "recent_form": "1승 4패",
            "rank": 7,
            "key_absence": "주전 유격수(발목 부상)",
        },
        "head_to_head": "시즌 상대전적 LG 8승 4패",
    }
    payload.update(overrides)
    return payload


def test_summary_endpoint_returns_expected_schema() -> None:
    response = client.post("/summary", json=_payload())

    assert response.status_code == 200
    body = response.json()
    assert body == {
        "team_a": {"recent_form": "3승 2패", "rank": 2, "key_absence": None},
        "team_b": {
            "recent_form": "1승 4패",
            "rank": 7,
            "key_absence": "주전 유격수(발목 부상)",
        },
        "head_to_head": "시즌 상대전적 LG 8승 4패",
        "notable_facts": [],
    }


def test_summary_endpoint_blocks_guardrail_violation() -> None:
    response = client.post("/summary", json=_payload(head_to_head="LG가 이길 것 같습니다"))

    assert response.status_code == 502
