import watcher from '@parcel/watcher';
import type { Channel, RpcHandlers } from '@sg/electron-kit/shared';
import { createLogger, errorMessage, RpcServer } from '@sg/electron-kit/shared';
import type {
  Diagnostics,
  FileCopy,
  IndexStatus,
  LibraryRoot,
  TagAddOutcome,
  TagEditResult,
  TagTypeEditResult,
} from '@shared/model';
import { DATABASE_FILE, THUMBNAILS_DIR } from '@shared/product';
import type {
  LibraryApi,
  LibraryEvents,
  WorkerHostApi,
  WorkerSmokeReport,
} from '@shared/worker-api';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import sharp from 'sharp';
import { CatalogService, subjectDefinitions } from './catalog/catalog-service';
import { backupDaily } from './database/backup';
import type { Db } from './database/database';
import { openDatabase, optimizeDatabase } from './database/database';
import { DuplicateFinder } from './duplicates/duplicate-finder';
import { TrashGuard } from './duplicates/trash-guard';
import { Fingerprinter } from './indexer/fingerprinter';
import { Indexer } from './indexer/indexer';
import type { ChangeSet } from './indexer/reconciler';
import { Reconciler } from './indexer/reconciler';
import { FileDeleter } from './library/file-deleter';
import { prepareDrag } from './library/file-drag';
import { FilesRepository } from './library/files-repository';
import type { RootRecord } from './library/roots-repository';
import { RootsRepository } from './library/roots-repository';
import { SettingsRepository } from './library/settings-repository';
import { TagsRepository } from './library/tags-repository';
import { catalogRowMatches } from './search/catalog-text';
import { parseQuery } from './search/query-parser';
import { SearchService } from './search/search-service';
import { TagExporter } from './tag-transfer/tag-exporter';
import { TagImporter } from './tag-transfer/tag-importer';
import type { MediaTools } from './thumbnails/media-tools';
import { describeMediaTool, locateMediaTools } from './thumbnails/media-tools';
import { Thumbnailer } from './thumbnails/thumbnailer';

const log = createLogger('library');

export interface WorkerConfig {
  readonly dataDir: string;
  /** Electron's `process.resourcesPath`, where bundled binaries live in packaged builds. */
  readonly resourcesDir: string | null;
  /** The app's version, from `app.getVersion()` in the main process. */
  readonly appVersion: string;
}

/** Coalescing windows for change notifications sent to renderers. */
export const FILES_CHANGED_DELAY_MS = 200;
const STATUS_DELAY_MS = 250;
/** Past this many changed ids, renderers are told to refresh everything instead. */
const MAX_CHANGED_IDS = 5_000;
/** Run `PRAGMA optimize` after a bulk scan touches at least this many rows. */
const BULK_OPTIMIZE_THRESHOLD = 500;

/**
 * What a change to the definition of tags answers while a tags export is being written or a tags
 * import applied.
 */
const BUSY = { ok: false, error: { kind: 'busy' } } as const satisfies TagEditResult;
const TYPE_BUSY = { ok: false, error: { kind: 'busy' } } as const satisfies TagTypeEditResult;
/** Why the tags of a classification catalog cannot be added while tags are transferred. */
const CATALOG_WHILE_TRANSFERRING =
  'Tags are being exported or imported: add these once that is done.';
const NO_CATALOG = 'No classification catalog can be read: choose one in Settings.';

