import type {
  Tag,
  TagAddOutcome,
  TagDeleteResult,
  TagDetails,
  TagEditError,
  TagEditResult,
  TagImportAlias,
  TagImportKnownAs,
  TagImportLink,
  TagImportSkip,
  TagImportType,
  TagMergePreview,
  TagRef,
  TagType,
  TagTypeDeleteResult,
  TagTypeEditError,
  TagTypeEditResult,
  TagUsage,
} from '@shared/model';
import {
  MAX_TAG_ALIASES,
  MAX_TAG_PARENTS,
  normalizeTagName,
  tagFold,
  tagKey,
} from '@shared/tag-names';
import type { DateBounds, SearchTagType, TagTypeIcon, TagTypeKind } from '@shared/tag-types';
import {
  DEFAULT_TAG_TYPES,
  isTagTypeIcon,
  MAX_TAG_TYPES,
  normalizeTagTypeName,
  parseDateTag,
  tagTypeFold,
  tagTypeKey,
} from '@shared/tag-types';
import type { Db } from '../database/database';
import { jsonIds } from '../database/database';

/** A tag type as a tags export header describes it. */
export interface TagTypeDefinition {
  readonly name: string;
  readonly icon?: TagTypeIcon | null;
}

/** The tag a name stands for. */
export interface ResolvedTag extends TagRef {
  /** The name given is one of the tag's aliases, not its name. */
  readonly viaAlias: boolean;
}

/**
 * The order of tags by name wherever they are listed: numbers by their value (`Tag 9` before
 * `Tag 10`), letters whatever their case and accents.
 */
const NAME_ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** What a name or an alias is sorted by. */
interface Sortable {
  readonly name: string;
  readonly key: string;
}

/**
 * Compares two names for display. Names the collator holds equal (`côte` and `côté`) are told apart
 * by their keys, which no two names share: the order never depends on how the rows were read.
 */
function byName(a: Sortable, b: Sortable): number {
  const order = NAME_ORDER.compare(a.name, b.name);
  if (order !== 0 || a.key === b.key) {
    return order;
  }
  return a.key < b.key ? -1 : 1;
}

/** A tag with what it is sorted by. */
interface TagRow extends Sortable {
  readonly id: number;
}

/** A name or an alias of a tag, as stored. */
interface NameRow extends Sortable {
  readonly tagId: number;
  readonly isAlias: number;
}

/** A tag type row as stored in `tag_types`. */
interface TagTypeRow extends Sortable {
  readonly id: number;
  readonly fold: string;
  readonly icon: string | null;
  readonly kind: TagTypeKind;
}

/** A tag being put together by `list()`. */
interface ListedTag extends TagRow {
  typeId: number | null;
  readonly aliases: Sortable[];
  readonly parents: TagRow[];
  fileCount: number;
}

/** The numbers of `TagDetails` that take a walk through the tags below. */
interface ReachRow {
  readonly tagsBelow: number;
  readonly ownFiles: number;
  readonly filesWithBelow: number;
  readonly forgottenFiles: number;
}

/** Joins, as `n`, the row holding the name of the tag whose id is the SQL expression `tagId`. */
function nameOf(tagId: string): string {
  return `JOIN tag_names n ON n.tag_id = ${tagId} AND n.is_alias = 0`;
}

