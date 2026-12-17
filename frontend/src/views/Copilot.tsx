import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../api/client";
import { useRun } from "../RunContext";
import { Empty, Panel } from "../components/ui";
import type { QueryAnswer, RunGraph } from "../api/types";

interface Msg {
  question: string;
  answer: QueryAnswer | null;
  pending: boolean;
  error?: string;
}

/** Most-imported module in the run's graph, used to build real suggestions. */
function topModule(graph: RunGraph | null): string | null {
  if (!graph || graph.nodes.length === 0) return null;
  const inDeg: Record<string, number> = {};
  graph.edges.forEach((e) => (inDeg[e.target] = (inDeg[e.target] || 0) + 1));
  const mods = graph.nodes.filter((n) => !n.id.startsWith("tests"));
  const pool = mods.length ? mods : graph.nodes;
  return pool.reduce((a, b) => ((inDeg[b.id] || 0) > (inDeg[a.id] || 0) ? b : a)).id;
}

/** Highlight [n] / [n, m] citations so they line up with the numbered sources. */
function renderCitations(text: string, enabled: boolean): ReactNode {
  if (!enabled) return text;
  return text.split(/(\[\d+(?:\s*,\s*\d+)*\])/g).map((part, i) =>
    /^\[\d/.test(part) ? (
      <span key={i} className="text-indigo-300 font-semibold">
        {part}
      </span>
    ) : (
      part
    )
  );
}

function sessionIdFor(jobId: string): string {
  const key = `reposage.copilotSession.${jobId}`;
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

export default function Copilot() {
  const { jobId } = useRun();
  const [q, setQ] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [graph, setGraph] = useState<RunGraph | null>(null);

  useEffect(() => {
    setMsgs([]);
    setGraph(null);
    if (!jobId) return;
    api.graph(jobId).then(setGraph).catch(() => setGraph(null));
  }, [jobId]);

  const suggestions = useMemo(() => {
    const m = topModule(graph);
    if (!m) return ["What should I read first?"];
    return [
      `What depends on ${m}?`,
      `What is the blast radius of changing ${m}?`,
      `Who has historically worked on ${m}?`,
      "Who worked on it most?",
      "What should I read first?",
    ];
  }, [graph]);

  async function ask(question: string) {
    if (!question.trim() || !jobId) return;
    const idx = msgs.length;
    setMsgs((m) => [...m, { question, answer: null, pending: true }]);
    setQ("");
    try {
      const a = await api.query(jobId, question, sessionIdFor(jobId));
      setMsgs((m) => m.map((x, i) => (i === idx ? { ...x, answer: a, pending: false } : x)));
    } catch (e) {
      setMsgs((m) =>
        m.map((x, i) => (i === idx ? { ...x, pending: false, error: String(e) } : x))
      );
    }
  }

  if (!jobId) return <Empty msg="Select a job to ask the copilot about the repository." />;

  return (
    <div className="max-w-3xl grid gap-4">
      <Panel title="Repository copilot">
        <div className="flex flex-wrap gap-2 mb-3">
          {suggestions.map((s) => (
            <button
              key={s}
              onClick={() => ask(s)}
              className="text-xs border border-slate-700 rounded px-2 py-1 text-slate-300 hover:bg-slate-800"
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && ask(q)}
            placeholder="Ask about dependencies, ownership, risk, reading order..."
            className="flex-1 bg-slate-900 border border-slate-700 rounded px-3 py-2 text-sm"
          />
          <button
            onClick={() => ask(q)}
            className="bg-emerald-600 hover:bg-emerald-500 rounded px-4"
          >
            Ask
          </button>
        </div>
      </Panel>

      <div className="grid gap-3">
        {msgs.map((m, i) => (
          <div key={i} className="grid gap-2">
            <div className="text-right text-sm text-slate-300">
              <span className="bg-slate-800 rounded px-3 py-1.5 inline-block">
                {m.question}
              </span>
            </div>
            <Panel>
              {m.pending && <span className="text-slate-500 text-sm">Thinking...</span>}
              {m.error && <span className="text-red-400 text-sm">{m.error}</span>}
              {m.answer && (
                <>
                  {m.answer.insufficient_evidence && (
                    <div className="text-amber-400 text-xs mb-2">
                      Guardrail: insufficient evidence to answer reliably.
                    </div>
                  )}
                  <div className="flex items-center gap-2 mb-2 text-xs">
                    {m.answer.generated_by === "llm" ? (
                      <span className="bg-indigo-900/60 text-indigo-200 rounded px-1.5 py-0.5">
                        Claude ({m.answer.model})
                      </span>
                    ) : (
                      <span className="bg-slate-800 text-slate-300 rounded px-1.5 py-0.5">
                        Deterministic
                      </span>
                    )}
                    {m.answer.llm_fallback_reason && (
                      <span className="text-slate-500">
                        LLM unavailable: {m.answer.llm_fallback_reason}
                      </span>
                    )}
                  </div>
                  <pre className="text-sm text-slate-200 whitespace-pre-wrap font-sans">
                    {renderCitations(m.answer.answer, m.answer.generated_by === "llm")}
                  </pre>
                  {m.answer.sources.length > 0 && (
                    <div className="mt-3 border-t border-slate-800 pt-2">
                      <div className="text-xs text-slate-500 mb-1">Sources</div>
                      <ul className="text-xs text-slate-400 grid gap-1">
                        {m.answer.sources.map((s, j) => (
                          <li key={j}>
                            <span className="text-indigo-300 mr-2">[{j + 1}]</span>
                            <span className="bg-slate-800 rounded px-1.5 py-0.5 mr-2">
                              {s.source_type}
                            </span>
                            <span className="font-mono">{s.source}</span>
                            {s.location && <span className="ml-2">{s.location}</span>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </Panel>
          </div>
        ))}
      </div>
    </div>
  );
}