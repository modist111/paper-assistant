export const HYBRID_POLICY = Object.freeze({ denseCandidates: 20, lexicalCandidates: 20, fusedCandidates: 20, finalCount: 5, rrfK: 60, minRerankScore: 0.05, maxCharacters: 6000 });

/** Exact Latin names, versions and numbers from the original question. No gold answers or translation. */
export function keywordQuery(question: string): string {
  const stop = new Set("a an the is are was were what which who when where how of to in on for and or does do paper model use used using".split(" "));
  const words = [...new Set(question.toLowerCase().match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g) ?? [])]
    .filter((word) => !stop.has(word)).slice(0, 20);
  return words.map((word) => `"${word}"`).join(" OR ");
}