/** The indexer worker's services, exposed to the renderer (`LibraryApi`) and the main process. */
export class Library {
  readonly handlers: RpcHandlers<LibraryApi> = {
    search: async (request) => {
      const clauses = parseQuery(request.query, this.tags.searchTagTypes());
      if (this.catalog.isChosen && clauses.some((clause) => clause.type === 'text')) {
        await this.catalog.current();
      }
      return this.searchService.search(request, clauses);
    },
    getFiles: (ids) => this.files.summaries(ids, this.offlineRoots()),
    getDetails: (id) => {
      const details = this.files.details(id, this.offlineRoots());
      return details && { ...details, tags: this.tags.forFile(id), copies: this.copiesOf(id) };
    },
    getSelectionTags: (ids) => this.tags.forSelection(ids),
    listTags: () => this.tags.list(),
    listTagTypes: () => this.tags.listTagTypes(),
    createTagType: (name, icon = null) => {
      if (this.transferringTags) {
        return TYPE_BUSY;
      }
      const result = this.tags.createTagType(name, icon);
      if (result.ok) {
        this.broadcast('tagsChanged', null);
        this.broadcast('tagDefinitionsChanged', null);
      }
      return result;
    },
    renameTagType: (id, name) => this.editTagType(id, () => this.tags.renameTagType(id, name)),
    setTagTypeIcon: (id, icon) => this.editTagType(id, () => this.tags.setTagTypeIcon(id, icon)),
    deleteTagType: (id) => {
      if (this.transferringTags) {
        return TYPE_BUSY;
      }
      const result = this.tags.deleteTagType(id);
      if (result.ok) {
        this.broadcast('tagsChanged', null);
        this.broadcast('tagDefinitionsChanged', null);
      }
      return result;
    },
    addTags: (fileIds, names) => this.tagFiles(fileIds, names),
    removeTags: (fileIds, tagIds) => {
      this.tags.removeFromFiles(fileIds, tagIds);
      this.broadcast('tagsChanged', null);
    },
    setFavorite: (fileIds, favorite) => {
      this.files.setFavorite(fileIds, favorite);
      this.onFavoritesChanged(fileIds);
    },
    toggleFavorite: (fileIds) => {
      const favorite = this.files.toggleFavorite(fileIds);
      this.onFavoritesChanged(fileIds);
      return favorite;
    },
    // The calls from here to `mergeTags` change the definition of tags: which tags exist, their
    // names, their aliases and their parent tags. The rule each of them follows:
    // - While a tags export is being written or a tags import applied (`transferringTags`), it
    //   answers `busy` and changes nothing. Tagging files (`addTags`, `removeTags`) stays allowed.
    // - A call that changed something sends `tagsChanged`.
    // - All but `createTag` then also send `tagDefinitionsChanged`: a search by tag or by text may
    //   now find other files. A tag just made has no file, no alias and no tag below it, so every
    //   search finds what it found.
    // - `deleteTag` then also sends `rootsChanged`: files may be left without a tag, and library
    //   folders show how many of their files are tagged.
    // - A call that answers an error, or that asked for what was already so, sends nothing.
    createTag: (name, typeId = null) => {
      if (this.transferringTags) {
        return BUSY;
      }
      const result = this.tags.createTag(name, typeId);
      if (result.ok) {
        this.broadcast('tagsChanged', null);
      }
      return result;
    },
    setTagType: (id, typeId) => this.editTag(id, () => this.tags.setTagType(id, typeId)),
    renameTag: (id, name, keepOldName) =>
      this.editTag(id, () => this.tags.renameTag(id, name, keepOldName)),
    addTagAlias: (id, alias) => this.editTag(id, () => this.tags.addAlias(id, alias)),
    removeTagAlias: (id, alias) => this.editTag(id, () => this.tags.removeAlias(id, alias)),
    addTagParent: (id, parentName) => this.editTag(id, () => this.tags.addParent(id, parentName)),
    // The tag answered does not change: the child tag does, which may be new. A link was added when
    // the tag has one more child tag.
    addTagChild: (id, childName) => {
      if (this.transferringTags) {
        return BUSY;
      }
      const before = this.tags.childCount(id);
      const result = this.tags.addChild(id, childName);
      if (result.ok && this.tags.childCount(id) !== before) {
        this.broadcast('tagsChanged', null);
        this.broadcast('tagDefinitionsChanged', null);
      }
      return result;
    },
    removeTagParent: (id, parentId) => this.editTag(id, () => this.tags.removeParent(id, parentId)),
    deleteTag: (id) => {
      if (this.transferringTags) {
        return BUSY;
      }
      const result = this.tags.deleteTag(id);
      if (result.ok) {
        this.broadcast('tagsChanged', null);
        this.broadcast('tagDefinitionsChanged', null);
        this.broadcast('rootsChanged', null);
      }
      return result;
    },
    mergeTags: (fromId, intoId) => this.editTag(intoId, () => this.tags.mergeTags(fromId, intoId)),
    getTagDetails: (id) => this.tags.details(id),
    getMergePreview: (fromId, intoId) => this.tags.mergePreview(fromId, intoId),
    findDuplicates: () => this.duplicates.checkLibrary(),
    shareTagsWithCopies: (fileId) => {
      const group = this.files.contentGroup(fileId).map((copy) => copy.id);
      if (group.length > 1) {
        this.tags.copyTags(group, group);
        this.broadcast('tagsChanged', null);
      }
    },
    previewDelete: (fileIds) => this.deleter.preview(fileIds),
    fileContextMenu: (fileIds) => this.deleter.contextMenu(fileIds),
    listRoots: () => this.roots.list().map((root) => this.describeRoot(root)),
    addRoot: async (rootPath) => {
      const root = await this.indexer.addRoot(rootPath);
      this.broadcast('rootsChanged', null);
      return this.describeRoot(root);
    },
    removeRoot: async (id) => {
      if (this.exporter.busy) {
        // Its tags would go missing from the export being written, which would not say so.
        throw new Error('Tags are being exported: remove the folder once that is done.');
      }
      // Every window is told (`removingFolders`), whichever one started it: none offers to export
      // tags meanwhile.
      this.removals++;
      this.scheduleStatus();
      const removed = await this.indexer.removeRoot(id).finally(() => {
        this.removals--;
        this.invalidateCounts();
        // Removed or not: the status sent shortly after also counts the files left.
        this.scheduleStatus();
      });
      // The tags that only tagging had made go with their last file; the others stay.
      this.tags.cleanup();
      this.broadcast('rootsChanged', null);
      this.broadcast('tagsChanged', null);
      this.markChanged(null);
      this.thumbnails.remove(removed).catch((error: unknown) => {
        log.warn('Cannot delete cached thumbnails:', errorMessage(error));
      });
    },
    getSettings: () => this.settings.get(),
    updateSettings: (patch) => this.settings.update(patch),
    getStatus: () => this.status(),
    getDiagnostics: () => this.diagnostics(),
    getLastTagExport: () => this.settings.lastTagExport(),
    planTagImport: (token) => {
      this.refuseImportWhileExporting();
      return this.importer.plan(token);
    },
    applyTagImport: (token, planId, includeChanged) => {
      this.refuseImportWhileExporting();
      return this.importer.apply(token, planId, includeChanged);
    },
    closeTagImport: () => {
      this.importer.close();
    },
    getCatalog: () => this.catalog.status(),
    forgetCatalog: () => {
      this.catalog.forget();
    },
    getCatalogEntry: (id) => this.catalog.entryFor(id),
    getCatalogMatches: async (id, query) => {
      const located = await this.catalog.rowFor(id);
      return located && located.found !== 'changed'
        ? catalogRowMatches(located.row, query, this.tags.searchTagTypes())
        : [];
    },
    addCatalogTags: async (id, names) => {
      const located = await this.catalog.rowFor(id);
      if (located === null) {
        return [];
      }
      const { row } = located;
      const suggested = new Set([row.subcategory, ...row.formats]);
      const wanted = names.filter((name) => suggested.has(name));
      let defined = false;
      if (wanted.includes(row.subcategory)) {
        // As for a change to the definition of tags: a tag must stand for the same thing in all
        // the steps of a tags transfer.
        if (this.transferringTags) {
          throw new Error(CATALOG_WHILE_TRANSFERRING);
        }
        const applied = this.tags.applyDefinitions(subjectDefinitions(row), false);
        defined = applied.created.length + applied.aliases.length + applied.links.length > 0;
      }
      return wanted.length === 0 ? [] : this.tagFiles([id], wanted, defined);
    },
    openCatalogImport: async (filters) => {
      this.refuseImportWhileExporting();
      const catalog = await this.catalog.current();
      if (catalog === null) {
        throw new Error(NO_CATALOG);
      }
      return this.importer.openCatalog(catalog, filters);
    },
  };

