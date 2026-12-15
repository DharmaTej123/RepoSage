import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { RunResults } from "../api/types";

const POLL_MS = 3000;
const IN_PROGRESS = new Set(["pending", "running"]);

/** Fetch run results, polling while the run is still pending/running. */
export function useResults(jobId: string) {
  const [data, setData] = useState<RunResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setData(null);
    if (!jobId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = (first: boolean) => {
      if (first) setLoading(true);
      setError(null);
      api
        .results(jobId)
        .then((res) => {
          if (cancelled) return;
          setData(res);
          if (IN_PROGRESS.has(res.status)) timer = setTimeout(() => load(false), POLL_MS);
        })
        .catch((e) => !cancelled && setError(String(e)))
        .finally(() => !cancelled && first && setLoading(false));
    };
    load(true);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId]);

  return { data, error, loading };
}
