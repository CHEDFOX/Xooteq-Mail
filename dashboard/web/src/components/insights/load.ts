// One way for every App insights page to ask the server for its numbers: what
// came back, whether it is still on its way, what went wrong in plain words,
// and a way to ask again.
import { useCallback, useEffect, useRef, useState } from "react";
import { get } from "../../api";

export function useLoad<T>(path: string | null): { data: T | null; error: string; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!path);
  const [turn, setTurn] = useState(0);
  const asked = useRef(0);
  useEffect(() => {
    if (!path) { setData(null); setLoading(false); return; }
    const mine = ++asked.current;
    setLoading(true);
    setError("");
    get<T>(path)
      .then((d) => { if (mine === asked.current) { setData(d); setLoading(false); } })
      .catch((e) => { if (mine === asked.current) { setError((e as Error).message); setLoading(false); } });
  }, [path, turn]);
  const reload = useCallback(() => setTurn((t) => t + 1), []);
  return { data, error, loading, reload };
}
