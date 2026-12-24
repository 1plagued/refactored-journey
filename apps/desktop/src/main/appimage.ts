export interface AppImage {
  file: string
  /** Where it is unpacked this time. The next run gets another folder. */
  folder: string
}

/** The AppImage this program is running from, if there is one. */
export function ownAppImage(program: string, env: NodeJS.ProcessEnv): AppImage | undefined {
  const { APPIMAGE: file, APPDIR: folder } = env
  // If another AppImage started us, such as a terminal, these are still set and about that one.
  return file && folder && program.startsWith(`${folder}/`) ? { file, folder } : undefined
}
