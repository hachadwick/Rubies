import { UnstyledButton } from '@mantine/core';
import { BookA, BookOpen, Library, Music } from 'lucide-react';

export type Reader = 'bible' | 'strongs' | 'hymnal' | 'library';

export const READERS = [
  ['bible', 'Bible', BookOpen],
  ['strongs', 'Strongs', BookA],
  ['hymnal', 'Hymnal', Music],
  ['library', 'Library', Library],
] as const;

/** The switch at the top of the reading pane between the Bible, Strong's Concordance, the Hymnal and the Library. */
export function ReaderTabs({ value, onChange }: { value: Reader; onChange: (r: Reader) => void }) {
  return (
    <div className="reader-tabs" role="tablist" aria-label="Read">
      {READERS.map(([key, label, Icon]) => (
        <UnstyledButton
          key={key}
          role="tab"
          aria-selected={value === key}
          className="reader-tab"
          data-active={value === key || undefined}
          onClick={() => onChange(key)}
        >
          <Icon size={17} />
          {label}
        </UnstyledButton>
      ))}
    </div>
  );
}
