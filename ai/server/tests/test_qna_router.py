from fastapi.testclient import TestClient

from kbo_ai_server.main import app

client = TestClient(app)


def _payload(**overrides: object) -> dict:
    payload = {
        "game_id": "20260825-LG-HANWHA-1",
        "question": "누가 이길 것 같아?",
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


def test_qna_endpoint_returns_evasive_response_for_prediction_question() -> None:
    response = client.post("/qna", json=_payload())

    assert response.status_code == 200
    body = response.json()
    assert body["guardrail_triggered"] is True


def test_qna_endpoint_returns_not_implemented_for_factual_question() -> None:
    response = client.post("/qna", json=_payload(question="최근 상대전적이 어떻게 돼?"))

    assert response.status_code == 501