function prepareStatements(db: Db) {
  return {
    tagTypes: db.prepare<[], TagTypeRow>('SELECT id, key, fold, name, icon, kind FROM tag_types'),
    tagTypeById: db.prepare<[number], TagTypeRow>(
      'SELECT id, key, fold, name, icon, kind FROM tag_types WHERE id = ?',
    ),
    tagTypeByFold: db.prepare<[string], TagTypeRow>(
      'SELECT id, key, fold, name, icon, kind FROM tag_types WHERE fold = ?',
    ),
    tagTypeCounts: db.prepare<[], { typeId: number; tagCount: number }>(
      'SELECT type_id AS typeId, COUNT(*) AS tagCount FROM tags WHERE type_id IS NOT NULL GROUP BY type_id',
    ),
    tagTypeCountOf: db.prepare<[number], { count: number }>(
      'SELECT COUNT(*) AS count FROM tags WHERE type_id = ?',
    ),
    tagTypeCount: db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM tag_types'),
    insertTagType: db.prepare<
      [
        {
          key: string;
          fold: string;
          name: string;
          icon: string | null;
          kind: TagTypeKind;
          createdAt: number;
        },
      ]
    >(`
      INSERT INTO tag_types (key, fold, name, icon, kind, created_at)
      VALUES (@key, @fold, @name, @icon, @kind, @createdAt)`),
    renameTagType: db.prepare<[{ id: number; key: string; fold: string; name: string }]>(
      'UPDATE tag_types SET key = @key, fold = @fold, name = @name WHERE id = @id',
    ),
    setTagTypeIcon: db.prepare<[{ id: number; icon: string | null }]>(
      'UPDATE tag_types SET icon = @icon WHERE id = @id',
    ),
    clearTypeOnTags: db.prepare<[number]>(
      'UPDATE tags SET type_id = NULL, date_start = NULL, date_end = NULL WHERE type_id = ?',
    ),
    deleteTagType: db.prepare<[number]>('DELETE FROM tag_types WHERE id = ?'),
    tagTypesOfAll: db.prepare<[], { id: number; typeId: number }>(
      'SELECT id, type_id AS typeId FROM tags WHERE type_id IS NOT NULL',
    ),
    tagMeta: db.prepare<[number], { id: number; typeId: number | null }>(
      'SELECT id, type_id AS typeId FROM tags WHERE id = ?',
    ),
    names: db.prepare<[], NameRow>(
      'SELECT tag_id AS tagId, name, key, is_alias AS isAlias FROM tag_names',
    ),
    links: db.prepare<[], { tagId: number; parentId: number }>(
      'SELECT tag_id AS tagId, parent_id AS parentId FROM tag_parents',
    ),
    // Walks `file_tags_tag`, which is in tag order: no temporary B-tree for the groups.
    fileCounts: db.prepare<[], { tagId: number; fileCount: number }>(
      'SELECT tag_id AS tagId, COUNT(*) AS fileCount FROM file_tags GROUP BY tag_id',
    ),
    namesOf: db.prepare<[number], NameRow>(
      'SELECT tag_id AS tagId, name, key, is_alias AS isAlias FROM tag_names WHERE tag_id = ?',
    ),
    nameOf: db.prepare<[number], TagRow>(
      'SELECT tag_id AS id, name, key FROM tag_names WHERE tag_id = ? AND is_alias = 0',
    ),
    byKey: db.prepare<[string], { id: number; name: string; viaAlias: number }>(`
      SELECT held.tag_id AS id, n.name, held.is_alias AS viaAlias
      FROM tag_names held ${nameOf('held.tag_id')}
      WHERE held.key = ?`),
    parentsOf: db.prepare<[number], TagRow>(`
      SELECT n.tag_id AS id, n.name, n.key
      FROM tag_parents tp ${nameOf('tp.parent_id')}
      WHERE tp.tag_id = ?`),
    childrenOf: db.prepare<[number], TagRow>(`
      SELECT n.tag_id AS id, n.name, n.key
      FROM tag_parents tp ${nameOf('tp.tag_id')}
      WHERE tp.parent_id = ?`),
    fileCountOf: db.prepare<[number], { count: number }>(
      'SELECT COUNT(*) AS count FROM file_tags WHERE tag_id = ?',
    ),
    aliasCount: db.prepare<[number], { count: number }>(
      'SELECT COUNT(*) AS count FROM tag_names WHERE tag_id = ? AND is_alias = 1',
    ),
    parentCount: db.prepare<[number], { count: number }>(
      'SELECT COUNT(*) AS count FROM tag_parents WHERE tag_id = ?',
    ),
    childCount: db.prepare<[number], { count: number }>(
      'SELECT COUNT(*) AS count FROM tag_parents WHERE parent_id = ?',
    ),
    // The parents the tag kept by a merge ends up with: those of both, each once, less the two
    // tags themselves.
    mergedParentCount: db.prepare<[{ from: number; into: number }], { count: number }>(`
      SELECT COUNT(DISTINCT parent_id) AS count FROM tag_parents
      WHERE tag_id IN (@from, @into) AND parent_id NOT IN (@from, @into)`),
    // A child tag of `@id` that would have more than `@max` parents once `@id` is deleted and its
    // child tags have moved up: its own, less `@id`, and those of `@id`, each counted once.
    childPastParentLimit: db.prepare<[{ id: number; max: number }], { found: number }>(`
      SELECT 1 AS found FROM tag_parents down
      WHERE down.parent_id = @id
        AND (SELECT COUNT(DISTINCT parent_id) FROM tag_parents
             WHERE tag_id IN (down.tag_id, @id) AND parent_id <> @id) > @max
      LIMIT 1`),
    hasParent: db.prepare<[number, number], { found: number }>(
      'SELECT 1 AS found FROM tag_parents WHERE tag_id = ? AND parent_id = ?',
    ),
    // The child tags of `@above` that are `@below` or above it: none unless `@below` is below
    // `@above`. Walks up from `@below`: a tag has few tags above it, and may have thousands below.
    stepsDown: db.prepare<[{ above: number; below: number }], TagRow>(`
      WITH RECURSIVE reached(id) AS (
        SELECT @below
        UNION
        SELECT tp.parent_id FROM tag_parents tp JOIN reached r ON tp.tag_id = r.id
      )
      SELECT n.tag_id AS id, n.name, n.key
      FROM tag_parents tp ${nameOf('tp.tag_id')}
      WHERE tp.parent_id = @above AND tp.tag_id IN (SELECT id FROM reached)`),
    // `UNION` keeps each tag once however many ways lead down to it, so each file is counted once.
    // The counts of files on disk are those of the searches `tag:=Name` and `tag:Name`.
    reach: db.prepare<[{ id: number }], ReachRow>(`
      WITH RECURSIVE covered(id) AS (
        SELECT @id
        UNION
        SELECT tp.tag_id FROM tag_parents tp JOIN covered c ON tp.parent_id = c.id
      )
      SELECT
        (SELECT COUNT(*) - 1 FROM covered) AS tagsBelow,
        (SELECT COUNT(*) FROM file_tags ft JOIN files f ON f.id = ft.file_id
         WHERE ft.tag_id = @id AND f.missing_since IS NULL) AS ownFiles,
        (SELECT COUNT(*) FROM files f
         WHERE f.missing_since IS NULL AND f.id IN (
           SELECT ft.file_id FROM file_tags ft
           WHERE ft.tag_id IN (SELECT id FROM covered))) AS filesWithBelow,
        (SELECT COUNT(*) FROM file_tags ft JOIN files f ON f.id = ft.file_id
         WHERE ft.tag_id = @id AND f.missing_since IS NOT NULL AND f.favorite = 0
           AND NOT EXISTS (
             SELECT 1 FROM file_tags other
             WHERE other.file_id = ft.file_id AND other.tag_id <> ft.tag_id)) AS forgottenFiles`),
    insertTag: db.prepare<[number, number, number | null, number | null, number | null]>(
      'INSERT INTO tags (kept, created_at, type_id, date_start, date_end) VALUES (?, ?, ?, ?, ?)',
    ),
    setTagType: db.prepare<
      [{ id: number; typeId: number | null; dateStart: number | null; dateEnd: number | null }]
    >(
      'UPDATE tags SET type_id = @typeId, date_start = @dateStart, date_end = @dateEnd, kept = 1 WHERE id = @id',
    ),
    setTagDateBounds: db.prepare<
      [{ id: number; dateStart: number | null; dateEnd: number | null }]
    >('UPDATE tags SET date_start = @dateStart, date_end = @dateEnd WHERE id = @id'),
    insertName: db.prepare<
      [{ key: string; fold: string; name: string; tagId: number; isAlias: number }]
    >(`
      INSERT INTO tag_names (key, fold, name, tag_id, is_alias)
      VALUES (@key, @fold, @name, @tagId, @isAlias)`),
    keep: db.prepare<[number]>('UPDATE tags SET kept = 1 WHERE id = ?'),
    demote: db.prepare<[string]>('UPDATE tag_names SET is_alias = 1 WHERE key = ?'),
    // Makes the row the name of its tag, spelled as given; on the row that already is, it only
    // changes the spelling.
    promote: db.prepare<[string, string]>(
      'UPDATE tag_names SET is_alias = 0, name = ? WHERE key = ?',
    ),
    rename: db.prepare<[{ key: string; fold: string; name: string; from: string }]>(
      'UPDATE tag_names SET key = @key, fold = @fold, name = @name WHERE key = @from',
    ),
    deleteAlias: db.prepare<[string, number]>(
      'DELETE FROM tag_names WHERE key = ? AND tag_id = ? AND is_alias = 1',
    ),
    link: db.prepare<[number, number]>('INSERT INTO tag_parents (tag_id, parent_id) VALUES (?, ?)'),
    unlink: db.prepare<[number, number]>(
      'DELETE FROM tag_parents WHERE tag_id = ? AND parent_id = ?',
    ),
    // Each child tag of the tag gets each of its parents, unless it has it already. Parent links
    // are added with `ON CONFLICT DO NOTHING`, here and in a merge: `INSERT OR IGNORE` would also
    // pass over a tag made its own parent, which must fail instead.
    passChildrenUp: db.prepare<[{ id: number }]>(`
      INSERT INTO tag_parents (tag_id, parent_id)
      SELECT down.tag_id, up.parent_id FROM tag_parents down, tag_parents up
      WHERE down.parent_id = @id AND up.tag_id = @id
      ON CONFLICT DO NOTHING`),
    // A merge gives the kept tag what the other has. Plain updates would fail wherever the two
    // already share something: a file carrying both, a parent or a child tag of both.
    moveFiles: db.prepare<[{ from: number; into: number }]>(`
      INSERT OR IGNORE INTO file_tags (file_id, tag_id)
      SELECT file_id, @into FROM file_tags WHERE tag_id = @from`),
    moveParents: db.prepare<[{ from: number; into: number }]>(`
      INSERT INTO tag_parents (tag_id, parent_id)
      SELECT @into, parent_id FROM tag_parents WHERE tag_id = @from
      ON CONFLICT DO NOTHING`),
    moveChildren: db.prepare<[{ from: number; into: number }]>(`
      INSERT INTO tag_parents (tag_id, parent_id)
      SELECT tag_id, @into FROM tag_parents WHERE parent_id = @from
      ON CONFLICT DO NOTHING`),
    moveNames: db.prepare<[{ from: number; into: number }]>(
      'UPDATE tag_names SET tag_id = @into, is_alias = 1 WHERE tag_id = @from',
    ),
    delete: db.prepare<[number]>('DELETE FROM tags WHERE id = ?'),
    // Joined with both tables: ids that are not, or no longer, a file or a tag are passed over.
    attach: db.prepare<[string, string]>(`
      INSERT OR IGNORE INTO file_tags (file_id, tag_id)
      SELECT f.id, t.id FROM files f, tags t
      WHERE f.id IN (SELECT value FROM json_each(?)) AND t.id IN (SELECT value FROM json_each(?))`),
    copy: db.prepare<[string, string]>(`
      INSERT OR IGNORE INTO file_tags (file_id, tag_id)
      SELECT target.value, ft.tag_id
      FROM json_each(?) target, file_tags ft
      WHERE ft.file_id IN (SELECT value FROM json_each(?))`),
    detach: db.prepare<[string, string]>(`
      DELETE FROM file_tags
      WHERE tag_id IN (SELECT value FROM json_each(?)) AND file_id IN (SELECT value FROM json_each(?))`),
    forFile: db.prepare<[number], TagRow>(`
      SELECT n.tag_id AS id, n.name, n.key
      FROM file_tags ft ${nameOf('ft.tag_id')}
      WHERE ft.file_id = ?`),
    forFiles: db.prepare<[string], TagRow & { fileId: number }>(`
      SELECT ft.file_id AS fileId, n.tag_id AS id, n.name, n.key
      FROM file_tags ft ${nameOf('ft.tag_id')}
      WHERE ft.file_id IN (SELECT value FROM json_each(?))
      ORDER BY ft.file_id`),
    idsForFiles: db.prepare<[string], { fileId: number; tagId: number }>(`
      SELECT file_id AS fileId, tag_id AS tagId FROM file_tags
      WHERE file_id IN (SELECT value FROM json_each(?))
      ORDER BY file_id, tag_id`),
    // Counted first, then named: the name of a tag is read once, not once for each file of the
    // selection that has the tag.
    forSelection: db.prepare<[string], TagRow & { fileCount: number }>(`
      SELECT n.tag_id AS id, n.name, n.key, used.fileCount
      FROM (
        SELECT ft.tag_id, COUNT(*) AS fileCount FROM file_tags ft
        WHERE ft.file_id IN (SELECT value FROM json_each(?))
        GROUP BY ft.tag_id
      ) used ${nameOf('used.tag_id')}`),
    count: db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM tags'),
    // Walks the primary key: no temporary B-tree for DISTINCT.
    taggedFileCount: db.prepare<[], { count: number }>(
      'SELECT COUNT(*) AS count FROM (SELECT DISTINCT file_id FROM file_tags)',
    ),
    cleanup: db.prepare<[]>(`
      DELETE FROM tags
      WHERE kept = 0 AND NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.tag_id = tags.id)`),
    keptIds: db.prepare<[], { id: number }>('SELECT id FROM tags WHERE kept = 1'),
    // The files of `@from`, missing ones included: those without `@into`, and those with both.
    mergedFiles: db.prepare<[{ from: number; into: number }], { moved: number; both: number }>(`
      SELECT
        COALESCE(SUM(NOT EXISTS (
          SELECT 1 FROM file_tags other WHERE other.file_id = ft.file_id AND other.tag_id = @into
        )), 0) AS moved,
        COALESCE(SUM(EXISTS (
          SELECT 1 FROM file_tags other WHERE other.file_id = ft.file_id AND other.tag_id = @into
        )), 0) AS both
      FROM file_tags ft WHERE ft.tag_id = @from`),
    isKept: db.prepare<[number], { kept: number }>('SELECT kept FROM tags WHERE id = ?'),
    // Files of `@child` and of the tags below it that `@parent` and the tags below it do not have:
    // those a search for the parent starts to find once `@child` is put below it. Missing files are
    // left out, as searches leave them out.
    newlyFound: db.prepare<[{ child: number; parent: number }], { count: number }>(`
      WITH RECURSIVE
        belowChild(id) AS (
          SELECT @child
          UNION
          SELECT tp.tag_id FROM tag_parents tp JOIN belowChild b ON tp.parent_id = b.id
        ),
        belowParent(id) AS (
          SELECT @parent
          UNION
          SELECT tp.tag_id FROM tag_parents tp JOIN belowParent b ON tp.parent_id = b.id
        )
      SELECT COUNT(*) AS count FROM files f
      WHERE f.missing_since IS NULL
        AND f.id IN (SELECT ft.file_id FROM file_tags ft WHERE ft.tag_id IN belowChild)
        AND f.id NOT IN (SELECT ft.file_id FROM file_tags ft WHERE ft.tag_id IN belowParent)`),
  };
}

/** A tag as a tags export, or another source of tags, describes it. */
export interface TagDefinition {
  /** Its name, as written: it need not be normalized. */
  readonly name: string;
  readonly aliases: readonly string[];
  /**
   * The names of its parent tags: each the name or an alias of another definition, or of a tag of
   * the library, or else the name of a tag to make.
   */
  readonly parents: readonly string[];
  /** Optional key or name of its tag type (e.g. `date`, `person`, `place`). */
  readonly type?: string | null;
}

