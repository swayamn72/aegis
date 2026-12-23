import {Redirect, router} from 'expo-router';
import {useEffect} from 'react';

/** Android can also deliver the Google return link here. The waiting sign-in already has it. */
export default function GoogleReturn() {
  const back = router.canGoBack();
  useEffect(() => {if (back) router.back();}, [back]);
  return back ? null : <Redirect href="/" />;
}
