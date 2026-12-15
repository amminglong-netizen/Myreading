/** Saves a text file the reader can keep (export / backup): writes it, then opens the share sheet. */
import { Share } from 'react-native';
import { File, Paths } from 'expo-file-system';

export async function saveTextFile(filename: string, text: string, mime = 'text/plain'): Promise<void> {
  const file = new File(Paths.document, filename);
  if (file.exists) file.delete();
  file.create();
  file.write(text);
  await Share.share({ url: file.uri, title: filename });
  void mime;
}
