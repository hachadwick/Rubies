import { Button, Paper, Stack, Text, Title } from '@mantine/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Gem } from 'lucide-react';
import { useState } from 'react';
import { saveBackup } from '../backup';
import { db } from '../db';
import { detectPlatform, useInstall } from '../install';
import { InstallButton } from './InstallButton';
import { PrivacySummary } from './Privacy';

/**
 * What a browser tab shows instead of the app: Rubies is used only once it's installed. Just the install button,
 * and a few lines on how notes are stored and kept private. The installed app (or the desktop app) shows the rest.
 */
export function InstallGate() {
  const { installed } = useInstall();
  const platform = detectPlatform();
  // Safari keeps an installed web app's storage apart from the browser's, so notes written in a Safari tab
  // before installing don't appear in the app. Offer to carry them over with a backup.
  const separateStorage = platform === 'ios-safari' || platform === 'ios-other' || platform === 'mac-safari';
  const noteCount = useLiveQuery(() => (separateStorage ? db.notes.count() : 0), [separateStorage]);
  const [saving, setSaving] = useState(false);

  return (
    <div className="install-gate">
      <Stack align="center" gap="lg" maw={560} mx="auto" ta="center">
        <span className="gate-mark" aria-hidden="true">
          <Gem size={40} strokeWidth={1.6} />
        </span>
        <Title order={1}>Rubies</Title>
        <Text size="lg">
          {installed
            ? 'Rubies is installed on this device. Open it from its icon (home screen, Dock or Start menu) to use it.'
            : 'Install Rubies to use it. It opens like any other app, in its own window, and works with no internet connection.'}
        </Text>
        <InstallButton variant="gate" />

        {!!noteCount && (
          <Paper withBorder p="md" ta="left" w="100%">
            <Text size="sm" fw={600}>
              You have {noteCount} {noteCount === 1 ? 'note' : 'notes'} saved in this browser.
            </Text>
            <Text size="sm" c="dimmed" mt={4}>
              On this device the installed app keeps its own storage. Save a backup first, then open it in the app with
              Settings → Import backup (or turn on Google sync in both).
            </Text>
            <Button
              mt="sm"
              variant="light"
              leftSection={<Download size={16} />}
              loading={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await saveBackup();
                } finally {
                  setSaving(false);
                }
              }}
            >
              Save a backup of my notes
            </Button>
          </Paper>
        )}

        <Paper withBorder p="lg" ta="left" w="100%">
          <Text fw={700} mb="xs">
            Your notes are private
          </Text>
          <PrivacySummary />
        </Paper>
      </Stack>
    </div>
  );
}