/** A parent link that `applyDefinitions` adds, and the tags it joins. */
export interface DefinedLink extends TagImportLink {
  /** The id of the tag below, or `null` for a tag that the definitions make. */
  readonly tagId: number | null;
  /** The id of the parent tag, or `null` for a tag that the definitions make. */
  readonly parentId: number | null;
}

/** What `applyDefinitions` did, or would do in a dry run. */
export interface AppliedDefinitions {
  /**
   * What each name of the definitions stands for, by `tagKey`: the id of its tag, or, in a dry run,
   * for a tag still to make, the `tagKey` of the name it is made with. The names of their parent
   * tags are in it, and so are aliases that another tag has: in the definitions, they stand for the
   * tag they are given to.
   */
  readonly named: ReadonlyMap<string, number | string>;
  /** Names of the tags made, in the order of the definitions. */
  readonly created: readonly string[];
  readonly aliases: readonly TagImportAlias[];
  readonly links: readonly DefinedLink[];
  /** Names of the tag types made. */
  readonly typesCreated: readonly string[];
  /** Tags given a type. */
  readonly typed: readonly TagImportType[];
  readonly knownAs: readonly TagImportKnownAs[];
  readonly skipped: readonly TagImportSkip[];
}

/** A tag of the library that a definition stands for. */
interface LibraryTag {
  readonly id: number;
  readonly name: string;
}

/** A tag that definitions make, by the `tagKey` of its name. */
interface TagToMake {
  readonly id: null;
  readonly key: string;
  readonly name: string;
}

/** A tag that a definition stands for: one of the library, or one to make. */
type DefinedTag = LibraryTag | TagToMake;

/** A tag type of the library that definitions reference. */
interface LibraryTagType {
  readonly id: number;
  readonly fold: string;
  readonly name: string;
  readonly kind: TagTypeKind;
}

/** A custom text tag type that definitions make. */
interface TagTypeToMake {
  readonly id: null;
  readonly key: string;
  readonly fold: string;
  readonly name: string;
  readonly icon: TagTypeIcon | null;
  readonly kind: 'text';
}

type DefinedTagType = LibraryTagType | TagTypeToMake;

/** The definitions that name one tag, gathered, their names normalized. */
interface DefinitionGroup {
  readonly name: string;
  readonly key: string;
  readonly aliases: string[];
  readonly parents: string[];
  /** `tagKey` of its parents, to take each once. */
  readonly parentKeys: Set<string>;
  /** First valid tag type given to this group, as normalized; `null` when untyped. */
  type: string | null;
}

/** What the library holds that working out what definitions add needs to read. */
interface LibraryView {
  /** The tag that `name`, normalized, is the name or an alias of. */
  readonly find: (name: string) => ResolvedTag | null;
  readonly aliasCount: (id: number) => number;
  readonly parentCount: (id: number) => number;
  readonly hasParent: (id: number, parentId: number) => boolean;
  /** Every parent link. */
  readonly links: () => readonly { readonly tagId: number; readonly parentId: number }[];
  /** Existing type id of library tag `id`, or `null` when untyped. */
  readonly tagTypeOf: (id: number) => number | null;
  /** Every existing tag type of the library. */
  readonly tagTypes: () => readonly TagTypeRow[];
}

/** What definitions add, worked out before anything is written (`planDefinitions`). */
interface DefinitionPlan {
  /** What each name of the definitions stands for, by `tagKey`. */
  readonly named: ReadonlyMap<string, DefinedTag>;
  /** Custom tag types to make, in order. */
  readonly makeTypes: readonly TagTypeToMake[];
  /** In the order they are made in. */
  readonly make: readonly TagToMake[];
  readonly aliases: readonly { readonly tag: DefinedTag; readonly alias: string }[];
  readonly links: readonly { readonly tag: DefinedTag; readonly parent: DefinedTag }[];
  readonly typed: readonly {
    readonly tag: DefinedTag;
    readonly tagType: DefinedTagType;
    readonly bounds: DateBounds | null;
  }[];
  /** Tags of the library that definitions stand for or put above another: kept from then on. */
  readonly keep: readonly LibraryTag[];
  readonly knownAs: readonly TagImportKnownAs[];
  readonly skipped: readonly TagImportSkip[];
}

/**
 * Tags: each has one name, any number of aliases and any number of parent tags. A name is checked
 * and stored as `normalizeTagName` leaves it, and stands for the same tag as any name with the same
 * `tagKey`. Every method is synchronous (better-sqlite3).
 *
 * A tag made by tagging files (`kept = 0`) goes with its last file (`cleanup`); one made or edited
 * on purpose (`kept = 1`) stays until `deleteTag`.
 *
 * Every method leaves these true:
 * - each tag has exactly one name;
 * - parent links never form a loop;
 * - no tag has more than `MAX_TAG_ALIASES` aliases or more than `MAX_TAG_PARENTS` parents;
 * - a tag with `kept = 0` has no alias, no parent and no child tag: whatever adds one sets
 *   `kept = 1` on the tags it concerns.
 *
 * The methods that change a tag (`createTag` to `mergeTags`) are one transaction each, and change
 * nothing when they answer an error. None answers `busy`: that is for the caller, which knows
 * whether tags are being exported or imported.
 */
export class TagsRepository {
  private readonly db: Db;
  private readonly statements: ReturnType<typeof prepareStatements>;
  /**
   * The place of each tag in the order of names, as `list` last worked it out: comparing names is
   * most of its time (some 30 ms for 5,000 tags), and it lists them again after every tagging. It is
   * used again unless a tag was renamed (`renameTag` forgets it) or is unknown to it (a new tag); a
   * tag deleted only leaves a gap.
   */
  private nameOrder: Map<number, number> | null = null;
  /** Cached lightweight tag type rows for search parsing; cleared whenever `tag_types` changes. */
  private typeLookupCache: readonly SearchTagType[] | null = null;

  constructor(db: Db) {
    this.db = db;
    this.statements = prepareStatements(db);
  }

  /** Lightweight tag types for the search parser, cached until `tag_types` changes. */
  searchTagTypes(): readonly SearchTagType[] {
    this.typeLookupCache ??= this.statements.tagTypes
      .all()
      .map(({ id, key, fold, kind }) => ({ id, key, fold, kind }));
    return this.typeLookupCache;
  }

  /** Every tag type, sorted by name, with how many tags currently carry each. */
  listTagTypes(): TagType[] {
    const counts = new Map(
      this.statements.tagTypeCounts.all().map(({ typeId, tagCount }) => [typeId, tagCount]),
    );
    return this.statements.tagTypes
      .all()
      .sort(byName)
      .map((row) => toTagType(row, counts.get(row.id) ?? 0));
  }

  /** One tag type by id, or `null` when none has this id. */
  getTagType(id: number): TagType | null {
    const row = this.statements.tagTypeById.get(id);
    if (!row) {
      return null;
    }
    return toTagType(row, this.statements.tagTypeCountOf.get(id)?.count ?? 0);
  }

  /** Creates a custom text tag type with an optional curated icon. */
  createTagType(name: string, icon: TagTypeIcon | null = null): TagTypeEditResult {
    return this.transaction((): TagTypeEditResult => {
      const check = normalizeTagTypeName(name);
      if (!check.ok) {
        return typeRefused({ kind: 'invalidName', problem: check.problem });
      }
      if (icon !== null && !isTagTypeIcon(icon)) {
        return typeRefused({ kind: 'invalidIcon' });
      }
      const fold = tagTypeFold(check.name);
      const owner = this.statements.tagTypeByFold.get(fold);
      if (owner) {
        return typeRefused({ kind: 'taken', owner: { id: owner.id, name: owner.name } });
      }
      if ((this.statements.tagTypeCount.get()?.count ?? 0) >= MAX_TAG_TYPES) {
        return typeRefused({ kind: 'limit' });
      }
      const id = Number(
        this.statements.insertTagType.run({
          key: tagTypeKey(check.name),
          fold,
          name: check.name,
          icon,
          kind: 'text',
          createdAt: Date.now(),
        }).lastInsertRowid,
      );
      this.typeLookupCache = null;
      return this.editedTagType(id);
    });
  }

  /** Renames a custom tag type; the built-in Date type cannot be renamed. */
  renameTagType(id: number, name: string): TagTypeEditResult {
    return this.transaction((): TagTypeEditResult => {
      const current = this.statements.tagTypeById.get(id);
      if (!current) {
        return typeRefused({ kind: 'gone' });
      }
      const check = normalizeTagTypeName(name);
      if (!check.ok) {
        return typeRefused({ kind: 'invalidName', problem: check.problem });
      }
      if (check.name === current.name) {
        return this.editedTagType(id);
      }
      if (current.kind === 'date') {
        return typeRefused({ kind: 'builtIn' });
      }
      const fold = tagTypeFold(check.name);
      const owner = this.statements.tagTypeByFold.get(fold);
      if (owner && owner.id !== id) {
        return typeRefused({ kind: 'taken', owner: { id: owner.id, name: owner.name } });
      }
      this.statements.renameTagType.run({
        id,
        key: tagTypeKey(check.name),
        fold,
        name: check.name,
      });
      this.typeLookupCache = null;
      return this.editedTagType(id);
    });
  }

  /** Sets or clears a tag type's icon from the curated `@sg/ui` set. */
  setTagTypeIcon(id: number, icon: TagTypeIcon | null): TagTypeEditResult {
    return this.transaction((): TagTypeEditResult => {
      const current = this.statements.tagTypeById.get(id);
      if (!current) {
        return typeRefused({ kind: 'gone' });
      }
      if (icon !== null && !isTagTypeIcon(icon)) {
        return typeRefused({ kind: 'invalidIcon' });
      }
      if (current.icon !== icon) {
        this.statements.setTagTypeIcon.run({ id, icon });
      }
      return this.editedTagType(id);
    });
  }

