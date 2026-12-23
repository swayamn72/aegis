import {router} from 'expo-router';
import {openPage} from '@/lib/account';
import {useMe} from '@/lib/queries';
import {Group, Page, Row} from '@/ui/account/parts';
import {T} from '@/ui/kit';
import {color} from '@/ui/theme';

export default function Help() {
  const me = useMe().data;
  return (
    <Page title="Help">
      <T tint={color.muted}>Report a problem with a session from that booking. For anything else, or an independent review of a decision, email our Grievance Officer.</T>
      <Group title="Get help">
        {me?.adult && <Row icon="calendar" title="Problem with a booking" text="Open the booking to report it" onPress={() => router.dismissTo('/bookings')} />}
        <Row icon="message" out title="Contact the Grievance Officer" text="Complaints, privacy and appeals" onPress={() => openPage('grievance')} />
        {me?.adult && <Row icon="shield" title="Decisions and appeals" onPress={() => router.push('/account/decisions')} />}
      </Group>
      <Group title="Policies">
        <Row out title="Community rules" onPress={() => openPage('rules')} />
        <Row out title="Refunds and disputes" onPress={() => openPage('refunds')} />
        <Row out title="Terms" onPress={() => openPage('terms')} />
        <Row out title="Privacy" onPress={() => openPage('privacy')} />
      </Group>
    </Page>
  );
}
