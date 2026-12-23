import {Stack} from 'expo-router';
import {Preferences} from '@/ui/training/Setup';
import {Gate, leave, type Ready} from '@/ui/training/parts';

const Edit = ({profile}: Ready) => <Preferences profile={profile} onDone={leave} />;

export default function EditPreferences() {
  return <><Stack.Screen options={{title: 'Training preferences', presentation: 'modal'}} /><Gate of={Edit} /></>;
}
