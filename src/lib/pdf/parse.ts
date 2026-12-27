import pdfParse from "pdf-parse";

/**
 * PDF 文本提取结果
 */
export interface ParsedPdf {
  /** 提取的完整文本 */
  text: string;
  /** PDF 总页数 */
  pageCount: number;
  /** 物理页码（从 1 开始），包含空白页；偏移基于规范化后的全文。 */
  pages: PdfPage[];
  /** PDF 元信息 */
  info: {
    title?: string;
    author?: string;
    subject?: string;
    keywords?: string;
    creator?: string;
    producer?: string;
    creationDate?: Date;
    modDate?: Date;
  };
}

export interface PdfPage {
  page: number;
  text: string;
  startChar: number;
  endChar: number;
}

/**
 * 从 Buffer 中提取 PDF 文本
 *
 * @param buffer - PDF 文件的原始字节数据
 * @returns 解析后的文本和元信息
 */
export async function parsePdfBuffer(buffer: Buffer): Promise<ParsedPdf> {
  // pdf-parse 的类型声明仅写 Buffer，底层 PDF.js 也接受 Uint8Array。
  // 请求中的 Buffer 可能共享更大的 ArrayBuffer；复制为纯 Uint8Array 避免偏移问题。
  const parseBytes = pdfParse as unknown as (
    dataBuffer: Uint8Array,
    options: { pagerender: (page: { getTextContent: (options: object) => Promise<{ items: { str: string; transform: number[] }[] }> }) => Promise<string> }
  ) => ReturnType<typeof pdfParse>;
  const pageTexts: string[] = [];
  let renderError: unknown;
  const data = await parseBytes(Uint8Array.from(buffer), {
    async pagerender(page) {
      try {
        const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
        let previousY: number | undefined;
        let text = "";
        for (const item of content.items) {
          const y = item.transform[5];
          if (previousY !== undefined && y !== previousY) text += "\n";
          text += item.str;
          previousY = y;
        }
        text = text.replace(/\x00/g, "").replace(/\r\n?/g, "\n").trim();
        pageTexts.push(text);
        return text;
      } catch (error) {
        // pdf-parse otherwise silently turns a failed page into empty text.
        renderError = error;
        throw error;
      }
    },
  });
  if (renderError || pageTexts.length !== data.numpages) throw new Error("PDF 页面文本提取失败，未发布不完整索引");
  let offset = 0;
  const pages = pageTexts.map((text, index) => {
    const result = { page: index + 1, text, startChar: offset, endChar: offset + text.length };
    offset += text.length + 2;
    return result;
  });

  return {
    text: pageTexts.join("\n\n"),
    pageCount: data.numpages,
    pages,
    info: {
      title: data.info?.Title,
      author: data.info?.Author,
      subject: data.info?.Subject,
      keywords: data.info?.Keywords,
      creator: data.info?.Creator,
      producer: data.info?.Producer,
      creationDate: data.info?.CreationDate,
      modDate: data.info?.ModDate,
    },
  };
}
