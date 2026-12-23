import {router} from 'expo-router';
import {Gate, Page} from '@/ui/account/parts';
import {PlayerProfileForm} from '@/ui/account/PlayerProfile';

export default function EditProfile() {
  return <Gate title="">{me => <Page title=""><PlayerProfileForm me={me} onDone={() => router.back()} /></Page>}</Gate>;
}
