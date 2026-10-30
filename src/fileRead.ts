import * as FileSystem from 'expo-file-system/legacy';

/** A file chosen with expo-document-picker (native: `uri` is a file:// copy in the app cache; web: `file` is the File). */
export type PickedFile = { uri: string; file?: Blob };

/** Base64 contents of a picked file. Web: fileRead.web.ts. */
export function readPickedFileBase64(asset: PickedFile): Promise<string> {
  return FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
}
