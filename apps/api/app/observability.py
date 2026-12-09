"""Error + performance monitoring (Sentry). Off unless SENTRY_DSN is set."""

import os

import sentry_sdk


def init_sentry(*, dsn: str | None) -> bool:
    """Initialise Sentry once at startup. Returns whether it was enabled.

    Production (Render sets RENDER=true) samples 10% of traces and tags the
    release with the deployed commit; local dev samples every trace.
    """
    if not dsn:
        return False
    production = bool(os.environ.get("RENDER"))
    commit = os.environ.get("RENDER_GIT_COMMIT")
    sentry_sdk.init(
        dsn=dsn,
        environment="production" if production else "development",
        release=f"lekt-api@{commit}" if commit else None,
        traces_sample_rate=0.1 if production else 1.0,
        # Readers' IPs and identities stay out of Sentry; secrets are scrubbed by the SDK's denylist.
        data_collection={"user_info": False},
    )
    return True
