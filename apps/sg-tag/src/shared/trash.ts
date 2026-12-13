/** Platform name of the OS Trash ("Recycle Bin" on Windows, "Trash" elsewhere). */
export function trashLabel(platform: string): string {
  return platform === 'win32' ? 'Recycle Bin' : 'Trash';
}
