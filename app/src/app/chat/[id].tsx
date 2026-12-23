import {useMutation} from '@tanstack/react-query';
import {Stack, useLocalSearchParams} from 'expo-router';
import {useHeaderHeight} from 'expo-router/react-navigation';
import {useMemo, useState} from 'react';
import {ActivityIndicator, Alert, FlatList, Platform, TextInput, View} from 'react-native';
import {KeyboardAvoidingView, useKeyboardState} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {clock, mascotFor, nowSeconds} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {client, useMe} from '@/lib/queries';
import type {Message} from '@/lib/types';
import {chatKey, useChat, type Chat} from '@/lib/useChat';
import {Avatar, Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

type Row = Message & {key: string; pending?: boolean};
const reasons = [['Harassment', 'harassment'], ['Scam or payment issue', 'scam_or_payment'], ['Inappropriate conduct', 'inappropriate']] as const;

export default function ChatScreen() {
  const {id, name = 'Chat'} = useLocalSearchParams<{id: string; name?: string}>();
  const {bottom} = useSafeAreaInsets();
  const header = useHeaderHeight();
  const typing = useKeyboardState(k => k.isVisible);
  const me = useMe().data;
  const chat = useChat(id, !!me);
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState('');

  const send = useMutation({
    mutationFn: (text: string) => api('post', {id, text}),
    onError: (error, text) => {
      haptic.error();
      setProblem(error.message);
      // Give the words back unless something new was typed.
      setDraft(now => now || text);
    },
    onSuccess: () => client.invalidateQueries({queryKey: chatKey(id)}),
  });
  const safety = useMutation({
    mutationFn: ([action, reason]: [string, string?]) => api(action, {requestId: id, ...(reason && {reason})}),
    onSuccess: (_, [action]) => {
      haptic.success();
      if (action === 'report') Alert.alert('Report sent', 'Our team reviews reports privately.');
      void client.invalidateQueries({queryKey: chatKey(id)});
    },
    onError: error => setProblem(error.message),
  });

  const data = chat.data;
  const pending = send.isPending ? send.variables : undefined;
  // Newest first for the inverted list. Messages have no ids, so number repeats of the same one.
  const rows = useMemo(() => {
    const seen = new Map<string, number>();
    const list: Row[] = (data?.messages ?? []).map(m => {
      const base = m.at + m.author + m.text;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return {...m, key: base + n};
    });
    if (pending) list.push({author: me?.username ?? '', at: Math.floor(nowSeconds()), text: pending, key: 'pending', pending: true});
    return list.reverse();
  }, [data, pending, me?.username]);

  function submit() {
    const text = draft.trim();
    if (!text || send.isPending) return;
    haptic.tap();
    setProblem('');
    setDraft('');
    send.mutate(text);
  }
  function more() {
    const report = () => Alert.alert('Report ' + name, 'Why are you reporting them?', [
      ...reasons.map(([text, value]) => ({text, onPress: () => safety.mutate(['report', value])})),
      ...(Platform.OS === 'ios' ? [{text: 'Not now', style: 'cancel' as const}] : []),
    ], {cancelable: true});
    Alert.alert(name, undefined, [
      {text: 'Report', onPress: report},
      data?.blocked ? {text: 'Unblock', onPress: () => safety.mutate(['unblock'])}
        : {text: 'Block', style: 'destructive', onPress: () => safety.mutate(['block'])},
      {text: 'Close', style: 'cancel'},
    ]);
  }

  const closed = data?.readOnly || data?.blocked;
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={header} style={{flex: 1}}>
      <Stack.Screen options={{title: name, headerRight: () => <Tap hitSlop={12} accessibilityLabel="Report or block" onPress={more} style={{padding: 6}}><Icon name="more" /></Tap>}} />
      {!data ? (chat.isError ? <Notice title="Couldn’t open this chat" text={chat.error.message} action="Try again" onPress={() => void chat.refetch()} />
        : <View style={{flex: 1, justifyContent: 'center'}}><ActivityIndicator color={color.yellow} /></View>)
        : !rows.length ? <View style={{flex: 1, justifyContent: 'center'}}><Notice title="Say hello" text={`Plan your session with ${name}.`} /></View>
        : <FlatList inverted data={rows} keyExtractor={m => m.key} style={{flex: 1}} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
            maintainVisibleContentPosition={{minIndexForVisible: 0, autoscrollToTopThreshold: 80}} contentContainerStyle={{padding: edge, gap: 4}}
            renderItem={({item: m, index}) => {
              const mine = m.author === me?.username;
              const newer = rows[index - 1];
              const last = newer?.author !== m.author || newer.at - m.at > 300;
              return (
                <View style={{flexDirection: mine ? 'row-reverse' : 'row', alignItems: 'flex-end', gap: 8, marginBottom: last ? 10 : 0, opacity: m.pending ? 0.6 : 1}}>
                  {last && !mine ? <Avatar who={mascotFor(m.author)} size={32} /> : !mine && <View style={{width: 32}} />}
                  <View style={{maxWidth: '78%', gap: 3}}>
                    <View style={{backgroundColor: mine ? color.raised : '#17181a', borderRadius: 18, borderCurve: 'continuous', paddingHorizontal: 14, paddingVertical: 9}}>
                      <T selectable>{m.text}</T>
                    </View>
                    {last && <T v="small" tint={color.dim} style={{fontSize: 12, alignSelf: mine ? 'flex-end' : 'flex-start'}}>{m.pending ? 'Sending…' : clock(m.at)}</T>}
                  </View>
                </View>
              );
            }} />}
      <View style={{paddingHorizontal: edge, paddingTop: 8, paddingBottom: typing ? 8 : Math.max(bottom, 10), gap: 6}}>
        <Problem text={problem} />
        {closed ? <T v="small" style={{textAlign: 'center', padding: 12}}>{data?.blocked ? `You blocked ${name}. Unblock them from the menu to chat.` : 'This session is closed, so the chat is read only.'}</T>
          : data && <View style={{flexDirection: 'row', alignItems: 'flex-end', backgroundColor: color.raised, borderRadius: 26, borderCurve: 'continuous', padding: 6, paddingLeft: 18}}>
            <TextInput value={draft} onChangeText={setDraft} multiline maxLength={1000} placeholder={`Message ${name}…`} placeholderTextColor={color.dim} accessibilityLabel={'Message ' + name}
              keyboardAppearance="dark" selectionColor={color.yellow} maxFontSizeMultiplier={1.4}
              style={{flex: 1, minWidth: 0, color: color.ivory, fontFamily: font.body, fontSize: 17, maxHeight: 120, paddingTop: 9, paddingBottom: 9}} />
            <Tap accessibilityLabel="Send" disabled={!draft.trim() || send.isPending} onPress={submit}
              style={{width: 40, height: 40, borderRadius: 20, backgroundColor: color.yellow, alignItems: 'center', justifyContent: 'center'}}>
              <Icon name="up" tint={color.ink} weight={2.4} />
            </Tap>
          </View>}
      </View>
    </KeyboardAvoidingView>
  );
}
