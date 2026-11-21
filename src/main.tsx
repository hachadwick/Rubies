import '@fontsource-variable/inter';
import '@fontsource-variable/literata';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/tiptap/styles.css';
import './styles.css';

import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { InstallGate } from './components/InstallGate';
import { cssVariablesResolver, theme } from './theme';
import { startInstall, useInstall } from './install';
import { startUpdates } from './update';

startUpdates();
startInstall();

/**
 * Rubies is only used installed: in a browser tab it shows the install page instead. While developing
 * (npm run dev) the app shows in the tab as usual; add ?gate to the address to see the install page.
 */
const skipGate = import.meta.env.DEV && !new URLSearchParams(location.search).has('gate');

function Root() {
  const { runningAsApp } = useInstall();
  return runningAsApp || skipGate ? <App /> : <InstallGate />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto">
      <Notifications position="bottom-center" limit={2} />
      <Root />
    </MantineProvider>
  </StrictMode>,
);
