import { Component } from '@angular/core';

/**
 * The logo of TMDb, as TMDb gives it (its "Alt short" logo, from
 * https://www.themoviedb.org/about/logos-attribution), which its terms ask an app that uses its API
 * to show. Sized by `height`; always smaller than the marks of the app itself.
 */
@Component({
  selector: 'app-tmdb-logo',
  templateUrl: './tmdb-logo.html',
  styleUrl: './tmdb-logo.css',
})
export class TmdbLogo {}
