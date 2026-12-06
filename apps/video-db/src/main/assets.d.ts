/** Images the bundle copies beside itself (scripts/electron-build.ts): the import is the file name. */
declare module '*.ico' {
  const fileName: string;
  export default fileName;
}

declare module '*.png' {
  const fileName: string;
  export default fileName;
}
