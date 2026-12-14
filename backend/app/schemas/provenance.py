"""Pydantic v2 schema and version constants for analysis provenance metadata."""

import re
from typing import Any, Optional, Tuple

from pydantic import BaseModel, ConfigDict, Field, StrictBool, ValidationError, field_validator

PROVENANCE_SCHEMA_VERSION: str = "1.0.0"
BUILD_ID_MAX_LENGTH: int = 64

_SEMVER_RE = re.compile(r"^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$")
_ANALYZER_VERSION_RE = re.compile(
    r"^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*)?$"
)
_BUILD_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$")
_PYTHON_VERSION_RE = re.compile(
    r"^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:(?:a|b|rc)\d+)?$"
)
_PYTHON_IMPL_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,31}$")
_PYTHON_SYNTAX_RE = re.compile(r"^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$")


def is_valid_build_id(value: str) -> bool:
    """Return True if ``value`` is a safe, strictly bounded build identifier."""
    return bool(_BUILD_ID_RE.fullmatch(value)) and ".." not in value


class AnalysisProvenance(BaseModel):
    """Trusted analyzer and runtime provenance recorded for reproducible comparisons."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    provenance_schema_version: str = Field(
        default=PROVENANCE_SCHEMA_VERSION,
        description="Schema version of this provenance payload.",
    )
    analyzer_version: str = Field(
        ...,
        description="Semantic version of the analyzer engine.",
    )
    analyzer_build_id: Optional[str] = Field(
        default=None,
        description="Optional validated analyzer build identifier.",
    )
    backend_python_version: str = Field(
        ...,
        description="Backend interpreter version (major.minor.micro).",
    )
    backend_python_implementation: str = Field(
        ...,
        description="Backend interpreter implementation (e.g., CPython).",
    )
    target_python_syntax_version: str = Field(
        ...,
        description="Target Python syntax version (major.minor).",
    )
    target_python_syntax_explicit: StrictBool = Field(
        ...,
        description="True when target syntax version was explicitly supplied; False when defaulted.",
    )
    metrics_schema_version: str = Field(
        ...,
        description="Version of the static metrics schema.",
    )
    cost_model_revision: str = Field(
        ...,
        description="Revision identifier of the analyzer cost model.",
    )

    @field_validator(
        "provenance_schema_version",
        "metrics_schema_version",
        "cost_model_revision",
    )
    @classmethod
    def _validate_semver_field(cls, value: str) -> str:
        if not _SEMVER_RE.fullmatch(value):
            raise ValueError("Expected semantic version string in 'major.minor.patch' format.")
        return value

    @field_validator("analyzer_version")
    @classmethod
    def _validate_analyzer_version(cls, value: str) -> str:
        if not _ANALYZER_VERSION_RE.fullmatch(value) or ".." in value:
            raise ValueError("Invalid analyzer_version format.")
        return value

    @field_validator("analyzer_build_id")
    @classmethod
    def _validate_analyzer_build_id(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        if not is_valid_build_id(value):
            raise ValueError(
                "Invalid analyzer_build_id: must be 1-64 safe identifier characters "
                "without paths, whitespace, or '..'."
            )
        return value

    @field_validator("backend_python_version")
    @classmethod
    def _validate_backend_python_version(cls, value: str) -> str:
        if not _PYTHON_VERSION_RE.fullmatch(value):
            raise ValueError("Invalid backend_python_version format.")
        return value

    @field_validator("backend_python_implementation")
    @classmethod
    def _validate_backend_python_implementation(cls, value: str) -> str:
        if not _PYTHON_IMPL_RE.fullmatch(value):
            raise ValueError("Invalid backend_python_implementation format.")
        return value

    @field_validator("target_python_syntax_version")
    @classmethod
    def _validate_target_python_syntax_version(cls, value: str) -> str:
        if not _PYTHON_SYNTAX_RE.fullmatch(value):
            raise ValueError("Expected target_python_syntax_version in 'major.minor' format.")
        major = int(value.split(".", 1)[0])
        if major < 3:
            raise ValueError("target_python_syntax_version major version must be >= 3.")
        return value


def parse_stored_provenance(raw_provenance: Any) -> Tuple[Optional[AnalysisProvenance], bool]:
    """Validate optional stored provenance without raising on malformed or future payloads.

    Returns ``(parsed_provenance, was_present)``:
    - ``(None, False)`` when ``raw_provenance is None``.
    - ``(AnalysisProvenance, True)`` when valid.
    - ``(None, True)`` when non-null metadata fails schema validation.
    """
    if raw_provenance is None:
        return None, False
    try:
        return AnalysisProvenance.model_validate(raw_provenance), True
    except ValidationError:
        return None, True


__all__ = [
    "BUILD_ID_MAX_LENGTH",
    "PROVENANCE_SCHEMA_VERSION",
    "AnalysisProvenance",
    "is_valid_build_id",
    "parse_stored_provenance",
]
