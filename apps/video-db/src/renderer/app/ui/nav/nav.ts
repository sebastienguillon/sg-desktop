import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Icon } from '../icon/icon';

/** The pages of the app, at the start of every toolbar. */
@Component({
  selector: 'app-nav',
  imports: [Icon, RouterLink, RouterLinkActive],
  templateUrl: './nav.html',
  styleUrl: './nav.css',
})
export class Nav {}
