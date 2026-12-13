import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { TagType, TagTypeDeleteResult, TagTypeEditResult } from '@shared/model';
import { WorkerClient } from '../../core/worker-client';
import { FakeWorkerClient, settle } from '../../testing/fake-worker-client';
import { TagTypesPanel } from './tag-types-panel';

const DATE: TagType = {
  id: 1,
  key: 'date',
  name: 'Date',
  icon: 'calendar',
  kind: 'date',
  tagCount: 3,
};
const PERSON: TagType = {
  id: 2,
  key: 'person',
  name: 'Person',
  icon: 'user',
  kind: 'text',
  tagCount: 2,
};
const PLACE: TagType = {
  id: 3,
  key: 'place',
  name: 'Place',
  icon: 'map-pin',
  kind: 'text',
  tagCount: 0,
};

describe('TagTypesPanel', () => {
  let fixture: ComponentFixture<TagTypesPanel>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let types: TagType[];
  let closed: number;

  const render = async (): Promise<void> => {
    await settle();
    await fixture.whenStable();
  };
  const text = (element: Element | null | undefined): string =>
    element?.textContent.replace(/\s+/g, ' ').trim() ?? '';
  const button = (label: string): HTMLButtonElement | undefined =>
    [...host.querySelectorAll('button')].find((candidate) => text(candidate) === label);
  const iconHref = (container: Element | null | undefined): string | null =>
    container?.querySelector('kit-icon use')?.getAttribute('href') ?? null;
  const newNameField = (): HTMLInputElement =>
    host.querySelector<HTMLInputElement>('input[aria-label="New tag type name"]')!;
  const typeText = async (input: HTMLInputElement, value: string): Promise<void> => {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await render();
  };
  const press = async (target: Element, key: string): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    await render();
    return event;
  };
  const click = async (target: HTMLElement | null | undefined): Promise<void> => {
    target?.click();
    await render();
  };
  const alerts = (): string[] =>
    [...host.querySelectorAll('[role="alert"]')].map((alert) => text(alert));

  beforeEach(async () => {
    worker = new FakeWorkerClient();
    types = [DATE, PERSON, PLACE];
    worker.respond('listTagTypes', () => types);
    TestBed.configureTestingModule({
      providers: [{ provide: WorkerClient, useValue: worker }],
    });
    fixture = TestBed.createComponent(TagTypesPanel);
    host = fixture.nativeElement as HTMLElement;
    closed = 0;
    fixture.componentInstance.closed.subscribe(() => {
      closed++;
    });
    await render();
  });

  it('lists every tag type with its icon, prefix and tag count, without Delete on built-in Date', () => {
    const items = [...host.querySelectorAll('.type-item')];
    expect(items).toHaveLength(3);
    expect(items.map((item) => text(item.querySelector('.type-name')))).toEqual([
      'Date',
      'Person',
      'Place',
    ]);
    expect(items.map((item) => text(item.querySelector('.type-prefix')))).toEqual([
      'date:',
      'person:',
      'place:',
    ]);
    expect(items.map((item) => text(item.querySelector('.type-count')))).toEqual([
      '3 tags',
      '2 tags',
      '0 tags',
    ]);
    expect(items.map((item) => iconHref(item.querySelector('.type-glyph')))).toEqual([
      '#icon-calendar',
      '#icon-user',
      '#icon-map-pin',
    ]);
    expect(host.querySelector('button[aria-label="Delete tag type Date"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Delete tag type Person"]')).not.toBeNull();
  });

  it('creates a custom tag type with an optional icon and reports invalid or refused names', async () => {
    const camera: TagType = {
      id: 4,
      key: 'camera',
      name: 'Camera',
      icon: 'film',
      kind: 'text',
      tagCount: 0,
    };
    worker.respond('createTagType', (): TagTypeEditResult => {
      types = [camera, DATE, PERSON, PLACE];
      return { ok: true, tagType: camera };
    });

    await typeText(newNameField(), 'tag');
    await press(newNameField(), 'Enter');
    expect(worker.callsTo('createTagType')).toEqual([]);
    expect(alerts()).toEqual(['This name is reserved for the search syntax.']);

    await typeText(newNameField(), 'Camera');
    expect(alerts()).toEqual([]);
    expect(text(host.querySelector('.create-section .hint'))).toBe('Search prefix: camera:');
    await click(
      host.querySelector<HTMLButtonElement>(
        '[aria-label="Icon for the new tag type"] button[aria-label="Film"]',
      ),
    );
    await click(button('Add type'));

    expect(worker.callsTo('createTagType')).toEqual([['Camera', 'film']]);
    expect(newNameField().value).toBe('');

    worker.emit('tagsChanged', null);
    await render();
    expect([...host.querySelectorAll('.type-name')].map((element) => text(element))).toEqual([
      'Camera',
      'Date',
      'Person',
      'Place',
    ]);
  });

  it('renames a non-built-in type, lets icons change including on Date, and blocks Date rename', async () => {
    worker.respond('renameTagType', (_id, name): TagTypeEditResult => {
      const renamed = { ...PERSON, key: name.toLowerCase(), name };
      types = [DATE, renamed, PLACE];
      return { ok: true, tagType: renamed };
    });
    worker.respond('setTagTypeIcon', (id, icon): TagTypeEditResult => {
      const target = types.find((item) => item.id === id)!;
      const updated = { ...target, icon };
      types = types.map((item) => (item.id === id ? updated : item));
      return { ok: true, tagType: updated };
    });

    const editPerson = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Edit tag type Person"]',
    )!;
    await click(editPerson);
    const renameInput = host.querySelector<HTMLInputElement>(
      'input[aria-label="Rename tag type Person"]',
    )!;
    expect(document.activeElement).toBe(renameInput);

    // First Escape puts unsaved text back; second closes the row editor and restores focus.
    await typeText(renameInput, 'Friend');
    await press(renameInput, 'Escape');
    expect(renameInput.value).toBe('Person');
    await press(renameInput, 'Escape');
    expect(host.querySelector('.type-edit')).toBeNull();
    expect(document.activeElement).toBe(editPerson);
    expect(closed).toBe(0);

    await click(editPerson);
    const renameAgain = host.querySelector<HTMLInputElement>(
      'input[aria-label="Rename tag type Person"]',
    )!;
    await typeText(renameAgain, 'People');
    await press(renameAgain, 'Enter');
    expect(worker.callsTo('renameTagType')).toEqual([[2, 'People']]);
    worker.emit('tagsChanged', null);
    await render();

    // Built-in Date shows a hint instead of a rename field, while allowing icon updates.
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="Edit tag type Date"]'));
    expect(host.querySelector('input[aria-label="Rename tag type Date"]')).toBeNull();
    expect(text(host.querySelector('.type-edit .hint'))).toBe(
      'Built-in date type: enforces YYYY, YYYY-MM or YYYY-MM-DD names and cannot be renamed or deleted.',
    );
    await click(
      host.querySelector<HTMLButtonElement>(
        '[aria-label="Icon for Date"] button[aria-label="Clock"]',
      ),
    );
    expect(worker.callsTo('setTagTypeIcon')).toEqual([[1, 'clock']]);
  });

  it('confirms deletion inline with Cancel first, restores focus on Escape, and deletes on confirm', async () => {
    worker.respond('deleteTagType', (): TagTypeDeleteResult => {
      types = [DATE, PLACE];
      return { ok: true };
    });

    const deletePerson = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Delete tag type Person"]',
    )!;
    await click(deletePerson);
    const dialog = host.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(text(dialog?.querySelector('[kitConfirmQuestion]'))).toBe(
      'Delete the tag type “Person”? 2 tags lose this type and become untyped. This cannot be undone.',
    );
    expect(document.activeElement).toBe(button('Cancel'));

    await press(button('Cancel')!, 'Escape');
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(deletePerson);
    expect(closed).toBe(0);

    await click(deletePerson);
    await click(button('Delete tag type'));
    expect(worker.callsTo('deleteTagType')).toEqual([[2]]);
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(newNameField());
  });

  it('closes on Close button or Escape', async () => {
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="Close tag types"]'));
    expect(closed).toBe(1);

    await typeText(newNameField(), 'Cam');
    await press(newNameField(), 'Escape');
    expect(newNameField().value).toBe('');
    expect(closed).toBe(1);

    await press(newNameField(), 'Escape');
    expect(closed).toBe(2);
  });
});
