import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, processLock } from '@supabase/supabase-js';
import { Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const web = Platform.OS === 'web';

export const db = url && key ? createClient(url, key, {
  auth: {
    ...(web ? {} : { storage: AsyncStorage, lock: processLock }),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: web,
    flowType: 'pkce',
  },
}) : null;

export async function result(operation) {
  const { data, error } = await operation;
  if (error) throw error;
  return data;
}
