import { formatNumber } from '@angular/common';
import type { TagType, TagTypeEditError } from '@shared/model';
import type { TagTypeIcon } from '@shared/tag-types';
import { describeTagTypeNameProblem, MAX_TAG_TYPES } from '@shared/tag-types';
import { quote } from '../../ui/format/quote';

/** Accessible label and tooltip for each curated icon a tag type may wear. */
export const TAG_TYPE_ICON_LABELS: Readonly<Record<TagTypeIcon, string>> = {
  calendar: 'Calendar',
  clock: 'Clock',
  film: 'Film',
  'folder-open': 'Folder',
  image: 'Image',
  link: 'Link',
  'map-pin': 'Pin',
  music: 'Music',
  star: 'Star',
  tag: 'Tag',
  tv: 'TV',
  user: 'Person',
  users: 'People',
};

/** Why a change to a tag type was refused, as a sentence shown next to the control. */
export function describeTagTypeEditError(
  error: TagTypeEditError,
  typed: string | null,
  locale: string,
): string {
  switch (error.kind) {
    case 'gone':
      return 'This tag type no longer exists.';
    case 'busy':
      return 'Tags are being exported or imported: try again once that is done.';
    case 'invalidName':
      return describeTagTypeNameProblem(error.problem);
    case 'invalidIcon':
      return 'Choose one of the available icons.';
    case 'taken':
      return `“${quote(typed ?? error.owner.name)}” is already the name of the tag type ${quote(error.owner.name)}.`;
    case 'limit':
      return `The library cannot have more than ${formatNumber(MAX_TAG_TYPES, locale)} tag types.`;
    case 'builtIn':
      return 'The built-in Date type cannot be renamed or deleted.';
  }
}

/** Inline confirmation sentence before deleting a tag type. */
export function deleteTagTypeQuestion(tagType: TagType, locale: string): string {
  const sentences = [`Delete the tag type “${quote(tagType.name)}”?`];
  if (tagType.tagCount === 0) {
    sentences.push('No tag uses it.');
  } else if (tagType.tagCount === 1) {
    sentences.push('1 tag loses this type and becomes untyped.');
  } else {
    sentences.push(
      `${formatNumber(tagType.tagCount, locale)} tags lose this type and become untyped.`,
    );
  }
  sentences.push('This cannot be undone.');
  return sentences.join(' ');
}
