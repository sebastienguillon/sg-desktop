// The kit's public API: every piece an app may use, and nothing else. The gallery shows each
// export, and its spec fails when one is missing from apps/gallery/src/app/pieces.ts.
export { Confirm, ConfirmCancel, ConfirmQuestion } from './confirm/confirm';
export type { FocusTarget } from './confirm/confirm';
export { createDesktopToken, ipcErrorMessage, revealLabel } from './desktop/desktop';
export { DurationPipe, formatDuration } from './duration/duration';
export { FileSizePipe, formatFileSize } from './file-size/file-size';
export { focusAfterRender, focusLost, keepFocusIn } from './focus/focus';
export type { Focusable } from './focus/focus';
export { ICON_NAMES, Icon } from './icon/icon';
export type { IconName } from './icon/icon';
export { IconSprite } from './icon/icon-sprite';
export { Splitter } from './splitter/splitter';
