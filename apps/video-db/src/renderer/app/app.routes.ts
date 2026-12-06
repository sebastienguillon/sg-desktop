import type { Routes } from '@angular/router';
import { PRODUCT_NAME } from '@shared/product';
import { FilmsPage } from './films/films-page';

export const routes: Routes = [
  { path: '', component: FilmsPage, title: PRODUCT_NAME },
  {
    path: 'series',
    loadComponent: () => import('./series/series-page').then((m) => m.SeriesPage),
    title: `Series — ${PRODUCT_NAME}`,
  },
  {
    path: 'people',
    loadComponent: () => import('./people/people-page').then((m) => m.PeoplePage),
    title: `People — ${PRODUCT_NAME}`,
  },
  {
    path: 'files',
    loadComponent: () => import('./browser/browser-page').then((m) => m.BrowserPage),
    title: `Files — ${PRODUCT_NAME}`,
  },
  {
    path: 'folders',
    loadComponent: () => import('./folders/folders-page').then((m) => m.FoldersPage),
    title: `Folders — ${PRODUCT_NAME}`,
  },
  {
    path: 'settings',
    loadComponent: () => import('./settings/settings-page').then((m) => m.SettingsPage),
    title: `Settings — ${PRODUCT_NAME}`,
  },
  { path: '**', redirectTo: '' },
];
