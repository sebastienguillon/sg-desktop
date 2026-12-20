import type {
  CatalogEntry,
  CatalogFilters,
  CatalogStatus,
  CatalogTextMatch,
  DeletePreview,
  Diagnostics,
  FileContextMenuRequest,
  FileDetails,
  FileSummary,
  IndexStatus,
  LibraryRoot,
  SearchRequest,
  SearchResult,
  Settings,
  Tag,
  TagAddOutcome,
  TagDeleteResult,
  TagDetails,
  TagEditResult,
  TagExportRecord,
  TagExportResult,
  TagImportPreview,
  TagImportResult,
  TagImportSource,
  TagMergePreview,
  TagType,
  TagTypeDeleteResult,
  TagTypeEditResult,
  TagUsage,
} from './model';
import { MESSAGE_PREFIX, PRODUCT_NAME } from './product';
import type { TagTypeIcon } from './tag-types';

/** Served by the indexer worker to the renderer, over a MessagePort that bypasses the main process. */
export interface LibraryApi {
  readonly search: (request: SearchRequest) => SearchResult;
  readonly getFiles: (ids: readonly number[]) => readonly FileSummary[];
  readonly getDetails: (id: number) => FileDetails | null;
  readonly getSelectionTags: (ids: readonly number[]) => readonly TagUsage[];
  readonly listTags: () => readonly Tag[];
  readonly listTagTypes: () => readonly TagType[];
  /** Creates a custom text tag type with an optional curated icon. */
  readonly createTagType: (name: string, icon?: TagTypeIcon | null) => TagTypeEditResult;
  /** Renames a custom tag type; the built-in Date type cannot be renamed. */
  readonly renameTagType: (id: number, name: string) => TagTypeEditResult;
  /** Sets or clears a tag type's icon. */
  readonly setTagTypeIcon: (id: number, icon: TagTypeIcon | null) => TagTypeEditResult;
  /** Deletes a custom tag type, returning its tags to untyped; Date cannot be deleted. */
  readonly deleteTagType: (id: number) => TagTypeDeleteResult;
  /**
   * Tags `fileIds` with each of `names`: a name or an alias is that of its tag, and an unknown name
   * makes a tag. Answers for each name, in order; a refused name tags nothing.
   */
  readonly addTags: (
    fileIds: readonly number[],
    names: readonly string[],
  ) => readonly TagAddOutcome[];
  /**
   * Takes the tags from the files. A tag made only by tagging files goes with its last file; one
   * made or edited on purpose stays until `deleteTag`.
   */
  readonly removeTags: (fileIds: readonly number[], tagIds: readonly number[]) => void;
  /** Stars the files (`favorite`), or takes their star. */
  readonly setFavorite: (fileIds: readonly number[], favorite: boolean) => void;
  /**
   * Takes the star from the files when all of them have it, and stars them all otherwise; answers
   * whether they are favorites now.
   */
  readonly toggleFavorite: (fileIds: readonly number[]) => boolean;
  /**
   * Makes a tag that no file has yet, optionally with a tag type. `taken` when the name is one of
   * an existing tag, `invalidDate` when the type is `date` and the name is not a valid ISO date.
   */
  readonly createTag: (name: string, typeId?: number | null) => TagEditResult;
  /** Assigns a tag type to a tag, or clears it (`null`). */
  readonly setTagType: (id: number, typeId: number | null) => TagEditResult;
  /**
   * Renames a tag. A change of letter case only, or of characters nobody sees, is a rename; one of
   * its own aliases becomes the name and the old name an alias; otherwise the old name stays as an
   * alias only with `keepOldName`.
   */
  readonly renameTag: (id: number, name: string, keepOldName: boolean) => TagEditResult;
  /** Gives a tag another name. One it already has changes nothing. */
  readonly addTagAlias: (id: number, alias: string) => TagEditResult;
  readonly removeTagAlias: (id: number, alias: string) => TagEditResult;
  /**
   * Puts the tag below the tag that `parentName` names (by its name or an alias), making that tag
   * when no tag has the name. `loop` when that tag is the tag itself or below it.
   */
  readonly addTagParent: (id: number, parentName: string) => TagEditResult;
  readonly removeTagParent: (id: number, parentId: number) => TagEditResult;
  /**
   * Puts the tag that `childName` names (by its name or an alias) below the tag, making that tag
   * when no tag has the name: `addTagParent` seen from the parent, which is answered. `loop` when
   * that tag is the tag itself or above it.
   */
  readonly addTagChild: (id: number, childName: string) => TagEditResult;
  /**
   * Deletes a tag: its files lose it, its aliases go, and its child tags move up to its parent
   * tags, so that the tags above still find their files. `limit`, deleting nothing, when one of its
   * child tags would then have more parent tags than a tag may.
   */
  readonly deleteTag: (id: number) => TagDeleteResult;
  /**
   * Makes one tag of two: the files, parent tags and child tags of `fromId` become those of
   * `intoId`, and its name and aliases become aliases of `intoId`, which is answered. `loop` when
   * one is below the other with a tag in between.
   */
  readonly mergeTags: (fromId: number, intoId: number) => TagEditResult;
  /** What deleting or editing a tag is about to affect; `null` when it no longer exists. */
  readonly getTagDetails: (id: number) => TagDetails | null;
  /**
   * What `mergeTags(fromId, intoId)` would do, writing nothing, to ask for a confirmation; `null`
   * when either tag is gone, or both are one.
   */
  readonly getMergePreview: (fromId: number, intoId: number) => TagMergePreview | null;
  /** Checks the whole library for identical files; resolves to how many files have a copy. */
  readonly findDuplicates: () => number;
  /** Gives a file and each of its identical copies the tags of all of them. */
  readonly shareTagsWithCopies: (fileId: number) => void;
  /** Summarizes what deleting `fileIds` would do, writing nothing. */
  readonly previewDelete: (fileIds: readonly number[]) => DeletePreview;
  /** Computes native context menu enablement for `fileIds`; `null` when none is indexed. */
  readonly fileContextMenu: (fileIds: readonly number[]) => FileContextMenuRequest | null;
  readonly listRoots: () => readonly LibraryRoot[];
  readonly addRoot: (path: string) => LibraryRoot;
  readonly removeRoot: (id: number) => void;
  readonly getSettings: () => Settings;
  readonly updateSettings: (patch: Partial<Settings>) => Settings;
  readonly getStatus: () => IndexStatus;
  readonly getDiagnostics: () => Diagnostics;
  /** The latest tags export saved from this library, if any. */
  readonly getLastTagExport: () => TagExportRecord | null;
  /**
   * Matches the tags export opened as `token` (`DesktopBridge.openTagImport`) against the library,
   * once indexing has settled. Adds no tags; fingerprints read on the way are kept, as the
   * background fingerprinter would. A newer call cancels one still running.
   */
  readonly planTagImport: (token: string) => TagImportPreview;
  /**
   * Adds the tags of preview `planId` (with its changed files if `includeChanged`); never removes
   * any. Throws when the preview is out of date.
   */
  readonly applyTagImport: (
    token: string,
    planId: number,
    includeChanged: boolean,
  ) => TagImportResult;
  /** Stops reading or matching a tags export and forgets it; an import being applied finishes. */
  readonly closeTagImport: () => void;
  /**
   * The classification catalog chosen (`WorkerHostApi.openCatalog`), read again first if it
   * changed on disk; `null` when none is chosen.
   */
  readonly getCatalog: () => CatalogStatus | null;
  /** Stops using the classification catalog. The tags it gave stay. */
  readonly forgetCatalog: () => void;
  /**
   * What the classification catalog says of file `id`, and which of the tags it suggests the file
   * has; `null` when no catalog is chosen or it does not list the file.
   */
  readonly getCatalogEntry: (id: number) => CatalogEntry | null;
  /** Matching catalog passages for a selected search result, with seek times for speech. */
  readonly getCatalogMatches: (id: number, query: string) => readonly CatalogTextMatch[];
  /**
   * Gives file `id` the tags among `names` that the classification catalog suggests for it; other
   * names are passed over. The subcategory comes with its category as its parent tag, as an import
   * of the catalog gives it. Answers for each name added, as `addTags` does.
   */
  readonly addCatalogTags: (id: number, names: readonly string[]) => readonly TagAddOutcome[];
  /**
   * Opens the classification catalog chosen for import, its rows left out as `filters` say, and
   * keeps it for `planTagImport`, replacing any tags export or library open. Throws, saying why,
   * when none can be read.
   */
  readonly openCatalogImport: (filters: CatalogFilters) => TagImportSource;
}

