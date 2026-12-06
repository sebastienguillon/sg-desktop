import type { PersonSummary } from '@shared/model';
import { plural } from '../core/scan-words';

/** `2 films directed · in 5 films · 1 show`: what a person is credited in. */
export function personFacts(person: PersonSummary): string {
  return [
    person.directed > 0 ? `${plural(person.directed, 'film')} directed` : '',
    person.played > 0 ? `in ${plural(person.played, 'film')}` : '',
    person.shows > 0 ? plural(person.shows, 'show') : '',
  ]
    .filter((fact) => fact !== '')
    .join(' · ');
}

/** `1 person`, `12 people`. */
export function peopleCount(count: number): string {
  return plural(count, 'person', 'people');
}
