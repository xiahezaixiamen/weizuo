CREATE SCHEMA IF NOT EXISTS wz;
CREATE TABLE IF NOT EXISTS wz.state (id int PRIMARY KEY CHECK(id=1), revision bigint NOT NULL, selected text);
INSERT INTO wz.state VALUES(1,0,NULL) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS wz.characters (id text PRIMARY KEY, pos int NOT NULL, data jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS wz.rooms (id text PRIMARY KEY, pos int NOT NULL, data jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS wz.room_members (room_id text REFERENCES wz.rooms ON DELETE CASCADE, pos int, character_id text NOT NULL, PRIMARY KEY(room_id,pos));
CREATE TABLE IF NOT EXISTS wz.conversations (id text PRIMARY KEY, room_id text REFERENCES wz.rooms ON DELETE CASCADE, pos int NOT NULL, data jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS wz.memories (room_id text REFERENCES wz.rooms ON DELETE CASCADE, pos int, data jsonb NOT NULL, PRIMARY KEY(room_id,pos));
CREATE TABLE IF NOT EXISTS wz.character_profiles (room_id text REFERENCES wz.rooms ON DELETE CASCADE, character_id text, data jsonb NOT NULL, PRIMARY KEY(room_id,character_id));
CREATE TABLE IF NOT EXISTS wz.messages (thread text, pos int, data jsonb NOT NULL, PRIMARY KEY(thread,pos));
CREATE TABLE IF NOT EXISTS wz.token_usage (thread text, pos int, data jsonb NOT NULL, PRIMARY KEY(thread,pos));
CREATE TABLE IF NOT EXISTS wz.settings (key text PRIMARY KEY, data jsonb NOT NULL);
CREATE OR REPLACE VIEW wz.relationships AS SELECT * FROM wz.memories WHERE data->>'scope'='relation';
GRANT USAGE ON SCHEMA wz TO weizuo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA wz TO weizuo_app;
CREATE TABLE IF NOT EXISTS wz.chat_imports (
  room_id text, character_id text, enabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY(room_id,character_id)
);
CREATE TABLE IF NOT EXISTS wz.chat_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id text NOT NULL, character_id text NOT NULL,
  fingerprint text NOT NULL, speaker text NOT NULL, sent text NOT NULL,
  original text NOT NULL, redacted text NOT NULL,
  UNIQUE(room_id,character_id,fingerprint),
  FOREIGN KEY(room_id,character_id) REFERENCES wz.chat_imports ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS wz.embeddings (
  record_id bigint REFERENCES wz.chat_records ON DELETE CASCADE,
  part int, excerpt text NOT NULL, embedding vector(512),
  PRIMARY KEY(record_id,part)
);
CREATE INDEX IF NOT EXISTS wz_pending ON wz.embeddings(record_id,part) WHERE embedding IS NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON wz.chat_imports,wz.chat_records,wz.embeddings TO weizuo_app;
GRANT USAGE ON SEQUENCE wz.chat_records_id_seq TO weizuo_app;
