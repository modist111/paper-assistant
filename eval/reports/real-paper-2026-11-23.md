# RAG evaluation (live-model-api)

Small manually annotated single-real-paper smoke set, not a public held-out benchmark. Pattern and refusal checks are heuristics; gold quote citation matches are not semantic entailment. Equivalent unannotated passages may be missed. Latencies exclude shared embedding and are not production percentiles.

Local exact cosine search with production PDF/chunk/prompt/citation code; excludes hosted pgvector ANN, auth, network streaming and browser rendering. Candidate retrieval only; generation evaluated on baseline only.

| Configuration | Recall@K | MRR | Answer pattern | Refusal | Citation IDs | Gold evidence precision |
|---|---:|---:|---:|---:|---:|---:|
| baseline-k5-t060 | 0.458 | 0.500 | 0.250 | 1.000 | 1.000 | 0.750 |
| candidate-k3-t040 | 0.833 | 0.694 | N/A | N/A | N/A | N/A |

## Failure attribution
- **baseline-k5-t060**: retrieval_miss=6, evidence_underuse=2, pass=7, retrieval_partial=1
- **candidate-k3-t040**: not_evaluated=16

Dataset SHA-256: eb91b30476f6b2e45d81b907d675c27c2441822d5cf8d2a3dae2cb5db0e9803a
Embedding: BAAI/bge-m3; LLM: Qwen/Qwen2.5-7B-Instruct

Review JSON rows for wrong answers, missed evidence, false refusals and invalid references before claiming quality gains.
