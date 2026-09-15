import pytest

from kbo_ai_server.services import session_store


@pytest.fixture(autouse=True)
def _clear_sessions() -> None:
    session_store._sessions.clear()


def test_history_accumulates_within_ttl(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    monkeypatch.setattr(session_store.time, "time", lambda: now[0])

    session_store.append_turn("s1", "질문1", "답변1")
    now[0] += 60
    session_store.append_turn("s1", "질문2", "답변2")

    assert session_store.get_history("s1") == [("질문1", "답변1"), ("질문2", "답변2")]


def test_history_expires_after_ttl(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    monkeypatch.setattr(session_store.time, "time", lambda: now[0])

    session_store.append_turn("s1", "질문1", "답변1")
    now[0] += session_store._SESSION_TTL_SECONDS + 1

    assert session_store.get_history("s1") == []


def test_append_turn_starts_fresh_history_after_ttl(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    monkeypatch.setattr(session_store.time, "time", lambda: now[0])

    session_store.append_turn("s1", "질문1", "답변1")
    now[0] += session_store._SESSION_TTL_SECONDS + 1
    session_store.append_turn("s1", "질문2", "답변2")

    assert session_store.get_history("s1") == [("질문2", "답변2")]


def test_history_keeps_only_recent_max_turns(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [1000.0]
    monkeypatch.setattr(session_store.time, "time", lambda: now[0])

    for i in range(session_store._MAX_TURNS_PER_SESSION + 2):
        session_store.append_turn("s1", f"질문{i}", f"답변{i}")
        now[0] += 1

    history = session_store.get_history("s1")
    assert len(history) == session_store._MAX_TURNS_PER_SESSION
    assert history[0] == ("질문2", "답변2")


def test_unknown_session_returns_empty_history() -> None:
    assert session_store.get_history("no-such-session") == []
