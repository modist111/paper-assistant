# Source paper and annotations

`lost-in-the-middle.pdf` is an unmodified copy of:

Nelson F. Liu, Kevin Lin, John Hewitt, Ashwin Paranjape, Michele Bevilacqua, Fabio Petroni, and Percy Liang. 2024. **Lost in the Middle: How Language Models Use Long Contexts.** Transactions of the Association for Computational Linguistics, 12:157–173.

- Source and citation: https://aclanthology.org/2024.tacl-1.9/
- Original PDF: https://aclanthology.org/2024.tacl-1.9.pdf
- DOI: https://doi.org/10.1162/tacl_a_00638
- Copyright: © 2024 Association for Computational Linguistics.
- License: [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/), as stated on the PDF's first page.
- Downloaded: 2026-11-23. No modifications to the PDF. The authors and publisher do not endorse this project.

The 16 Chinese questions and evidence annotations in `../real-paper-dataset.json` were independently created for this project's smoke evaluation; they are not an official benchmark or annotations supplied by the paper's authors. These original annotations are CC0-1.0. They cover 12 answerable and 4 unanswerable questions. Physical PDF pages are used: PDF page 1 is printed page 157, page 3 is printed page 159, and page 5 is printed page 161.

Exact quote annotations are deliberately strict: an equivalent statement on another, unannotated page may still be semantically useful but is not counted as an annotated evidence hit. Pattern checks, refusal checks and this small single-paper set require human review before making general quality claims.

The synthetic PDFs under `../fixtures/` are original CC0-1.0 fixtures and are separate from this licensed paper. The repository's software remains under its root license.
