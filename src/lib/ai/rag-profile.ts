/** Experimental profile must be explicitly enabled; benchmark gains alone do not promote it. */
const configured = process.env.RAG_PROFILE;
export const RAG_PROFILE = configured === "expanded" || configured === "hybrid" || configured === "hybrid-rerank" ? configured : "baseline";
