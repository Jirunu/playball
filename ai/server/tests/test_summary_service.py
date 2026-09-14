import json
from types import SimpleNamespace

import pytest
from openai import OpenAIError

from kbo_ai_server.guardrails.prediction_filter import PredictionLanguageDetected
from kbo_ai_server.models.summary import SummaryRequest, TeamInput
from kbo_ai_server.services.summary_service import generate_summary


def _sample_request(**overrides: object) -> SummaryRequest:
    defaults = {
        "game_id": "20260825-LG-HANWHA-1",
        "team_a": TeamInput(name="LG 트윈스", recent_form="3승 2패", rank=2, key_absence=None),
        "team_b": TeamInput(
            name="한화 이글스",
            recent_form="1승 4패",
            rank=7,
            key_absence="주전 유격수(발목 부상)",
        ),
        "head_to_head": "시즌 상대전적 LG 8승 4패",
    }
    defaults.update(overrides)
    return SummaryRequest(**defaults)


class _FakeCompletions:
    """Hand-rolled stand-in for `client.chat.completions`.

    `responses` is a queue of either canned message-content strings (a successful
    reply) or exception instances (raised to simulate a GMS call failure).
    """

    def __init__(self, responses: list[object]) -> None:
        self._responses = list(responses)
        self.calls = 0

    def create(self, **_kwargs: object) -> SimpleNamespace:
        self.calls += 1
        item = self._responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=item))])


class _FakeClient:
    def __init__(self, responses: list[object]) -> None:
        self.chat = SimpleNamespace(completions=_FakeCompletions(responses))


def test_generate_summary_carries_over_input_facts() -> None:
    fake_client = _FakeClient([json.dumps({"notable_facts": []})])

    response = generate_summary(_sample_request(), client=fake_client)

    assert response.team_a.recent_form == "3승 2패"
    assert response.team_a.rank == 2
    assert response.team_a.key_absence is None
    assert response.team_b.recent_form == "1승 4패"
    assert response.team_b.rank == 7
    assert response.team_b.key_absence == "주전 유격수(발목 부상)"
    assert response.head_to_head == "시즌 상대전적 LG 8승 4패"


def test_generate_summary_rejects_banned_language_in_input() -> None:
    request = _sample_request(head_to_head="LG가 이길 것 같습니다")
    fake_client = _FakeClient([json.dumps({"notable_facts": []})])

    with pytest.raises(PredictionLanguageDetected):
        generate_summary(request, client=fake_client)


def test_generate_summary_falls_back_to_empty_facts_when_gms_unavailable() -> None:
    fake_client = _FakeClient([OpenAIError("boom"), OpenAIError("boom")])

    response = generate_summary(_sample_request(), client=fake_client)

    assert response.notable_facts == []
    assert fake_client.chat.completions.calls == 2


def test_generate_summary_returns_parsed_notable_facts_on_success() -> None:
    facts = ["한화는 최근 5경기 중 4패를 기록했다"]
    fake_client = _FakeClient([json.dumps({"notable_facts": facts})])

    response = generate_summary(_sample_request(), client=fake_client)

    assert response.notable_facts == facts
    assert fake_client.chat.completions.calls == 1


def test_generate_summary_retries_once_then_falls_back_on_malformed_json() -> None:
    fake_client = _FakeClient(["이건 JSON이 아닙니다", "이것도 아닙니다"])

    response = generate_summary(_sample_request(), client=fake_client)

    assert response.notable_facts == []
    assert fake_client.chat.completions.calls == 2


def test_generate_summary_falls_back_when_generated_fact_has_banned_language() -> None:
    banned_payload = json.dumps({"notable_facts": ["LG가 이길 것 같습니다"]})
    fake_client = _FakeClient([banned_payload, banned_payload])

    response = generate_summary(_sample_request(), client=fake_client)

    assert response.notable_facts == []
    assert fake_client.chat.completions.calls == 2


def test_generate_summary_falls_back_when_generated_fact_has_polite_tone() -> None:
    polite_payload = json.dumps({"notable_facts": ["한화는 최근 5경기 중 4패를 기록했습니다"]})
    fake_client = _FakeClient([polite_payload, polite_payload])

    response = generate_summary(_sample_request(), client=fake_client)

    assert response.notable_facts == []
    assert fake_client.chat.completions.calls == 2


def test_generate_summary_accepts_plain_ending_tone() -> None:
    facts = ["한화는 최근 5경기 중 4패를 기록했다"]
    fake_client = _FakeClient([json.dumps({"notable_facts": facts})])

    response = generate_summary(_sample_request(), client=fake_client)

    assert response.notable_facts == facts
    assert fake_client.chat.completions.calls == 1
