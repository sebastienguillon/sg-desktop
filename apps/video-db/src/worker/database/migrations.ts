/**
 * Schema migrations, applied in order and tracked with `PRAGMA user_version`.
 * Never edit a released migration: append a new one. A migration never drops what the user
 * entered: the catalog is built by hand, over years.
 */
export const MIGRATIONS: readonly string[] = [
  /* sql */ `
  -- The folders the user listed. Nothing outside them is ever read.
  CREATE TABLE roots (
    id          INTEGER PRIMARY KEY,
    path        TEXT    NOT NULL UNIQUE,  -- absolute, on this computer
    volume      TEXT,                     -- device number of the folder at its last scan
    created_at  INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE files (
    id              INTEGER PRIMARY KEY,
    root_id         INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
    rel_path        TEXT    NOT NULL,  -- below the root, '/'-separated, as found on disk
    dir             TEXT    NOT NULL,  -- its folder below the root, '/'-separated, NFC
    name            TEXT    NOT NULL,  -- NFC
    ext             TEXT    NOT NULL,  -- lower-case, no dot
    size            INTEGER NOT NULL,
    mtime_ms        INTEGER NOT NULL,
    file_id         TEXT,              -- '<device>:<inode>', survives renames within a volume
    signature       TEXT,              -- content signature (see signature.ts); NULL: unreadable
    read_error      TEXT,              -- why the content could not be read, when it could not
    added_at        INTEGER NOT NULL,
    missing_since   INTEGER,           -- set when a scan no longer finds it; NULL while present
    UNIQUE (root_id, rel_path)
  ) STRICT;

  -- A file found at a new path is looked up by size and signature: it may be a known one, moved.
  CREATE INDEX files_signature ON files (size, signature);
  CREATE INDEX files_file_id   ON files (file_id) WHERE file_id IS NOT NULL;
  CREATE INDEX files_missing   ON files (root_id) WHERE missing_since IS NOT NULL;
  -- One index per sort order.
  CREATE INDEX files_name      ON files (name COLLATE NOCASE, id);
  CREATE INDEX files_dir       ON files (dir COLLATE NOCASE, name COLLATE NOCASE, id);
  CREATE INDEX files_modified  ON files (mtime_ms, id);
  CREATE INDEX files_size      ON files (size, id);

  -- Substring search over names and folders; trigram + diacritic folding ('ete' finds 'Été').
  CREATE VIRTUAL TABLE files_fts USING fts5 (
    name, dir,
    content = 'files', content_rowid = 'id',
    tokenize = 'trigram remove_diacritics 1'
  );

  CREATE TRIGGER files_fts_insert AFTER INSERT ON files BEGIN
    INSERT INTO files_fts (rowid, name, dir) VALUES (new.id, new.name, new.dir);
  END;
  CREATE TRIGGER files_fts_delete AFTER DELETE ON files BEGIN
    INSERT INTO files_fts (files_fts, rowid, name, dir) VALUES ('delete', old.id, old.name, old.dir);
  END;
  CREATE TRIGGER files_fts_update AFTER UPDATE OF name, dir ON files BEGIN
    INSERT INTO files_fts (files_fts, rowid, name, dir) VALUES ('delete', old.id, old.name, old.dir);
    INSERT INTO files_fts (rowid, name, dir) VALUES (new.id, new.name, new.dir);
  END;

  -- What each scan of a folder found, the latest last.
  CREATE TABLE scans (
    id           INTEGER PRIMARY KEY,
    root_id      INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
    finished_at  INTEGER NOT NULL,
    report       TEXT    NOT NULL  -- JSON: ScanReport
  ) STRICT;

  CREATE INDEX scans_root ON scans (root_id, id);

  CREATE TABLE settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL  -- JSON
  ) STRICT, WITHOUT ROWID;
  `,
  /* sql */ `
  -- What a scan reads of the content of a file besides its signature (ffprobe).
  ALTER TABLE files ADD COLUMN duration_ms  INTEGER;
  ALTER TABLE files ADD COLUMN width        INTEGER;
  ALTER TABLE files ADD COLUMN height       INTEGER;
  ALTER TABLE files ADD COLUMN video_codec  TEXT;
  ALTER TABLE files ADD COLUMN probed_at    INTEGER;  -- NULL: not read yet, or other content since
  -- When the name of the file was read to propose a film; NULL: not yet. A file is read once: the
  -- user may take it out of the film it was put in, and it then stays without one.
  ALTER TABLE files ADD COLUMN proposed_at  INTEGER;

  -- What the files are files of. Only films for now; shows and episodes come with series.
  CREATE TABLE titles (
    id           INTEGER PRIMARY KEY,
    kind         TEXT    NOT NULL DEFAULT 'film' CHECK (kind IN ('film', 'show', 'episode')),
    name         TEXT    NOT NULL,
    name_source  TEXT    NOT NULL,  -- 'file', 'folder': read from a name; 'user': typed
    sort_key     TEXT    NOT NULL,  -- the name as it sorts: folded (see fold.ts)
    year         INTEGER,
    year_source  TEXT,
    status       TEXT    NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed')),
    seen         INTEGER NOT NULL DEFAULT 0,
    rating       INTEGER CHECK (rating BETWEEN 1 AND 5),
    note         TEXT    NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  ) STRICT;

  CREATE INDEX titles_name  ON titles (sort_key, id);
  CREATE INDEX titles_year  ON titles (year, id);
  CREATE INDEX titles_added ON titles (created_at, id);

  -- The other names a title is found by: where it was made, in another language.
  CREATE TABLE title_names (
    id        INTEGER PRIMARY KEY,
    title_id  INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    kind      TEXT    NOT NULL CHECK (kind IN ('original', 'other')),
    name      TEXT    NOT NULL,
    source    TEXT    NOT NULL
  ) STRICT;

  CREATE INDEX title_names_title ON title_names (title_id);

  CREATE TABLE people (
    id        INTEGER PRIMARY KEY,
    name      TEXT NOT NULL,
    name_key  TEXT NOT NULL  -- folded: how a typed name finds the person
  ) STRICT;

  CREATE INDEX people_key ON people (name_key);

  CREATE TABLE credits (
    id         INTEGER PRIMARY KEY,
    title_id   INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    person_id  INTEGER NOT NULL REFERENCES people(id),
    role       TEXT    NOT NULL CHECK (role IN ('director', 'actor')),
    character  TEXT    NOT NULL DEFAULT '',  -- who is played, as plain text
    position   INTEGER NOT NULL,             -- order on the bill, among the credits of one role
    source     TEXT    NOT NULL
  ) STRICT;

  CREATE INDEX credits_title  ON credits (title_id, role, position);
  CREATE INDEX credits_person ON credits (person_id);

  -- The files of a title: its copies, the parts of a copy, its extras.
  CREATE TABLE title_files (
    title_id  INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    file_id   INTEGER NOT NULL REFERENCES files(id)  ON DELETE CASCADE,
    extra     INTEGER NOT NULL DEFAULT 0,   -- a trailer, a sample, an interview
    part      INTEGER,                      -- 1, 2…: one file of a copy split over several
    version   TEXT    NOT NULL DEFAULT '',  -- what tells this copy from the others
    PRIMARY KEY (title_id, file_id)
  ) STRICT, WITHOUT ROWID;

  CREATE INDEX title_files_file ON title_files (file_id);

  -- What a title is searched by, folded: one row per title, written again whenever one of its
  -- names or credits changes. Several values in a column are on a line each.
  CREATE TABLE title_text (
    title_id    INTEGER PRIMARY KEY REFERENCES titles(id) ON DELETE CASCADE,
    names       TEXT NOT NULL,
    directors   TEXT NOT NULL,
    actors      TEXT NOT NULL,
    characters  TEXT NOT NULL
  ) STRICT;

  CREATE VIRTUAL TABLE title_fts USING fts5 (
    names, directors, actors, characters,
    content = 'title_text', content_rowid = 'title_id',
    tokenize = 'trigram'
  );

  CREATE TRIGGER title_fts_insert AFTER INSERT ON title_text BEGIN
    INSERT INTO title_fts (rowid, names, directors, actors, characters)
    VALUES (new.title_id, new.names, new.directors, new.actors, new.characters);
  END;
  CREATE TRIGGER title_fts_delete AFTER DELETE ON title_text BEGIN
    INSERT INTO title_fts (title_fts, rowid, names, directors, actors, characters)
    VALUES ('delete', old.title_id, old.names, old.directors, old.actors, old.characters);
  END;
  CREATE TRIGGER title_fts_update AFTER UPDATE ON title_text BEGIN
    INSERT INTO title_fts (title_fts, rowid, names, directors, actors, characters)
    VALUES ('delete', old.title_id, old.names, old.directors, old.actors, old.characters);
    INSERT INTO title_fts (rowid, names, directors, actors, characters)
    VALUES (new.title_id, new.names, new.directors, new.actors, new.characters);
  END;
  `,
  /* sql */ `
  -- What a lookup on TMDb gives a title, besides the names and credits it fills in.
  ALTER TABLE titles ADD COLUMN tmdb_id       INTEGER;  -- the film the user said this one is
  ALTER TABLE titles ADD COLUMN imdb_id       TEXT;     -- 'tt0104120'
  ALTER TABLE titles ADD COLUMN runtime_min   INTEGER;  -- as TMDb says; the files have their own
  ALTER TABLE titles ADD COLUMN poster        TEXT;     -- its file in the folder of posters
  ALTER TABLE titles ADD COLUMN looked_up_at  INTEGER;

  CREATE INDEX titles_tmdb ON titles (tmdb_id) WHERE tmdb_id IS NOT NULL;

  -- Two people may have one name: their id on TMDb tells them apart.
  ALTER TABLE people ADD COLUMN tmdb_id INTEGER;

  CREATE INDEX people_tmdb ON people (tmdb_id) WHERE tmdb_id IS NOT NULL;
  `,

  /* sql */ `
  -- What a folder holds: its files become films, or the episodes of series. Each kind is scanned on
  -- its own. The folders listed before held films: there were no series.
  ALTER TABLE roots ADD COLUMN kind TEXT NOT NULL DEFAULT 'films' CHECK (kind IN ('films', 'series'));
  `,

  /* sql */ `
  -- Why a lookup of many films found no sure match for a title, which is then to be looked up by
  -- hand; cleared once it is looked up.
  ALTER TABLE titles ADD COLUMN lookup_miss TEXT
    CHECK (lookup_miss IN ('no-year', 'not-found', 'no-exact', 'several'));
  `,

  /* sql */ `
  -- Series: a show is a title of kind 'show', and each of its episodes a title of kind 'episode',
  -- with its name, seen, rating, note and files. This is where an episode is in its show. A show's
  -- own files (title_files of the show) are its extras.
  CREATE TABLE episodes (
    title_id  INTEGER PRIMARY KEY REFERENCES titles(id) ON DELETE CASCADE,
    show_id   INTEGER NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
    season    INTEGER,  -- 0: specials; NULL: none said
    number    INTEGER,  -- in its season, or among all those of the show without one; NULL: none
    aired     TEXT      -- 'YYYY-MM-DD', for the shows numbered by the day they were on
  ) STRICT;

  CREATE INDEX episodes_show ON episodes (show_id, season, number);
  CREATE INDEX titles_kind ON titles (kind, sort_key, id);
  `,

  /* sql */ `
  -- The other spellings of a person's name, typed by the user or kept from a person made one with
  -- this one: a search, or a credit typed so, finds the person by any of them.
  CREATE TABLE person_names (
    person_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    name       TEXT    NOT NULL,
    name_key   TEXT    NOT NULL,  -- folded, as people.name_key
    PRIMARY KEY (person_id, name_key)
  ) STRICT, WITHOUT ROWID;

  CREATE INDEX person_names_key ON person_names (name_key);

  -- The ids on TMDb of people made one with another: a later lookup that credits one of them
  -- credits that other person.
  CREATE TABLE people_merged (
    tmdb_id    INTEGER PRIMARY KEY,
    person_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE
  ) STRICT;

  CREATE INDEX people_merged_person ON people_merged (person_id);
  `,

  /* sql */ `
  -- American spelling for the stored scan outcome (was 'cancelled').
  UPDATE scans
  SET report = json_set(report, '$.outcome', 'canceled')
  WHERE json_extract(report, '$.outcome') = 'cancelled';
  `,
  /* sql */ `
  -- Align title sort indexes with ORDER BY clauses, index files(added_at) and unproposed files,
  -- and add trigram FTS5 over folded people names and aliases.
  DROP INDEX IF EXISTS titles_kind;
  CREATE INDEX titles_kind ON titles (kind, sort_key, year, id);
  DROP INDEX IF EXISTS titles_year;
  CREATE INDEX titles_year ON titles (kind, year, sort_key, id);
  DROP INDEX IF EXISTS titles_added;
  CREATE INDEX titles_added ON titles (kind, created_at, sort_key, id);
  CREATE INDEX files_added ON files (added_at);
  CREATE INDEX files_unproposed ON files (root_id) WHERE proposed_at IS NULL;

  CREATE TABLE people_text (
    person_id  INTEGER PRIMARY KEY,
    names      TEXT NOT NULL
  ) STRICT;

  CREATE VIRTUAL TABLE people_fts USING fts5 (
    names,
    content = 'people_text', content_rowid = 'person_id',
    tokenize = 'trigram'
  );

  CREATE TRIGGER people_fts_insert AFTER INSERT ON people_text BEGIN
    INSERT INTO people_fts (rowid, names) VALUES (new.person_id, new.names);
  END;
  CREATE TRIGGER people_fts_delete AFTER DELETE ON people_text BEGIN
    INSERT INTO people_fts (people_fts, rowid, names) VALUES ('delete', old.person_id, old.names);
  END;
  CREATE TRIGGER people_fts_update AFTER UPDATE ON people_text BEGIN
    INSERT INTO people_fts (people_fts, rowid, names) VALUES ('delete', old.person_id, old.names);
    INSERT INTO people_fts (rowid, names) VALUES (new.person_id, new.names);
  END;

  CREATE TRIGGER people_text_insert AFTER INSERT ON people BEGIN
    INSERT INTO people_text (person_id, names) VALUES (new.id, new.name_key);
  END;
  CREATE TRIGGER people_text_update AFTER UPDATE OF name_key ON people BEGIN
    UPDATE people_text
    SET names = new.name_key || COALESCE(
      (SELECT char(10) || group_concat(name_key, char(10))
       FROM person_names WHERE person_id = new.id),
      ''
    )
    WHERE person_id = new.id;
  END;
  CREATE TRIGGER people_text_delete AFTER DELETE ON people BEGIN
    DELETE FROM people_text WHERE person_id = old.id;
  END;

  CREATE TRIGGER person_names_text_insert AFTER INSERT ON person_names BEGIN
    UPDATE people_text
    SET names = (SELECT p.name_key FROM people p WHERE p.id = new.person_id) || COALESCE(
      (SELECT char(10) || group_concat(name_key, char(10))
       FROM person_names WHERE person_id = new.person_id),
      ''
    )
    WHERE person_id = new.person_id;
  END;
  CREATE TRIGGER person_names_text_update AFTER UPDATE OF name_key ON person_names BEGIN
    UPDATE people_text
    SET names = (SELECT p.name_key FROM people p WHERE p.id = new.person_id) || COALESCE(
      (SELECT char(10) || group_concat(name_key, char(10))
       FROM person_names WHERE person_id = new.person_id),
      ''
    )
    WHERE person_id = new.person_id;
  END;
  CREATE TRIGGER person_names_text_delete AFTER DELETE ON person_names BEGIN
    UPDATE people_text
    SET names = (SELECT p.name_key FROM people p WHERE p.id = old.person_id) || COALESCE(
      (SELECT char(10) || group_concat(name_key, char(10))
       FROM person_names WHERE person_id = old.person_id),
      ''
    )
    WHERE person_id = old.person_id
      AND EXISTS (SELECT 1 FROM people p WHERE p.id = old.person_id);
  END;

  INSERT INTO people_text (person_id, names)
  SELECT p.id, p.name_key || COALESCE(
    (SELECT char(10) || group_concat(n.name_key, char(10))
     FROM person_names n WHERE n.person_id = p.id),
    ''
  )
  FROM people p;
  `,
];
