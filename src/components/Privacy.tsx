import { Anchor, Button, List, Modal, Stack, Text, ThemeIcon, Title, Tooltip } from '@mantine/core';
import { ShieldCheck } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';

/**
 * The privacy notice. Until it has been opened and accepted on this device, a blinking "Privacy" button sits in the
 * top bar; afterwards the full policy is still in Settings → About.
 */

/** Bump when the policy changes in a way people should read again. */
const VERSION = '2026-11-21';
const KEY = 'rubies.privacyAccepted';

const listeners = new Set<() => void>();
function readAccepted(): boolean {
  try {
    return localStorage.getItem(KEY) === VERSION;
  } catch {
    return false;
  }
}
let accepted = readAccepted();

export function usePrivacyAccepted(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => accepted,
  );
}

function accept() {
  accepted = true;
  try {
    localStorage.setItem(KEY, VERSION);
  } catch {
    /* private mode: it's asked again next time */
  }
  listeners.forEach((l) => l());
}

/** The full policy, a page of its own (it works offline too). */
export const PRIVACY_URL = `${import.meta.env.BASE_URL}privacy.html`;

/** How Rubies keeps notes private, in a few lines. Shown in the privacy notice and on the install page. */
export function PrivacySummary({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  return (
    <List spacing={6} size={size} icon={<ShieldCheck size={16} color="var(--accent)" style={{ marginTop: 3 }} />}>
      <List.Item>
        <b>Your notes stay on your device.</b> Notes, handwriting, the prayer list, highlights, bookmarks and Library books
        are saved in this device’s own storage. Rubies has no server and no account, so nobody else can read them,
        including the makers of Rubies.
      </List.Item>
      <List.Item>
        <b>Sync is optional and private.</b> If you turn on Google Drive sync, your data goes straight from your device to
        a hidden Rubies folder in <i>your own</i> Google Drive. Rubies can’t see any of your other files.
      </List.Item>
      <List.Item>
        <b>No tracking.</b> No ads, no analytics, nothing about you is collected, sold or shared.
      </List.Item>
      <List.Item>
        <b>Keep a copy.</b> Clearing this browser’s or device’s storage for Rubies would erase what’s stored here, so turn
        on sync or save a backup from Settings now and then.
      </List.Item>
    </List>
  );
}

export function PrivacyDialog({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const isAccepted = usePrivacyAccepted();
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      title={
        <Title order={3} component="div">
          Your privacy
        </Title>
      }
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          Here’s how Rubies stores your notes and keeps them private.
        </Text>
        <PrivacySummary />
        <Anchor href={PRIVACY_URL} target="_blank" rel="noopener" size="sm">
          Read the full privacy policy
        </Anchor>
        {isAccepted ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <Button
            leftSection={<ShieldCheck size={18} />}
            onClick={() => {
              accept();
              onClose();
            }}
          >
            I understand and accept
          </Button>
        )}
      </Stack>
    </Modal>
  );
}

/** The blinking "Privacy" button in the top bar, shown until the notice has been accepted. */
export function PrivacyButton() {
  const isAccepted = usePrivacyAccepted();
  const [open, setOpen] = useState(false);
  if (isAccepted && !open) return null;
  return (
    <>
      <Tooltip label="Read and accept how Rubies keeps your notes private">
        <Button
          variant="subtle"
          size="compact-md"
          className="privacy-blink"
          leftSection={
            <ThemeIcon variant="transparent" size="sm" c="inherit">
              <ShieldCheck size={18} />
            </ThemeIcon>
          }
          onClick={() => setOpen(true)}
        >
          Privacy
        </Button>
      </Tooltip>
      <PrivacyDialog opened={open} onClose={() => setOpen(false)} />
    </>
  );
}