export interface LibraryEvents {
  readonly status: IndexStatus;
  /** Files were added, removed or changed; `ids` is `null` when the change is too broad to list. */
  readonly filesChanged: { readonly ids: readonly number[] | null };
  /** Thumbnails and media metadata (dimensions, duration) became available; results are unchanged. */
  readonly mediaChanged: { readonly ids: readonly number[] };
  /** The tags of files, or the list of tags, changed. */
  readonly tagsChanged: null;
  /**
   * Names, aliases or parent links changed, or a tag was deleted or merged: a search by tag or by
   * text may now find other files, though no file changed. Sent along with `tagsChanged`.
   */
  readonly tagDefinitionsChanged: null;
  readonly rootsChanged: null;
  /** A classification catalog was chosen or forgotten, or the one chosen was read again. */
  readonly catalogChanged: null;
}

/** Where the main process should get a thumbnail from. */
export type ThumbnailSource =
  | { readonly kind: 'file'; readonly path: string }
  /** The worker cannot decode this file; render it with the OS thumbnailer (macOS/Windows). */
  | { readonly kind: 'system'; readonly sourcePath: string }
  | { readonly kind: 'none' };

/** A present file the main process is about to move to the Trash / Recycle Bin. */
export interface PreparedDeleteFile {
  readonly id: number;
  readonly name: string;
  readonly path: string;
}

