import type { Settings } from '@shared/model';
import { DEFAULT_SETTINGS, SIDEBAR_WIDTH } from '@shared/model';
import { describe, expect, it } from 'vitest';
import { createTestLibrary } from '../testing/test-library';
import { SettingsRepository } from './settings-repository';

describe('SettingsRepository', () => {
  it('starts from the defaults and keeps updates', () => {
    const settings = new SettingsRepository(createTestLibrary().db);
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);

    settings.update({ sidebarWidth: 420 });
    expect(settings.get()).toEqual({ ...DEFAULT_SETTINGS, sidebarWidth: 420 });
  });

  it('keeps the sidebar width within bounds', () => {
    const settings = new SettingsRepository(createTestLibrary().db);
    expect(settings.update({ sidebarWidth: 10_000 }).sidebarWidth).toBe(SIDEBAR_WIDTH.max);
    expect(settings.update({ sidebarWidth: 12.4 }).sidebarWidth).toBe(SIDEBAR_WIDTH.min);
    expect(settings.update({ sidebarWidth: Number.NaN }).sidebarWidth).toBe(
      DEFAULT_SETTINGS.sidebarWidth,
    );
  });

  it('keeps the video volume between 0 and 1, and reads anything else as the default', () => {
    const settings = new SettingsRepository(createTestLibrary().db);
    expect(settings.update({ videoVolume: 0.35, videoMuted: true })).toEqual({
      ...DEFAULT_SETTINGS,
      videoVolume: 0.35,
      videoMuted: true,
    });
    expect(settings.update({ videoVolume: 1.5 }).videoVolume).toBe(1);
    expect(settings.update({ videoVolume: -0.2 }).videoVolume).toBe(0);
    expect(settings.update({ videoVolume: Number.NaN }).videoVolume).toBe(
      DEFAULT_SETTINGS.videoVolume,
    );
    expect(settings.get().videoMuted).toBe(true);
    expect(
      settings.update({ videoVolume: '0.5', videoMuted: 'yes' } as unknown as Partial<Settings>),
    ).toEqual(DEFAULT_SETTINGS);
  });

  it('reads the video volume back as saved, and a stored volume it cannot use as the nearest it can', () => {
    const { db } = createTestLibrary();
    new SettingsRepository(db).update({ videoVolume: 0.35 });
    new SettingsRepository(db).update({ videoMuted: true });
    expect(new SettingsRepository(db).get()).toEqual({
      ...DEFAULT_SETTINGS,
      videoVolume: 0.35,
      videoMuted: true,
    });

    const store = (value: unknown): void => {
      db.prepare("REPLACE INTO settings (key, value) VALUES ('videoVolume', ?)").run(
        JSON.stringify(value),
      );
    };
    store(-0.5);
    expect(new SettingsRepository(db).get().videoVolume).toBe(0);
    store('loud');
    expect(new SettingsRepository(db).get().videoVolume).toBe(DEFAULT_SETTINGS.videoVolume);
  });

  it('keeps the latest tags export, which settings updates cannot write', () => {
    const { db } = createTestLibrary();
    const settings = new SettingsRepository(db);
    expect(settings.lastTagExport()).toBeNull();

    const record = { at: 1_760_000_000_000, path: '/Users/seb/SG Tag tags.jsonl', files: 12 };
    settings.recordTagExport(record);
    expect(settings.lastTagExport()).toEqual(record);
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);

    settings.update({ lastTagExport: { ...record, files: 0 } } as Partial<Settings>);
    expect(settings.lastTagExport()).toEqual(record);
  });

  it('reads a malformed tags export record as none', () => {
    const { db } = createTestLibrary();
    const settings = new SettingsRepository(db);
    const store = (value: unknown): void => {
      db.prepare("REPLACE INTO settings (key, value) VALUES ('lastTagExport', ?)").run(
        JSON.stringify(value),
      );
    };

    for (const value of [
      null,
      'yesterday',
      { at: 'yesterday', path: '/a.jsonl', files: 1 },
      { at: 1, path: '', files: 1 },
      { at: 1, path: '/a.jsonl', files: -1 },
      { at: 1, path: '/a.jsonl' },
    ]) {
      store(value);
      expect(settings.lastTagExport()).toBeNull();
    }
  });

  it('remembers the classification catalog chosen until it is forgotten', () => {
    const { db } = createTestLibrary();
    const settings = new SettingsRepository(db);
    expect(settings.catalogFile()).toBeNull();

    settings.recordCatalogFile('/Users/seb/media_catalog.csv');
    expect(settings.catalogFile()).toBe('/Users/seb/media_catalog.csv');
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    settings.update({ catalogueFile: '/elsewhere.csv' } as Partial<Settings>);
    expect(new SettingsRepository(db).catalogFile()).toBe('/Users/seb/media_catalog.csv');

    settings.recordCatalogFile(null);
    expect(settings.catalogFile()).toBeNull();
  });

  it('reads the classification catalog chosen in a library saved by an earlier version', () => {
    const { db } = createTestLibrary();
    db.prepare("INSERT INTO settings (key, value) VALUES ('catalogueFile', ?)").run(
      JSON.stringify('/Users/seb/media_catalog.csv'),
    );
    expect(new SettingsRepository(db).catalogFile()).toBe('/Users/seb/media_catalog.csv');
  });
});
