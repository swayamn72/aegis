import {useMutation, useQuery} from '@tanstack/react-query';
import {Alert, Platform, View} from 'react-native';
import {api} from '@/lib/api';
import {mascotFor} from '@/lib/format';
import {haptic} from '@/lib/haptics';
import {invitesQuery, openPlayer, openSafety, openTeamChat, openTeammates, ownPostsQuery, refreshTeam, roleRank, title, type Invite} from '@/lib/teammates';
import {Avatar, Bone, Button, Icon, Notice, Problem, T, Tap} from '@/ui/kit';
import {color, font} from '@/ui/theme';
import {Private} from './parts';

function Row({p, incoming, about}: {p: Invite; incoming?: boolean; about?: string}) {
  const answer = useMutation({
    mutationFn: (status: 'accepted' | 'declined') => api('team_respond', {id: p.id, status}),
    onSuccess: (_, status) => {
      haptic.success();
      if (status === 'accepted') openTeamChat(p.id, p.tag);
    },
    onError: () => haptic.error(),
    onSettled: () => refreshTeam(),
  });
  const decline = () => Platform.OS === 'web' ? answer.mutate('declined') : Alert.alert(`Decline @${p.tag}?`, 'They won’t be told.', [
    {text: 'Cancel', style: 'cancel'}, {text: 'Decline', style: 'destructive', onPress: () => answer.mutate('declined')},
  ]);
  const detail = roleRank(p);
  return (
    <View style={{backgroundColor: color.surface, borderRadius: 16, borderCurve: 'continuous', padding: 14, gap: 12}}>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 12}}>
        <Tap disabled={!p.role} onPress={() => openPlayer(p.tag)} accessibilityLabel={`View ${p.tag}’s card`} style={{flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0}}>
          <Avatar who={mascotFor(p.tag)} />
          <View style={{flex: 1, minWidth: 0}}><T v="strong" numberOfLines={1}>@{p.tag}</T>{!!detail && <T v="small">{detail}</T>}</View>
        </Tap>
        <Tap hitSlop={8} accessibilityLabel={`Report or block ${p.tag}`} onPress={() => openSafety({name: '@' + p.tag, tag: p.tag})} style={{padding: 8}}><Icon name="more" /></Tap>
      </View>
      {!!about && <T v="small" tint={color.yellow} style={{fontFamily: font.semi}}>{about}</T>}
      <T tint={p.note ? color.ivory : color.dim}>{p.note || 'No message added.'}</T>
      <Problem text={answer.error?.message} />
      {incoming ? <View style={{flexDirection: 'row', gap: 10}}>
        <Button outline title="Decline" disabled={answer.isPending} onPress={decline} style={{flex: 1}} />
        <Button title="Accept" busy={answer.isPending} onPress={() => answer.mutate('accepted')} style={{flex: 1}} />
      </View> : <T v="small" style={{fontFamily: font.semi}}>Waiting for their reply</T>}
    </View>
  );
}

export function Requests() {
  const q = useQuery({...invitesQuery, refetchInterval: 30_000});
  const forPosts = !!q.data?.incoming.some(p => p.postId);
  const posts = useQuery({...ownPostsQuery, enabled: forPosts}).data;
  if (q.isPending) return <><Bone height={150} /><Bone height={150} /></>;
  if (!q.data) return <Notice title="Couldn’t load requests" text={q.error?.message} action="Try again" onPress={() => void q.refetch()} />;
  const {incoming, outgoing} = q.data;
  const about = (p: Invite) => {
    if (!p.post) return undefined;
    const post = posts?.find(x => x.id === p.postId);
    return (post?.kind === 'need_team' ? 'Tryout invitation · ' : 'Tryout application · ') + (post?.headline || `${p.post.roles.map(title).join(', ')} · ${title(p.post.rankBand)} rank`);
  };
  if (!incoming.length && !outgoing.length) return <Notice title="No requests yet" text="Requests you send and receive show up here." action="Find teammates" onPress={openTeammates} />;
  return <>
    {incoming.map(p => <Row key={p.id} p={p} incoming about={about(p)} />)}
    {incoming.length > 0 && <Private text="Accepting opens a private chat." />}
    {outgoing.length > 0 && <T v="title" accessibilityRole="header" style={{marginTop: 8}}>Sent</T>}
    {outgoing.map(p => <Row key={p.id} p={p} about={p.post && `Tryout · ${p.post.roles.map(title).join(', ')} · ${title(p.post.rankBand)} rank`} />)}
  </>;
}
