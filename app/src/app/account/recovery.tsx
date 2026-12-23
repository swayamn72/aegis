import {useQuery} from '@tanstack/react-query';
import {router} from 'expo-router';
import {useState} from 'react';
import {recoveryQuery} from '@/lib/account';
import {api} from '@/lib/api';
import {client} from '@/lib/queries';
import {Gate, Page, Prove, RecoveryCodes} from '@/ui/account/parts';
import {T} from '@/ui/kit';
import {color} from '@/ui/theme';

export default function Recovery() {
  const [codes, setCodes] = useState<string[]>();
  const left = useQuery({...recoveryQuery, enabled: false}).data?.remaining;
  return (
    <Gate title="Recovery codes">{me => (
      <Page title="Recovery codes">
        {codes ? <RecoveryCodes username={me.username} codes={codes} onDone={() => router.back()} /> : <>
          {left !== undefined && <T v="title">{left === 1 ? '1 code left' : left + ' codes left'}</T>}
          <T tint={color.muted}>If you forget your password, one code lets you back in. Creating new codes replaces all your old ones.</T>
          <Prove me={me} title="Create new codes" run={proof => api('recovery_regenerate', proof)} onDone={data => {
            setCodes(data?.recoveryCodes);
            void client.invalidateQueries({queryKey: ['recovery']});
          }} />
        </>}
      </Page>
    )}</Gate>
  );
}