  readonly hostHandlers: RpcHandlers<WorkerHostApi> = {
    thumbnail: (id) => this.thumbnails.thumbnail(id),
    storeThumbnail: (id, png) => this.thumbnails.storeSystemThumbnail(id, png),
    resolvePath: (id) => this.files.pathOf(id),
    prepareDrag: (ids, primaryId) =>
      prepareDrag(ids, primaryId, {
        files: this.files,
        isOnline: (rootId) => this.indexer.isOnline(rootId),
        thumbnailPath: (id) => this.thumbnails.pathFor(id),
      }),
    videoPath: (id) => this.files.videoPathOf(id),
    prepareTrash: async (id) => {
      const filePath = await this.trash.prepare(id);
      this.broadcast('tagsChanged', null);
      return filePath;
    },
    forgetFile: async (id, trashed) => {
      // At once, not behind the indexer's queue: the outcome is known, and a retry must not wait.
      if (await this.trash.settle(id, trashed)) {
        this.broadcast('tagsChanged', null);
      }
      await this.indexer.forget(id, trashed);
    },
    prepareDeleteFiles: (ids) => {
      const prepared = this.deleter.prepare(ids);
      if (prepared.toTrash.length > 0 || prepared.toForget.length > 0) {
        this.deletions++;
      }
      return prepared;
    },
    settleDeleteFiles: async ({ trashed, forgotten, failed }) => {
      const touched = [...trashed, ...forgotten, ...failed];
      if (touched.length === 0) {
        return;
      }
      this.deleter.release(touched);
      try {
        await this.indexer.forgetMany(trashed, forgotten, failed);
        const removed = [...trashed, ...forgotten];
        if (removed.length > 0) {
          // Always run cleanup and broadcast even if the file watcher dropped the row first.
          this.tags.cleanup();
          this.invalidateCounts();
          this.scheduleStatus();
          this.broadcast('tagsChanged', null);
          this.broadcast('rootsChanged', null);
          this.thumbnails.remove(removed).catch((error: unknown) => {
            log.warn('Cannot delete cached thumbnails:', errorMessage(error));
          });
        }
      } finally {
        this.deletions = Math.max(0, this.deletions - 1);
      }
    },
    exportTags: (destination, appVersion) => {
      if (this.importer.busy) {
        throw new Error('Tags are being imported: export them once that is done.');
      }
      if (this.removals > 0) {
        throw new Error('A library folder is being removed: export the tags once that is done.');
      }
      if (this.deletions > 0) {
        throw new Error('Files are being deleted: export the tags once that is done.');
      }
      return this.exporter.export(destination, appVersion);
    },
    openTagImport: (filePath) => {
      this.refuseImportWhileExporting();
      return this.importer.open(filePath);
    },
    openTagStudioImport: (folder) => {
      this.refuseImportWhileExporting();
      return this.importer.openTagStudio(folder);
    },
    openCatalog: (filePath) => this.catalog.choose(filePath),
    smokeCheck: (): Promise<WorkerSmokeReport> => this.runSmokeCheck(),
    shutdown: () => this.stop(),
  };