  /** Deletes a custom tag type, returning its tags to untyped; Date cannot be deleted. */
  deleteTagType(id: number): TagTypeDeleteResult {
    return this.transaction((): TagTypeDeleteResult => {
      const current = this.statements.tagTypeById.get(id);
      if (!current) {
        return typeRefused({ kind: 'gone' });
      }
      if (current.kind === 'date') {
        return typeRefused({ kind: 'builtIn' });
      }
      this.statements.clearTypeOnTags.run(id);
      this.statements.deleteTagType.run(id);
      this.typeLookupCache = null;
      return { ok: true };
    });
  }

  /** Every tag, sorted by name; the aliases of each sorted the same way, its parents by name. */
  list(): Tag[] {
    const names = this.statements.names.all();
    const tags = new Map<number, ListedTag>();
    for (const { tagId, name, key, isAlias } of names) {
      if (isAlias === 0) {
        tags.set(tagId, {
          id: tagId,
          typeId: null,
          name,
          key,
          aliases: [],
          parents: [],
          fileCount: 0,
        });
      }
    }
    for (const { id, typeId } of this.statements.tagTypesOfAll.all()) {
      const tag = tags.get(id);
      if (tag) {
        tag.typeId = typeId;
      }
    }
    for (const alias of names) {
      if (alias.isAlias === 1) {
        tags.get(alias.tagId)?.aliases.push(alias);
      }
    }
    for (const { tagId, parentId } of this.statements.links.all()) {
      const parent = tags.get(parentId);
      if (parent) {
        tags.get(tagId)?.parents.push(parent);
      }
    }
    for (const { tagId, fileCount } of this.statements.fileCounts.all()) {
      const tag = tags.get(tagId);
      if (tag) {
        tag.fileCount = fileCount;
      }
    }
    const order = this.sortedByName([...tags.values()]);
    const place = (tag: TagRow): number => order.get(tag.id) ?? 0;
    return [...tags.values()]
      .sort((a, b) => place(a) - place(b))
      .map((tag) => ({
        id: tag.id,
        typeId: tag.typeId,
        name: tag.name,
        aliases: tag.aliases.sort(byName).map((alias) => alias.name),
        parentIds: tag.parents.sort((a, b) => place(a) - place(b)).map((parent) => parent.id),
        fileCount: tag.fileCount,
      }));
  }

  /**
   * The place of each of `tags`, every tag of the library, in the order of names: as last worked
   * out when it knows them all, else worked out again.
   */
  private sortedByName(tags: readonly TagRow[]): ReadonlyMap<number, number> {
    const known = this.nameOrder;
    if (known && tags.every((tag) => known.has(tag.id))) {
      return known;
    }
    const order = new Map([...tags].sort(byName).map((tag, index) => [tag.id, index]));
    this.nameOrder = order;
    return order;
  }

  /** One tag as `list()` gives it, or `null` when no tag has this id. */
  get(id: number): Tag | null {
    const names = this.statements.namesOf.all(id);
    const name = names.find((row) => row.isAlias === 0);
    if (!name) {
      return null;
    }
    return {
      id,
      typeId: this.statements.tagMeta.get(id)?.typeId ?? null,
      name: name.name,
      aliases: names
        .filter((row) => row.isAlias === 1)
        .sort(byName)
        .map((alias) => alias.name),
      parentIds: this.parentsOf(id).map((parent) => parent.id),
      fileCount: this.statements.fileCountOf.get(id)?.count ?? 0,
    };
  }

  /**
   * For each of `names`, the tag it is the name or an alias of; `null` when no tag has it, and for
   * a name that cannot be one. Writes nothing.
   */
  resolve(names: readonly string[]): (ResolvedTag | null)[] {
    // One transaction, so that a long list is read under one lock instead of one per name.
    return this.transaction(() =>
      names.map((input) => {
        const check = normalizeTagName(input);
        return check.ok ? this.find(check.name) : null;
      }),
    );
  }

  /**
   * Tags `fileIds` with each of `names`: a name or an alias is that of its tag, and an unknown name
   * makes a tag, one that goes with its last file. Answers for each name, in order: `added` when at
   * least one file gained the tag, `present` when none did, `refused` (tagging nothing) for a name
   * that cannot be one.
   *
   * The tag of an unknown name is made whether or not any of `fileIds` is a file. When none is, it
   * is left without a file until the next `cleanup`, which is for the caller to run when nothing
   * was added.
   */
  addToFiles(fileIds: readonly number[], names: readonly string[]): TagAddOutcome[] {
    const files = jsonIds(fileIds);
    return this.transaction(() =>
      names.map((name): TagAddOutcome => {
        const check = normalizeTagName(name);
        if (!check.ok) {
          return { name, status: 'refused', problem: check.problem };
        }
        const known = this.find(check.name);
        const tag = known ? toRef(known) : this.insertTag(check.name, 0);
        const added = this.statements.attach.run(files, jsonIds([tag.id])).changes > 0;
        return { name, status: added ? 'added' : 'present', tag };
      }),
    );
  }

  /**
   * Gives each of `fileIds` each of `tagIds`: for importers, which resolve names themselves
   * (`resolve`). Returns the number of tags added, counted once per file: tags a file already has
   * are not, and ids that are not a file or a tag are passed over.
   */
  attach(fileIds: readonly number[], tagIds: readonly number[]): number {
    return this.statements.attach.run(jsonIds(fileIds), jsonIds(tagIds)).changes;
  }

  /** Gives each of `toIds` every tag that one of `fromIds` has. */
  copyTags(fromIds: readonly number[], toIds: readonly number[]): void {
    this.statements.copy.run(jsonIds(toIds), jsonIds(fromIds));
  }

  /** Takes `tagIds` from `fileIds`; the tags that only tagging had made go with their last file. */
  removeFromFiles(fileIds: readonly number[], tagIds: readonly number[]): void {
    this.transaction(() => {
      this.statements.detach.run(jsonIds(tagIds), jsonIds(fileIds));
      this.cleanup();
    });
  }

  /**
   * Deletes every tag that was made only by tagging files (`kept = 0`) and that no file carries any
   * more; returns how many. Call it after files that may have carried tags were deleted.
   */
  cleanup(): number {
    return this.statements.cleanup.run().changes;
  }

  /** The tags of a file, sorted as `list()` sorts them. */
  forFile(fileId: number): TagRef[] {
    return this.statements.forFile.all(fileId).sort(byName).map(toRef);
  }

  /** The tags that at least one of `fileIds` has, with how many of them, sorted as `list()`. */
  forSelection(fileIds: readonly number[]): TagUsage[] {
    return this.statements.forSelection
      .all(jsonIds(fileIds))
      .sort(byName)
      .map(({ id, name, fileCount }) => ({ id, name, fileCount }));
  }

  /** The tag names of each of `fileIds`, sorted as `list()` sorts them; untagged files left out. */
  namesForFiles(fileIds: readonly number[]): Map<number, string[]> {
    const names = new Map<number, string[]>();
    for (const [fileId, refs] of this.refsForFiles(fileIds)) {
      names.set(
        fileId,
        refs.map((ref) => ref.name),
      );
    }
    return names;
  }

  /** The tags of each of `fileIds`, sorted as `list()` sorts them; untagged files left out. */
  refsForFiles(fileIds: readonly number[]): Map<number, TagRef[]> {
    const refs = new Map<number, TagRef[]>();
    if (fileIds.length === 0) {
      return refs;
    }
    const carriers = new Map<number, TagRow & { readonly fileIds: number[] }>();
    for (const { fileId, id, name, key } of this.statements.forFiles.all(jsonIds(fileIds))) {
      if (!refs.has(fileId)) {
        refs.set(fileId, []);
      }
      const tag = carriers.get(id);
      if (tag) {
        tag.fileIds.push(fileId);
      } else {
        carriers.set(id, { id, name, key, fileIds: [fileId] });
      }
    }
    // Tags are sorted once and dealt out to their files in that order: comparing names is the slow
    // part, and a page of files carries far fewer distinct tags than it has file tags.
    for (const tag of [...carriers.values()].sort(byName)) {
      const ref = toRef(tag);
      for (const fileId of tag.fileIds) {
        refs.get(fileId)?.push(ref);
      }
    }
    return refs;
  }

  /** The tag ids of each of `fileIds`; untagged files left out. */
  idsForFiles(fileIds: readonly number[]): Map<number, number[]> {
    const ids = new Map<number, number[]>();
    for (const { fileId, tagId } of this.statements.idsForFiles.all(jsonIds(fileIds))) {
      const list = ids.get(fileId);
      if (list) {
        list.push(tagId);
      } else {
        ids.set(fileId, [tagId]);
      }
    }
    return ids;
  }

  count(): number {
    return this.statements.count.get()?.count ?? 0;
  }

  /** Files, present or missing, that have at least one tag. */
  taggedFileCount(): number {
    return this.statements.taggedFileCount.get()?.count ?? 0;
  }

  /**
   * Makes a tag that no file has yet, optionally with a tag type. `taken` when a tag has the name,
   * as its name or an alias; `typeNotFound` when `typeId` does not exist; `invalidDate` when the
   * type is `date` and the name is not a valid ISO date.
   */
  createTag(name: string, typeId: number | null = null): TagEditResult {
    return this.transaction((): TagEditResult => {
      const check = normalizeTagName(name);
      if (!check.ok) {
        return refused({ kind: 'invalid', problem: check.problem });
      }
      const owner = this.find(check.name);
      if (owner) {
        return refused(taken(owner));
      }
      let bounds: DateBounds | null = null;
      if (typeId !== null) {
        const tagType = this.statements.tagTypeById.get(typeId);
        if (!tagType) {
          return refused({ kind: 'typeNotFound' });
        }
        if (tagType.kind === 'date') {
          bounds = parseDateTag(check.name);
          if (bounds === null) {
            return refused({ kind: 'invalidDate' });
          }
        }
      }
      return this.edited(this.insertTag(check.name, 1, typeId, bounds).id);
    });
  }

