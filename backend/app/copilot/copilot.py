"""Copilot orchestrator (ties Phase 8 together).

Given the analysis results of a run (architecture graph, ownership report, code
chunks, repo working dir), answers interactive questions by routing to the
appropriate retriever(s) and generating an evidence-backed answer. Uses the
conversation session to resolve follow-up references ("it", "that module").
"""

from __future__ import annotations

import logging
import re
import threading
from pathlib import Path

from app.copilot.answer import Answer, AnswerGenerator, SourceRef
from app.copilot.llm import AnswerRenderer, LLMRenderError, select_evidence
from app.copilot.retrieval import (
    GitRetriever,
    GraphRetriever,
    Retrieved,
    SourceRetriever,
    VectorRetriever,
)
from app.copilot.router import QueryIntent, QueryRouter, RouteDecision
from app.copilot.session import ConversationSession
from app.analyzers.models import ArchitectureGraph
from app.analyzers.githistory.models import OwnershipReport
from app.synthesis.chunking import CodeChunk
from app.synthesis.embeddings import EmbeddingProvider, HashingEmbeddingProvider

logger = logging.getLogger(__name__)

# Whole-word match so "it" does not fire on "with", "edit", etc.
_FOLLOWUP_RE = re.compile(r"\b(it|that|this|there|the module)\b", re.IGNORECASE)


class Copilot:
    def __init__(
        self,
        *,
        repo_root: Path | None = None,
        architecture: ArchitectureGraph | None = None,
        ownership: OwnershipReport | None = None,
        chunks: list[CodeChunk] | None = None,
        embedding_provider: EmbeddingProvider | None = None,
        renderer: AnswerRenderer | None = None,
        llm_token_budget: int = 0,
    ):
        # Optional LLM layer. A Copilot is built per run, so the token counter
        # is effectively per run_id (input + output tokens, in process).
        self._renderer = renderer
        self._token_budget = llm_token_budget
        self._tokens_used = 0
        self._budget_lock = threading.Lock()
        self._router = QueryRouter()
        self._generator = AnswerGenerator()
        self._arch = architecture
        self._graph_r = GraphRetriever(architecture) if architecture else None
        self._git_r = GitRetriever(ownership) if ownership else None
        provider = embedding_provider or HashingEmbeddingProvider()
        self._vector_r = VectorRetriever(chunks or [], provider) if chunks else None
        self._source_r = SourceRetriever(repo_root, architecture) if repo_root else None
        self._known_modules = architecture.module_ids() if architecture else []

    def ask(self, question: str, session: ConversationSession | None = None) -> Answer:
        decision = self._router.route(question, self._known_modules)

        # Follow-up resolution: reuse last module if question refers back (8.8).
        if decision.target_module is None and session is not None:
            if _FOLLOWUP_RE.search(question):
                decision.target_module = session.last_module()

        retrieved = self._retrieve(decision, question)
        answer = self._generator.generate(question, decision, retrieved)
        if retrieved and self._renderer is not None:
            answer = self._try_llm(question, retrieved, answer)

        if session is not None:
            session.add(question, answer.text, decision.intent.value, decision.target_module)
        return answer

    def _try_llm(
        self, question: str, retrieved: list[Retrieved], fallback: Answer
    ) -> Answer:
        """Render with the LLM; on any problem return `fallback` with a reason."""
        with self._budget_lock:
            if self._tokens_used >= self._token_budget:
                fallback.llm_fallback_reason = "LLM token budget for this run exhausted"
                return fallback
        evidence = select_evidence(retrieved)
        try:
            result = self._renderer.render(question, evidence)  # type: ignore[union-attr]
        except Exception as exc:  # noqa: BLE001 - any failure falls back
            self._add_tokens(getattr(exc, "tokens", 0))
            logger.warning("Copilot LLM render failed: %s", type(exc).__name__)
            if isinstance(exc, LLMRenderError):
                reason = f"LLM answer rejected: {exc}"
            else:
                reason = f"LLM call failed ({type(exc).__name__})"
            fallback.llm_fallback_reason = reason
            return fallback
        self._add_tokens(result.total_tokens)
        sources = [
            SourceRef(
                source_type=evidence[i - 1].evidence.source_type,
                source=evidence[i - 1].evidence.source,
                location=evidence[i - 1].evidence.location,
            )
            for i in result.cited
        ]
        return Answer(
            text=result.text, sources=sources, intent=fallback.intent,
            generated_by="llm", model=result.model, llm_tokens=result.total_tokens,
        )

    def _add_tokens(self, n: int) -> None:
        with self._budget_lock:
            self._tokens_used += int(n or 0)

    def _retrieve(self, decision: RouteDecision, question: str = "") -> list[Retrieved]:
        """Retrieve for the routed intent.

        Intent-specific retrievers are NOT allowed to silently fall back to
        semantic search when their required source is unavailable: an ownership
        question with no git data must return empty so the answer generator's
        guardrail fires (task 8.9), rather than answering from unrelated code.
        """
        intent = decision.intent
        module = decision.target_module
        out: list[Retrieved] = []

        if intent == QueryIntent.DEPENDENCY:
            if self._graph_r and module:
                out += self._graph_r.dependents(module)
                out += self._graph_r.dependencies(module)
        elif intent == QueryIntent.BLAST_RADIUS:
            if self._graph_r and module:
                out += self._graph_r.blast_radius(module)
        elif intent == QueryIntent.OWNERSHIP:
            if self._git_r and module:
                out += self._git_r.contributors(module)
        elif intent == QueryIntent.READING_ORDER:
            if self._graph_r:
                out += self._graph_r.central_modules()
        elif intent == QueryIntent.RISK:
            if module and self._graph_r:
                out += self._graph_r.dependents(module)
            if module and self._vector_r:
                out += self._vector_r.search(f"risk {module}")
        elif intent == QueryIntent.FLOW:
            if self._vector_r:
                out += self._vector_r.search("request flow order processing")
            if self._graph_r:
                out += self._graph_r.central_modules(top_n=5)
        else:  # SEMANTIC
            if self._vector_r:
                out += self._vector_r.search(module or question)
                if module and module not in self._known_modules:
                    # The question names something that is not a known module
                    # (e.g. "PaymentService" in a repo without one). Only keep
                    # chunks that actually mention it; otherwise return nothing
                    # so the guardrail fires instead of citing unrelated code.
                    needle = module.split(".")[-1].lower()
                    out = [
                        r for r in out
                        if needle in r.text.lower()
                        or needle in str(r.metadata.get("symbol") or "").lower()
                        or needle in str(r.metadata.get("file") or "").lower()
                    ]
            if not out and self._source_r and module:
                out += self._source_r.get_module_source(module)

        return out