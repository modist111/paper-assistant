# Hybrid retrieval held-out experiment

Real SQL 001-004 in local PGlite/pgvector with authenticated RLS. Exact per-paper vector search and PostgreSQL FTS, real API embedding/rerank/generation. Latency includes measured query embedding + local SQL + network rerank + full nonstream answer; excludes document ingestion, browser, hosted DB RTT and production concurrency. Shared query embedding charged once, assigned equally to each variant's per-query timing. One observation per question/variant, nearest-rank sample p95, not production SLA.

Documents are separate from development Lost-in-the-Middle/synthetic set; annotations and parameters frozen before test output inspection. Known papers may be in model pretraining, so this is pipeline-level held-out validation, not model-training independence.

| Variant | Evidence recall | MRR | Strict pattern pass | Refusal | Citation evidence precision | Errors | Total p50 ms | Rerank p50 ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| dense-baseline | 25.0% | 0.229 | 20.8% | 100.0% | 60.0% | 0 | 167 | 0 |
| dense-wide | 70.8% | 0.569 | 50.0% | 100.0% | 45.9% | 0 | 1232 | 0 |
| hybrid | 58.3% | 0.441 | 45.8% | 100.0% | 36.1% | 0 | 1245 | 0 |
| hybrid-rerank | 79.2% | 0.691 | 66.7% | 100.0% | 70.4% | 0 | 1533 | 433 |

Published list-price estimate of known actual calls: CNY 0; calls with unknown usage/price: 0.

All raw answers, evidence, usage and errors are retained in JSON. No human correctness claim is implied by pattern scores.
