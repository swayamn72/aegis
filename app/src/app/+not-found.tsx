import {router} from 'expo-router';
import {Notice} from '@/ui/kit';

export default function NotFound() {
  return <Notice title="This page isn’t here" action="Go to Explore" onPress={() => router.replace('/')} />;
}
