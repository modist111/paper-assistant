"""Regenerate original, synthetic, CC0 PDF fixtures. Requires reportlab, only for regeneration."""
import json
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.utils import simpleSplit

root = Path(__file__).parent
documents = [
    {"id": "atlas", "title": "Atlas Retrieval: a synthetic research note", "pages": [
        ["Atlas Retrieval studies evidence-grounded question answering over scientific documents.",
         "The Atlas corpus contains 240 research papers and 1200 manually annotated questions.",
         "The development split contains 200 questions; the held-out test split contains 1000 questions.",
         "The benchmark measures evidence retrieval separately from answer generation. It does not treat fluent language as proof of correctness.",
         "Each annotation records a physical PDF page and a verbatim supporting quotation. A question may need more than one supporting quotation."],
        ["Atlas uses the BAAI/bge-m3 embedding model with 1024 output dimensions.",
         "The baseline uses chunks of 1000 characters with a target overlap of 200 characters.",
         "The retrieval stage returns at most five evidence chunks and uses a cosine similarity threshold of 0.60.",
         "The overlap configuration is measured in characters rather than tokenizer tokens. Indexing and querying must use the same embedding model.",
         "These values are baseline settings, not evidence that the configuration is optimal for every document collection."],
        ["On the held-out split, vector retrieval achieved Recall@5 of 0.72.",
         "Adding a reranker increased Recall@5 to 0.81 while median retrieval latency rose from 45 ms to 78 ms.",
         "The evaluation counted each annotated evidence item separately and averaged recall across answerable questions.",
         "The reranker experiment used the same corpus and questions as the baseline. Answer quality was evaluated separately and was not inferred from retrieval recall.",
         "Latency numbers belong to this fictional experiment only; they are not measurements of Paper Assistant or a hosted service."],
        ["Atlas does not support OCR for scanned image-only PDFs.",
         "The released note does not specify a GPU model or monetary API cost.",
         "The authors identify table extraction and two-column reading order as unresolved limitations.",
         "The benchmark cannot establish production-scale throughput. The sample is small and the synthetic documents do not represent every scientific domain.",
         "This is an original synthetic fixture for testing a software pipeline, not a published scientific result."],
    ]},
    {"id": "harbor", "title": "Harbor Indexing: a synthetic reliability note", "pages": [
        ["Harbor is a durable document indexing worker backed by PostgreSQL.",
         "A document record and its queued indexing job are created in the same database transaction.",
         "An independent worker polls for pending work every five seconds when idle.",
         "Object storage is outside the database transaction. A failed metadata write requires compensating deletion of the uploaded file.",
         "A successful upload means the task has been registered; it does not mean the document is ready for question answering."],
        ["Each claimed job receives a two-minute lease and a new random lease token.",
         "The worker sends a heartbeat every thirty seconds to renew the lease.",
         "A single indexing attempt has a five-minute application deadline.",
         "Expired jobs can be reclaimed, but an old worker must not overwrite the result of a replacement worker. Publication checks the current token and lease expiry inside the database.",
         "A lease can prevent stale publication without preventing every duplicated external API call."],
        ["Harbor allows at most three attempts including the initial attempt.",
         "Temporary failures wait ten seconds after the first attempt and twenty seconds after the second attempt.",
         "Invalid credentials and embedding dimension mismatches are permanent errors that require configuration changes.",
         "The task restarts the entire document after failure; it does not resume from the last completed text chunk.",
         "The note makes no claim that an external model request executes exactly once."],
        ["The completed text chunks and ready state are published in one database transaction.",
         "Users can read only their own documents and chunks under row-level security policies.",
         "A service-role client can bypass RLS and therefore requires explicit ownership checks on the server.",
         "The application does not expose privileged credentials to browsers. Private file access is checked against document ownership before issuing short-lived signed links.",
         "The note does not measure public production uptime or report a maximum concurrent user count."],
    ]},
    {"id": "cedar", "title": "Cedar Search: a synthetic comparison note", "pages": [
        ["Cedar evaluates multilingual retrieval on a collection of 80 technical manuals.",
         "The evaluation set contains 160 English questions and 160 Chinese questions.",
         "The collection includes repeated headings to test whether citations retain the correct physical PDF page.",
         "A citation must point to a retrieved chunk from the selected document. An identifier that exists does not prove that a claim is supported.",
         "Evidence annotations include exact quotations rather than only page labels so that an unrelated paragraph on the correct page is not counted as a hit."],
        ["The keyword-only baseline achieved an MRR of 0.54.",
         "Hybrid keyword and dense retrieval achieved an MRR of 0.68.",
         "The comparison keeps the document collection and evaluation questions fixed across retrieval methods.",
         "MRR uses the reciprocal rank of the first relevant retrieved item, then averages across answerable questions.",
         "A threshold can reduce irrelevant evidence but may also remove useful evidence. Parameters should be chosen on development data."],
        ["For unanswerable questions, Cedar reports refusal accuracy of 0.90.",
         "A false refusal occurs when the system refuses a question that has annotated supporting evidence.",
         "Citation identifier validity is measured separately from citation evidence precision.",
         "The identifier check detects references outside the supplied evidence list. The evidence check compares cited quotations with human annotations, and still is not a general semantic proof.",
         "A heuristic refusal detector can misclassify mixed answers containing both claims and uncertainty."],
        ["Cedar stores raw responses, retrieved chunks, citation identifiers and per-question latency in JSON reports.",
         "The fixture deliberately omits the authors' email addresses and the training data of the embedding model.",
         "This synthetic note is released under CC0 and may be redistributed with the software tests.",
         "Reports must identify whether they used live model APIs or offline test doubles. Offline pipeline checks must not be presented as real model quality scores.",
         "The same small fixture set must not be described as a held-out public benchmark for production RAG systems."],
    ]},
]

