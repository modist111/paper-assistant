import type { RetrievalResult } from "@/types";

export interface EvidencePolicy {
  neighborSeeds: number;
  maxSources: number;
  maxCharacters: number;
}
export const DEFAULT_EVIDENCE_POLICY: EvidencePolicy = { neighborSeeds: 2, maxSources: 9, maxCharacters: 9000 };

export function neighborIndices(seeds: RetrievalResult[], count: number): number[] {
  return [...new Set(seeds.slice(0, count).flatMap(({ chunk }) =>
    Number.isInteger(chunk.metadata.page) && chunk.metadata.page! > 0
      ? [chunk.chunk_index - 1, chunk.chunk_index + 1].filter((index) => index >= 0) : []))];
}

/** Seeds get priority; neighbors are original chunks on the same page, never inferred text. */
export function selectEvidence(documentId: string, seeds: RetrievalResult[], neighbors: RetrievalResult[], policy: EvidencePolicy): RetrievalResult[] {
  const selected = new Map<string, RetrievalResult>();
  let characters = 0;
  const add = (result: RetrievalResult, origin: "dense" | "neighbor") => {
    if (result.chunk.document_id !== documentId || selected.has(result.chunk.id) ||
      selected.size >= policy.maxSources || characters + result.chunk.content.length > policy.maxCharacters) return;
    selected.set(result.chunk.id, { ...result, retrieval_origin: origin });
    characters += result.chunk.content.length;
  };
  for (const seed of seeds) add(seed, "dense");
  for (const seed of seeds.slice(0, policy.neighborSeeds)) {
    if (!selected.has(seed.chunk.id) || !Number.isInteger(seed.chunk.metadata.page)) continue;
    for (const direction of [-1, 1]) {
      const neighbor = neighbors.find(({ chunk }) => chunk.document_id === documentId &&
        chunk.metadata.page === seed.chunk.metadata.page && chunk.chunk_index === seed.chunk.chunk_index + direction);
      if (neighbor) add(neighbor, "neighbor");
    }
  }
  // Present each selected window in reading order, while retaining the dense seed priority.
  const ordered: RetrievalResult[] = [];
  const emitted = new Set<string>();
  for (const seed of seeds) {
    const window = [...selected.values()].filter(({ chunk }) => chunk.id === seed.chunk.id ||
      (selected.get(chunk.id)?.retrieval_origin === "neighbor" && chunk.metadata.page === seed.chunk.metadata.page &&
        Math.abs(chunk.chunk_index - seed.chunk.chunk_index) === 1)).sort((a, b) => a.chunk.chunk_index - b.chunk.chunk_index);
    for (const result of window) if (!emitted.has(result.chunk.id)) { ordered.push(result); emitted.add(result.chunk.id); }
  }
  return ordered;
}
