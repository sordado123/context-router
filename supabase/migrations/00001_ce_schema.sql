-- ============================================================
-- Context Router Community Edition (CE) — Foundation Schema
-- ============================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "vector";

-- ============================================================
-- 1. MEMORIES
-- ============================================================

CREATE TABLE IF NOT EXISTS memories (
  -- In CE, we don't use Auth or Organizations, and project_id is just a flexible string
  -- provided by the IDE/client (no need for a full projects table).
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id            TEXT NOT NULL DEFAULT 'default',
  
  -- Core Memory Content
  content               TEXT NOT NULL,
  enriched_content      TEXT,
  content_hash          TEXT NOT NULL,
  chunk_type            TEXT DEFAULT 'general'
                        CHECK (chunk_type IN ('arch_decision', 'bug_fix', 'api_usage', 'code_pattern', 'general')),
  entities              JSONB DEFAULT '[]'::jsonb,
  
  -- Metrics & Tracking
  token_count           INTEGER NOT NULL,
  access_count          INTEGER NOT NULL DEFAULT 1,
  confidence_score      FLOAT DEFAULT 1.0
                        CHECK (confidence_score >= 0.0 AND confidence_score <= 1.0),
  source                TEXT NOT NULL DEFAULT 'user'
                        CHECK (source IN ('user', 'assistant', 'system')),
  client_id             TEXT DEFAULT 'api',
  
  -- Vector & Text Search Config
  embedding             BIT(1024),
  fts                   TSVECTOR GENERATED ALWAYS AS (
                          to_tsvector('english', coalesce(enriched_content, content))
                        ) STORED,
                        
  -- Graph & State
  parent_id             UUID REFERENCES memories(id) ON DELETE SET NULL,
  is_semantic_duplicate BOOLEAN DEFAULT false,
  is_archived           BOOLEAN DEFAULT false,
  
  -- Timestamps
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_accessed_at      TIMESTAMPTZ,
  enrichment_model      TEXT,
  enriched_at           TIMESTAMPTZ,
  
  UNIQUE(project_id, content_hash)
);

-- ============================================================
-- 2. INDEXES
-- ============================================================

-- HNSW index for binary vector similarity search (Hamming distance).
CREATE INDEX IF NOT EXISTS idx_memories_embedding_hnsw
  ON memories
  USING hnsw (embedding bit_hamming_ops)
  WITH (m = 24, ef_construction = 128);

-- GIN index for text search
CREATE INDEX IF NOT EXISTS idx_memories_fts 
  ON memories USING gin (fts);

-- Standard lookup indexes
CREATE INDEX IF NOT EXISTS idx_memories_project_id ON memories (project_id);
CREATE INDEX IF NOT EXISTS idx_memories_content_hash ON memories (content_hash);

-- Active memory filtering index
CREATE INDEX IF NOT EXISTS idx_memories_active
  ON memories (project_id, created_at DESC)
  WHERE is_archived = false AND is_semantic_duplicate = false;

-- ============================================================
-- 3. MEMORY RELATIONSHIPS (Keystone Graph)
-- ============================================================

CREATE TABLE IF NOT EXISTS memory_relationships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    from_memory_id UUID NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
    to_memory_id UUID NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
    relationship_type TEXT NOT NULL
        CHECK (relationship_type IN (
            'updates',      -- from supersedes to (new decision replaces old)
            'contradicts',  -- from conflicts with to (opposing info)
            'extends',      -- from adds detail to to (elaboration)
            'relates_to'    -- generic relationship
        )),
    confidence FLOAT NOT NULL DEFAULT 1.0
        CHECK (confidence >= 0.0 AND confidence <= 1.0),
    detected_by TEXT NOT NULL DEFAULT 'llm'
        CHECK (detected_by IN ('llm', 'user', 'system')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(from_memory_id, to_memory_id, relationship_type)
);

CREATE INDEX idx_memory_relationships_from ON memory_relationships(from_memory_id);
CREATE INDEX idx_memory_relationships_to ON memory_relationships(to_memory_id);

