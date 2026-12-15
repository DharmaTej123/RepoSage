import { useEffect, useMemo, useState } from "react";
import ReactFlow, { Background, Controls, type Edge, type Node } from "reactflow";
import "reactflow/dist/style.css";
import { api } from "../api/client";
import { useRun } from "../RunContext";
import { Empty, Panel } from "../components/ui";
import { useResults } from "../components/useResults";
import type { RunGraph } from "../api/types";

export default function GraphExplorer() {
  const { jobId } = useRun();
  // Polls while the run is in progress; the graph is refetched when the run
  // status changes (e.g. running -> complete).
  const { data: results } = useResults(jobId);
  const status = results?.status;
  const [graph, setGraph] = useState<RunGraph | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setGraph(null);
    setErr(null);
    if (!jobId || !status) return;
    let cancelled = false;
    api
      .graph(jobId)
      .then((g) => !cancelled && setGraph(g))
      .catch((e) => !cancelled && setErr(String(e)));
    return () => {
      cancelled = true;
    };
  }, [jobId, status]);

  const { nodes, edges } = useMemo(() => buildFlow(graph), [graph]);

  if (!jobId) return <Empty msg="Select a job to explore its architecture graph." />;
  if (err) return <Panel><p className="text-red-400 text-sm">{err}</p></Panel>;
  if (status === "pending" || status === "running")
    return <Empty msg={`Analysis ${status}... the graph appears when it finishes.`} />;
  if (!graph) return <Empty msg="Loading graph..." />;
  if (!graph.available || nodes.length === 0)
    return (
      <Panel title="Architecture graph">
        <p className="text-slate-400 text-sm">
          {graph.note || "No Python modules were found for this run."}
        </p>
      </Panel>
    );

  return (
    <div className="h-[75vh] border border-slate-800 rounded-lg overflow-hidden">
      <ReactFlow nodes={nodes} edges={edges} fitView>
        <Background />
        <Controls />
      </ReactFlow>
    </div>
  );
}

function buildFlow(graph: RunGraph | null): { nodes: Node[]; edges: Edge[] } {
  if (!graph) return { nodes: [], edges: [] };
  const modules = graph.nodes.filter((n) => n.kind === "module");
  const cols = Math.ceil(Math.sqrt(modules.length || 1));
  const nodes: Node[] = modules.map((n, i) => ({
    id: n.id,
    data: { label: n.name },
    position: { x: (i % cols) * 220, y: Math.floor(i / cols) * 120 },
    style: {
      background: "#0f172a",
      color: "#e2e8f0",
      border: "1px solid #334155",
      borderRadius: 8,
      fontSize: 12,
      padding: 6,
    },
  }));
  const modIds = new Set(modules.map((m) => m.id));
  const edges: Edge[] = graph.edges
    .filter((e) => e.kind === "IMPORTS" && modIds.has(e.source) && modIds.has(e.target))
    .map((e, i) => ({
      id: `e${i}`,
      source: e.source,
      target: e.target,
      animated: false,
      style: { stroke: "#475569" },
    }));
  return { nodes, edges };
}