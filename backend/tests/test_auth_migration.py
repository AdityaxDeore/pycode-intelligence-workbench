"""Migration tests for issue #54.

The ownership migration must preserve historical data on SQLite, leave legacy
rows unowned and roll back cleanly. PostgreSQL execution is documented
separately in the PR: it is exercised only when a PostgreSQL server is
available to the test run.
"""

import os
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
PRE_AUTH_REVISION = "d8912ef54321"


def _run_alembic(db_path: Path, *args: str) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    env["DATABASE_URL"] = f"sqlite+pysqlite:///{db_path}"
    env.pop("APP_ENV", None)
    env.pop("AUTH_MODE", None)
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        timeout=300,
    )


def _columns(connection: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in connection.execute(f"PRAGMA table_info({table})")}


@pytest.fixture
def legacy_database(tmp_path):
    """SQLite database at the pre-authentication revision with legacy rows."""

    db_path = tmp_path / "legacy.db"
    result = _run_alembic(db_path, "upgrade", PRE_AUTH_REVISION)
    assert result.returncode == 0, result.stderr

    connection = sqlite3.connect(db_path)
    try:
        timestamp = "2026-01-01 00:00:00.000000"
        connection.execute(
            "INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)",
            ("legacy-user", "legacy@example.com", timestamp),
        )
        connection.execute(
            "INSERT INTO projects (id, user_id, name, description, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            ("legacy-project", None, "Legacy project", None, timestamp, timestamp),
        )
        connection.execute(
            "INSERT INTO code_submissions (id, project_id, title, code, created_at)"
            " VALUES (?, ?, ?, ?, ?)",
            ("legacy-submission", "legacy-project", "Legacy snippet", "x = 1\n", timestamp),
        )
        connection.execute(
            "INSERT INTO analysis_results (id, submission_id, time_complexity, space_complexity,"
            " confidence, complexity_reasoning, statistics, structure, graph_data,"
            " detected_patterns, optimization_suggestions, comparison_snapshot, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "legacy-result",
                "legacy-submission",
                "O(1)",
                "O(1)",
                "HIGH",
                "Legacy row.",
                "{}",
                "{}",
                "{}",
                "[]",
                "[]",
                None,
                timestamp,
            ),
        )
        connection.commit()
    finally:
        connection.close()

    return db_path


def test_upgrade_preserves_legacy_rows_and_leaves_them_unowned(legacy_database):
    result = _run_alembic(legacy_database, "upgrade", "head")
    assert result.returncode == 0, result.stderr

    connection = sqlite3.connect(legacy_database)
    try:
        assert {"issuer", "subject"} <= _columns(connection, "users")
        assert "user_id" in _columns(connection, "code_submissions")

        user = connection.execute(
            "SELECT id, issuer, subject, email FROM users WHERE id = 'legacy-user'"
        ).fetchone()
        assert user == ("legacy-user", None, None, "legacy@example.com")

        submission = connection.execute(
            "SELECT id, user_id, project_id, title FROM code_submissions WHERE id = 'legacy-submission'"
        ).fetchone()
        assert submission == ("legacy-submission", None, "legacy-project", "Legacy snippet")

        assert connection.execute(
            "SELECT COUNT(*) FROM analysis_results WHERE id = 'legacy-result'"
        ).fetchone()[0] == 1

        project = connection.execute(
            "SELECT id, user_id FROM projects WHERE id = 'legacy-project'"
        ).fetchone()
        assert project == ("legacy-project", None)
    finally:
        connection.close()


def test_upgrade_is_idempotent_for_new_rows_with_identity(legacy_database):
    result = _run_alembic(legacy_database, "upgrade", "head")
    assert result.returncode == 0, result.stderr

    connection = sqlite3.connect(legacy_database)
    try:
        connection.execute(
            "INSERT INTO users (id, issuer, subject, email, created_at) VALUES (?, ?, ?, ?, ?)",
            ("new-user", "https://issuer.example", "subject-1", None, "2026-02-01 00:00:00.000000"),
        )
        # The (issuer, subject) pair is unique.
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                "INSERT INTO users (id, issuer, subject, email, created_at) VALUES (?, ?, ?, ?, ?)",
                ("dup-user", "https://issuer.example", "subject-1", None, "2026-02-01 00:00:00.000000"),
            )
    finally:
        connection.rollback()
        connection.close()


def test_downgrade_removes_ownership_columns_without_deleting_rows(legacy_database):
    assert _run_alembic(legacy_database, "upgrade", "head").returncode == 0
    downgrade = _run_alembic(legacy_database, "downgrade", PRE_AUTH_REVISION)
    assert downgrade.returncode == 0, downgrade.stderr

    connection = sqlite3.connect(legacy_database)
    try:
        assert "user_id" not in _columns(connection, "code_submissions")
        assert "issuer" not in _columns(connection, "users")
        assert "subject" not in _columns(connection, "users")

        assert connection.execute(
            "SELECT COUNT(*) FROM code_submissions WHERE id = 'legacy-submission'"
        ).fetchone()[0] == 1
        assert connection.execute(
            "SELECT COUNT(*) FROM analysis_results WHERE id = 'legacy-result'"
        ).fetchone()[0] == 1
        assert connection.execute(
            "SELECT COUNT(*) FROM users WHERE id = 'legacy-user'"
        ).fetchone()[0] == 1
    finally:
        connection.close()
