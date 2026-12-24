import {useQuery} from '@tanstack/react-query';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import type {Character} from '@/ui/mascot/characters';
import {API_URL, api} from './api';
import {asMascot, mascotFor} from './format';
import {client} from './queries';

type Face = {mascot?: string | null; photo?: string | null};

// Every row on a screen asks for its own face. Names asked for together share one request.
let waiting: {names: Set<string>; answer: Promise<Record<string, Face>>} | null = null;
function ask(name: string) {
  if (!waiting || waiting.names.size >= 50) {
    const names = new Set<string>();
    const mine = {names, answer: new Promise(done => {setTimeout(done, 20);}).then(async () => {
      if (waiting === mine) waiting = null;
      return (await api<{faces: Record<string, Face>}>('faces', {names: [...names]})).faces;
    })};
    waiting = mine;
  }
  waiting.names.add(name);
  return waiting.answer.then(faces => faces[name] ?? {});
}

/** The photo and Aegi someone chose. Until it loads, or if they never chose, the name picks the Aegi. */
export function useFace(name: string) {
  const key = name.toLowerCase();
  const face = useQuery({queryKey: ['face', key], queryFn: () => ask(key), enabled: !!key, staleTime: 5 * 60_000, retry: false}).data;
  return {mascot: asMascot(face?.mascot) ?? mascotFor(name), photo: face?.photo ? `${API_URL}/photos/${face.photo}.jpg` : null};
}

function changed() {
  void client.invalidateQueries({queryKey: ['me']});
  void client.invalidateQueries({queryKey: ['face']});
  void client.invalidateQueries({queryKey: ['player_profile']});
}
export async function saveMascot(mascot: Character) {
  await api('mascot_save', {mascot});
  changed();
}
/** False when the person closed the picker. */
export async function changePhoto() {
  const picked = await ImagePicker.launchImageLibraryAsync({mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1});
  const photo = picked.canceled ? null : picked.assets[0];
  if (!photo) return false;
  // Some phones hand back a photo that is not quite square.
  const side = Math.min(photo.width, photo.height);
  const image = await ImageManipulator.ImageManipulator.manipulate(photo.uri)
    .crop({originX: Math.floor((photo.width - side) / 2), originY: Math.floor((photo.height - side) / 2), width: side, height: side})
    .resize({width: 512, height: 512}).renderAsync();
  const {base64} = await image.saveAsync({format: ImageManipulator.SaveFormat.JPEG, compress: 0.8, base64: true});
  await api('photo_save', {image: base64?.replace(/^data:[^,]*,/, '')});
  changed();
  return true;
}
export async function removePhoto() {
  await api('photo_remove');
  changed();
}