  /** Assigns `typeId` to tag `id`, or clears its type when `null`. */
  setTagType(id: number, typeId: number | null): TagEditResult {
    return this.transaction((): TagEditResult => {
      const current = this.statements.nameOf.get(id);
      const meta = this.statements.tagMeta.get(id);
      if (!current || !meta) {
        return refused({ kind: 'gone' });
      }
      if (meta.typeId === typeId) {
        return this.edited(id);
      }
      if (typeId === null) {
        this.statements.setTagType.run({ id, typeId: null, dateStart: null, dateEnd: null });
        return this.edited(id);
      }
      const tagType = this.statements.tagTypeById.get(typeId);
      if (!tagType) {
        return refused({ kind: 'typeNotFound' });
      }
      let bounds: DateBounds | null = null;
      if (tagType.kind === 'date') {
        bounds = parseDateTag(current.name);
        if (bounds === null) {
          return refused({ kind: 'invalidDate' });
        }
      }
      this.statements.setTagType.run({
        id,
        typeId,
        dateStart: bounds?.start ?? null,
        dateEnd: bounds?.end ?? null,
      });
      return this.edited(id);
    });
  }

  /**
   * Renames a tag. A change of letter case only, or of characters nobody sees, is a rename; one of
   * its own aliases becomes the name and the old name an alias; otherwise the old name stays as an
   * alias only with `keepOldName`. The very name it has changes nothing. A tag with a `date` type
   * can only be renamed to another valid `YYYY`, `YYYY-MM`, or `YYYY-MM-DD` date.
   */
  renameTag(id: number, name: string, keepOldName: boolean): TagEditResult {
    // Its place among the names may change, even for a change of letter case only.
    this.nameOrder = null;
    return this.transaction((): TagEditResult => {
      const current = this.statements.nameOf.get(id);
      if (!current) {
        return refused({ kind: 'gone' });
      }
      const check = normalizeTagName(name);
      if (!check.ok) {
        return refused({ kind: 'invalid', problem: check.problem });
      }
      if (check.name === current.name) {
        return this.edited(id);
      }
      const key = tagKey(check.name);
      const owner = this.find(check.name);
      if (owner && owner.id !== id) {
        return refused(taken(owner));
      }
      const meta = this.statements.tagMeta.get(id);
      const tagType =
        meta !== undefined && meta.typeId !== null
          ? this.statements.tagTypeById.get(meta.typeId)
          : null;
      let dateBounds: DateBounds | null = null;
      if (tagType?.kind === 'date') {
        dateBounds = parseDateTag(check.name);
        if (dateBounds === null) {
          return refused({ kind: 'invalidDate' });
        }
      }
      if (key === current.key) {
        // Its own name in another letter case, or with other characters nobody sees: only the
        // spelling changes.
        this.statements.promote.run(check.name, key);
      } else if (owner) {
        // The name is made an alias before the alias is made the name: as one statement, the swap
        // fails whenever the alias is the first row updated, the tag then having two names.
        this.statements.demote.run(current.key);
        this.statements.promote.run(check.name, key);
      } else if (keepOldName) {
        if (this.aliasCount(id) >= MAX_TAG_ALIASES) {
          return refused({ kind: 'limit', what: 'aliases' });
        }
        this.statements.demote.run(current.key);
        this.insertName(id, check.name, 0);
      } else {
        this.statements.rename.run({
          key,
          fold: tagFold(check.name),
          name: check.name,
          from: current.key,
        });
      }
      if (dateBounds !== null) {
        this.statements.setTagDateBounds.run({
          id,
          dateStart: dateBounds.start,
          dateEnd: dateBounds.end,
        });
      }
      this.statements.keep.run(id);
      return this.edited(id);
    });
  }

  /** Gives a tag another name. Its own name or one of its aliases changes nothing. */
  addAlias(id: number, alias: string): TagEditResult {
    return this.transaction((): TagEditResult => {
      if (!this.statements.nameOf.get(id)) {
        return refused({ kind: 'gone' });
      }
      const check = normalizeTagName(alias);
      if (!check.ok) {
        return refused({ kind: 'invalid', problem: check.problem });
      }
      const owner = this.find(check.name);
      if (owner) {
        return owner.id === id ? this.edited(id) : refused(taken(owner));
      }
      if (this.aliasCount(id) >= MAX_TAG_ALIASES) {
        return refused({ kind: 'limit', what: 'aliases' });
      }
      this.insertName(id, check.name, 1);
      this.statements.keep.run(id);
      return this.edited(id);
    });
  }

  /**
   * Takes an alias from a tag. A name that is not one of its aliases changes nothing: the name of
   * the tag itself cannot be removed.
   */
  removeAlias(id: number, alias: string): TagEditResult {
    return this.transaction((): TagEditResult => {
      if (!this.statements.nameOf.get(id)) {
        return refused({ kind: 'gone' });
      }
      const check = normalizeTagName(alias);
      if (check.ok) {
        this.statements.deleteAlias.run(tagKey(check.name), id);
      }
      return this.edited(id);
    });
  }

  /**
   * Puts the tag below the tag that `parentName` is the name or an alias of, making that tag when
   * no tag has the name. `loop` when that tag is the tag itself or below it; a tag that is already
   * its parent changes nothing.
   */
  addParent(id: number, parentName: string): TagEditResult {
    return this.transaction((): TagEditResult => {
      const row = this.statements.nameOf.get(id);
      if (!row) {
        return refused({ kind: 'gone' });
      }
      const tag = toRef(row);
      const check = normalizeTagName(parentName);
      if (!check.ok) {
        return refused({ kind: 'invalid', problem: check.problem });
      }
      const known = this.find(check.name);
      if (known) {
        const parent = toRef(known);
        if (parent.id === id) {
          return refused({ kind: 'loop', above: tag, below: tag, through: null });
        }
        const loop = this.loop(tag, parent, false);
        if (loop) {
          return refused(loop);
        }
        if (this.statements.hasParent.get(id, parent.id)) {
          return this.edited(id);
        }
      }
      if (this.parentCount(id) >= MAX_TAG_PARENTS) {
        return refused({ kind: 'limit', what: 'parents' });
      }
      // Made only now that nothing refuses the link: an error leaves no tag behind.
      const parentId = known?.id ?? this.insertTag(check.name, 1).id;
      this.statements.link.run(id, parentId);
      this.statements.keep.run(id);
      this.statements.keep.run(parentId);
      return this.edited(id);
    });
  }

  /** Takes a parent from a tag. A tag that is not its parent changes nothing. */
  removeParent(id: number, parentId: number): TagEditResult {
    return this.transaction((): TagEditResult => {
      if (!this.statements.nameOf.get(id)) {
        return refused({ kind: 'gone' });
      }
      this.statements.unlink.run(id, parentId);
      return this.edited(id);
    });
  }

  /**
   * Deletes a tag: its files lose it and its aliases go. Its child tags move up to each of its
   * parents, so that the tags above still find their files; that cannot make a loop.
   *
   * `limit`, changing nothing, when a child tag would then have more parents than a tag may: the
   * limit must hold for every tag at all times, so that no tag can exist that a tags export cannot
   * hold.
   */
  deleteTag(id: number): TagDeleteResult {
    return this.transaction((): TagDeleteResult => {
      if (!this.statements.nameOf.get(id)) {
        return refused({ kind: 'gone' });
      }
      if (this.statements.childPastParentLimit.get({ id, max: MAX_TAG_PARENTS })) {
        return refused({ kind: 'limit', what: 'parents' });
      }
      this.statements.passChildrenUp.run({ id });
      this.statements.delete.run(id);
      return { ok: true };
    });
  }

  /**
   * Makes one tag of two: the files, parents and child tags of `fromId` become those of `intoId`,
   * and its name and aliases become aliases of `intoId`, which is answered. The same tag twice
   * changes nothing.
   *
   * `loop` when, leaving aside a parent link between the two themselves, one is below the other:
   * the tag in between would end up both above and below the tag kept. That is the only way a
   * merge could make a loop.
   */
  mergeTags(fromId: number, intoId: number): TagEditResult {
    return this.transaction((): TagEditResult => {
      const from = this.statements.nameOf.get(fromId);
      const into = this.statements.nameOf.get(intoId);
      if (!from || !into) {
        return refused({ kind: 'gone' });
      }
      if (fromId === intoId) {
        return this.edited(intoId);
      }
      const refusal = this.mergeRefusal(toRef(from), toRef(into));
      if (refusal) {
        return refused(refusal);
      }
      const fromMeta = this.statements.tagMeta.get(fromId);
      const intoMeta = this.statements.tagMeta.get(intoId);
      const pair = { from: fromId, into: intoId };
      // The link between the two goes first: moved, it would make the kept tag its own parent.
      this.statements.unlink.run(fromId, intoId);
      this.statements.unlink.run(intoId, fromId);
      this.statements.moveFiles.run(pair);
      this.statements.moveParents.run(pair);
      this.statements.moveChildren.run(pair);
      this.statements.moveNames.run(pair);
      if (intoMeta?.typeId === null && fromMeta !== undefined && fromMeta.typeId !== null) {
        const fromType = this.statements.tagTypeById.get(fromMeta.typeId);
        if (fromType?.kind === 'text') {
          this.statements.setTagType.run({
            id: intoId,
            typeId: fromType.id,
            dateStart: null,
            dateEnd: null,
          });
        } else if (fromType?.kind === 'date') {
          const bounds = parseDateTag(into.name);
          if (bounds !== null) {
            this.statements.setTagType.run({
              id: intoId,
              typeId: fromType.id,
              dateStart: bounds.start,
              dateEnd: bounds.end,
            });
          }
        }
      }
      this.statements.delete.run(fromId);
      this.statements.keep.run(intoId);
      return this.edited(intoId);
    });
  }

