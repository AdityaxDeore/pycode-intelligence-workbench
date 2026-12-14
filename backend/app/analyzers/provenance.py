"""Trusted analyzer and runtime provenance collector.

Collects only bounded, non-sensitive runtime and analyzer metadata without
executing analyzed code, importing analyzed projects, spawning subprocesses,
reading arbitrary environment variables, or capturing host paths/secrets.
"""

import logging
import platform
import sys
from typing import Any, Optional

from app.analyzers.cost_composer import COST_MODEL_REVISION
from app.core.config import settings
from app.schemas.metrics import METRICS_SCHEMA_VERSION
from app.schemas.provenance import (
    PROVENANCE_SCHEMA_VERSION,
    AnalysisProvenance,
    is_valid_build_id,
)

logger = logging.getLogger(__name__)

_UNSET = object()


def sanitize_build_id(raw_build_id: Optional[str]) -> Optional[str]:
    """Normalize and strictly validate an optional build identifier.

    Contract:
    - ``None`` or blank/whitespace-only strings normalize to ``None``.
    - Malformed or unsafe string values (paths, control characters, ``..``,
      oversized values, or non-identifier characters) are rejected with a
      generic warning that omits the raw value and normalize to ``None``.
    - Non-``str``, non-``None`` inputs raise ``TypeError`` (without echoing
      the input value) so programming errors fail fast rather than silently
      becoming ``None``.
    """
    if raw_build_id is None:
        return None
    if not isinstance(raw_build_id, str):
        raise TypeError(
            f"analyzer_build_id must be a str or None, got {type(raw_build_id).__name__}."
        )

    cleaned = raw_build_id.strip()
    if not cleaned:
        return None
    if not is_valid_build_id(cleaned):
        logger.warning("Ignoring malformed analyzer_build_id value during provenance collection.")
        return None
    return cleaned


def collect_analysis_provenance(
    target_python_syntax_version: Optional[str] = None,
    build_id: Any = _UNSET,
) -> AnalysisProvenance:
    """Collect validated provenance metadata for the current analyzer runtime.

    Contract:
    - When ``target_python_syntax_version`` is omitted, defaults to the active
      backend Python ``major.minor`` version and records ``target_python_syntax_explicit=False``.
    - Invalid ``target_python_syntax_version`` values raise ``ValidationError``.
    - When ``build_id`` is omitted, reads ``settings.ANALYZER_BUILD_ID``. String
      inputs are sanitized via ``sanitize_build_id`` (blank/unsafe strings become
      ``None``); non-``str``/non-``None`` inputs raise ``TypeError``.
    """
    raw_build_id = settings.ANALYZER_BUILD_ID if build_id is _UNSET else build_id
    sanitized_build_id = sanitize_build_id(raw_build_id)

    if target_python_syntax_version is None:
        resolved_syntax_version = f"{sys.version_info[0]}.{sys.version_info[1]}"
        syntax_explicit = False
    else:
        resolved_syntax_version = target_python_syntax_version
        syntax_explicit = True

    return AnalysisProvenance(
        provenance_schema_version=PROVENANCE_SCHEMA_VERSION,
        analyzer_version=settings.VERSION,
        analyzer_build_id=sanitized_build_id,
        backend_python_version=platform.python_version(),
        backend_python_implementation=platform.python_implementation(),
        target_python_syntax_version=resolved_syntax_version,
        target_python_syntax_explicit=syntax_explicit,
        metrics_schema_version=METRICS_SCHEMA_VERSION,
        cost_model_revision=COST_MODEL_REVISION,
    )


__all__ = [
    "collect_analysis_provenance",
    "sanitize_build_id",
]
