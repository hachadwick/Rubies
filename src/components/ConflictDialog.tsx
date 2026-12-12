import { Badge, Button, Group, Modal, Paper, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { CloudDownload, Copy, GitCompareArrows, MonitorSmartphone } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Note, Prayer } from '../db';
import type { SyncConflict } from '../sync/merge';
import { hideConflicts, resolveConflict, useSyncState } from '../sync/sync';
import { formatDate, noteTitle } from '../util';

const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** One copy of a note: its title and the start of its text. */
function NotePreview({ note }: { note: Note }) {
  return (
    <>
      <Text fw={600} size="sm" truncate>
        {noteTitle(note)}
      </Text>
      <Text size="sm" c="dimmed" lineClamp={5} style={{ whiteSpace: 'pre-line' }}>
        {note.bodyText.trim() || (note.ink.length ? '(handwritten)' : '(no text)')}
      </Text>
    </>
  );
}

/** One copy of a prayer request: what it says, and its follow-up date and answered state. */
function PrayerPreview({ prayer }: { prayer: Prayer }) {
  const details = [
    prayer.answeredAt ? `Answered ${formatDate(new Date(prayer.answeredAt).toISOString().slice(0, 10))}` : 'Not answered yet',
    prayer.followUpOn ? `Follow up ${formatDate(prayer.followUpOn)}` : 'No follow-up date',
  ];
  return (
    <>
      <Text size="sm" lineClamp={5} style={{ whiteSpace: 'pre-line' }}>
        {prayer.text.trim() || '(no text)'}
      </Text>
      <Text size="xs" c="dimmed" mt={4}>
        {details.join(' · ')}
      </Text>
    </>
  );
}

function Copy_({
  label,
  icon,
  c,
  side,
  newer,
}: {
  label: string;
  icon: ReactNode;
  c: SyncConflict;
  side: 'local' | 'remote';
  newer: boolean;
}) {
  const rec = side === 'local' ? c.local : c.remote;
  return (
    <Paper withBorder radius="md" p="sm" style={{ minWidth: 0 }}>
      <Group gap={6} wrap="nowrap" mb={4}>
        {icon}
        <Text fw={600} size="sm">
          {label}
        </Text>
        {newer && (
          <Badge size="xs" variant="light" color="gray">
            Later time
          </Badge>
        )}
      </Group>
      {rec ? (
        <>
          <Text size="xs" c="dimmed" mb={6}>
            Saved {when(rec.updatedAt)}
          </Text>
          {c.table === 'notes' ? <NotePreview note={rec as Note} /> : <PrayerPreview prayer={rec as Prayer} />}
        </>
      ) : (
        <Text size="sm" c="dimmed">
          Deleted on another device{c.deletedAt ? ` ${when(c.deletedAt)}` : ''}.
        </Text>
      )}
    </Paper>
  );
}

/**
 * Asks which copy of a note or prayer request to keep when it was changed on this device and on another one since
 * they last synced (for example, edited here while offline). Until the person chooses, it's left as it is here and in
 * the cloud.
 */
export function ConflictDialog() {
  const s = useSyncState();
  const [busy, setBusy] = useState<string | null>(null);
  const conflicts = s.conflicts ?? [];
  const c: SyncConflict | undefined = conflicts[0];
  const opened = !!c && !s.conflictsHidden;

  const choose = (choice: 'mine' | 'cloud' | 'both') => async () => {
    if (!c) return;
    setBusy(choice);
    try {
      await resolveConflict(c.key, choice);
    } finally {
      setBusy(null);
    }
  };

  const mineNewer = !!c && (c.remote ? c.local.updatedAt > c.remote.updatedAt : c.local.updatedAt > (c.deletedAt ?? 0));
  const thing = c?.table === 'prayers' ? 'prayer request' : 'note';

  return (
    <Modal opened={opened} onClose={hideConflicts} withCloseButton={false} size={620} padding="xl" aria-labelledby="conflict-title">
      {c && (
        <Stack gap="md">
          <Stack align="center" gap="xs" ta="center">
            <ThemeIcon size={56} radius="xl" color="yellow" variant="light" aria-hidden>
              <GitCompareArrows size={26} />
            </ThemeIcon>
            <Title order={3} id="conflict-title" fz="lg">
              {c.remote ? `This ${thing} was changed on two devices` : `This ${thing} was deleted on another device`}
            </Title>
            <Text c="dimmed" size="sm">
              {c.remote
                ? 'It was changed here (perhaps while offline) and on another device since they last synced. The later time isn’t always the copy you want, so choose which to keep.'
                : 'It was changed here (perhaps while offline) after another device last synced, and that device has since deleted it. Choose whether to keep it.'}
              {conflicts.length > 1 && ` (${conflicts.length - 1} more after this one.)`}
            </Text>
          </Stack>
          <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
            <Copy_ label="On this device" icon={<MonitorSmartphone size={16} />} c={c} side="local" newer={mineNewer} />
            <Copy_ label="From the cloud" icon={<CloudDownload size={16} />} c={c} side="remote" newer={!mineNewer} />
          </SimpleGrid>
          <Stack gap="xs">
            <Group grow gap="sm">
              <Button onClick={choose('mine')} loading={busy === 'mine'} disabled={!!busy && busy !== 'mine'} data-autofocus>
                {c.remote ? 'Keep this device’s copy' : `Keep the ${thing}`}
              </Button>
              <Button variant="light" onClick={choose('cloud')} loading={busy === 'cloud'} disabled={!!busy && busy !== 'cloud'}>
                {c.remote ? 'Use the cloud copy' : 'Delete it'}
              </Button>
            </Group>
            {c.remote && (
              <Button variant="default" leftSection={<Copy size={16} />} onClick={choose('both')} loading={busy === 'both'} disabled={!!busy && busy !== 'both'}>
                {`Keep both (save this device’s as a separate ${c.table === 'prayers' ? 'request' : 'note'})`}
              </Button>
            )}
            <Button variant="subtle" color="gray" onClick={hideConflicts} disabled={!!busy}>
              Decide later
            </Button>
          </Stack>
        </Stack>
      )}
    </Modal>
  );
}