/** Batch validated by the worker before the main process calls `shell.trashItem`. */
export interface PreparedDelete {
  readonly toTrash: readonly PreparedDeleteFile[];
  /** Missing files (already absent on disk) to drop from SQLite once settled. */
  readonly toForget: readonly number[];
  readonly skippedOffline: number;
}

/** Outcome reported by the main process back to the worker after trying to trash a batch. */
export interface DeleteSettlement {
  readonly trashed: readonly number[];
  readonly forgotten: readonly number[];
  readonly failed: readonly number[];
}

/** Native addon self-check reported during packaged boot smoke tests. */
export interface WorkerSmokeReport {
  readonly sqliteVersion: string;
  readonly sharpBytes: number;
  readonly watched: boolean;
}

/** Indexed files resolved on disk for a native OS drag, with an optional PNG preview icon. */
export interface PreparedDrag {
  readonly paths: readonly string[];
  readonly iconPng: Uint8Array | null;
}

/** Served by the worker to the main process, over the utility process' parent port. */
export interface WorkerHostApi {
  readonly thumbnail: (id: number) => ThumbnailSource;
  /** Stores a thumbnail rendered by the OS (PNG bytes), or records that none could be made. */
  readonly storeThumbnail: (id: number, png: Uint8Array | null) => string | null;
  readonly resolvePath: (id: number) => string | null;
  /** Resolves online, existing files among `ids` for a native OS drag, plus a small PNG icon if cached. */
  readonly prepareDrag: (ids: readonly number[], primaryId?: number) => PreparedDrag;
  /** Path of an indexed video that is on disk, for streaming to the renderer; `null` otherwise. */
  readonly videoPath: (id: number) => string | null;
  /**
   * Before a file is moved to the Trash: checks that an identical copy of it stays on disk, adds
   * the file's tags to its copies, and returns its path. Throws when the file must not be trashed.
   */
  readonly prepareTrash: (id: number) => string;
  /**
   * After moving a file to the Trash (`trashed`) or failing to: drops it from the index if it is
   * gone; if it stays, takes back the tags its copies were given for it.
   */
  readonly forgetFile: (id: number, trashed: boolean) => void;
  /**
   * Before moving arbitrary files to the Trash: resolves paths for online present files (marking
   * them expected to vanish), collects missing ids to drop, and counts skipped offline files.
   */
  readonly prepareDeleteFiles: (ids: readonly number[]) => PreparedDelete;
  /**
   * After attempting to trash a batch: drops trashed and missing entries from the library, cancels
   * expectations for failed files, and cleans up orphaned auto-created tags.
   */
  readonly settleDeleteFiles: (settlement: DeleteSettlement) => void;
  /**
   * Writes every tagged file and its tags to `destination`, the file chosen in the save dialog:
   * the whole export is written in the data folder first, so a failure never leaves a file cut
   * short at `destination`. Records it as the latest export.
   */
  readonly exportTags: (destination: string, appVersion: string) => TagExportResult;
  /**
   * Reads a tags export the user chose in an open dialog and keeps it for `planTagImport`,
   * replacing any other. Throws, saying why, when it cannot be imported.
   */
  readonly openTagImport: (filePath: string) => TagImportSource;
  /**
   * Reads the TagStudio library in a folder the user chose in an open dialog (its own folder or
   * its `.TagStudio` folder) and keeps it for `planTagImport`, replacing any tags export or
   * library open. Throws, saying why, when it cannot be imported.
   */
  readonly openTagStudioImport: (folder: string) => TagImportSource;
  /**
   * Reads the classification catalog at `filePath`, a CSV file the user chose in an open dialog,
   * and uses it from then on instead of any other. Throws, saying why, when it cannot be used: the
   * catalog chosen before then stays.
   */
  readonly openCatalog: (filePath: string) => CatalogStatus;
  readonly smokeCheck: () => WorkerSmokeReport;
  readonly shutdown: () => void;
}

/** Control message (main → worker) that carries a fresh renderer MessagePort. */
export const RENDERER_PORT_MESSAGE = `${MESSAGE_PREFIX}:renderer-port`;

/**
 * Exit code of the worker when the library was made by a newer version of the app: the main
 * process says so and quits instead of starting the worker again. Apart from the codes Node.js
 * exits with by itself (1 to 13, and above 128 for a signal).
 */
export const NEWER_LIBRARY_EXIT_CODE = 100;

/**
 * What the user is told of a library made by a newer version of the app: the message of the
 * worker's error for it, which goes to its log, and what the main process shows before it quits.
 */
export const NEWER_LIBRARY_MESSAGE = `This library was made by a newer version of ${PRODUCT_NAME}. Update ${PRODUCT_NAME} to open it.`;