  /**
   * What `mergeTags(fromId, intoId)` would do, writing nothing: the files that would gain `intoId`,
   * those that carry both, and why it would be refused. `null` when either tag is gone or they are
   * the same tag.
   */
  mergePreview(fromId: number, intoId: number): TagMergePreview | null {
    return this.transaction((): TagMergePreview | null => {
      const from = this.statements.nameOf.get(fromId);
      const into = this.statements.nameOf.get(intoId);
      if (!from || !into || fromId === intoId) {
        return null;
      }
      const files = this.statements.mergedFiles.get({ from: fromId, into: intoId });
      const others = (rows: readonly TagRow[]): number =>
        rows.filter((row) => row.id !== intoId).length;
      return {
        from: toRef(from),
        into: toRef(into),
        filesMoved: files?.moved ?? 0,
        filesWithBoth: files?.both ?? 0,
        aliases: this.statements.namesOf
          .all(fromId)
          .filter((row) => row.isAlias === 1)
          .sort(byName)
          .map((row) => row.name),
        parents: others(this.statements.parentsOf.all(fromId)),
        children: others(this.statements.childrenOf.all(fromId)),
        refusal: this.mergeRefusal(toRef(from), toRef(into)),
      };
    });
  }

  /**
   * Puts the tag that `childName` is the name or an alias of below tag `id`, making that tag when
   * no tag has the name: `addParent` seen from the parent. Answers tag `id`.
   */
  addChild(id: number, childName: string): TagEditResult {
    return this.transaction((): TagEditResult => {
      const row = this.statements.nameOf.get(id);
      if (!row) {
        return refused({ kind: 'gone' });
      }
      const check = normalizeTagName(childName);
      if (!check.ok) {
        return refused({ kind: 'invalid', problem: check.problem });
      }
      const known = this.find(check.name);
      if (known) {
        const linked = this.addParent(known.id, row.name);
        return linked.ok ? this.edited(id) : linked;
      }
      // A new tag cannot be above any other: the link can neither loop nor pass a limit.
      const child = this.insertTag(check.name, 1);
      this.statements.link.run(child.id, id);
      this.statements.keep.run(id);
      return this.edited(id);
    });
  }

  /** How many child tags tag `id` has, one step down. */
  childCount(id: number): number {
    return this.statements.childCount.get(id)?.count ?? 0;
  }

  /** What a tag stands for in the library; `null` when no tag has this id. */
  details(id: number): TagDetails | null {
    return this.transaction((): TagDetails | null => {
      const tag = this.get(id);
      const reach = this.statements.reach.get({ id });
      if (!tag || !reach) {
        return null;
      }
      return {
        tag,
        parents: this.parentsOf(id).map(toRef),
        children: this.statements.childrenOf.all(id).sort(byName).map(toRef),
        tagsBelow: reach.tagsBelow,
        ownFiles: reach.ownFiles,
        filesWithBelow: reach.filesWithBelow,
        taggedFiles: tag.fileCount,
        forgottenFiles: reach.forgottenFiles,
      };
    });
  }

  /**
   * Every tag made or edited on purpose (`kept = 1`), sorted by name, with its aliases, the names
   * of its parent tags and its tag type key when it has one: what a tags export says of tags
   * besides the tags of its files. Read at once, so that each parent named is a tag as it is named.
   */
  definitions(): TagDefinition[] {
    return this.transaction(() => {
      const names = this.statements.names.all();
      const nameById = new Map<number, Sortable>();
      for (const row of names) {
        if (row.isAlias === 0) {
          nameById.set(row.tagId, row);
        }
      }
      const typeKeyById = new Map(this.statements.tagTypes.all().map((row) => [row.id, row.key]));
      const typeByTag = new Map(
        this.statements.tagTypesOfAll.all().map(({ id, typeId }) => [id, typeKeyById.get(typeId)]),
      );
      const kept = new Map<
        number,
        { name: Sortable; aliases: Sortable[]; parents: Sortable[]; type: string | undefined }
      >();
      for (const { id } of this.statements.keptIds.all()) {
        const name = nameById.get(id);
        if (name) {
          kept.set(id, { name, aliases: [], parents: [], type: typeByTag.get(id) });
        }
      }
      for (const row of names) {
        if (row.isAlias === 1) {
          kept.get(row.tagId)?.aliases.push(row);
        }
      }
      for (const { tagId, parentId } of this.statements.links.all()) {
        const parent = nameById.get(parentId);
        if (parent) {
          kept.get(tagId)?.parents.push(parent);
        }
      }
      return [...kept.values()]
        .sort((a, b) => byName(a.name, b.name))
        .map(({ name, aliases, parents, type }) => ({
          name: name.name,
          aliases: aliases.sort(byName).map((alias) => alias.name),
          parents: parents.sort(byName).map((parent) => parent.name),
          ...(type !== undefined ? { type } : {}),
        }));
    });
  }

  /**
   * Tag types to include in a tags export header: every custom or modified tag type, plus every
   * tag type used by at least one kept tag. Empty when no tag is typed and defaults are untouched.
   */
  exportedTagTypes(): TagTypeDefinition[] {
    return this.transaction(() => {
      const usedTypeIds = new Set(this.statements.tagTypesOfAll.all().map(({ typeId }) => typeId));
      const defaults = new Map(DEFAULT_TAG_TYPES.map((type) => [type.key, type]));
      return this.statements.tagTypes
        .all()
        .filter((row) => {
          if (usedTypeIds.has(row.id)) {
            return true;
          }
          const seed = defaults.get(row.key);
          if (seed === undefined) {
            return true;
          }
          return seed.name !== row.name || seed.icon !== row.icon || seed.kind !== row.kind;
        })
        .sort(byName)
        .map((row) => ({
          name: row.name,
          ...(row.icon !== null && isTagTypeIcon(row.icon) ? { icon: row.icon } : {}),
        }));
    });
  }

  /**
   * Adds what `definitions` and `tagTypes` say of tags, and never removes anything: for importers.
   * One transaction; with `dryRun`, nothing is written and the answer tells what would be.
   */
  applyDefinitions(
    definitions: readonly TagDefinition[],
    dryRun: boolean,
    tagTypes: readonly TagTypeDefinition[] = [],
  ): AppliedDefinitions {
    return this.transaction((): AppliedDefinitions => {
      const plan = planDefinitions(definitions, tagTypes, {
        find: (name) => this.find(name),
        aliasCount: (id) => this.aliasCount(id),
        parentCount: (id) => this.parentCount(id),
        hasParent: (id, parentId) => this.statements.hasParent.get(id, parentId) !== undefined,
        links: () => this.statements.links.all(),
        tagTypeOf: (id) => this.statements.tagMeta.get(id)?.typeId ?? null,
        tagTypes: () => this.statements.tagTypes.all(),
      });
      const madeTypes = new Map<TagTypeToMake, number>();
      if (!dryRun && plan.makeTypes.length > 0) {
        const now = Date.now();
        for (const tagType of plan.makeTypes) {
          const id = Number(
            this.statements.insertTagType.run({
              key: tagType.key,
              fold: tagType.fold,
              name: tagType.name,
              icon: tagType.icon,
              kind: 'text',
              createdAt: now,
            }).lastInsertRowid,
          );
          madeTypes.set(tagType, id);
        }
        this.typeLookupCache = null;
      }
      const made = new Map<TagToMake, number>();
      if (!dryRun) {
        for (const tag of plan.make) {
          made.set(tag, this.insertTag(tag.name, 1).id);
        }
      }
      // In a dry run, a tag or tag type to make has no id.
      const idOf = (tag: DefinedTag): number | null => tag.id ?? made.get(tag) ?? null;
      const typeIdOf = (tagType: DefinedTagType): number | null =>
        tagType.id ?? madeTypes.get(tagType) ?? null;
      if (!dryRun) {
        for (const { tag, alias } of plan.aliases) {
          this.insertName(idOf(tag) as number, alias, 1);
        }
        for (const { tag, parent } of plan.links) {
          this.statements.link.run(idOf(tag) as number, idOf(parent) as number);
        }
        for (const { tag, tagType, bounds } of plan.typed) {
          this.statements.setTagType.run({
            id: idOf(tag) as number,
            typeId: typeIdOf(tagType),
            dateStart: bounds?.start ?? null,
            dateEnd: bounds?.end ?? null,
          });
        }
        for (const tag of plan.keep) {
          this.statements.keep.run(tag.id);
        }
      }
      return {
        named: new Map(
          [...plan.named].map(([key, tag]) => [key, idOf(tag) ?? (tag as TagToMake).key]),
        ),
        created: plan.make.map((tag) => tag.name),
        aliases: plan.aliases.map(({ tag, alias }) => ({ tag: tag.name, alias })),
        links: plan.links.map(({ tag, parent }) => ({
          tag: tag.name,
          parent: parent.name,
          tagId: idOf(tag),
          parentId: idOf(parent),
        })),
        typesCreated: plan.makeTypes.map((tagType) => tagType.name),
        typed: plan.typed.map(({ tag, tagType }) => ({ tag: tag.name, type: tagType.name })),
        knownAs: plan.knownAs,
        skipped: plan.skipped,
      };
    });
  }

