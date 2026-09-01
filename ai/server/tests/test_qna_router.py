from fastapi.testclient import TestClient

from kbo_ai_server.main import app

client = TestClient(app)


def _payload(**overrides: object) -> dict:
    payload = {"question": "누가 이길 것 같아?", "session_id": "router-test-session"}
    payload.update(overrides)
    return payload


def test_qna_endpoint_returns_evasive_response_for_prediction_question() -> None:
    response = client.post("/qna", json=_payload())

    assert response.status_code == 200
    body = response.json()
    assert body["guardrail_triggered"] is True


def test_qna_endpoint_rejects_overly_long_question() -> None:
    response = client.post("/qna", json=_payload(question="야" * 400))

    assert response.status_code == 200
    body = response.json()
    assert body["guardrail_triggered"] is True
    assert "너무 깁니다" in body["answer"]


def test_qna_endpoint_requires_session_id() -> None:
    payload = _payload()
    del payload["session_id"]

    response = client.post("/qna", json=payload)

    assert response.status_code == 422