  private readonly config: WorkerConfig;
  private readonly backupDir: string;
  private readonly db: Db;
  private readonly files: FilesRepository;
  private readonly tags: TagsRepository;
  private readonly roots: RootsRepository;
  private readonly settings: SettingsRepository;
  private readonly searchService: SearchService;
  private readonly indexer: Indexer;
  private readonly thumbnails: Thumbnailer;
  private readonly fingerprinter: Fingerprinter;
  private readonly duplicates: DuplicateFinder;
  private readonly trash: TrashGuard;
  private readonly deleter: FileDeleter;
  private readonly exporter: TagExporter;
  private readonly importer: TagImporter;
  private readonly catalog: CatalogService;
  private readonly tools: MediaTools;
  private readonly renderers = new Set<RpcServer<LibraryApi, LibraryEvents>>();
  private readonly changedIds = new Set<number>();
  private changedAll = false;
  private filesChangedTimer: NodeJS.Timeout | undefined;
  private readonly renderedIds = new Set<number>();
  private mediaChangedTimer: NodeJS.Timeout | undefined;
  private statusTimer: NodeJS.Timeout | undefined;
  private dailyBackupTimer: NodeJS.Timeout | undefined;
  private orphanCleanupTimer: NodeJS.Timeout | undefined;
  private stopped = false;
  private lastOffline = '';
  private cachedTotalFiles: number | null = null;
  private cachedPendingThumbnails: number | null = null;
  /**
   * Library folders being removed, from any window (`IndexStatus.removingFolders`): no tags export
   * may start until their files are gone.
   */
  private removals = 0;
  /** Active arbitrary-file delete batches: no tags export may start until they settle. */
  private deletions = 0;

