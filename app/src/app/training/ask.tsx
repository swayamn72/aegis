import {useQuery} from '@tanstack/react-query';
import {randomUUID} from 'expo-crypto';
import {Stack} from 'expo-router';
import {useHeaderHeight} from 'expo-router/react-navigation';
import {useRef, useState, type ComponentRef} from 'react';
import {ScrollView, TextInput, View} from 'react-native';
import {KeyboardAvoidingView, useKeyboardState} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {useMe} from '@/lib/queries';
import {localReply} from '@/lib/training/assistant';
import {askClaude, cloudQuery} from '@/lib/training/cloud';
import {commit} from '@/lib/training/store';
import {changePlan, maxChats, maxTurns, recordTurn, type ChatMessage} from '@/lib/training/training';
import {Avatar, Button, Choice, Icon, Problem, T, Tap} from '@/ui/kit';
import {Gate, Glyph, Toggle, useSave, type Ready} from '@/ui/training/parts';
import {color, edge, font} from '@/ui/theme';

const prompts = ['What’s next?', 'I only have 20 minutes', 'Suggest a drill', 'Weekly progress'];

function Ask({state, profile, data}: Ready) {
  const {bottom} = useSafeAreaInsets();
  const header = useHeaderHeight();
  const typing = useKeyboardState(k => k.isVisible);
  const me = useMe().data;
  const cloud = useQuery(cloudQuery(me?.username)).data === true;
  const useCloud = cloud && state.cloud;
  const [id, setId] = useState(() => state.threads.at(-1)?.id);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState('');
  const save = useSave();
  const list = useRef<ComponentRef<typeof ScrollView>>(null);

  const thread = state.threads.find(t => t.id === id);
  const messages = thread?.messages ?? [];
  const chatsLeft = maxChats - state.threads.length;
  const turnsLeft = maxTurns - messages.length / 2;
  const blocked = !turnsLeft || (!thread && !chatsLeft);
  const last = messages.at(-1);
  const who = mascotFor(me?.username ?? profile.handle);

  function send(input: string) {
    const text = input.trim();
    if (!text || pending || blocked) return;
    haptic.tap();
    const day = state.today.key, threadId = thread?.id ?? randomUUID();
    setPending(text);
    setDraft('');
    save.run(async () => {
      try {
        const reply: {text: string; change?: ChatMessage['change']; source: ChatMessage['source']} = {...localReply(text, data, messages), source: 'local'};
        let problem = '';
        if (useCloud && !reply.change) {
          try {
            reply.text = await askClaude(threadId, messages, text, data);
            reply.source = 'claude';
          } catch (error) {
            reply.source = 'fallback';
            if (error instanceof Error && error.message.startsWith('Sign in')) problem = error.message;
          }
        }
        await commit(s => {
          if (day !== s.today.key) throw new Error('Start a new chat for today.');
          recordTurn(s, threadId, text, reply);
        });
        setId(threadId);
        if (problem) throw new Error(problem);
      } finally {setPending('');}
    });
  }
  const apply = () => save.run(() => commit(s => {
    const message = s.threads.find(t => t.id === id)?.messages.at(-1);
    if (!message?.change || message.applied) return;
    changePlan(s, message.change, true);
    message.applied = true;
  }), haptic.success);

  const bubble = (key: string, text: string, mine: boolean) => (
    <View key={key} style={{flexDirection: mine ? 'row-reverse' : 'row', alignItems: 'flex-end', gap: 8}}>
      {!mine && <Avatar who={who} size={32} />}
      <View style={{maxWidth: '80%', backgroundColor: mine ? color.raised : color.surface, borderRadius: 18, borderCurve: 'continuous', paddingHorizontal: 14, paddingVertical: 10}}><T selectable>{text}</T></View>
    </View>
  );
  const note = (key: string, text: string) => <T key={key} v="small" tint={color.dim} style={{textAlign: 'center'}}>{text}</T>;
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={header} style={{flex: 1}}>
      <View style={{paddingHorizontal: edge, paddingBottom: 8, gap: 8}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: 8}}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flex: 1}} contentContainerStyle={{gap: 8}}>
            {state.threads.map((t, i) => <Choice key={t.id} on={t.id === thread?.id} label={'Chat ' + (i + 1)} onPress={() => {if (!pending) setId(t.id);}} />)}
            {!thread && <Choice on label="New chat" onPress={() => {}} />}
          </ScrollView>
          {thread && <Tap hitSlop={8} accessibilityLabel="Start a new chat" disabled={!chatsLeft || !!pending} onPress={() => setId(undefined)} style={{width: 44, height: 44, alignItems: 'center', justifyContent: 'center'}}><Glyph name="plus" tint={color.yellow} /></Tap>}
        </View>
        <T v="small">{chatsLeft} of {maxChats} new chats left · Resets at midnight</T>
      </View>
      <ScrollView ref={list} style={{flex: 1}} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" contentContainerStyle={{padding: edge, gap: 10}}
        onContentSizeChange={() => {if (messages.length || pending) list.current?.scrollToEnd({animated: true});}}>
        {!messages.length && bubble('hello', 'What would help with training today? I can adjust your plan or suggest a drill.', false)}
        {messages.map((m, i) => <View key={i} style={{gap: 10}}>
          {bubble('m', m.content, m.role === 'user')}
          {m.source === 'fallback' && note('f', 'Cloud replies were unavailable. Aegi answered on this phone.')}
          {m.applied && note('a', 'Plan updated')}
        </View>)}
        {!!pending && <>{bubble('mine', pending, true)}{bubble('wait', 'Thinking…', false)}</>}
        {last?.change && !last.applied && !pending && <Button title={last.change.days ? 'Apply changes' : 'Apply for today'} busy={save.busy} onPress={apply} />}
        {!messages.length && !pending && !blocked && <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>{prompts.map(p => <Choice key={p} on={false} label={p} onPress={() => send(p)} />)}</View>}
        {blocked && note('full', chatsLeft ? 'This chat is full. Start a new conversation to continue.' : 'That’s all for today. Your next three chats open at midnight.')}
      </ScrollView>
      <View style={{paddingHorizontal: edge, paddingTop: 8, paddingBottom: typing ? 8 : Math.max(bottom, 10), gap: 8}}>
        <Problem text={save.error} />
        {cloud && !typing && <Toggle label="Share this conversation and a training summary with Claude for cloud replies." on={state.cloud} disabled={!!pending} onChange={on => save.run(() => commit(s => {s.cloud = on;}))} />}
        <T v="small">{useCloud ? 'Cloud replies on' : 'Aegi replies on this phone'} · {turnsLeft} of {maxTurns} replies left</T>
        {!blocked && <View style={{flexDirection: 'row', alignItems: 'flex-end', backgroundColor: color.raised, borderRadius: 26, borderCurve: 'continuous', padding: 6, paddingLeft: 18}}>
          <TextInput value={draft} onChangeText={setDraft} maxLength={500} placeholder="Ask about training…" placeholderTextColor={color.dim} accessibilityLabel="Message Aegi" returnKeyType="send" submitBehavior="submit" onSubmitEditing={() => send(draft)}
            keyboardAppearance="dark" selectionColor={color.yellow} maxFontSizeMultiplier={1.4} style={{flex: 1, minWidth: 0, minHeight: 40, color: color.ivory, fontFamily: font.body, fontSize: 17, paddingVertical: 9}} />
          <Tap accessibilityLabel="Send" disabled={!draft.trim() || !!pending} onPress={() => send(draft)} style={{width: 44, height: 44, borderRadius: 22, backgroundColor: color.yellow, alignItems: 'center', justifyContent: 'center'}}>
            <Icon name="up" tint={color.ink} weight={2.4} />
          </Tap>
        </View>}
      </View>
    </KeyboardAvoidingView>
  );
}

export default function AskScreen() {
  return <><Stack.Screen options={{title: 'Ask Aegi'}} /><Gate of={Ask} /></>;
}
