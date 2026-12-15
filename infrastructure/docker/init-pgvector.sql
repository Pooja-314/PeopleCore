-- Enable pgvector extension if available in the PostgreSQL image (pgvector/pgvector:pg16)
CREATE EXTENSION IF NOT EXISTS vector;
