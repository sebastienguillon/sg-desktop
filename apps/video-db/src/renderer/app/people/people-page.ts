import { Component, computed, DestroyRef, inject, viewChild } from '@angular/core';
import { Icon } from '@sg/ui';
import type { SearchHelp } from '../browser/search-bar/search-bar';
import { SearchBar } from '../browser/search-bar/search-bar';
import { StatusBar } from '../browser/status-bar/status-bar';
import { DESKTOP } from '../core/desktop';
import { PeopleStore } from '../core/people-store';
import { isEditable } from '../ui/keys';
import { Nav } from '../ui/nav/nav';
import { PersonDetail } from './person-detail/person-detail';
import { PersonList } from './person-list/person-list';
import { peopleCount } from './person-words';

type EmptyState = 'loading' | 'no-people' | 'no-match';

const HELP: readonly SearchHelp[] = [
  {
    example: 'vance',
    meaning:
      'people with the word in their name or another of its spellings; ignores case and accents',
  },
  { example: '"martin vance"', meaning: 'the words in that order' },
  { example: 'is:director', meaning: 'directed a film, or created a show; also is:actor' },
  { example: 'is:lookedup', meaning: 'credited by a lookup: TMDb knows who they are' },
  { example: '-bennett', meaning: 'a leading minus excludes' },
];

/**
 * The people the films and shows credit: search, the list of them, and the one the keyboard is
 * on, to rename, to give other spellings, or to make one with another.
 */
@Component({
  selector: 'app-people-page',
  imports: [Icon, Nav, SearchBar, PersonList, PersonDetail, StatusBar],
  templateUrl: './people-page.html',
  styleUrls: ['../ui/page.css', '../films/films-page.css', './people-page.css'],
  host: { '(document:keydown)': 'onGlobalKeydown($event)' },
})
export class PeoplePage {
  private readonly store = inject(PeopleStore);
  private readonly isMac = inject(DESKTOP).platform === 'darwin';

  private readonly searchBar = viewChild.required(SearchBar);
  private readonly list = viewChild(PersonList);

  protected readonly help = HELP;
  protected readonly query = this.store.query;
  protected readonly focusedId = this.store.focusedId;
  protected readonly note = this.store.error;

  protected readonly emptyState = computed<EmptyState | null>(() => {
    if (this.store.ids().length > 0) {
      return null;
    }
    if (!this.store.searched()) {
      return 'loading';
    }
    return this.query().trim() === '' ? 'no-people' : 'no-match';
  });

  protected readonly listed = computed(() => peopleCount(this.store.ids().length));

  constructor() {
    inject(DestroyRef).onDestroy(this.store.activate());
  }

  protected focusList(): void {
    this.list()?.focus();
  }

  protected onGlobalKeydown(event: KeyboardEvent): void {
    const modifier = this.isMac ? event.metaKey : event.ctrlKey;
    if (modifier && event.key === 'f') {
      event.preventDefault();
      this.searchBar().focus();
    } else if (event.key === '/' && !isEditable(event.target)) {
      event.preventDefault();
      this.searchBar().focus();
    }
  }
}
