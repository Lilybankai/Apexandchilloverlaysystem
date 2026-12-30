/** Owns push registration and what a tapped alert opens. Mounted once somebody is signed in. */
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useAuth } from '@/lib/auth';
import { alertPath } from './links';
import { sendWaitingPrefs } from './prefs';
import { onTokenChange, syncPush } from './push';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      // Android hands over data-only pushes too. Whatever they are for, there is nothing in them to show.
      const show = !!(n.request.content.title || n.request.content.body);
      return { shouldPlaySound: show, shouldSetBadge: false, shouldShowBanner: show, shouldShowList: show };
    },
  });
}

function NativeBridge() {
  const { userId } = useAuth();
  // Holds the tap that started the app as well as later ones, so a cold start needs nothing extra.
  const response = Notifications.useLastNotificationResponse();

  useEffect(() => {
    const sync = () => { void syncPush(); if (userId) void sendWaitingPrefs(userId); };
    sync();
    const stop = onTokenChange();
    // Covers permission changed in the phone's settings, and a first try made with no signal.
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') sync(); });
    return () => { stop(); sub.remove(); };
  }, [userId]);

  useEffect(() => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const path = alertPath(response.notification.request.content.data?.url);
    Notifications.clearLastNotificationResponse();
    if (path) router.navigate(path);
  }, [response]);
  return null;
}

export function NotificationsBridge() {
  const { demo } = useAuth();
  return Platform.OS === 'web' || demo ? null : <NativeBridge />;
}