  constructor(config: WorkerConfig) {
    this.config = config;
    mkdirSync(config.dataDir, { recursive: true });
    this.backupDir = path.join(config.dataDir, 'backups');
    this.db = openDatabase(path.join(config.dataDir, DATABASE_FILE), {
      backupDir: this.backupDir,
    });
    this.files = new FilesRepository(this.db);
    this.tags = new TagsRepository(this.db);
    this.roots = new RootsRepository(this.db);
    this.settings = new SettingsRepository(this.db);
    this.tools = locateMediaTools(config.resourcesDir);
    this.indexer = new Indexer(this.roots, this.files, new Reconciler(this.files), {
      onChanges: (changes) => {
        this.onIndexChanges(changes);
      },
      onStateChange: () => {
        this.onIndexerStateChange();
      },
    });
    this.searchService = new SearchService(
      this.db,
      () => this.indexer.offlineRootIds,
      () => this.tags.searchTagTypes(),
    );
    this.thumbnails = new Thumbnailer({
      files: this.files,
      cacheDir: path.join(config.dataDir, THUMBNAILS_DIR),
      tools: this.tools,
      isOnline: (rootId) => this.indexer.isOnline(rootId),
      offlineRootIds: () => this.indexer.offlineRootIds,
      onRendered: (id) => {
        this.markRendered(id);
      },
      onSettled: () => {
        this.cachedPendingThumbnails = null;
        this.scheduleStatus();
        this.fingerprinter.wake();
      },
    });
    this.fingerprinter = new Fingerprinter({
      files: this.files,
      offlineRootIds: () => this.indexer.offlineRootIds,
    });
    this.duplicates = new DuplicateFinder({
      files: this.files,
      isOnline: (rootId) => this.indexer.isOnline(rootId),
      onHashed: (ids) => {
        this.markChanged(ids);
      },
      onProgress: () => {
        this.scheduleStatus();
      },
    });
    this.trash = new TrashGuard({
      files: this.files,
      tags: this.tags,
      isOnline: (rootId) => this.indexer.isOnline(rootId),
      expectDeletion: (id) => {
        this.indexer.expectDeletion(id);
      },
    });
    this.deleter = new FileDeleter({
      files: this.files,
      isOnline: (rootId) => this.indexer.isOnline(rootId),
      isTransferringTags: () => this.transferringTags,
      expectDeletion: (id) => {
        this.indexer.expectDeletion(id);
      },
    });
    this.exporter = new TagExporter({
      files: this.files,
      tags: this.tags,
      roots: this.roots,
      settings: this.settings,
      exportsDir: path.join(config.dataDir, 'exports'),
      isOnline: (rootId) => this.indexer.isOnline(rootId),
      onProgress: () => {
        this.scheduleStatus();
      },
    });
    this.importer = new TagImporter({
      files: this.files,
      tags: this.tags,
      roots: this.roots,
      isOnline: (rootId) => this.indexer.isOnline(rootId),
      whenIndexed: () => this.indexer.whenIdle(),
      // `tag:` and `is:untagged` results change: renderers search again.
      onTagged: (ids) => {
        this.markChanged(ids);
      },
      onImported: (ids) => {
        this.broadcast('tagsChanged', null);
        // Library folders show how many files are tagged.
        this.broadcast('rootsChanged', null);
        this.fingerprinter.prioritize(ids);
        // No duplicate check, unlike addTags: an import can tag thousands of files at once, and
        // checking them would read whole files. Find duplicates stays available.
      },
      // Tags made, aliases or parent links added: searches by tag or by text may find other files.
      onDefined: () => {
        this.broadcast('tagsChanged', null);
        this.broadcast('tagDefinitionsChanged', null);
      },
      onProgress: () => {
        this.scheduleStatus();
      },
      copiesDir: path.join(config.dataDir, 'imports'),
    });
    this.catalog = new CatalogService({
      files: this.files,
      roots: this.roots,
      tags: this.tags,
      settings: this.settings,
      onContentChanged: (catalog) => {
        this.searchService.setCatalog(
          catalog,
          () => this.catalog.locator(),
          (id, locator) => this.catalog.currentRowFor(id, locator)?.row,
        );
      },
      onChanged: () => {
        this.broadcast('catalogChanged', null);
      },
    });
    if (this.tools.ffmpeg === null) {
      log.warn('ffmpeg not found: video thumbnails fall back to the OS thumbnailer, if any.');
    }
  }

