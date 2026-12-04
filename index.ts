import './services/monitoring'; // first, so a crash while the app loads is reported

import { registerRootComponent } from 'expo';
import { createElement } from 'react';

import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';

// Each screen has its own boundary (navigation/RootTabs.tsx); this one is for the app around them
const Root = () => createElement(ErrorBoundary, null, createElement(App));

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(Root);
