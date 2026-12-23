import {useLocalSearchParams} from 'expo-router';
import {ChatRoom} from '@/ui/chat/ChatRoom';

export default function TeamChatScreen() {
  const {id, tag = ''} = useLocalSearchParams<{id: string; tag?: string}>();
  return <ChatRoom id={id} name={tag} team />;
}
