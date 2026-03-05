<div align="center">
  <h1>🧠 Context Router</h1>
  <p><strong>A blazingly fast, persistent memory proxy for AI coding assistants.</strong></p>

  [![License: FSL 1.1](https://img.shields.io/badge/License-FSL_1.1-blue.svg)](./LICENSE)
  [![Built with Bun](https://img.shields.io/badge/Bun-%23000000.svg?style=flat&logo=bun&logoColor=white)](https://bun.sh/)
  [![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
  [![pgvector](https://img.shields.io/badge/pgvector-336791?logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)
</div>

<br/>

Context Router acts as a local proxy between your IDE (Cursor, Copilot, Cline, Windsurf) and upstream LLMs (OpenAI, Anthropic). It seamlessly intercepts your chats, builds an infinite cross-session memory base, and invisibly injects relevant past context into your prompts.

No more copying and pasting old code, repeating architectural decisions, or reminding the AI how your project is structured. Context Router remembers it all for you.

---

## ✨ Core Features

- **Infinite Cross-Session Memory**: Pick up exactly where you left off weeks ago. The AI instantly retrieves prior architectural decisions and edge cases.
- **RRF Hybrid Search**: Combines Dense Vector Search (pgvector + Voyage AI) with Full-Text BM25 Search using Reciprocal Rank Fusion for unparalleled context retrieval accuracy.
- **Zero-Latency Injection**: Context is injected into the raw AI streams in under `150ms`. You won't even notice it's there.
- **Non-Blocking Background Ingestion**: Answers stream to your IDE immediately while contextual chunking, hashing, and database upserts happen silently in the background.
- **Model Context Protocol (MCP) Integration**: Ships with a fully integrated MCP server, allowing advanced agents (like Claude Desktop or Cline) to actively search, list, and manage memories directly.

---

## 🛠️ Technology Stack

Context Router is built for absolute maximum performance and developer experience using modern tools:

| Category | Technology | Why we chose it |
| :--- | :--- | :--- |
| **Runtime** | [**Bun**](https://bun.sh/) | Unmatched speed for high-throughput HTTP proxying and zero-config TypeScript execution. |
| **Framework** | [**Hono**](https://hono.dev/) | Ultrafast, lightweight, Edge-ready web framework with exceptional streaming support. |
| **Database** | [**PostgreSQL**](https://www.postgresql.org/) + [**pgvector**](https://github.com/pgvector/pgvector) | Battle-tested relational data combined with high-performance HNSW binary vector indexing. |
| **Embeddings** | [**Voyage AI**](https://www.voyageai.com/) | State-of-the-art embedding models deeply optimized for coding and technical text. |
| **Protocol** | [**MCP SDK**](https://modelcontextprotocol.io/) | Native integration for the Model Context Protocol, standardizing how AI interacts with local data. |

---

## 🏗️ Architecture Flow

How a request flows through Context Router:

1. **Intercept**: Your IDE sends a standard OpenAI `chat/completions` request to `localhost:3700`.
2. **Retrieve**: Context Router extracts the last user message, calls Voyage AI locally, and performs an RRF Hybrid Search against your Postgres database.
3. **Inject**: The most relevant, high-scoring memories are spliced invisibly into the system prompt.
4. **Proxy**: The customized payload is forwarded to your Upstream LLM (OpenAI/Anthropic).
5. **Stream**: The LLM's response streams back to your IDE in real-time.
6. **Ingest**: Once the stream completes, an async worker chunks the new conversation, extracts tool results, deduplicates content via SHA-256, and saves the new memory blocks to the database.

---

## 🚀 Quick Start (Zero-Friction Local Setup)

### Prerequisites
- [Docker](https://docs.docker.com/get-docker/) & Docker Compose
- [Bun](https://bun.sh/) (optional, if running outside Docker)
- A Voyage AI API Key (for embeddings)
- An Upstream LLM API Key (e.g., OpenAI)

### 1. Configuration
Create a `.env` file in the project root:
```env
# Your secret master key to protect your local proxy
CR_MASTER_KEY=my-super-secret-key-123

# Your LLM and Embedding Provider Keys
VOYAGE_AI_API_KEY=pa-xxx...
UPSTREAM_LLM_API_KEY=sk-proj-xxx...
UPSTREAM_LLM_BASE_URL=https://api.openai.com/v1

# Optional: Dedicated key for memory enrichment (Defaults to UPSTREAM_LLM_API_KEY)
ENRICHMENT_API_KEY=sk-proj-xxx...

# Postgres Configuration (handled by Docker)
POSTGRES_USER=postgres
POSTGRES_PASSWORD=postgres
POSTGRES_DB=context_router_ce
```

### 2. Start the Engine
Boot up the database and proxy server:
```bash
docker compose up -d
```
*Note: On your very first run, apply the database schema:*
```bash
docker compose exec -T db psql -U postgres -d context_router_ce < ./supabase/migrations/00001_ce_schema.sql
```

### 3. Connect your IDE
In your IDE's settings or AI extension configuration (like Cursor's advanced settings, or Cline's custom OpenAI endpoint):
- **Base URL:** `http://localhost:3700/v1`
- **API Key:** `my-super-secret-key-123` *(Must match your `CR_MASTER_KEY`)*

### 4. Enable the MCP Server (Recommended)
To allow your IDE to actively manage memories natively, run the initializer:
```bash
cd packages/mcp-server
bun install
bun run src/index.ts --init
```
*(When prompted for an API key, provide your `CR_MASTER_KEY`)*

This script automatically detects your IDEs (Cursor, Windsurf, Cline, Copilot, Zed) and configures them seamlessly without manual JSON editing.

---

## ⚖️ License

Context Router is licensed under the **[Functional Source License (FSL) 1.1](./LICENSE)**.

This means:
- **You are free** to read, modify, and use the software for your own internal purposes, personal projects, testing, and self-hosted environments.
- **You cannot** use it to create a competing commercial product (e.g., offering "Persistent Memory as a Service").
- **Rolling Open Source:** Exactly 2 years after each specific release, the license for that release automatically converts to the permissive **Apache 2.0 License**.
