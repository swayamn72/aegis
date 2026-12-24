import {useMutation} from '@tanstack/react-query';
import {Stack, router} from 'expo-router';
import {useHeaderHeight} from 'expo-router/react-navigation';
import {useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, FlatList, TextInput, View} from 'react-native';
import {KeyboardAvoidingView, useKeyboardState} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {api} from '@/lib/api';
import {clock, day, nowSeconds, when} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {client, useMe} from '@/lib/queries';
import {openPlayer, openSafety, teamChatsQuery} from '@/lib/teammates';
import type {Message} from '@/lib/types';
import {chatKey, isClosed, useChat} from '@/lib/useChat';
import {Avatar} from '@/ui/Face';
import {Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {color, edge, font} from '@/ui/theme';

type Row = Message & {key: string; pending?: boolean};
/** The server keeps sending only this many, newest last. */
const WINDOW = 100;
const stamp = (at: number) => day(at) === day(nowSeconds()) ? clock(at) : when(at);

/** One private chat, for a booking or (with `team`) an accepted teammate. */
export function ChatRoom({id, name, team = false}: {id: string; name: string; team?: boolean}) {
  const {bottom} = useSafeAreaInsets();
  const header = useHeaderHeight();
  const typing = useKeyboardState(k => k.isVisible);
  const user = useMe();
  const me = user.data;
  const chat = useChat(id, !!me, team);
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState('');
  const shown = team ? '@' + name : name;
  const data = chat.data;
  const same = (text: string) => data?.messages.filter(m => m.author === me?.username && m.text === text).length ?? 0;

  const send = useMutation({
    mutationFn: ({text}: {text: string; before: number}) => api(team ? 'team_post' : 'post', {id, text}),
    onError: (error, {text}) => {
      haptic.error();
      setProblem(error.message);
      // Give the words back unless something new was typed.
      setDraft(now => now || text);
    },
    onSuccess: () => {
      if (team) void client.invalidateQueries({queryKey: teamChatsQuery.queryKey});
      return client.invalidateQueries({queryKey: chatKey(id, team)});
    },
  });

  // Loading a teammate chat marks it read on the server. Show that in the inbox too.
  useEffect(() => {
    if (!team || !chat.dataUpdatedAt) return;
    if (!client.getQueryData(teamChatsQuery.queryKey)?.some(c => c.id === id && c.unread)) return;
    client.setQueryData(teamChatsQuery.queryKey, old => old?.map(c => c.id === id ? {...c, unread: false} : c));
    void client.invalidateQueries({queryKey: ['me']});
  }, [team, id, chat.dataUpdatedAt]);

  // The live refresh can bring the message in before its own request finishes.
  const pending = send.isPending && same(send.variables.text) <= send.variables.before ? send.variables.text : undefined;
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
    send.mutate({text, before: same(text)});
  }
  const more = () => openSafety({name: shown, ...(team ? {tag: name, leave: '1'} : {requestId: id, blocked: data?.blocked ? '1' : undefined})});

  const closed = data?.blocked ? `You blocked ${shown}. Unblock them from the menu to chat.`
    : data?.readOnly ? 'This session is closed, so the chat is read only.'
    : data && isClosed(chat.error) ? 'This chat isn’t available any more.' : '';
  if (user.isSuccess && !me) return <><Stack.Screen options={{title: 'Chat'}} /><Notice title="Sign in to chat" action="Sign in" onPress={() => router.push('/sign-in')} /></>;
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={header} style={{flex: 1}}>
      <Stack.Screen options={{
        title: shown, ...(team && {headerTitle: () => (
          <Tap onPress={() => openPlayer(name)} accessibilityLabel={`View ${name}’s card`} style={{alignItems: 'center', minHeight: 40, justifyContent: 'center'}}>
            <T v="strong" numberOfLines={1} style={{lineHeight: 20}}>{shown}</T><T v="small" style={{fontSize: 12, lineHeight: 15}}>Private teammate chat</T>
          </Tap>)}),
        headerRight: () => <Tap hitSlop={12} accessibilityLabel="Report or block" onPress={more} style={{padding: 6}}><Icon name="more" /></Tap>,
      }} />
      {!data ? (chat.isError ? <Notice title="Couldn’t open this chat" text={chat.error.message} action="Try again" onPress={() => void chat.refetch()} />
        : <View style={{flex: 1, justifyContent: 'center'}}><ActivityIndicator color={color.yellow} /></View>)
        : !rows.length ? <View style={{flex: 1, justifyContent: 'center'}}><Notice title="Say hello" text={team ? `Plan a game with ${shown}.` : `Plan your session with ${name}.`} /></View>
        : <FlatList inverted data={rows} keyExtractor={m => m.key} style={{flex: 1}} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
            maintainVisibleContentPosition={{minIndexForVisible: 0, autoscrollToTopThreshold: 80}} contentContainerStyle={{padding: edge, gap: 4}}
            ListFooterComponent={data.messages.length >= WINDOW ? <T v="small" tint={color.dim} style={{textAlign: 'center', paddingVertical: 14}}>Only the last {WINDOW} messages are shown.</T> : undefined}
            renderItem={({item: m, index}) => {
              const mine = m.author === me?.username;
              const newer = rows[index - 1];
              const last = newer?.author !== m.author || newer.at - m.at > 300;
              return (
                <View style={{flexDirection: mine ? 'row-reverse' : 'row', alignItems: 'flex-end', gap: 8, marginBottom: last ? 10 : 0, opacity: m.pending ? 0.6 : 1}}>
                  {last && !mine ? <Avatar name={m.author} size={32} /> : !mine && <View style={{width: 32}} />}
                  <View style={{maxWidth: '78%', gap: 3}}>
                    <View style={{backgroundColor: mine ? color.raised : '#17181a', borderRadius: 18, borderCurve: 'continuous', paddingHorizontal: 14, paddingVertical: 9}}>
                      <T selectable>{m.text}</T>
                    </View>
                    {last && <T v="small" tint={color.dim} style={{fontSize: 12, alignSelf: mine ? 'flex-end' : 'flex-start'}}>{m.pending ? 'Sending…' : stamp(m.at)}</T>}
                  </View>
                </View>
              );
            }} />}
      <View style={{paddingHorizontal: edge, paddingTop: 8, paddingBottom: typing ? 8 : Math.max(bottom, 10), gap: 6}}>
        <Problem text={problem} />
        {closed ? <T v="small" style={{textAlign: 'center', padding: 12}}>{closed}</T>
          : data && <View style={{flexDirection: 'row', alignItems: 'flex-end', backgroundColor: color.raised, borderRadius: 26, borderCurve: 'continuous', padding: 6, paddingLeft: 18}}>
            <TextInput value={draft} onChangeText={setDraft} multiline maxLength={1000} placeholder={`Message ${shown}…`} placeholderTextColor={color.dim} accessibilityLabel={'Message ' + name}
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
