# AI 论文阅读助手 (Research Paper Assistant)

[![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3.4-38bdf8?logo=tailwind-css)](https://tailwindcss.com/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%2Bpgvector-3ecf8e?logo=supabase)](https://supabase.com/)

一个基于 **RAG（检索增强生成）** 的学术论文智能问答 Web 应用。上传 PDF 论文后，AI 自动解析、分块、向量化，然后你可以用自然语言对论文内容进行提问，获得回答及可展开核对的原文引用。


系统通过 SSE 返回答案和证据编号，引用可打开对应 PDF 物理页。索引由 PostgreSQL 队列和独立 Worker 处理，支持租约接管、失败重试与事务发布。

在 3 篇未参与调参的论文上，使用 30 道题做四组对照。相比宽召回纯向量，混合检索加 BGE 重排将有答案题的规则关键点通过率从 **50.0%（12/24）** 提升到 **66.7%（16/24）**，标注证据 Recall@5 从 **70.8%** 提升到 **79.2%**。重排是可选配置，结果来自小规模规则评测。

[四组对照结果](eval/reports/hybrid-heldout-2026-11-23.md) · [逐题记录](eval/reports/hybrid-heldout-2026-11-23.json) · [实验设置和失败案例](docs/hybrid-rerank-validation.md)

## 功能演示

```
┌─────────────────────────────────────────────────────────┐
│  📄 上传 PDF 论文                                       │
│  ↓                                                      │
│  🔍 自动文本提取 → 文本分块 → 向量索引 (1024d)           │
│  ↓                                                      │
│  💬 自然语言问答                                        │
│  "这篇论文的核心贡献是什么？"                             │
│  "论文使用了什么方法？有什么局限性？"                     │
│  ↓                                                      │
│  🤖 AI 回答 + 📎 来源引用（带相似度评分）                │
│  "根据论文片段1和片段3，该论文的主要贡献是..."            │
└─────────────────────────────────────────────────────────┘
```

### 核心特性

- **📄 PDF 解析** — 自动提取文本，支持学术论文（文字型 PDF）
- **🧠 文本分块** — RecursiveCharacterTextSplitter 按段落和句子边界分块
- **🔢 向量检索** — BAAI/bge-m3 + pgvector，按余弦相似度搜索
- **💬 流式问答** — Qwen2.5-7B-Instruct 生成，SSE 流式响应
- **📎 来源引用** — 统一证据编号、完整原文、物理页码与私有 PDF 跳转（旧论文需重新索引）
- **🔄 多轮对话** — 支持对话历史上下文，可追问、深入探讨
- **🎨 现代 UI** — Tailwind CSS + shadcn/ui，支持亮色/暗色主题

## 技术架构

```
┌─────────────────────────────────────────────────┐
│                    Browser                       │
│   PaperList │ PdfUploader │ ChatInterface (SSE)  │
└──────────────────────┬──────────────────────────┘
                       │ HTTP / SSE
┌──────────────────────▼──────────────────────────┐
│               Next.js 15 Server                  │
│   /api/upload  │  /api/papers  │  /api/chat     │
│        │              │              │           │
│   ┌────┴──────────────┴──────────────┴────┐      │
│   │           Lib Layer                    │      │
│   │  parse → chunk → embed → retrieve →   │      │
│   │  generate (RAG Pipeline)              │      │
│   └────────────────┬──────────────────────┘      │
└────────────────────┼─────────────────────────────┘
                     │
     ┌───────────────┼───────────────┐
     ▼               ▼               ▼
┌─────────┐  ┌──────────────┐  ┌──────────────┐
│ Supabase│  │  Supabase    │  │ 硅基流动 API  │
│PostgreSQL│  │  Storage     │  │    Qwen      │
│+pgvector│  │  (PDFs)      │  │   bge-m3     │
└─────────┘  └──────────────┘  └──────────────┘
```

### 技术栈

| 层 | 技术 | 用途 |
|---|---|---|
| 框架 | Next.js 15 (App Router) | React Server Components, Route Handlers |
| 语言 | TypeScript (strict) | 全栈类型安全 |
| 样式 | Tailwind CSS 3.4 + shadcn/ui | 设计系统 & UI 组件 |
| 数据库 | Supabase (PostgreSQL + pgvector) | 结构化数据 + 向量存储 |
| 文件存储 | Supabase Storage | PDF 文件安全存储 |
| LLM | Qwen/Qwen2.5-7B-Instruct（硅基流动示例） | RAG 问答生成（可配置兼容 API） |
| Embedding | BAAI/bge-m3（硅基流动示例） | 1024 维文本向量化 |
| PDF 解析 | pdf-parse | 纯 JS PDF 文本提取 |
| 分块 | @langchain/textsplitters | RecursiveCharacterTextSplitter |

### RAG 流水线

```
📥 索引阶段（上传时执行一次）：
  PDF → pdf-parse 提取文本
      → RecursiveCharacterTextSplitter (chunk_size=1000, overlap=200)
      → BAAI/bge-m3 向量化 (1024d)
      → pgvector 存储 (IVFFlat 索引)

💬 问答阶段（每次提问执行）：
  用户问题 → BAAI/bge-m3 向量化
           → pgvector cosine 相似度搜索 (topK=5, threshold=0.6)
           → 拼接上下文 + 构建 RAG System Prompt
           → Qwen2.5-7B-Instruct 流式生成 (temperature=0)
           → SSE 流式返回答案 + 来源引用
```

## 项目结构

```
paper-assistant/
├── src/
│   ├── app/                        # Next.js App Router
│   │   ├── layout.tsx              # 根布局（导航框架）
│   │   ├── page.tsx                # 首页（Hero + 特性卡片）
│   │   ├── globals.css             # Tailwind + CSS 变量 + 暗色主题
│   │   ├── upload/page.tsx         # 上传页面
│   │   ├── papers/
│   │   │   ├── page.tsx            # 论文库列表
│   │   │   └── [id]/page.tsx       # 论文详情 + 处理状态轮询
│   │   ├── chat/[paperId]/page.tsx # 聊天问答页
│   │   └── api/
│   │       ├── upload/route.ts     # POST PDF 上传 + 后台索引
│   │       ├── papers/
│   │       │   ├── route.ts        # GET 列表（旧 POST 已禁用）
│   │       │   └── [id]/route.ts   # GET 详情 / DELETE 删除
│   │       └── chat/route.ts       # POST RAG 流式问答 (SSE)
│   ├── components/
│   │   ├── ui/                     # shadcn/ui 基础组件
│   │   ├── layout/                 # AppHeader / AppSidebar
│   │   ├── pdf/                    # PdfUploader（拖拽上传）
│   │   ├── chat/                   # ChatInterface / ChatMessage / ChatInput / SourceCitation
│   │   └── paper/                  # PaperCard / PaperDeleteDialog
│   ├── lib/
│   │   ├── supabase/               # Supabase 客户端 (browser / server / admin)
│   │   ├── ai/                     # RAG 核心: embed / retrieve / generate
│   │   ├── pdf/                    # PDF 处理: parse / chunk / index
│   │   └── utils.ts                # cn() / formatFileSize() / formatDate()
│   ├── hooks/
│   │   └── use-chat.ts             # 聊天状态管理 + SSE 流解析
│   └── types/
│       └── index.ts                # 全栈共享类型定义
├── supabase/
│   ├── migrations/
│   │   └── 001_init.sql            # 数据库建表 + pgvector + RLS
│   └── SETUP.md                    # 全新数据库初始化与手动验收
├── tests/                          # API 权限、PostgreSQL 事务和 PDF 回归测试
├── .github/workflows/ci.yml        # lint、类型检查和生产构建
├── CLAUDE.md                       # AI 辅助开发文档
└── 配置文件 (package.json, tsconfig, tailwind, etc.)
```

## 快速开始

### 前置要求

- Node.js 22（CI 使用的版本）
- npm
- [Supabase](https://supabase.com) 账号（免费 tier 即可）
- 硅基流动 API Key（用于示例中的聊天和 Embedding）

### 1. 克隆项目

```bash
git clone https://github.com/modist111/paper-assistant.git
cd paper-assistant
npm ci
```

### 2. 配置 Supabase

1. 在 [Supabase Dashboard](https://supabase.com/dashboard) 创建全新项目
2. 在 SQL Editor 中依次执行 `supabase/migrations/001_init.sql`、`002_auth_and_index_jobs.sql` 和 `003_citation_reindex.sql`
3. 在 Storage 中创建名为 `papers` 的 Bucket（设为私有）
4. 在 Project Settings → API 中复制 `URL`、`anon key`、`service_role key`
5. 按 [Supabase 设置与验收指南](supabase/SETUP.md)核对数据库和演示模式限制

### 3. 配置环境变量

```bash
cp .env.local.example .env.local
# 编辑 .env.local，填入真实凭证
```

必需变量：

```env
LLM_API_KEY=sk-你的硅基流动密钥
LLM_API_BASE_URL=https://api.siliconflow.cn/v1
LLM_MODEL=Qwen/Qwen2.5-7B-Instruct
EMBEDDING_API_KEY=sk-你的硅基流动密钥
EMBEDDING_API_BASE_URL=https://api.siliconflow.cn/v1
EMBEDDING_MODEL=BAAI/bge-m3
EMBEDDING_DIMENSIONS=1024
NEXT_PUBLIC_SUPABASE_URL=https://你的项目.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=你的anon key
SUPABASE_SERVICE_ROLE_KEY=你的service role key
```

仅在本地的 .env.local 填写真正的密钥，绝不提交此文件。初始化 SQL 与示例配置
均使用 1024 维；若改用 text-embedding-3-small，须在全新数据库初始化前同时把
SQL 中的向量列和搜索函数参数改为 VECTOR(1536)，并设置 EMBEDDING_DIMENSIONS=1536。
已有向量不能仅靠修改维度或模型名复用，需要先备份并重新索引。

### 4. 启动

```bash
npm run dev
# 访问 http://localhost:3000
```

另开终端执行 `npm run worker`。worker 定期领取数据库任务，负责自动重试和进程中断后的恢复；
`after()` 只负责尽快触发首轮处理，不是持久队列的替代品。
首次使用访问 `/login` 注册或登录 Supabase Auth 账号；若项目启用邮箱确认，先完成邮件验证再登录。
已有无归属演示论文会保留在数据库中，但不会自动分配给新账号；详见 [部署指南](supabase/SETUP.md)。

### 5. 验证

```bash
npm run lint
npm run type-check
npm test
npm run build
```

GitHub Actions 在每次推送和 PR 上运行相同检查，使用无权限的占位配置，
不访问你的 Supabase 项目或模型服务。端到端验收需要自行配置真实密钥；
按 [Supabase 设置与验收指南](supabase/SETUP.md)上传文字型 PDF、等待 `ready`，
再提问并检查回答与引用。不能提取文本的 PDF 应进入 `error` 状态。

## RAG 评测与真实引用

新索引按 PDF 物理页保存证据。回答中的 `[S1]` 与证据卡片一致，可展开完整原文并通过所有者检查后的私有链接打开原页；编号检查不等于事实核验。旧论文执行 003 迁移后，可在详情点击“重新索引页码”。

```bash
npm run eval:rag -- --offline  # 无模型调用，仅验证流程
npm run eval:rag -- --live     # 使用本机模型配置，产生调用费用
```

提供两组独立标注：3 份 CC0 合成文档的 24 问，以及 CC-BY 4.0 真实论文《Lost in the Middle》的 16 问。报告逐题记录召回、答案关键点、拒答、引用及错误。首轮默认配置在真实论文集 Recall@5 为 45.8%、关键点检查为 25.0%，合成集分别为 72.2%/66.7%；保留失败案例，不将小集成绩当作通用准确率。候选检索参数单独对照，不据此自动改线上配置。

运行方式、指标口径、限制和失败分析见 [评测与引用说明](docs/rag-evaluation-and-citations.md)，可审查的原始结果见 [真实论文结果](eval/reports/real-paper-2026-11-23.json) 和 [合成集结果](eval/reports/baseline-2026-11-23.json)。

失败归因和优化对照见 [失败归因记录](docs/rag-failure-attribution.md)。`RAG_PROFILE=baseline` 保留默认行为；`expanded` 是可切换实验配置，小集召回改善但引用精度有退化，因此未提升为默认。可运行 `npm run eval:ablation -- --dataset eval/real-paper-dataset.json --output eval/reports/my-ablation.json` 复验。

## 混合检索、重排序与独立验证

新增 PostgreSQL FTS + pgvector + RRF 候选融合，以及 BAAI/bge-reranker-v2-m3 重排序。004 迁移保留用户RLS和单论文归属约束；`RAG_PROFILE=hybrid` / `hybrid-rerank` 可选，默认仍为baseline。

在此前未参与调参的DPR、FiD、Sentence-BERT三篇论文上冻结30问，比较四组（相同提示词、生成模型、Top5与预算）。宽召回纯向量的关键点通过率为50.0%，直接RRF混合为45.8%，混合加重排为66.7%；不能把放宽阈值的收益都归给重排。新增重排请求的样本P50为433毫秒；共同生成问题的完整耗时P50增加约580毫秒。当前非Pro公开价格估算为¥0，同时保存169次应用层API调用的返回token账本。

完整的收益、退化、成本口径、未解决题和面试讲法见 [独立验证说明](docs/hybrid-rerank-validation.md)，[原始报告](eval/reports/hybrid-heldout-2026-11-23.json)、[冻结协议](eval/hybrid-protocol.json) 与 [论文署名](eval/papers/heldout/ATTRIBUTION.md)均可审查。规则评分、三篇论文和单次测量不能替代独立人工审核或生产压测。

```bash
npm run eval:hybrid -- --offline
npm run eval:hybrid -- --live --output eval/reports/my-heldout.json
npm run eval:hybrid:analyze -- eval/reports/my-heldout.json
```

## 设计亮点

### 1. 分层架构

六层清晰分层：表现层 → 组件层 → Hooks 层 → API 层 → Lib 层 → 基础设施层。每层职责单一，依赖方向清晰。

### 2. Server Component 默认策略

页面按交互需求使用 Server Component 和 Client Component；上传和聊天界面在客户端维护状态。

### 3. 流式体验

问答 API 使用 SSE（Server-Sent Events）协议，先推送引用来源，再逐 token 推送回答。用户无需等待完整响应。

### 4. 异步索引

PDF 和索引任务元数据在同一数据库事务中创建，上传返回 201 后由 worker 处理。
任务采用两分钟租约、30 秒心跳和令牌校验；超时任务可以重新领取，单轮最多尝试三次。
成功时在一个事务中替换全部文本块并标记 ready，失败时不会发布半成品。
前端展示当前步骤和进度，并支持处理失败或中断后的“重新处理”。

### 5. 身份与数据隔离

- Supabase Auth 通过服务端 getUser() 验证身份，每个论文 API 固定过滤 user_id
- 向量检索使用用户会话和 RLS；后台任务写入函数仅允许 service_role 执行
- 关闭浏览器对论文和向量的直接写入权限，防止篡改归属、状态和 Storage 路径
- 文件类型和大小双重验证（前端 + 后端）
- Storage Bucket 设为非公开

实现细节、已验证场景和面试问答见 [安全与索引可靠性](docs/security-and-indexing.md)。
这版提供应用身份隔离和任务恢复；公网部署还需按实际流量设置网关限流、配额与监控。

## 许可证

MIT
