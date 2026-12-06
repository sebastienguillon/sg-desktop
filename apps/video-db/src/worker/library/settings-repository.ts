import type {
  FolderKind,
  LookupLanguage,
  Settings,
  SortDirection,
  SortField,
  SortOrder,
  TitleSortField,
  TitleSortOrder,
  TitleView,
} from '@shared/model';
import { DEFAULT_SETTINGS, LOOKUP_LANGUAGES, TITLE_VIEWS } from '@shared/model';
import type { Db } from '../database/database';

const SORT_FIELDS: readonly SortField[] = ['name', 'folder', 'modified', 'size'];
const TITLE_SORT_FIELDS: readonly TitleSortField[] = ['name', 'year', 'added'];
const SORT_DIRECTIONS: readonly SortDirection[] = ['asc', 'desc'];

/** The key of the time `is:new` counts films from; `title-search.ts` reads it in SQL. */
export const NEW_SINCE = 'newSince';
/** …and shows. */
export const NEW_SHOWS_SINCE = 'newShowsSince';

function prepareStatements(db: Db) {
  return {
    all: db.prepare<[], { key: string; value: string }>('SELECT key, value FROM settings'),
    set: db.prepare<[string, string]>(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value`),
  };
}

/** User preferences, stored in the catalogue. A stored value that makes no sense is passed over. */
export class SettingsRepository {
  private readonly statements: ReturnType<typeof prepareStatements>;
  /** Lookups are in English, whatever the language of the system, until the user says otherwise. */
  private readonly defaults: Settings = DEFAULT_SETTINGS;

  constructor(db: Db) {
    this.statements = prepareStatements(db);
  }

  get(): Settings {
    const stored = new Map<string, unknown>();
    for (const { key, value } of this.statements.all.all()) {
      try {
        stored.set(key, JSON.parse(value));
      } catch {
        // Not JSON: the default stands.
      }
    }
    return {
      sort: sortOrder(stored.get('sort'), SORT_FIELDS) ?? this.defaults.sort,
      titleSort: sortOrder(stored.get('titleSort'), TITLE_SORT_FIELDS) ?? this.defaults.titleSort,
      titleView: titleView(stored.get('titleView')) ?? this.defaults.titleView,
      lookupLanguage: lookupLanguage(stored.get('lookupLanguage')) ?? this.defaults.lookupLanguage,
      checkAtLaunch: (stored.get('checkAtLaunch') ?? this.defaults.checkAtLaunch) !== false,
    };
  }

  /**
   * Since when films, or shows, are new to `is:new`: the start of the last scan of the folders of
   * that kind that found new files. Kept with the settings, though the user does not set it.
   */
  setNewSince(kind: FolderKind, time: number): void {
    this.statements.set.run(kind === 'films' ? NEW_SINCE : NEW_SHOWS_SINCE, JSON.stringify(time));
  }

  update(patch: Partial<Settings>): Settings {
    const sort: SortOrder | null = sortOrder(patch.sort, SORT_FIELDS);
    if (sort !== null) {
      this.statements.set.run('sort', JSON.stringify(sort));
    }
    const titleSort: TitleSortOrder | null = sortOrder(patch.titleSort, TITLE_SORT_FIELDS);
    if (titleSort !== null) {
      this.statements.set.run('titleSort', JSON.stringify(titleSort));
    }
    const view = titleView(patch.titleView);
    if (view !== null) {
      this.statements.set.run('titleView', JSON.stringify(view));
    }
    const language = lookupLanguage(patch.lookupLanguage);
    if (language !== null) {
      this.statements.set.run('lookupLanguage', JSON.stringify(language));
    }
    if (typeof patch.checkAtLaunch === 'boolean') {
      this.statements.set.run('checkAtLaunch', JSON.stringify(patch.checkAtLaunch));
    }
    return this.get();
  }
}

function sortOrder<Field extends string>(
  value: unknown,
  fields: readonly Field[],
): { field: Field; direction: SortDirection } | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { field, direction } = value as { field?: unknown; direction?: unknown };
  const knownField = fields.find((known) => known === field);
  const knownDirection = SORT_DIRECTIONS.find((known) => known === direction);
  return knownField === undefined || knownDirection === undefined
    ? null
    : { field: knownField, direction: knownDirection };
}

function titleView(value: unknown): TitleView | null {
  return TITLE_VIEWS.find((view) => view === value) ?? null;
}

function lookupLanguage(value: unknown): LookupLanguage | null {
  return LOOKUP_LANGUAGES.find((language) => language.code === value)?.code ?? null;
}
