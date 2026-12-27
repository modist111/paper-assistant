# RAG evaluation (live-model-api)

Small manually annotated smoke set (see dataset_kind), not a public held-out benchmark. Pattern and refusal checks are heuristics; gold quote citation matches are not semantic entailment. Latencies exclude shared embedding and are not production percentiles.

Local exact cosine search with production PDF/chunk/prompt/citation code; excludes hosted pgvector ANN, auth, network streaming and browser rendering. Each live variant evaluates generation; seed and expanded-context metrics are separate. Ablations share the same embedding vectors and decoding settings. No human truth judge.

| Configuration | Recall@K | MRR | Answer pattern | Refusal | Citation IDs | Gold evidence precision |
|---|---:|---:|---:|---:|---:|---:|
| baseline | 0.458 | 0.500 | 0.250 | 1.000 | 1.000 | 0.750 |
| threshold-only | 0.833 | 0.694 | 0.500 | 0.750 | 1.000 | 0.318 |
| context-only | 0.583 | 0.417 | 0.417 | 1.000 | 1.000 | 0.818 |
| prompt-only | 0.458 | 0.500 | 0.333 | 1.000 | 1.000 | 0.750 |
| optimized | 0.833 | 0.576 | 0.500 | 1.000 | 1.000 | 0.533 |

## Failure attribution
- **baseline**: retrieval_miss=6, evidence_underuse=2, pass=7, retrieval_partial=1
- **threshold-only**: retrieval_miss=2, evidence_underuse=4, pass=9, model_error=1
- **context-only**: retrieval_miss=5, evidence_underuse=2, pass=9
- **prompt-only**: retrieval_miss=6, evidence_underuse=1, pass=8, retrieval_partial=1
- **optimized**: retrieval_miss=2, evidence_underuse=3, pass=10, model_error=1

Dataset SHA-256: eb91b30476f6b2e45d81b907d675c27c2441822d5cf8d2a3dae2cb5db0e9803a
Embedding: BAAI/bge-m3; LLM: Qwen/Qwen2.5-7B-Instruct

Review JSON rows for wrong answers, missed evidence, false refusals and invalid references before claiming quality gains.
