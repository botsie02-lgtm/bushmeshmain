import React, {createContext, useContext, useEffect, useLayoutEffect, useMemo, useState} from 'react';
import {AppState} from 'react-native';
import {nativeSpeech} from '../native/NativeSpeech';
import {NavigationSpeechController} from '../navigation/NavigationSpeechController';
import {useSpeech} from './SpeechContext';
import {useRouteSession} from './RouteSessionContext';

type NavigationSpeechSettings = {enabled: boolean; available: boolean; setEnabled: (enabled: boolean) => void};
const NavigationSpeechContext = createContext<NavigationSpeechSettings>({
  enabled: false, available: false, setEnabled: () => undefined,
});

/** Session-only opt-in. No preference restoration, radio or GPS ownership. */
export function NavigationSpeechProvider({children}: {children: React.ReactNode}) {
  const {speechCue} = useRouteSession();
  const {runtimeState} = useSpeech();
  const [enabled, setEnabled] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const controller = useMemo(() => new NavigationSpeechController(nativeSpeech), []);
  const available = runtimeState === 'ready' && nativeSpeech.supportsNavigationSpeech();
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') controller.cancel();
      setForeground(state === 'active');
    });
    return () => subscription.remove();
  }, [controller]);
  useLayoutEffect(() => {
    controller.update(speechCue, enabled && available && foreground);
  }, [controller, speechCue, enabled, available, foreground]);
  useLayoutEffect(() => () => controller.cancel(), [controller]);
  const value = useMemo(() => ({enabled, available, setEnabled}), [enabled, available]);
  return <NavigationSpeechContext.Provider value={value}>{children}</NavigationSpeechContext.Provider>;
}

export function useNavigationSpeech() { return useContext(NavigationSpeechContext); }
