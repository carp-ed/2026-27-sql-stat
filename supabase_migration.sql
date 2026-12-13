-- Run this migration in Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_name TEXT UNIQUE NOT NULL,
  pcs_factor DECIMAL(4,2) NOT NULL DEFAULT 1.33,
  is_judge_panel_member BOOLEAN DEFAULT FALSE,
  my_judge_seat VARCHAR(10),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS skater_entries (
  entry_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id BIGINT NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,
  legacy_doc_id TEXT,
  stn INT,
  skater_name TEXT NOT NULL,
  noc VARCHAR(10),
  official_tss DECIMAL(6,2),
  official_tes DECIMAL(6,2),
  official_pcs DECIMAL(6,2),
  deductions DECIMAL(5,2) DEFAULT 0.00,
  UNIQUE (event_id, skater_name, stn)
);

CREATE TABLE IF NOT EXISTS official_elements (
  off_elem_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id BIGINT NOT NULL REFERENCES skater_entries(entry_id) ON DELETE CASCADE,
  slot_index INT NOT NULL CHECK (slot_index BETWEEN 1 AND 16),
  element_name VARCHAR(40) DEFAULT '',
  info VARCHAR(20) DEFAULT '',
  fall BOOLEAN DEFAULT FALSE,
  base_value DECIMAL(5,2),
  panel_goe DECIMAL(5,2),
  judges_goe JSONB DEFAULT '{}'::jsonb,
  UNIQUE (entry_id, slot_index)
);

CREATE TABLE IF NOT EXISTS official_pcs (
  off_pcs_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id BIGINT NOT NULL REFERENCES skater_entries(entry_id) ON DELETE CASCADE,
  category VARCHAR(20) NOT NULL CHECK (category IN ('composition','presentation','skatingSkills')),
  panel_score DECIMAL(4,2),
  judges_scores JSONB DEFAULT '{}'::jsonb,
  UNIQUE (entry_id, category)
);

CREATE TABLE IF NOT EXISTS judging_sessions (
  session_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id BIGINT NOT NULL REFERENCES skater_entries(entry_id) ON DELETE CASCADE,
  session_type VARCHAR(20) DEFAULT 'PRACTICE' CHECK (session_type IN ('PRACTICE','OFFICIAL_PANEL')),
  pcs_notes JSONB DEFAULT '{}'::jsonb,
  general_note TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS session_elements (
  sess_elem_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id BIGINT NOT NULL REFERENCES judging_sessions(session_id) ON DELETE CASCADE,
  slot_index INT NOT NULL CHECK (slot_index BETWEEN 1 AND 16),
  my_element_name VARCHAR(40) DEFAULT '',
  my_info VARCHAR(20) DEFAULT '',
  my_fall BOOLEAN DEFAULT FALSE,
  my_goe SMALLINT CHECK (my_goe BETWEEN -5 AND 5),
  flag_type VARCHAR(10) CHECK (flag_type IS NULL OR flag_type IN ('flag','note')),
  lack_of_tp_info BOOLEAN DEFAULT FALSE,
  review_note TEXT,
  UNIQUE (session_id, slot_index)
);

CREATE TABLE IF NOT EXISTS session_pcs (
  sess_pcs_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id BIGINT NOT NULL REFERENCES judging_sessions(session_id) ON DELETE CASCADE,
  category VARCHAR(20) NOT NULL CHECK (category IN ('composition','presentation','skatingSkills')),
  my_score DECIMAL(4,2) DEFAULT 0.00,
  sub_scores JSONB DEFAULT '[]'::jsonb,
  flag_type VARCHAR(10) CHECK (flag_type IS NULL OR flag_type IN ('flag','note')),
  lack_of_tp_info BOOLEAN DEFAULT FALSE,
  review_note TEXT,
  UNIQUE (session_id, category)
);

CREATE INDEX IF NOT EXISTS idx_entries_event ON skater_entries(event_id);
CREATE INDEX IF NOT EXISTS idx_off_elem_entry ON official_elements(entry_id);
CREATE INDEX IF NOT EXISTS idx_off_pcs_entry ON official_pcs(entry_id);
CREATE INDEX IF NOT EXISTS idx_sessions_entry ON judging_sessions(entry_id);
CREATE INDEX IF NOT EXISTS idx_sess_elem_session ON session_elements(session_id);
CREATE INDEX IF NOT EXISTS idx_sess_pcs_session ON session_pcs(session_id);

ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE skater_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE official_elements ENABLE ROW LEVEL SECURITY;
ALTER TABLE official_pcs ENABLE ROW LEVEL SECURITY;
ALTER TABLE judging_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_elements ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_pcs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Single judge access" ON events;
DROP POLICY IF EXISTS "Single judge access" ON skater_entries;
DROP POLICY IF EXISTS "Single judge access" ON official_elements;
DROP POLICY IF EXISTS "Single judge access" ON official_pcs;
DROP POLICY IF EXISTS "Single judge access" ON judging_sessions;
DROP POLICY IF EXISTS "Single judge access" ON session_elements;
DROP POLICY IF EXISTS "Single judge access" ON session_pcs;

CREATE POLICY "Authenticated judges can manage events" ON events FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated judges can manage entries" ON skater_entries FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated judges can manage official elements" ON official_elements FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated judges can manage official PCS" ON official_pcs FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated judges can manage sessions" ON judging_sessions FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated judges can manage session elements" ON session_elements FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated judges can manage session PCS" ON session_pcs FOR ALL TO authenticated USING (true) WITH CHECK (true);
