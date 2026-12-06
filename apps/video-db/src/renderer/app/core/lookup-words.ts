import type { LookupMiss, LookupPlan, LookupReport, LookupSubject } from '@shared/model';
import { plural } from './scan-words';

/** `film` or `show`: what a word counts. */
function noun(subject: LookupSubject): string {
  return subject === 'film' ? 'film' : 'show';
}

/** What the films a lookup of many is given are to the user: those `shown`; the shows `listed`. */
export function seenAs(subject: LookupSubject): string {
  return subject === 'film' ? 'shown' : 'listed';
}

/** What a lookup of many films, or shows, would do: a sentence for each kind it was given. */
export function planWords(plan: LookupPlan, shown: number, subject: LookupSubject): string[] {
  const one = noun(subject);
  const sentences = [
    plan.titles === shown
      ? `${plan.titles === 1 ? `This ${one} was` : `These ${plan.titles.toLocaleString('en-US')} ${one}s were`} never looked up.`
      : `${plural(plan.titles, one)} of the ${shown.toLocaleString('en-US')} ${seenAs(subject)} ${plan.titles === 1 ? 'was' : 'were'} never looked up; the others are left as they are.`,
  ];
  if (plan.withoutYear > 0) {
    const single = plan.withoutYear === 1;
    sentences.push(
      `${plural(plan.withoutYear, one)} ${single ? 'has' : 'have'} no year: ${single ? 'it is' : 'they are'} not sent, and ${single ? 'goes' : 'go'} straight to the list to review.`,
    );
  }
  return sentences;
}

/** What the button that starts the lookups says. */
export function startWords(plan: LookupPlan, subject: LookupSubject): string {
  const sent = plan.titles - plan.withoutYear;
  return sent > 0
    ? `Look up ${plural(sent, noun(subject))}`
    : `List ${plural(plan.withoutYear, noun(subject))} to review`;
}

/** What a lookup of many films, or shows, did, in sentences. */
export function lookupWords(report: LookupReport): string[] {
  const one = noun(report.subject);
  const results = `${report.matched.toLocaleString('en-US')} found, ${report.missed.toLocaleString('en-US')} to review`;
  const reached = `after ${report.done.toLocaleString('en-US')} of ${plural(report.total, one)}`;
  const sentences: string[] = [];
  switch (report.outcome) {
    case 'done':
      sentences.push(`${plural(report.total, one)} looked up on TMDb: ${results}.`);
      break;
    case 'cancelled':
      sentences.push(
        `The lookups stopped ${reached}: ${results}. The ${one}s not reached are as they were.`,
      );
      break;
    case 'failed':
      sentences.push(`The lookups stopped ${reached}. ${report.error ?? ''}`.trim());
      if (report.done > 0) {
        sentences.push(`Before that: ${results}.`);
      }
      break;
  }
  if (report.failed > 0) {
    const single = report.failed === 1;
    sentences.push(
      `${plural(report.failed, one)} could not be looked up: TMDb answered with an error. ${single ? 'It is' : 'They are'} as ${single ? 'it was' : 'they were'}.`,
    );
  }
  return sentences;
}

/** How far the lookups under way are: `Looking up films on TMDb: 12 of 320…` */
export function lookupProgressWords(done: number, total: number, subject: LookupSubject): string {
  return `Looking up ${noun(subject)}s on TMDb: ${Math.min(done + 1, total).toLocaleString('en-US')} of ${total.toLocaleString('en-US')}…`;
}

const MISSES: Readonly<Record<LookupMiss, string>> = {
  'no-year': 'it has no year',
  'not-found': 'TMDb has no film by this title in this year',
  'no-exact': 'TMDb has no film by exactly this title in this year',
  several: 'TMDb has several films by this title in this year',
};

const SHOW_MISSES: Readonly<Record<LookupMiss, string>> = {
  'no-year': 'it has no year',
  'not-found': 'TMDb has no show by this name',
  'no-exact': 'TMDb has no show by exactly this name',
  several: 'TMDb has several shows by this name',
};

/**
 * Why a lookup of many films left a film to review. Of a show, the year it began is said when it
 * has one, as it was searched by it.
 */
export function missWords(
  miss: LookupMiss,
  subject: LookupSubject = 'film',
  year: number | null = null,
): string {
  if (subject === 'film') {
    return `Left to look up by hand: ${MISSES[miss]}.`;
  }
  const begun = year === null || miss === 'no-year' ? '' : ` begun in ${year}`;
  return `Left to look up by hand: ${SHOW_MISSES[miss]}${begun}.`;
}