  /**
   * Files of tag `tagId` and of the tags below it that a search for tag `parentId` does not find
   * (all of them when `parentId` is `null`): those it starts to find once `tagId` is put below it.
   * Missing files are left out, as searches leave them out.
   */
  newlyFound(tagId: number, parentId: number | null): number {
    return this.statements.newlyFound.get({ child: tagId, parent: parentId ?? 0 })?.count ?? 0;
  }

  private transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  /** The tag that `name`, already normalized, is the name or an alias of. */
  private find(name: string): ResolvedTag | null {
    const row = this.statements.byKey.get(tagKey(name));
    return row ? { id: row.id, name: row.name, viaAlias: row.viaAlias === 1 } : null;
  }

  /** The parents of a tag, sorted by name. */
  private parentsOf(id: number): TagRow[] {
    return this.statements.parentsOf.all(id).sort(byName);
  }

  private aliasCount(id: number): number {
    return this.statements.aliasCount.get(id)?.count ?? 0;
  }

  private parentCount(id: number): number {
    return this.statements.parentCount.get(id)?.count ?? 0;
  }

  /** Makes a tag named `name`: a normalized name that no tag has. */
  private insertTag(
    name: string,
    kept: 0 | 1,
    typeId: number | null = null,
    bounds: DateBounds | null = null,
  ): TagRef {
    const id = Number(
      this.statements.insertTag.run(
        kept,
        Date.now(),
        typeId,
        bounds?.start ?? null,
        bounds?.end ?? null,
      ).lastInsertRowid,
    );
    this.insertName(id, name, 0);
    return { id, name };
  }

  /** Stores `name`, normalized and held by no tag, as the name or an alias of tag `tagId`. */
  private insertName(tagId: number, name: string, isAlias: 0 | 1): void {
    this.statements.insertName.run({
      key: tagKey(name),
      fold: tagFold(name),
      name,
      tagId,
      isAlias,
    });
  }

  /**
   * The error that refuses to put `above` below `below`: `null` unless `below` is already below
   * `above`. It names the child tag of `above` that leads down to `below`, or none when `below` is
   * itself a child tag of `above`. With `besidesDirectLink`, being a child tag of `above` does not
   * count, only another way down does: a merge of the two drops that link.
   */
  private loop(above: TagRef, below: TagRef, besidesDirectLink: boolean): TagEditError | null {
    const steps = this.statements.stepsDown.all({ above: above.id, below: below.id });
    if (!besidesDirectLink && steps.some((step) => step.id === below.id)) {
      return { kind: 'loop', above, below, through: null };
    }
    const through = steps
      .filter((step) => step.id !== below.id)
      .sort(byName)
      .at(0);
    return through ? { kind: 'loop', above, below, through: toRef(through) } : null;
  }

  /**
   * Why merging `from` into `into`, two tags, is refused; `null` when it is not. `loop` when,
   * leaving aside a parent link between the two, one is below the other; `limit` when the kept tag
   * would have more aliases or parents than a tag may.
   */
  private mergeRefusal(from: TagRef, into: TagRef): TagEditError | null {
    const loop = this.loop(into, from, true) ?? this.loop(from, into, true);
    if (loop) {
      return loop;
    }
    if (this.aliasCount(into.id) + 1 + this.aliasCount(from.id) > MAX_TAG_ALIASES) {
      return { kind: 'limit', what: 'aliases' };
    }
    const pair = { from: from.id, into: into.id };
    if ((this.statements.mergedParentCount.get(pair)?.count ?? 0) > MAX_TAG_PARENTS) {
      return { kind: 'limit', what: 'parents' };
    }
    return null;
  }

  /** The answer to a change made to tag `id`, or to one it did not need: the tag as it is now. */
  private edited(id: number): TagEditResult {
    const tag = this.get(id);
    return tag ? { ok: true, tag } : refused({ kind: 'gone' });
  }

  /** The answer to a change made to tag type `id`: the tag type as it is now. */
  private editedTagType(id: number): TagTypeEditResult {
    const tagType = this.getTagType(id);
    return tagType ? { ok: true, tagType } : typeRefused({ kind: 'gone' });
  }
}

function toTagType(row: TagTypeRow, tagCount: number): TagType {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    icon: row.icon !== null && isTagTypeIcon(row.icon) ? row.icon : null,
    kind: row.kind,
    tagCount,
  };
}

/** A tag as it is answered: without what it is sorted by here, or how it was found. */
function toRef({ id, name }: TagRef): TagRef {
  return { id, name };
}

/**
 * `definitions` with their names normalized, those that name one tag gathered into one group, in
 * the order of their first definition. A name that cannot be one is passed over. Of two groups
 * that give one alias, the first keeps it (`skipped` says so of the other); an alias that is a
 * name of its own group is passed over, and so is a parent named twice.
 */
function groupDefinitions(
  definitions: readonly TagDefinition[],
  skipped: TagImportSkip[],
): { groups: DefinitionGroup[]; owners: Map<string, DefinitionGroup> } {
  const groups: DefinitionGroup[] = [];
  /** The group that each name stands for, by `tagKey`. */
  const owners = new Map<string, DefinitionGroup>();
  for (const definition of definitions) {
    const check = normalizeTagName(definition.name);
    if (!check.ok) {
      continue;
    }
    const key = tagKey(check.name);
    let group = owners.get(key);
    if (!group) {
      group = {
        name: check.name,
        key,
        aliases: [],
        parents: [],
        parentKeys: new Set(),
        type: null,
      };
      groups.push(group);
      owners.set(key, group);
    }
    if (typeof definition.type === 'string') {
      const typeCheck = normalizeTagTypeName(definition.type);
      if (typeCheck.ok) {
        if (group.type === null) {
          group.type = typeCheck.name;
        } else if (tagTypeFold(group.type) !== tagTypeFold(typeCheck.name)) {
          skipped.push({
            kind: 'typeTaken',
            tag: group.name,
            type: typeCheck.name,
            current: group.type,
          });
        }
      }
    }
    for (const input of definition.aliases) {
      const alias = normalizeTagName(input);
      if (!alias.ok) {
        continue;
      }
      const aliasKey = tagKey(alias.name);
      const owner = owners.get(aliasKey);
      if (!owner) {
        owners.set(aliasKey, group);
        group.aliases.push(alias.name);
      } else if (owner !== group) {
        skipped.push({ kind: 'aliasTaken', tag: group.name, alias: alias.name, owner: owner.name });
      }
    }
    for (const input of definition.parents) {
      const parent = normalizeTagName(input);
      if (!parent.ok) {
        continue;
      }
      const parentKey = tagKey(parent.name);
      if (!group.parentKeys.has(parentKey)) {
        group.parentKeys.add(parentKey);
        group.parents.push(parent.name);
      }
    }
  }
  return { groups, owners };
}

