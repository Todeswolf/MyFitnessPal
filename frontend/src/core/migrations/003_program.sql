-- Training programme ("standard" or "rekomp") and the date it was chosen,
-- from which the programme's phases (weeks 1–4, 5–12, review) are counted.
ALTER TABLE profile ADD COLUMN program TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE profile ADD COLUMN program_start TEXT;
