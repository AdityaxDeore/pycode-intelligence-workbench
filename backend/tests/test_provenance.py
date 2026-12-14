"""Focused unit tests for Stage 1 analysis provenance schema and collector."""

import os
import platform
import subprocess
import sys

import pytest
from pydantic import ValidationError

from app.analyzers import provenance as provenance_collector
from app.analyzers.cost_composer import COST_MODEL_REVISION
from app.analyzers.provenance import collect_analysis_provenance, sanitize_build_id
from app.core.config import Settings, settings
from app.schemas.metrics import METRICS_SCHEMA_VERSION
from app.schemas.provenance import (
    BUILD_ID_MAX_LENGTH,
    PROVENANCE_SCHEMA_VERSION,
    AnalysisProvenance,
)


def _valid_provenance_kwargs(**overrides):
    data = {
        "provenance_schema_version": PROVENANCE_SCHEMA_VERSION,
        "analyzer_version": settings.VERSION,
        "analyzer_build_id": None,
        "backend_python_version": "3.13.14",
        "backend_python_implementation": "CPython",
        "target_python_syntax_version": "3.13",
        "target_python_syntax_explicit": False,
        "metrics_schema_version": METRICS_SCHEMA_VERSION,
        "cost_model_revision": COST_MODEL_REVISION,
    }
    data.update(overrides)
    return data


def test_explicit_version_constants_and_valid_construction():
    assert PROVENANCE_SCHEMA_VERSION == "1.0.0"
    assert METRICS_SCHEMA_VERSION == "1.0.0"
    assert COST_MODEL_REVISION == "1.0.0"

    prov = AnalysisProvenance(**_valid_provenance_kwargs(analyzer_build_id="2026.12.13+rc1"))
    assert prov.provenance_schema_version == PROVENANCE_SCHEMA_VERSION
    assert prov.analyzer_version == settings.VERSION
    assert prov.analyzer_build_id == "2026.12.13+rc1"
    assert prov.backend_python_version == "3.13.14"
    assert prov.backend_python_implementation == "CPython"
    assert prov.target_python_syntax_version == "3.13"
    assert prov.target_python_syntax_explicit is False
    assert prov.metrics_schema_version == METRICS_SCHEMA_VERSION
    assert prov.cost_model_revision == COST_MODEL_REVISION

    round_tripped = AnalysisProvenance.model_validate_json(prov.model_dump_json())
    assert round_tripped == prov

    with pytest.raises(ValidationError):
        prov.analyzer_version = "9.9.9"


@pytest.mark.parametrize("valid_version", ["1.0.0", "1.0.0-rc1", "1.0.0-alpha.1"])
def test_valid_analyzer_prerelease_versions_accepted(valid_version):
    prov = AnalysisProvenance(**_valid_provenance_kwargs(analyzer_version=valid_version))
    assert prov.analyzer_version == valid_version


@pytest.mark.parametrize(
    ("field", "bad_value"),
    [
        ("provenance_schema_version", "1.0"),
        ("provenance_schema_version", "v1.0.0"),
        ("provenance_schema_version", ""),
        ("metrics_schema_version", "1.0"),
        ("metrics_schema_version", "bad"),
        ("cost_model_revision", "1.0"),
        ("cost_model_revision", "latest"),
        ("analyzer_version", "1.0"),
        ("analyzer_version", "1.0.0..1"),
        ("analyzer_version", "1.0.0-."),
        ("analyzer_version", "1.0.0-rc1."),
        ("analyzer_version", "1.0.0-.alpha"),
        ("analyzer_version", "1.0.0-alpha..1"),
        ("analyzer_version", "../1.0.0"),
        ("analyzer_version", ""),
        ("analyzer_build_id", ""),
        ("analyzer_build_id", "   "),
        ("analyzer_build_id", "build 123"),
        ("analyzer_build_id", "../etc/passwd"),
        ("analyzer_build_id", r"C:\repo\build"),
        ("analyzer_build_id", "/tmp/build"),
        ("analyzer_build_id", "TOKEN=secret"),
        ("analyzer_build_id", "build..1"),
        ("analyzer_build_id", "build\n1"),
        ("analyzer_build_id", "a" * (BUILD_ID_MAX_LENGTH + 1)),
        ("backend_python_version", "3.13"),
        ("backend_python_version", "3.13.14 (main)"),
        ("backend_python_version", "/usr/bin/python3"),
        ("backend_python_implementation", ""),
        ("backend_python_implementation", "CPython 3"),
        ("backend_python_implementation", "/bin/python"),
        ("target_python_syntax_version", "3"),
        ("target_python_syntax_version", "3.13.14"),
        ("target_python_syntax_version", "2.7"),
        ("target_python_syntax_version", "03.13"),
        ("target_python_syntax_version", "3.13/extra"),
        ("target_python_syntax_version", ""),
        ("target_python_syntax_explicit", "true"),
        ("target_python_syntax_explicit", 1),
        ("target_python_syntax_explicit", None),
    ],
)
def test_invalid_or_malformed_metadata_rejected(field, bad_value):
    with pytest.raises(ValidationError):
        AnalysisProvenance(**_valid_provenance_kwargs(**{field: bad_value}))


