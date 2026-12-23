import {useLocalSearchParams} from 'expo-router';
import {ChatRoom} from '@/ui/chat/ChatRoom';

export default function SessionChatScreen() {
  const {id, name = 'Chat'} = useLocalSearchParams<{id: string; name?: string}>();
  return <ChatRoom id={id} name={name} />;
}
