# Context Router Community Edition (CE) - Architecture

## Architecture Overview

Context Router CE is designed specifically for **local developers**, providing fast memory injection and Reciprocal Rank Fusion search in a lightweight, single-player environment.

The architecture provides a zero-friction, highly secure local experience:

1. **Authentication:** Uses a single `CR_MASTER_KEY`.
2. **Background Processing:** Uses a simple array-based async loop (`inline-worker.ts`) to chunk and vectorize memories synchronously after the proxy streaming finishes.
3. **Project Resolution:** Accepts the `X-CR-Project` header directly from the local MCP Client adapter.

### Core Architecture Flow

1. **Proxy (`src/proxy/app.ts`):** 
   Receives standard OpenAI-compatible requests from IDEs.
2. **Context Injection (`src/context/injection.ts`):** 
   Intercepts the prompt, calls Voyage AI locally, searches the DB, and splices relevant past memories into the `messages` array.
3. **Upstream Forwarding:** 
   Sanitizes specific headers and forwards the enriched payload to Anthropic/OpenAI via native `fetch`.
4. **Inline Ingestion (`src/workers/inline-worker.ts`):**
   Once the stream concludes to the IDE, an async background trigger chunks the context blocks, vectorizes them, and performs a deduplicated upsert back into the pgvector database.

## Extending CE
If you wish to add different embedding models (like fully local Ollie/Llama models instead of Voyage), the integration point is `src/lib/embeddings/voyage.ts`. 

Local databases are connected via the `DATABASE_URL` string inside `src/cache/database.ts` using `pg`.
