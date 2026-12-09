"""Sentry wiring: off without a DSN, privacy-safe and environment-aware with one."""

import pytest

from app import observability


@pytest.fixture
def captured(monkeypatch: pytest.MonkeyPatch) -> dict:
    calls: dict = {}
    monkeypatch.setattr(observability.sentry_sdk, "init", lambda **kw: calls.update(kw))
    return calls


def test_sentry_stays_off_without_dsn(captured: dict) -> None:
    assert observability.init_sentry(dsn=None) is False
    assert observability.init_sentry(dsn="") is False
    assert captured == {}


def test_sentry_production_uses_render_commit_and_low_sampling(
    captured: dict, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("RENDER_GIT_COMMIT", "abc123")
    assert observability.init_sentry(dsn="https://k@o1.ingest.sentry.io/1") is True
    assert captured["dsn"] == "https://k@o1.ingest.sentry.io/1"
    assert captured["environment"] == "production"
    assert captured["release"] == "lekt-api@abc123"
    assert captured["traces_sample_rate"] == 0.1
    # Never send readers' IPs or identities.
    assert captured["data_collection"]["user_info"] is False


def test_sentry_local_dev_samples_every_trace(captured: dict, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("RENDER_GIT_COMMIT", raising=False)
    observability.init_sentry(dsn="https://k@o1.ingest.sentry.io/1")
    assert captured["environment"] == "development"
    assert captured["traces_sample_rate"] == 1.0
    assert "release" not in captured or captured["release"] is None


def test_test_suite_never_reports_to_sentry() -> None:
    from app.config import settings

    assert not settings.sentry_dsn
