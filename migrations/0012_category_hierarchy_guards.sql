-- Enforce the two-level invariant at write time, including concurrent API writes.
CREATE TRIGGER IF NOT EXISTS categories_parent_insert_guard
BEFORE INSERT ON categories
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NEW.parent_id = NEW.id OR NOT EXISTS (
    SELECT 1 FROM categories WHERE id = NEW.parent_id AND parent_id IS NULL
  ) THEN RAISE(ABORT, 'INVALID_CATEGORY_PARENT') END;
END;

CREATE TRIGGER IF NOT EXISTS categories_parent_update_guard
BEFORE UPDATE OF parent_id ON categories
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NEW.parent_id = NEW.id OR NOT EXISTS (
    SELECT 1 FROM categories WHERE id = NEW.parent_id AND parent_id IS NULL
  ) THEN RAISE(ABORT, 'INVALID_CATEGORY_PARENT') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM categories WHERE parent_id = NEW.id
  ) THEN RAISE(ABORT, 'CATEGORY_HAS_CHILDREN') END;
END;

-- Project links contribute to historical cost; never silently cascade them away.
CREATE TRIGGER IF NOT EXISTS parts_project_delete_guard
BEFORE DELETE ON parts
WHEN EXISTS (SELECT 1 FROM project_parts WHERE part_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'PART_IN_PROJECT');
END;
