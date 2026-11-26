// Searching the species reference list while typing: waits for a pause, drops answers that arrive late.
import { onBeforeUnmount, ref } from "vue";
import { api, type TaxonHit } from "./api";

const DEBOUNCE_MS = 180;

/** Whether the list has been imported at all, asked once per page load. */
let infoPromise: Promise<number> | null = null;
export function catalogSize(): Promise<number> {
  // a failed request (not logged in yet, API restarting) is not remembered, so the next ask tries again
  infoPromise ??= api.taxaInfo().then(
    (i) => i.count,
    () => {
      infoPromise = null;
      return 0;
    },
  );
  return infoPromise;
}

export function useTaxaSearch(limit = 10) {
  const hits = ref<TaxonHit[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let seq = 0;

  function cancel() {
    clearTimeout(timer);
    controller?.abort();
    seq++;
  }

  /** Ask for `q` after a short pause; an empty text clears the results. */
  function search(q: string) {
    cancel();
    const text = q.trim();
    if (!text) {
      hits.value = [];
      loading.value = false;
      error.value = null;
      return;
    }
    loading.value = true;
    const mine = seq;
    timer = setTimeout(async () => {
      controller = new AbortController();
      try {
        const r = await api.taxaSearch(text, limit, controller.signal);
        if (mine !== seq) return; // a newer search started
        hits.value = r.items;
        error.value = null;
      } catch (e) {
        if (mine !== seq || (e as Error).name === "AbortError") return;
        hits.value = [];
        error.value = (e as Error).message;
      } finally {
        if (mine === seq) loading.value = false;
      }
    }, DEBOUNCE_MS);
  }

  onBeforeUnmount(cancel);
  return { hits, loading, error, search, clear: () => search("") };
}
