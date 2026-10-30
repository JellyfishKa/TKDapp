// Native: secrets live in the Android Keystore / iOS Keychain (expo-secure-store). Web: secureStore.web.ts.
export { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
