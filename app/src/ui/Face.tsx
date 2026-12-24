import {Image} from 'expo-image';
import {View} from 'react-native';
import {useFace} from '@/lib/faces';
import {Aegi} from './kit';
import {color} from './theme';

/** Someone in a list: their photo, or their Aegi. */
export function Avatar({name, size = 56}: {name: string; size?: number}) {
  const {mascot, photo} = useFace(name);
  const radius = size > 44 ? 12 : size / 2;
  return (
    <View style={{width: size, height: size, borderRadius: radius, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center', overflow: 'hidden'}}>
      {photo ? <Image source={photo} style={{width: size, height: size}} contentFit="cover" transition={120} accessible={false} testID="photo" /> : <Aegi who={mascot} size={size * 0.86} />}
    </View>
  );
}
/** Someone at the top of a page. */
export function Face({name, size}: {name: string; size: number}) {
  const {mascot, photo} = useFace(name);
  if (!photo) return <Aegi who={mascot} size={size} />;
  return <Image source={photo} style={{width: size, height: size, borderRadius: size * 0.2, borderWidth: 2, borderColor: color.line}} contentFit="cover" transition={120} accessible={false} testID="photo" />;
}
/** The Aegi someone chose, even if they also have a photo. */
export const Buddy = ({name, size}: {name: string; size: number}) => <Aegi who={useFace(name).mascot} size={size} />;
