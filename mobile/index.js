// The entry, ahead of expo-router: Android starts a closed app without drawing a screen, so
// anything that must answer an alert then has to be in place before the first route loads.
import '@expo/metro-runtime';
import './src/features/answers/entry';
import './src/features/lockscreen/task';
import 'expo-router/entry';
