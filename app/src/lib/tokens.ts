import * as SecureStore from 'expo-secure-store';

// iOS Keychain / Android Keystore. Never leaves this device in a backup.
const options = {keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY};

export const tokenStore = {
  get: (key: string) => SecureStore.getItemAsync(key, options),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value, options),
  clear: (key: string) => SecureStore.deleteItemAsync(key, options),
};
