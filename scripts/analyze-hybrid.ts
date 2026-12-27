import {readFile,writeFile} from 'node:fs/promises';

async function main(){
  const reportPath=process.argv[2]||'eval/reports/hybrid-heldout-2026-11-23.json';
  const report=JSON.parse(await readFile(reportPath,'utf8'));
  const rows=report.rows as {id:string;variant:string;answerable:boolean;answer_pattern_pass:boolean|null;recall_at_k:number|null;candidate_evidence_recall:number|null;answer:string|null;error:string|null;usage:{input_tokens:number|null};timings:{total_ms:number};sources:{citation_id:string;content:string;rerank_score?:number}[]}[];
  const variants=report.summaries.map((s:{variant:string})=>s.variant) as string[];
  const byVariant=Object.fromEntries(variants.map(v=>[v,new Map(rows.filter(r=>r.variant===v).map(r=>[r.id,r]))]));
  const baseline=byVariant['dense-wide'];const candidate=byVariant['hybrid-rerank'];
  const improved=[...candidate].filter(([id,r])=>r.answer_pattern_pass&&!baseline.get(id)?.answer_pattern_pass).map(([id])=>id);
  const regressed=[...candidate].filter(([id,r])=>r.answer_pattern_pass===false&&baseline.get(id)?.answer_pattern_pass).map(([id])=>id);
  const cases=rows.filter(r=>r.variant==='hybrid-rerank'&&r.answerable&&r.answer_pattern_pass===false).map(r=>({
    id:r.id,question:report.rows.find((x:{id:string})=>x.id===r.id).question,
    primary:r.error?'model_error':r.candidate_evidence_recall===0?'candidate_miss':r.recall_at_k===0?'rerank_or_score_filter_loss':r.recall_at_k!<1?'partial_evidence':'generation_or_scoring',
    candidate_evidence_recall:r.candidate_evidence_recall,final_evidence_recall:r.recall_at_k,answer:r.answer,
  }));
  const common=[...candidate.keys()].filter(id=>candidate.get(id)?.usage.input_tokens!==null&&baseline.get(id)?.usage.input_tokens!==null);
  const p=(values:number[],probability:number)=>values.sort((a,b)=>a-b)[Math.ceil(values.length*probability)-1];
  const comparison={
    report:reportPath,protocol_sha256:report.protocol_sha256,dataset_sha256:report.dataset_sha256,
    rule_based_recoveries_vs_dense_wide:improved,rule_based_regressions_vs_dense_wide:regressed,
    unresolved:cases,
    common_generation_subset:{count:common.length,dense_wide_p50_ms:p(common.map(id=>baseline.get(id)!.timings.total_ms),.5),hybrid_rerank_p50_ms:p(common.map(id=>candidate.get(id)!.timings.total_ms),.5)},
    calls:report.actual_calls.reduce((acc:Record<string,{requests:number;input_tokens:number;output_tokens:number}>,call:{kind:string;input_tokens:number|null;output_tokens:number|null})=>{
      acc[call.kind]??={requests:0,input_tokens:0,output_tokens:0};acc[call.kind].requests++;acc[call.kind].input_tokens+=call.input_tokens??0;acc[call.kind].output_tokens+=call.output_tokens??0;return acc;
    },{}),
    caveat:'Diagnostic labels are based on frozen exact-quote/regex scoring. A later source review flags sbert-04 as a synonym-related false negative; frozen headline scores are not changed. Candidate-to-final loss may combine rerank position and score filtering unless the final list is empty.',
  };
  const output=reportPath.replace(/\.json$/,'-analysis.json');
  await writeFile(output,JSON.stringify(comparison,null,2)+'\n');console.log('Analysis:',output);
}
main().catch(()=>{console.error('Cannot analyze hybrid report');process.exitCode=1;});
