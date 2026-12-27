import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { createHash } from "node:crypto";
import type { PdfPage } from "./parse";

/**
 * 文本分块结果
 */
export interface TextChunk {
  /** 分块序号（从 0 开始） */
  index: number;
  /** 分块文本内容 */
  content: string;
  /** 完整 SHA-256，用于追踪原文版本；不代表上传去重。 */
  contentHash: string;
  /** 元信息 */
  metadata: {
    /** 起始字符位置 */
    startChar: number;
    /** 结束字符位置 */
    endChar: number;
    page?: number;
    pageStartChar?: number;
    pageEndChar?: number;
  };
}

/**
 * 配置选项
 */
export interface ChunkOptions {
  /** 每个分块的最大字符数 */
  chunkSize?: number;
  /** 相邻分块的重叠字符数 */
  chunkOverlap?: number;
}

/**
 * 将文本分割为语义连贯的块
 *
 * 使用 RecursiveCharacterTextSplitter：
 * - 优先在段落/句子边界处分割
 * - 每个块约 1000 字符，重叠 200 字符
 * - 保留上下文连贯性
 *
 * @param text - 待分块的文本
 * @param options - 分块配置
 * @returns 文本块数组
 */
export async function chunkText(
  text: string,
  options: ChunkOptions = {}
): Promise<TextChunk[]> {
  const {
    chunkSize = 1000,
    chunkOverlap = 200,
  } = options;

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize,
    chunkOverlap,
    separators: [
      "\n\n",   // 段落分隔
      "\n",     // 行分隔
      ". ",     // 英文句号 + 空格
      "。",     // 中文句号
      "? ",     // 问号 + 空格
      "？",     // 中文问号
      "! ",     // 感叹号 + 空格
      "！",     // 中文感叹号
      "; ",     // 分号 + 空格
      "；",     // 中文分号
      " ",      // 空格
      "",       // 字符级分割（最后手段）
    ],
  });

  const documents = await splitter.createDocuments([text]);

  let previousStart = -1;
  let previousEnd = 0;
  return documents.map((doc, index) => {
    const content = doc.pageContent;
    const start = text.indexOf(content, Math.max(previousStart + 1, previousEnd - chunkOverlap));
    if (start < 0) throw new Error("无法定位文本块原文，停止发布错误引用");
    previousStart = start;
    previousEnd = start + content.length;
    const contentHash = createHash("sha256").update(content).digest("hex");

    return {
      index,
      content,
      contentHash,
      metadata: {
        startChar: start,
        endChar: previousEnd,
      },
    };
  });
}

/** 不跨页分块，页码始终指向 PDF 的物理页，而非印刷页码。 */
export async function chunkPdfPages(pages: PdfPage[], options: ChunkOptions = {}): Promise<TextChunk[]> {
  const result: TextChunk[] = [];
  for (const page of pages) {
    for (const chunk of await chunkText(page.text, options)) {
      result.push({ ...chunk, index: result.length, metadata: {
        page: page.page,
        pageStartChar: chunk.metadata.startChar, pageEndChar: chunk.metadata.endChar,
        startChar: page.startChar + chunk.metadata.startChar,
        endChar: page.startChar + chunk.metadata.endChar,
      } });
    }
  }
  return result;
}

export default chunkText;
