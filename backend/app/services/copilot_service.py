"""Copilot service: answer a question for an analyzed run (task 9.3).

Re-derives the deterministic analysis inputs (architecture graph, code chunks)
from the run's immutable workdir snapshot and builds a Copilot to answer the
question. The ownership report is loaded from the run's persisted artifacts
when available, because re-mining git history is by far the slowest step; it
is only re-derived for runs analyzed before it was persisted.

Conversation state (task 8.8) is kept per (run, session_id) so follow-up
questions like "who worked on it?" resolve against the previous module.
"""

from __future__ import annotations

import logging
import threading
from pathlib import Path

from app.analyzers.architecture_mapper import ArchitectureMapper
from app.analyzers.githistory.agent import GitHistoryAgent
from app.analyzers.githistory.models import OwnershipReport
from app.config import Settings
from app.copilot import Copilot
from app.copilot.answer import Answer
from app.copilot.session import ConversationSession
from app.db.models import Run
from app.synthesis.chunking import chunk_repository

logger = logging.getLogger(__name__)

# In-process caches. Workdir snapshots are immutable, so a built Copilot stays
# valid for the life of the process.
_CACHE: dict[str, Copilot] = {}
_SESSIONS: dict[tuple[str, str], ConversationSession] = {}
_BUILD_LOCK = threading.Lock()


def _load_ownership(run: Run, settings: Settings, workdir: Path) -> OwnershipReport | None:
    stored = (run.artifacts or {}).get("ownership_report")
    if stored:
        try:
            return OwnershipReport.model_validate(stored)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Stored ownership report unreadable, re-deriving: %s", exc)
    try:
        ownership, _commits = GitHistoryAgent(settings).analyze(
            workdir, run.revision or "unknown"
        )
        return ownership
    except Exception as exc:  # noqa: BLE001
        logger.warning("Ownership re-derivation failed: %s", exc)
        return None


def _build_copilot(run: Run, settings: Settings) -> Copilot:
    workdir = Path(run.workdir)
    arch = ArchitectureMapper(workdir, run.revision or "unknown").run()
    ownership = _load_ownership(run, settings, workdir)
    chunks = chunk_repository(workdir)
    return Copilot(
        repo_root=workdir, architecture=arch, ownership=ownership, chunks=chunks
    )


def _get_copilot(run: Run, settings: Settings) -> Copilot:
    copilot = _CACHE.get(run.id)
    if copilot is not None:
        return copilot
    with _BUILD_LOCK:  # avoid concurrent duplicate builds for the same run
        copilot = _CACHE.get(run.id)
        if copilot is None:
            copilot = _build_copilot(run, settings)
            _CACHE[run.id] = copilot
    return copilot


def answer_question(
    run: Run, question: str, settings: Settings, session_id: str | None = None
) -> Answer:
    copilot = _get_copilot(run, settings)
    session = None
    if session_id:
        key = (run.id, session_id)
        session = _SESSIONS.get(key)
        if session is None:
            session = _SESSIONS[key] = ConversationSession(session_id=session_id)
    return copilot.ask(question, session=session)
