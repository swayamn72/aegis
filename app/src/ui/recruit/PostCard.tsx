import {router} from 'expo-router';
import {memo} from 'react';
import {View, type StyleProp, type ViewStyle} from 'react-native';
import {mascotFor} from '@/lib/format';
import {inviting, openApply, openPost, playTimes, postTitle, rolesAndRank, useRelation, visit, type Post} from '@/lib/recruit';
import {ago, openCard, openSafety, openTeamChat} from '@/lib/teammates';
import {useMe} from '@/lib/queries';
import {Avatar, Button, Icon, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';
import {Fact} from './bits';

/** The one next step this player can take with a post. */
export function PostAction({post, short, solid, style}: {post: Post; short?: boolean; solid?: boolean; style?: StyleProp<ViewStyle>}) {
  const r = useRelation(post.tag);
  const act = (title: string, onPress: () => void, disabled = false) =>
    <Button outline={!solid} title={title} disabled={disabled} onPress={onPress} style={[!solid && {minHeight: 46, paddingHorizontal: 16}, style]} />;
  const ask = inviting(post) ? short ? 'Invite' : 'Invite to tryout' : short ? 'Apply' : 'Apply for tryout';
  if (!r.me) return act(ask, () => router.push('/sign-in'));
  if (r.own) return act('Your post', () => visit('/recruit/mine'));
  if (r.loading) return act(ask, () => {}, true);
  const {chat} = r;
  if (chat) return act('Open chat', () => openTeamChat(chat.id, chat.tag));
  if (r.incoming) return act(short ? 'Review' : 'Review request', () => visit('/recruit/applications'));
  if (r.outgoing) return act('Waiting', () => visit('/recruit/applications', {tab: 'sent'}));
  if (!post.public && !r.cardVisible) return act('Show your card first', () => openCard());
  return act(ask, () => openApply(post));
}

export function Author({post, children}: {post: Post; children?: React.ReactNode}) {
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
      <Avatar who={mascotFor(post.tag)} size={44} />
      <View style={{flex: 1, minWidth: 0}}>
        <T v="strong" numberOfLines={1}>@{post.tag}</T>
        <T v="small" numberOfLines={1}>{post.game} · {ago(post.created)}</T>
      </View>
      {children}
    </View>
  );
}
export function More({tag, leave}: {tag: string; leave?: boolean}) {
  const me = useMe().data;
  return <Tap hitSlop={6} accessibilityLabel={'Report or block @' + tag} onPress={() => me ? openSafety({name: '@' + tag, tag, leave: leave ? '1' : undefined}) : router.push('/sign-in')}
    style={{width: 40, height: 40, alignItems: 'center', justifyContent: 'center'}}>
    <Icon name="more" />
  </Tap>;
}

export const PostCard = memo(function PostCard({post}: {post: Post}) {
  const open = () => openPost(post);
  return (
    <View style={{paddingVertical: 14, gap: 10, borderBottomWidth: 1, borderColor: color.line}}>
      <Author post={post}><More tag={post.tag} /></Author>
      <Tap onPress={open} accessibilityLabel={`${postTitle(post)}, ${post.game}, by ${post.tag}`} style={{gap: 6}}>
        <T v="title">{postTitle(post)}</T>
        <Fact glyph="clock" text={post.schedule || playTimes(post.times)} />
        <Fact glyph="sliders" text={rolesAndRank(post)} />
        {!!post.note && <T numberOfLines={2}>{post.note.replace(/\s*\n\s*/g, ' ')}</T>}
      </Tap>
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12}}>
        <Tap accessibilityLabel={'Read more: ' + postTitle(post)} onPress={open} style={{minHeight: 44, justifyContent: 'center'}}>
          <T tint={color.yellow} style={{fontFamily: font.semi}}>Read more</T>
        </Tap>
        <PostAction post={post} />
      </View>
    </View>
  );
});