def test_extra_metadata_fields_rejected():
    with pytest.raises(ValidationError):
        AnalysisProvenance(**_valid_provenance_kwargs(env={"SECRET": "value"}))


def test_missing_build_id_fallback_never_invents_identity(monkeypatch):
    monkeypatch.setattr(settings, "ANALYZER_BUILD_ID", None)

    def _forbid_subprocess(*args, **kwargs):
        raise AssertionError("Provenance collector must never invoke subprocesses")

    monkeypatch.setattr(subprocess, "run", _forbid_subprocess)
    monkeypatch.setattr(subprocess, "check_output", _forbid_subprocess)
    monkeypatch.setattr(subprocess, "Popen", _forbid_subprocess)

    prov = collect_analysis_provenance()
    assert prov.analyzer_build_id is None
    assert prov.analyzer_version == settings.VERSION


def test_runtime_python_version_collection(monkeypatch):
    prov = collect_analysis_provenance()
    assert prov.backend_python_version == platform.python_version()
    assert prov.backend_python_implementation == platform.python_implementation()

    monkeypatch.setattr(platform, "python_version", lambda: "3.12.7")
    monkeypatch.setattr(platform, "python_implementation", lambda: "PyPy")
    monkeypatch.setattr(sys, "version_info", (3, 12, 7, "final", 0))

    mocked = collect_analysis_provenance()
    assert mocked.backend_python_version == "3.12.7"
    assert mocked.backend_python_implementation == "PyPy"
    assert mocked.target_python_syntax_version == "3.12"
    assert mocked.target_python_syntax_explicit is False


def test_target_syntax_default_uses_runtime_version(monkeypatch):
    expected_default = f"{sys.version_info[0]}.{sys.version_info[1]}"
    prov = collect_analysis_provenance()
    assert prov.target_python_syntax_version == expected_default
    assert prov.target_python_syntax_explicit is False

    monkeypatch.setattr(sys, "version_info", (3, 11, 9, "final", 0))
    prov_311 = collect_analysis_provenance()
    assert prov_311.target_python_syntax_version == "3.11"
    assert prov_311.target_python_syntax_explicit is False


def test_explicit_target_syntax_metadata():
    prov = collect_analysis_provenance(target_python_syntax_version="3.12")
    assert prov.target_python_syntax_version == "3.12"
    assert prov.target_python_syntax_explicit is True

    with pytest.raises(ValidationError):
        collect_analysis_provenance(target_python_syntax_version="2.7")


