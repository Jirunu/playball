CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS kbo_stats (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    embedding vector(1024) NOT NULL,
    category TEXT,
    year INTEGER,
    team TEXT,
    "teamCode" TEXT,
    player TEXT
);

CREATE INDEX IF NOT EXISTS kbo_stats_embedding_hnsw
    ON kbo_stats USING hnsw (embedding vector_cosine_ops);

