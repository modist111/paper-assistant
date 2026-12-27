# RAG evaluation (live-model-api)

Small manually annotated smoke set (see dataset_kind), not a public held-out benchmark. Pattern and refusal checks are heuristics; gold quote citation matches are not semantic entailment. Latencies exclude shared embedding and are not production percentiles.

Local exact cosine search with production PDF/chunk/prompt/citation code; excludes hosted pgvector ANN, auth, network streaming and browser rendering. Each live variant evaluates generation; seed and expanded-context metrics are separate. Ablations share the same embedding vectors and decoding settings. No human truth judge.

| Configuration | Recall@K | MRR | Answer pattern | Refusal | Citation IDs | Gold evidence precision |
|---|---:|---:|---:|---:|---:|---:|
| baseline | 0.722 | 0.722 | 0.722 | 1.000 | 1.000 | 0.867 |
| optimized | 1.000 | 0.963 | 0.833 | 1.000 | 0.967 | 0.567 |

## Failure attribution
- **baseline**: pass=19, retrieval_miss=5
- **optimized**: pass=21, evidence_underuse=2, model_error=1

Dataset SHA-256: d75ca37629be91f444d814837b89cb84e6dead0ee11d7fe9b10ec07183672a5f
Embedding: BAAI/bge-m3; LLM: Qwen/Qwen2.5-7B-Instruct

Review JSON rows for wrong answers, missed evidence, false refusals and invalid references before claiming quality gains.
