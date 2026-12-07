import type { TitleSortField, TitleSortOrder } from '@shared/model';

/** What films can be sorted by, as the list and the grid offer it. */
export const TITLE_SORTS: readonly { readonly field: TitleSortField; readonly label: string }[] = [
  { field: 'name', label: 'Title' },
  { field: 'year', label: 'Year' },
  { field: 'added', label: 'Added' },
];

/**
 * The order after asking to sort by `field`: by it, or the other way around when already by it.
 * What was added last comes first when first sorted by date added.
 */
export function sortedBy(sort: TitleSortOrder, field: TitleSortField): TitleSortOrder {
  if (sort.field === field) {
    return { field, direction: sort.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { field, direction: field === 'added' ? 'desc' : 'asc' };
}