def test_build_id_sanitization_and_settings_collection(monkeypatch, caplog):
    assert sanitize_build_id(None) is None
    assert sanitize_build_id("") is None
    assert sanitize_build_id("   \t\n ") is None
    assert sanitize_build_id("  2026.12.13-rc1+build.4  ") == "2026.12.13-rc1+build.4"

    malformed_inputs = [
        "/home/user/repo",
        r"C:\Users\shreya\secret",
        "API_KEY=supersecretvalue",
        "foo..bar",
        "build\nsecret",
        "a" * (BUILD_ID_MAX_LENGTH + 10),
    ]
    for raw in malformed_inputs:
        with caplog.at_level("WARNING", logger="app.analyzers.provenance"):
            assert sanitize_build_id(raw) is None
            prov = collect_analysis_provenance(build_id=raw)
            assert prov.analyzer_build_id is None
            assert raw not in caplog.text

    monkeypatch.setattr(settings, "ANALYZER_BUILD_ID", "  ci-build-42  ")
    from_settings = collect_analysis_provenance()
    assert from_settings.analyzer_build_id == "ci-build-42"


def test_non_string_build_id_rejected_consistently():
    secret_int = 987654321
    for bad_value in (secret_int, ["build-1"], {"id": "secret"}):
        with pytest.raises(TypeError) as exc_info:
            sanitize_build_id(bad_value)
        assert "987654321" not in str(exc_info.value)

        with pytest.raises(TypeError) as collect_exc:
            collect_analysis_provenance(build_id=bad_value)
        assert "987654321" not in str(collect_exc.value)

        with pytest.raises(ValidationError):
            AnalysisProvenance(**_valid_provenance_kwargs(analyzer_build_id=bad_value))


def test_arbitrary_env_vars_and_secrets_never_collected(monkeypatch):
    secret_env = {
        "AWS_SECRET_ACCESS_KEY": "aws-secret-never-persist",
        "GITHUB_TOKEN": "ghp_supersecret_token",
        "DATABASE_URL": "postgresql://user:pass@db.example.com:5432/prod",
        "SECRET_KEY": "app-secret-never-persist",
        "GIT_COMMIT": "deadbeefdeadbeef",
        "GITHUB_SHA": "cafebabecafebabe",
        "CI_COMMIT_SHA": "1234567890abcdef",
        "BUILD_ID": "unrelated-build-id-var",
        "APP_BUILD_ID": "unrelated-app-build-id",
        "CUSTOM_SECRET_ENV": "custom-secret-value",
    }
    for key, value in secret_env.items():
        monkeypatch.setenv(key, value)
    monkeypatch.delenv("ANALYZER_BUILD_ID", raising=False)

    fresh_settings = Settings(_env_file=None)
    monkeypatch.setattr(provenance_collector, "settings", fresh_settings)

    prov = collect_analysis_provenance()
    assert prov.analyzer_build_id is None
    serialized = prov.model_dump_json()

    for key, value in secret_env.items():
        assert key not in serialized
        assert value not in serialized

    monkeypatch.setenv("ANALYZER_BUILD_ID", "  release-2026.12.13  ")
    configured_settings = Settings(_env_file=None)
    monkeypatch.setattr(provenance_collector, "settings", configured_settings)

    configured_prov = collect_analysis_provenance()
    assert configured_prov.analyzer_build_id == "release-2026.12.13"

    monkeypatch.setenv("ANALYZER_BUILD_ID", "/secret/path/build-1")
    unsafe_settings = Settings(_env_file=None)
    monkeypatch.setattr(provenance_collector, "settings", unsafe_settings)

    unsafe_prov = collect_analysis_provenance()
    assert unsafe_prov.analyzer_build_id is None
    assert "/secret/path/build-1" not in unsafe_prov.model_dump_json()


def test_filesystem_paths_never_included():
    prov = collect_analysis_provenance()
    serialized = prov.model_dump_json()

    assert os.getcwd() not in serialized
    assert sys.executable not in serialized
    assert sys.prefix not in serialized
    assert __file__ not in serialized
    assert "/" not in serialized
    assert "\\" not in serialized

    for path_input in (os.getcwd(), __file__, "/etc/passwd", r"C:\Windows\System32"):
        path_build_prov = collect_analysis_provenance(build_id=path_input)
        assert path_build_prov.analyzer_build_id is None
        path_serialized = path_build_prov.model_dump_json()
        assert path_input not in path_serialized
        assert "/" not in path_serialized
        assert "\\" not in path_serialized

        with pytest.raises(ValidationError):
            collect_analysis_provenance(target_python_syntax_version=path_input)
