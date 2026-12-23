import {Stack, useLocalSearchParams} from 'expo-router';
import {ScrollView} from 'react-native';
import {Notice} from '@/ui/kit';
import {Assignment} from '@/ui/training/Assignment';
import {Gate, leave, type Ready} from '@/ui/training/parts';
import {edge} from '@/ui/theme';

function Detail({state}: Ready) {
  const {id} = useLocalSearchParams<{id: string}>();
  const item = state.homework.find(h => h.id === id);
  if (!item) return <Notice title="Assignment removed" action="Go back" onPress={leave} />;
  return <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{padding: edge, paddingBottom: 40}}><Assignment item={item} onDone={leave} /></ScrollView>;
}
export default function AssignmentScreen() {
  return <><Stack.Screen options={{title: 'Assignment'}} /><Gate of={Detail} /></>;
}