/** Works out what `applyDefinitions` adds, reading `library` and writing nothing. */
function planDefinitions(
  definitions: readonly TagDefinition[],
  tagTypes: readonly TagTypeDefinition[],
  library: LibraryView,
): DefinitionPlan {
  const skipped: TagImportSkip[] = [];
  const knownAs: TagImportKnownAs[] = [];
  const { groups, owners } = groupDefinitions(definitions, skipped);

  // Existing library tag types by id and by fold, plus any described in the export header.
  const existingTypes = library.tagTypes();
  const existingTypeById = new Map<number, LibraryTagType>();
  const typeByFold = new Map<string, DefinedTagType>();
  for (const row of existingTypes) {
    const libType: LibraryTagType = { id: row.id, fold: row.fold, name: row.name, kind: row.kind };
    existingTypeById.set(row.id, libType);
    typeByFold.set(row.fold, libType);
  }
  const headerTypes = new Map<
    string,
    { readonly name: string; readonly icon: TagTypeIcon | null }
  >();
  for (const entry of tagTypes) {
    const check = normalizeTagTypeName(entry.name);
    if (!check.ok) {
      continue;
    }
    const fold = tagTypeFold(check.name);
    if (!headerTypes.has(fold)) {
      const icon =
        entry.icon !== undefined && entry.icon !== null && isTagTypeIcon(entry.icon)
          ? entry.icon
          : null;
      headerTypes.set(fold, { name: check.name, icon });
    }
  }
  const makeTypes: TagTypeToMake[] = [];
  const ensureTagType = (rawName: string): DefinedTagType | null => {
    const check = normalizeTagTypeName(rawName);
    if (!check.ok) {
      return null;
    }
    const fold = tagTypeFold(check.name);
    const known = typeByFold.get(fold);
    if (known) {
      return known;
    }
    if (existingTypes.length + makeTypes.length >= MAX_TAG_TYPES) {
      return null;
    }
    const described = headerTypes.get(fold);
    const displayName = described?.name ?? check.name;
    const created: TagTypeToMake = {
      id: null,
      key: tagTypeKey(displayName),
      fold,
      name: displayName,
      icon: described?.icon ?? null,
      kind: 'text',
    };
    makeTypes.push(created);
    typeByFold.set(fold, created);
    return created;
  };
  for (const { name } of headerTypes.values()) {
    ensureTagType(name);
  }

  // One object for each tag, so that tags compare as objects: the library's by id, those to make
  // by key, in the order they come up.
  const libraryTags = new Map<number, LibraryTag>();
  const libraryTag = ({ id, name }: TagRef): LibraryTag => {
    let tag = libraryTags.get(id);
    if (!tag) {
      tag = { id, name };
      libraryTags.set(id, tag);
    }
    return tag;
  };
  const toMake = new Map<string, TagToMake>();
  const tagToMake = (key: string, name: string): TagToMake => {
    let tag = toMake.get(key);
    if (!tag) {
      tag = { id: null, key, name };
      toMake.set(key, tag);
    }
    return tag;
  };

  // What each group stands for.
  const groupTags = new Map<DefinitionGroup, DefinedTag>();
  for (const group of groups) {
    const own = library.find(group.name);
    if (own) {
      groupTags.set(group, libraryTag(own));
      if (own.viaAlias) {
        knownAs.push({ exported: group.name, tag: own.name });
      }
      continue;
    }
    const byAlias = new Map<number, ResolvedTag>();
    for (const alias of group.aliases) {
      const found = library.find(alias);
      if (found) {
        byAlias.set(found.id, found);
      }
    }
    const [only] = byAlias.values();
    if (byAlias.size === 1 && only) {
      groupTags.set(group, libraryTag(only));
      knownAs.push({ exported: group.name, tag: only.name });
    } else {
      groupTags.set(group, tagToMake(group.key, group.name));
    }
  }
  const tagOf = (group: DefinitionGroup): DefinedTag => groupTags.get(group) as DefinedTag;

  // Aliases: the names of each group that no tag has.
  const aliases: { tag: DefinedTag; alias: string }[] = [];
  const aliasesOf = new Map<DefinedTag, { readonly keys: Set<string>; readonly had: number }>();
  for (const group of groups) {
    const tag = tagOf(group);
    let given = aliasesOf.get(tag);
    if (!given) {
      given = { keys: new Set(), had: tag.id === null ? 0 : library.aliasCount(tag.id) };
      aliasesOf.set(tag, given);
    }
    // The name of a group stands for a tag of the library only through its aliases: it is free.
    const names = tag.id !== null && library.find(group.name) === null ? [group.name] : [];
    for (const alias of group.aliases) {
      const owner = library.find(alias);
      if (owner === null) {
        names.push(alias);
      } else if (owner.id !== tag.id) {
        skipped.push({ kind: 'aliasTaken', tag: tag.name, alias, owner: owner.name });
      }
    }
    for (const name of names) {
      const key = tagKey(name);
      if (given.keys.has(key)) {
        continue;
      }
      if (given.had + given.keys.size >= MAX_TAG_ALIASES) {
        skipped.push({ kind: 'aliasLimit', tag: tag.name, alias: name });
        continue;
      }
      given.keys.add(key);
      aliases.push({ tag, alias: name });
    }
  }

  // Parent links the tags lack, each once.
  const nodes = new Map<DefinedTag, number>();
  // A tag of the library is the node of its id, a tag to make one below zero.
  const nodeOf = (tag: DefinedTag): number => {
    let node = nodes.get(tag);
    if (node === undefined) {
      node = tag.id ?? -(nodes.size + 1);
      nodes.set(tag, node);
    }
    return node;
  };
  // A parent tag: the one a group stands for, else the one of the library, else one to make.
  const parentTag = (name: string, key: string): DefinedTag => {
    const owner = owners.get(key);
    if (owner) {
      return tagOf(owner);
    }
    const found = library.find(name);
    return found ? libraryTag(found) : tagToMake(key, name);
  };
  const candidates: { tag: DefinedTag; parent: DefinedTag }[] = [];
  const considered = new Set<string>();
  for (const group of groups) {
    const tag = tagOf(group);
    for (const name of group.parents) {
      const key = tagKey(name);
      const parent = parentTag(name, key);
      if (parent === tag) {
        skipped.push({ kind: 'loop', tag: tag.name, parent: parent.name });
        continue;
      }
      if (tag.id !== null && parent.id !== null && library.hasParent(tag.id, parent.id)) {
        continue;
      }
      const pair = `${nodeOf(tag)}>${nodeOf(parent)}`;
      if (!considered.has(pair)) {
        considered.add(pair);
        candidates.push({ tag, parent });
      }
    }
  }

  // The library's links never make a loop: a loop takes at least one new link, and every link of
  // a loop joins two tags of one strongly connected group.
  const graph = new Map<number, number[]>();
  const edge = (from: number, to: number): void => {
    const targets = graph.get(from);
    if (targets) {
      targets.push(to);
    } else {
      graph.set(from, [to]);
    }
  };
  if (candidates.length > 0) {
    for (const { tagId, parentId } of library.links()) {
      edge(tagId, parentId);
    }
  }
  for (const { tag, parent } of candidates) {
    edge(nodeOf(tag), nodeOf(parent));
  }
  const group = stronglyConnected(
    graph,
    candidates.map(({ tag }) => nodeOf(tag)),
  );
  const links: { tag: DefinedTag; parent: DefinedTag }[] = [];
  const parentCounts = new Map<DefinedTag, number>();
  for (const { tag, parent } of candidates) {
    if (group.get(nodeOf(tag)) === group.get(nodeOf(parent))) {
      skipped.push({ kind: 'loop', tag: tag.name, parent: parent.name });
      continue;
    }
    const count = parentCounts.get(tag) ?? (tag.id === null ? 0 : library.parentCount(tag.id));
    if (count >= MAX_TAG_PARENTS) {
      skipped.push({ kind: 'parentLimit', tag: tag.name, parent: parent.name });
      continue;
    }
    parentCounts.set(tag, count + 1);
    links.push({ tag, parent });
  }

  // Tag types: assign to untyped tags only, enforcing strict ISO date names for `date` types.
  const typed: {
    readonly tag: DefinedTag;
    readonly tagType: DefinedTagType;
    readonly bounds: DateBounds | null;
  }[] = [];
  const assignedTypes = new Map<DefinedTag, DefinedTagType>();
  for (const entry of groups) {
    if (entry.type === null) {
      continue;
    }
    const check = normalizeTagTypeName(entry.type);
    if (!check.ok) {
      continue;
    }
    const tag = tagOf(entry);
    const fold = tagTypeFold(check.name);
    const wantedName = typeByFold.get(fold)?.name ?? headerTypes.get(fold)?.name ?? check.name;
    if (tag.id !== null) {
      const currentTypeId = library.tagTypeOf(tag.id);
      if (currentTypeId !== null) {
        const current = existingTypeById.get(currentTypeId);
        if (current?.fold !== fold) {
          skipped.push({
            kind: 'typeTaken',
            tag: tag.name,
            type: wantedName,
            current: current?.name ?? '',
          });
        }
        continue;
      }
    }
    const already = assignedTypes.get(tag);
    if (already !== undefined) {
      if (already.fold !== fold) {
        skipped.push({
          kind: 'typeTaken',
          tag: tag.name,
          type: wantedName,
          current: already.name,
        });
      }
      continue;
    }
    const resolved = ensureTagType(entry.type);
    if (resolved === null) {
      skipped.push({ kind: 'typeLimit', tag: tag.name, type: wantedName });
      continue;
    }
    let bounds: DateBounds | null = null;
    if (resolved.kind === 'date') {
      bounds = parseDateTag(tag.name);
      if (bounds === null) {
        skipped.push({ kind: 'invalidDate', tag: tag.name, type: resolved.name });
        continue;
      }
    }
    assignedTypes.set(tag, resolved);
    typed.push({ tag, tagType: resolved, bounds });
  }

  // Made: the tags of groups, and the parents of the links kept.
  const used = new Set<DefinedTag>(groupTags.values());
  for (const { parent } of links) {
    used.add(parent);
  }
  const named = new Map<string, DefinedTag>();
  for (const [key, owner] of owners) {
    named.set(key, tagOf(owner));
  }
  for (const tag of toMake.values()) {
    if (used.has(tag) && !named.has(tag.key)) {
      named.set(tag.key, tag);
    }
  }
  return {
    named,
    makeTypes,
    make: [...toMake.values()].filter((tag) => used.has(tag)),
    aliases,
    links,
    typed,
    keep: [...used].filter((tag): tag is LibraryTag => tag.id !== null),
    knownAs,
    skipped,
  };
}

/**
 * The strongly connected group of each node reachable from `roots` along `graph`, by number:
 * Tarjan's algorithm, without recursion, so that a chain of any length takes no stack.
 */
function stronglyConnected(
  graph: ReadonlyMap<number, readonly number[]>,
  roots: readonly number[],
): Map<number, number> {
  const order = new Map<number, number>();
  const low = new Map<number, number>();
  const group = new Map<number, number>();
  const stack: number[] = [];
  const onStack = new Set<number>();
  let groups = 0;
  const visit = (node: number): void => {
    order.set(node, order.size);
    low.set(node, order.size - 1);
    stack.push(node);
    onStack.add(node);
  };
  for (const root of roots) {
    if (order.has(root)) {
      continue;
    }
    visit(root);
    const path: { readonly node: number; next: number }[] = [{ node: root, next: 0 }];
    while (path.length > 0) {
      const frame = path[path.length - 1] as { readonly node: number; next: number };
      const targets = graph.get(frame.node) ?? [];
      if (frame.next < targets.length) {
        const target = targets[frame.next++] as number;
        if (!order.has(target)) {
          visit(target);
          path.push({ node: target, next: 0 });
        } else if (onStack.has(target)) {
          low.set(frame.node, Math.min(low.get(frame.node) as number, order.get(target) as number));
        }
        continue;
      }
      path.pop();
      const caller = path.at(-1);
      if (caller) {
        low.set(
          caller.node,
          Math.min(low.get(caller.node) as number, low.get(frame.node) as number),
        );
      }
      if (low.get(frame.node) === order.get(frame.node)) {
        let member: number;
        do {
          member = stack.pop() as number;
          onStack.delete(member);
          group.set(member, groups);
        } while (member !== frame.node);
        groups++;
      }
    }
  }
  return group;
}

/** The answer to a change that was not made. */
function refused(error: TagEditError): { readonly ok: false; readonly error: TagEditError } {
  return { ok: false, error };
}

/** The answer to a tag-type change that was not made. */
function typeRefused(error: TagTypeEditError): {
  readonly ok: false;
  readonly error: TagTypeEditError;
} {
  return { ok: false, error };
}

/** The error for a name that `owner`, another tag, already has. */
function taken(owner: ResolvedTag): TagEditError {
  return { kind: 'taken', owner: toRef(owner), asAlias: owner.viaAlias };
}