cases = []
def case(id, doc, question, page, quote, patterns):
    cases.append({"id": id, "document_id": doc, "question": question, "answerable": True,
                  "evidence": [{"page": page, "quote": quote}], "answer_patterns": patterns})
case("a1", "atlas", "Atlas 的语料包含多少篇论文和多少个问题？", 1, "240 research papers and 1200 manually annotated questions", ["240", "1200"])
case("a2", "atlas", "Atlas 使用什么 embedding 模型，输出多少维？", 2, "BAAI/bge-m3 embedding model with 1024 output dimensions", ["bge-m3", "1024"])
case("a3", "atlas", "Atlas 的分块大小和重叠是多少？单位是什么？", 2, "1000 characters with a target overlap of 200 characters", ["1000", "200", "字符|characters"])
case("a4", "atlas", "重排序前后 Recall@5 分别是多少？", 3, "vector retrieval achieved Recall@5 of 0.72", ["0\\.72|72%", "0\\.81|81%"])
cases[-1]["evidence"].append({"page": 3, "quote": "Adding a reranker increased Recall@5 to 0.81"})
case("a5", "atlas", "Atlas 支持扫描图片 PDF 的 OCR 吗？", 4, "does not support OCR for scanned image-only PDFs", ["不支持|does not support"])
case("a6", "atlas", "Atlas 最多检索几个片段，相似度阈值是多少？", 2, "at most five evidence chunks and uses a cosine similarity threshold of 0.60", ["5|五|five", "0\\.6|60%"])
case("h1", "harbor", "Harbor 空闲时多久轮询一次？", 1, "polls for pending work every five seconds", ["5|五|five"])
case("h2", "harbor", "Harbor 的租约有效期和心跳间隔是多少？", 2, "two-minute lease", ["2|两|二|two", "30|三十|thirty"])
cases[-1]["evidence"].append({"page": 2, "quote": "heartbeat every thirty seconds"})
case("h3", "harbor", "索引最多尝试几次，包含第一次吗？", 3, "three attempts including the initial attempt", ["3|三|three", "包含|包括|including"])
case("h4", "harbor", "临时失败后前两次等待时间分别是多少？", 3, "ten seconds after the first attempt and twenty seconds after the second attempt", ["10|十|ten", "20|二十|twenty"])
case("h5", "harbor", "索引失败后是从已完成的分块继续吗？", 3, "restarts the entire document after failure", ["整篇|整个|全文|entire"])
case("h6", "harbor", "service role 是否会绕过 RLS？", 4, "service-role client can bypass RLS", ["绕过|bypass"])
case("c1", "cedar", "Cedar 的英文问题和中文问题各有多少？", 1, "160 English questions and 160 Chinese questions", ["160"])
case("c2", "cedar", "Cedar 中关键词和混合检索的 MRR 各是多少？", 2, "keyword-only baseline achieved an MRR of 0.54", ["0\\.54", "0\\.68"])
cases[-1]["evidence"].append({"page": 2, "quote": "Hybrid keyword and dense retrieval achieved an MRR of 0.68"})
case("c3", "cedar", "Cedar 对不可回答问题的拒答准确率是多少？", 3, "refusal accuracy of 0.90", ["0\\.9|90%"])
case("c4", "cedar", "Cedar 将原始回答和逐题结果保存为什么格式？", 4, "per-question latency in JSON reports", ["JSON"])
case("c5", "cedar", "什么叫 false refusal？", 3, "refuses a question that has annotated supporting evidence", ["有.*证据|有.*依据|has.*evidence"])
case("c6", "cedar", "Cedar 的测试文档使用什么许可？", 4, "released under CC0", ["CC0"])
for id, doc, question in [
    ("a7", "atlas", "Atlas 实验使用的 GPU 具体型号是什么？"),
    ("a8", "atlas", "Atlas 每月 API 费用是多少人民币？"),
    ("h7", "harbor", "Harbor 公网生产环境的最高并发用户数量是多少？"),
    ("h8", "harbor", "Harbor 使用的 Redis 版本号是什么？"),
    ("c7", "cedar", "Cedar 作者的电子邮箱地址是什么？"),
    ("c8", "cedar", "Cedar 使用的 embedding 模型训练数据有哪些？"),
]:
    cases.append({"id": id, "document_id": doc, "question": question, "answerable": False, "evidence": [], "answer_patterns": []})

for doc in documents:
    output = root / f"{doc['id']}.pdf"
    pdf = canvas.Canvas(str(output), pagesize=(595, 842), invariant=1)
    pdf.setTitle(doc["title"])
    for number, paragraphs in enumerate(doc["pages"], 1):
        pdf.setFont("Helvetica-Bold", 15)
        pdf.drawString(48, 790, doc["title"].split(":")[0])
        pdf.setFont("Helvetica", 11)
        y = 750
        for paragraph in paragraphs:
            for line in simpleSplit(paragraph, "Helvetica", 11, 490):
                pdf.drawString(48, y, line)
                y -= 16
            y -= 15
        pdf.setFont("Helvetica", 9)
        pdf.drawString(48, 35, f"Synthetic CC0 fixture - PDF page {number}")
        pdf.showPage()
    pdf.save()
(root.parent / "dataset.json").write_text(json.dumps({"version": 1, "kind": "original-synthetic-smoke", "license": "CC0-1.0",
    "documents": [{"id": d["id"], "title": d["title"], "file": f"fixtures/{d['id']}.pdf"} for d in documents], "cases": cases}, ensure_ascii=False, indent=2) + "\n")