-- ============================================================
-- AUTO-UPDATE TRIGGER: updated_at
-- ============================================================

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER set_updated_at
BEFORE UPDATE ON memories
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- SEARCH: Reciprocal Rank Fusion (RRF) Hybrid Search
-- ============================================================

CREATE OR REPLACE FUNCTION search_memories(
  query_embedding       BIT(1024),
  query_text            TEXT,
  target_project_id     TEXT,
  match_count           INT DEFAULT 20,
  hamming_threshold     FLOAT DEFAULT 0.40,
  rrf_k                 INT DEFAULT 60
)
RETURNS TABLE (
  id                UUID,
  project_id        TEXT,
  content           TEXT,
  enriched_content  TEXT,
  content_hash      TEXT,
  chunk_type        TEXT,
  entities          JSONB,
  client_id         TEXT,
  source            TEXT,
  token_count       INTEGER,
  access_count      INTEGER,
  confidence_score  FLOAT,
  parent_id         UUID,
  created_at        TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ,
  last_accessed_at  TIMESTAMPTZ,
  relationship_count INT,
  hamming_distance  FLOAT,
  rrf_score         FLOAT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Boost index scanning performance
  SET LOCAL hnsw.ef_search = 100;

  RETURN QUERY
  WITH filtered_scope AS (
    SELECT m.id 
    FROM memories m
    WHERE m.project_id = target_project_id
      AND m.is_archived = false
      AND m.is_semantic_duplicate = false
      AND m.embedding IS NOT NULL
  ),
  vector_search AS (
    SELECT
      m.id,
      ((m.embedding <~> query_embedding)::FLOAT / 1024.0)::FLOAT AS hamming_distance,
      ROW_NUMBER() OVER (ORDER BY m.embedding <~> query_embedding ASC) AS rank
    FROM memories m
    JOIN filtered_scope fs ON fs.id = m.id
    WHERE ((m.embedding <~> query_embedding)::FLOAT / 1024.0)::FLOAT < hamming_threshold
    LIMIT match_count * 2
  ),
  text_search AS (
    SELECT
      m.id,
      ts_rank_cd(m.fts, websearch_to_tsquery('english', query_text)) AS text_rank_score,
      ROW_NUMBER() OVER (ORDER BY ts_rank_cd(m.fts, websearch_to_tsquery('english', query_text)) DESC) AS rank
    FROM memories m
    JOIN filtered_scope fs ON fs.id = m.id
    WHERE query_text IS NOT NULL 
      AND query_text != ''
      AND m.fts @@ websearch_to_tsquery('english', query_text)
    LIMIT match_count * 2
  ),
  combined_rrf AS (
    SELECT
      COALESCE(vs.id, ts.id) AS memory_id,
      vs.hamming_distance,
      (
        COALESCE(1.0 / (rrf_k + vs.rank), 0.0) +
        COALESCE(1.0 / (rrf_k + ts.rank), 0.0)
      )::FLOAT AS rrf_score
    FROM vector_search vs
    FULL OUTER JOIN text_search ts ON vs.id = ts.id
  )
  SELECT
    m.id,
    m.project_id,
    m.content,
    m.enriched_content,
    m.content_hash,
    m.chunk_type,
    m.entities,
    m.client_id,
    m.source,
    m.token_count,
    m.access_count,
    m.confidence_score,
    m.parent_id,
    m.created_at,
    m.updated_at,
    m.last_accessed_at,
    (
       SELECT COUNT(*)::INT 
       FROM memory_relationships r 
       WHERE r.to_memory_id = m.id
    ) AS relationship_count,
    COALESCE(cr.hamming_distance, 1.0)::FLOAT AS hamming_distance,
    cr.rrf_score
  FROM combined_rrf cr
  JOIN memories m ON m.id = cr.memory_id
  ORDER BY cr.rrf_score DESC
  LIMIT match_count;
END;
$$;
