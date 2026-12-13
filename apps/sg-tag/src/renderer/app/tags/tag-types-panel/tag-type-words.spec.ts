import type { TagType } from '@shared/model';
import { deleteTagTypeQuestion, describeTagTypeEditError } from './tag-type-words';

describe('tag-type-words', () => {
  it('describes every tag type edit refusal in one clear sentence', () => {
    expect(describeTagTypeEditError({ kind: 'gone' }, null, 'en-US')).toBe(
      'This tag type no longer exists.',
    );
    expect(describeTagTypeEditError({ kind: 'busy' }, null, 'en-US')).toBe(
      'Tags are being exported or imported: try again once that is done.',
    );
    expect(
      describeTagTypeEditError({ kind: 'invalidName', problem: 'reserved' }, null, 'en-US'),
    ).toBe('This name is reserved for the search syntax.');
    expect(describeTagTypeEditError({ kind: 'invalidIcon' }, null, 'en-US')).toBe(
      'Choose one of the available icons.',
    );
    expect(
      describeTagTypeEditError(
        { kind: 'taken', owner: { id: 2, name: 'Person' } },
        'person',
        'en-US',
      ),
    ).toBe('“person” is already the name of the tag type Person.');
    expect(describeTagTypeEditError({ kind: 'limit' }, null, 'en-US')).toBe(
      'The library cannot have more than 100 tag types.',
    );
    expect(describeTagTypeEditError({ kind: 'builtIn' }, null, 'en-US')).toBe(
      'The built-in Date type cannot be renamed or deleted.',
    );
  });

  it('builds the delete confirmation question for zero, one and many tags', () => {
    const base: TagType = {
      id: 4,
      key: 'camera',
      name: 'Camera',
      icon: 'film',
      kind: 'text',
      tagCount: 0,
    };
    expect(deleteTagTypeQuestion(base, 'en-US')).toBe(
      'Delete the tag type “Camera”? No tag uses it. This cannot be undone.',
    );
    expect(deleteTagTypeQuestion({ ...base, tagCount: 1 }, 'en-US')).toBe(
      'Delete the tag type “Camera”? 1 tag loses this type and becomes untyped. This cannot be undone.',
    );
    expect(deleteTagTypeQuestion({ ...base, tagCount: 1_250 }, 'en-US')).toBe(
      'Delete the tag type “Camera”? 1,250 tags lose this type and become untyped. This cannot be undone.',
    );
  });
});
