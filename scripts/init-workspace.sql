-- Run only on a new, migrated service database. Bind the hostname once.
CREATE TABLE IF NOT EXISTS service_workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  host TEXT NOT NULL CHECK (length(host) > 0)
);
INSERT INTO service_workspace (id, host) VALUES (1, 'pilot.example.com');
