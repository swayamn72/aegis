import {NativeTabs} from 'expo-router/native-tabs';
import {Platform} from 'react-native';
import {useMe} from '@/lib/queries';
import {color, font} from '@/ui/theme';

// iOS draws its own glass bar. Material would otherwise pick colours from the wallpaper.
const material = Platform.OS === 'android' && {backgroundColor: color.ink, indicatorColor: color.surface, rippleColor: color.line, labelVisibilityMode: 'labeled' as const, iconColor: {default: color.muted, selected: color.yellow},
  labelStyle: {default: {fontFamily: font.semi, color: color.muted}, selected: {fontFamily: font.semi, color: color.yellow}}};

export default function Tabs() {
  const me = useMe().data;
  return (
    <NativeTabs tintColor={color.yellow} labelStyle={{fontFamily: font.semi}} minimizeBehavior="onScrollDown" disableTransparentOnScrollEdge {...material}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Explore</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{default: 'safari', selected: 'safari.fill'}} md="explore" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="recruit">
        <NativeTabs.Trigger.Label>Recruit</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{default: 'person.2', selected: 'person.2.fill'}} md="groups" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="bookings">
        <NativeTabs.Trigger.Label>Bookings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="calendar" md="calendar_month" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="inbox">
        <NativeTabs.Trigger.Label>Inbox</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{default: 'envelope', selected: 'envelope.fill'}} md="mail" />
        {me?.inboxActivity ? <NativeTabs.Trigger.Badge /> : null}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile">
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{default: 'person', selected: 'person.fill'}} md="person" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