  async start(): Promise<void> {
    await this.indexer.start();
    this.scheduleDailyBackup();
    this.scheduleOrphanCleanup();
    this.exporter.cleanUp().catch((error: unknown) => {
      log.warn('Cannot clean up tags exports:', errorMessage(error));
    });
    this.thumbnails.startBackground();
    this.fingerprinter.startBackground();
    // Not waited for: the library is served meanwhile, and asking for the catalog waits for it.
    this.catalog.start().catch((error: unknown) => {
      log.warn('Cannot read the classification catalog:', errorMessage(error));
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.dailyBackupTimer);
    this.dailyBackupTimer = undefined;
    clearTimeout(this.orphanCleanupTimer);
    this.orphanCleanupTimer = undefined;
    this.catalog.stop();
    this.importer.close();
    // Before the database closes: an export being written or saved is abandoned and its files
    // deleted.
    await this.exporter.stop();
    // Likewise for the work in the background: none starts any more, and what was started ends,
    // or is cut short, before the database closes and while the files it reads are still there.
    await Promise.all([this.thumbnails.stop(), this.fingerprinter.stop(), this.duplicates.stop()]);
    await this.indexer.stop();
    // Only now: the work above may have asked to tell renderers of it.
    clearTimeout(this.filesChangedTimer);
    clearTimeout(this.mediaChangedTimer);
    clearTimeout(this.statusTimer);
    for (const server of this.renderers) {
      server.dispose();
    }
    this.invalidateCounts();
    optimizeDatabase(this.db);
    this.db.close();
  }

  /** Serves the library API to a renderer; returns the function that disconnects it. */
  attachRenderer(channel: Channel): () => void {
    const server = new RpcServer<LibraryApi, LibraryEvents>(channel, this.handlers);
    this.renderers.add(server);
    return () => {
      server.dispose();
      this.renderers.delete(server);
    };
  }

  /** Defers today's copy off startup so RPCs are served first; canceled if stopped beforehand. */
  private scheduleDailyBackup(): void {
    if (this.stopped || this.dailyBackupTimer !== undefined) {
      return;
    }
    this.dailyBackupTimer = setTimeout(() => {
      this.dailyBackupTimer = undefined;
      if (this.stopped || !this.db.open) {
        return;
      }
      if (this.roots.list().length === 0 && this.tags.list().length === 0) {
        return;
      }
      try {
        const copy = backupDaily(this.db, this.backupDir, 'library', Date.now());
        if (copy !== null) {
          log.info(`Library copied to ${copy}`);
        }
      } catch (error) {
        log.error('Cannot copy the library:', error);
      }
    }, 0);
  }

  /** Removes cached thumbnails left over from deleted files off the startup path. */
  private scheduleOrphanCleanup(): void {
    if (this.stopped || this.orphanCleanupTimer !== undefined) {
      return;
    }
    this.orphanCleanupTimer = setTimeout(() => {
      this.orphanCleanupTimer = undefined;
      if (this.stopped || !this.db.open) {
        return;
      }
      this.thumbnails
        .cleanOrphans()
        .then((removed) => {
          if (removed > 0) {
            log.info(`Removed ${String(removed)} orphaned cached thumbnails.`);
          }
        })
        .catch((error: unknown) => {
          log.warn('Cannot clean up cached thumbnails:', errorMessage(error));
        });
    }, 0);
  }

  private onIndexChanges(changes: ChangeSet): void {
    this.invalidateCounts();
    if (changes.changed.length + changes.deleted.length >= BULK_OPTIMIZE_THRESHOLD) {
      optimizeDatabase(this.db);
    }
    this.markChanged(changes.changed);
    this.markChanged(changes.deleted);
    this.thumbnails.wake();
    this.fingerprinter.prioritize(changes.changed);
    this.fingerprinter.wake(changes.changed);
    this.scheduleStatus();
    this.thumbnails.remove(changes.deleted).catch((error: unknown) => {
      log.warn('Cannot delete cached thumbnails:', errorMessage(error));
    });
  }

  /** Files were starred, or lost their star. */
  private onFavoritesChanged(ids: readonly number[]): void {
    // Tiles show the star, and `is:favorite` finds other files.
    this.markChanged(ids);
    // Library folders count their favorites.
    this.broadcast('rootsChanged', null);
    // Recognized after a move to another drive, as a tagged file is.
    this.fingerprinter.prioritize(ids);
  }

  private onIndexerStateChange(): void {
    const offline = this.indexer.offlineRootIds.join(',');
    if (offline !== this.lastOffline) {
      // Tiles show an "offline" badge, and roots their availability.
      this.lastOffline = offline;
      this.markChanged(null);
      this.broadcast('rootsChanged', null);
      this.fingerprinter.retryFailed();
    }
    this.scheduleStatus();
  }

  /** Records changed file ids (`null`: everything) and notifies renderers shortly after. */
  private markChanged(ids: readonly number[] | null): void {
    if (ids === null) {
      this.changedAll = true;
    } else {
      for (const id of ids) {
        this.changedIds.add(id);
      }
    }
    this.filesChangedTimer ??= setTimeout(() => {
      this.filesChangedTimer = undefined;
      const all = this.changedAll || this.changedIds.size > MAX_CHANGED_IDS;
      this.broadcast('filesChanged', { ids: all ? null : [...this.changedIds] });
      this.changedIds.clear();
      this.changedAll = false;
    }, FILES_CHANGED_DELAY_MS);
  }

  private markRendered(id: number): void {
    this.renderedIds.add(id);
    this.mediaChangedTimer ??= setTimeout(() => {
      this.mediaChangedTimer = undefined;
      this.broadcast('mediaChanged', { ids: [...this.renderedIds] });
      this.renderedIds.clear();
    }, FILES_CHANGED_DELAY_MS);
  }

  private scheduleStatus(): void {
    this.statusTimer ??= setTimeout(() => {
      this.statusTimer = undefined;
      this.broadcast('status', this.status());
    }, STATUS_DELAY_MS);
  }

  private broadcast<K extends keyof LibraryEvents>(name: K, payload: LibraryEvents[K]): void {
    for (const server of this.renderers) {
      server.emit(name, payload);
    }
  }

  private invalidateCounts(): void {
    this.cachedTotalFiles = null;
    this.cachedPendingThumbnails = null;
  }

  private status(): IndexStatus {
    this.cachedTotalFiles ??= this.files.count();
    this.cachedPendingThumbnails ??= this.files.countPendingThumbnails();
    return {
      totalFiles: this.cachedTotalFiles,
      scanning: this.indexer.scanning,
      pendingThumbnails: this.cachedPendingThumbnails,
      offlineRoots: this.indexer.offlineRootIds.length,
      duplicateCheck: this.duplicates.progress,
      tagTransfer: this.exporter.progress ?? this.importer.progress,
      removingFolders: this.removals,
    };
  }

  private async diagnostics(): Promise<Diagnostics> {
    const sqlite = this.db.prepare<[], string>('SELECT sqlite_version()').pluck().get() ?? '?';
    // Asked again each time: an update installed in place shows without restarting.
    const describe = (tool: string | null) =>
      tool === null ? null : describeMediaTool(tool, this.config.resourcesDir);
    const [ffmpeg, ffprobe] = await Promise.all([
      describe(this.tools.ffmpeg),
      describe(this.tools.ffprobe),
    ]);
    return {
      appVersion: this.config.appVersion,
      ffmpeg,
      ffprobe,
      sqlite,
      dataDir: this.config.dataDir,
    };
  }

  /** One tags transfer at a time. */
  private refuseImportWhileExporting(): void {
    if (this.exporter.busy) {
      throw new Error('Tags are being exported: import them once that is done.');
    }
  }

  /**
   * A tags export is being written or a tags import applied. Either goes through the library in
   * many steps, with other calls served in between, and a tag must stand for the same thing in all
   * of them: its definition cannot change meanwhile. Files can still be tagged, each being written
   * or tagged on its own. Reading, matching and previewing a tags export hold nothing back: they
   * write nothing.
   */
  private get transferringTags(): boolean {
    return this.exporter.busy || this.importer.applying;
  }

  /**
   * Makes `edit`, a change to the definition of tag `id` that answers that tag as it then is,
   * under the rule stated with the handlers.
   */
  private editTag(id: number, edit: () => TagEditResult): TagEditResult {
    if (this.transferringTags) {
      return BUSY;
    }
    const before = this.tags.get(id);
    const result = edit();
    // A tag answered as it was: the call asked for what was already so.
    if (result.ok && !isDeepStrictEqual(result.tag, before)) {
      this.broadcast('tagsChanged', null);
      this.broadcast('tagDefinitionsChanged', null);
    }
    return result;
  }

  private editTagType(id: number, edit: () => TagTypeEditResult): TagTypeEditResult {
    if (this.transferringTags) {
      return TYPE_BUSY;
    }
    const before = this.tags.getTagType(id);
    const result = edit();
    if (result.ok && !isDeepStrictEqual(result.tagType, before)) {
      this.broadcast('tagsChanged', null);
      this.broadcast('tagDefinitionsChanged', null);
    }
    return result;
  }

  /**
   * Tags `fileIds` with each of `names` (`TagsRepository.addToFiles`) and tells renderers: with
   * `defined`, the definition of tags changed too.
   */
  private tagFiles(
    fileIds: readonly number[],
    names: readonly string[],
    defined = false,
  ): TagAddOutcome[] {
    const outcomes = this.tags.addToFiles(fileIds, names);
    // Only when nothing was added can a name have made a tag for no file: none of the files
    // exists any more, forgotten a moment before. Such a tag does not stay.
    if (!outcomes.some((outcome) => outcome.status === 'added')) {
      this.tags.cleanup();
    }
    this.broadcast('tagsChanged', null);
    if (defined) {
      this.broadcast('tagDefinitionsChanged', null);
    }
    this.fingerprinter.prioritize(fileIds);
    // Tagging a file is a good time to find out it has a copy; usually no file has its size.
    this.duplicates.check(fileIds).catch((error: unknown) => {
      log.warn('Duplicate check failed:', errorMessage(error));
    });
    return outcomes;
  }

  private describeRoot(root: RootRecord): LibraryRoot {
    return { ...root, online: this.indexer.isOnline(root.id), ...this.roots.stats(root.id) };
  }

  private offlineRoots(): ReadonlySet<number> {
    return new Set(this.indexer.offlineRootIds);
  }

  private copiesOf(id: number): FileCopy[] {
    const copies = this.files.copies(id);
    if (copies.length === 0) {
      return [];
    }
    const offline = this.offlineRoots();
    const tagsByCopy = this.tags.refsForFiles(copies.map((copy) => copy.id));
    return copies.map((copy) => ({
      id: copy.id,
      name: copy.name,
      path: copy.path,
      offline: offline.has(copy.rootId),
      tags: tagsByCopy.get(copy.id) ?? [],
    }));
  }

  private async runSmokeCheck(): Promise<WorkerSmokeReport> {
    const row = this.db.prepare('SELECT sqlite_version() AS version').get() as
      { readonly version: string } | undefined;
    if (row === undefined || row.version === '') {
      throw new Error('Cannot read SQLite version.');
    }
    const webp = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#000000' },
    })
      .webp()
      .toBuffer();
    if (webp.length === 0) {
      throw new Error('Cannot render image with sharp.');
    }
    const probeDir = mkdtempSync(path.join(this.config.dataDir, 'smoke-watch-'));
    try {
      const subscription = await watcher.subscribe(probeDir, () => undefined);
      await subscription.unsubscribe();
    } finally {
      rmSync(probeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
    return { sqliteVersion: row.version, sharpBytes: webp.length, watched: true };
  }
}
