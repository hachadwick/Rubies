import { Extension } from '@tiptap/core';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { isBibleQuote } from './quote';

/** How many steps a paragraph can be indented. Each step is 2em (see `.prose [data-indent]` in styles.css). */
export const MAX_INDENT = 6;

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    indent: {
      /** Indents the paragraphs (and headings) in the selection one step: the whole paragraph moves over. */
      indent: () => ReturnType;
      /** Moves them back one step. */
      outdent: () => ReturnType;
      /** Turns the first-line indent of the paragraphs in the selection on or off. */
      toggleFirstLineIndent: () => ReturnType;
      /**
       * What Tab does, as in a word processor: a paragraph without a first-line indent gets one; one that has it
       * (or a selection across several paragraphs) moves over a step as a whole.
       */
      tabIndent: () => ReturnType;
      /** Shift+Tab: moves the paragraph back a step, or once it's back at the margin, drops the first-line indent. */
      tabOutdent: () => ReturnType;
    };
  }
}

const TYPES = ['paragraph', 'heading'];

type Change = (attrs: { indent: number; firstLine: boolean }) => { indent: number; firstLine: boolean };

/** Applies `change` to each paragraph and heading in the selection (leaving Scripture as it was added). */
function update(state: EditorState, tr: Transaction, change: Change): boolean {
  const { from, to } = state.selection;
  let changed = false;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (isBibleQuote(node)) return false;
    if (!TYPES.includes(node.type.name)) return true;
    const before = { indent: node.attrs.indent ?? 0, firstLine: !!node.attrs.firstLine };
    const after = change(before);
    after.indent = Math.max(0, Math.min(MAX_INDENT, after.indent));
    if (after.indent !== before.indent || after.firstLine !== before.firstLine) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...after });
      changed = true;
    }
    return false;
  });
  return changed;
}

/** The paragraphs and headings in the selection (outside Scripture). */
function blocksInSelection(state: EditorState) {
  const out: { indent: number; firstLine: boolean }[] = [];
  const { from, to } = state.selection;
  state.doc.nodesBetween(from, to, (node) => {
    if (isBibleQuote(node)) return false;
    if (!TYPES.includes(node.type.name)) return true;
    out.push({ indent: node.attrs.indent ?? 0, firstLine: !!node.attrs.firstLine });
    return false;
  });
  return out;
}

/**
 * Indenting paragraphs, two ways:
 * - First-line indent: just the first line starts further in (saved as data-first-line="1").
 * - Paragraph indent: the whole paragraph moves over, in steps (saved as data-indent="n").
 *
 * Tab and Shift+Tab work like a word processor's (see tabIndent / tabOutdent), and the toolbar has a button for
 * each. Backspace at the very start of a paragraph with a first-line indent removes it. In a bulleted or numbered
 * list, Tab keeps its usual job of making a sub-point.
 */
export const Indent = Extension.create({
  name: 'indent',

  addGlobalAttributes() {
    return [
      {
        types: TYPES,
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el: HTMLElement) => Math.max(0, Math.min(MAX_INDENT, Number(el.getAttribute('data-indent')) || 0)),
            renderHTML: (attrs: { indent?: number }) => (attrs.indent ? { 'data-indent': attrs.indent } : {}),
          },
          firstLine: {
            default: false,
            parseHTML: (el: HTMLElement) => el.getAttribute('data-first-line') === '1',
            renderHTML: (attrs: { firstLine?: boolean }) => (attrs.firstLine ? { 'data-first-line': '1' } : {}),
          },
        },
      },
    ];
  },

  addCommands() {
    /** A command from a function that, given the editor state, says how to change each paragraph. */
    const run =
      (changeFor: (state: EditorState) => Change) =>
      () =>
      ({ state, tr, dispatch }: { state: EditorState; tr: Transaction; dispatch?: (tr: Transaction) => void }) => {
        const changed = update(state, tr, changeFor(state));
        if (changed && dispatch) dispatch(tr);
        return changed;
      };
    return {
      indent: run(() => (a) => ({ ...a, indent: a.indent + 1 })),
      outdent: run(() => (a) => ({ ...a, indent: a.indent - 1 })),
      // On for all when any lacks it; off for all when every one has it.
      toggleFirstLineIndent: run((state: EditorState) => {
        const on = !blocksInSelection(state).every((b) => b.firstLine);
        return (a) => ({ ...a, firstLine: on });
      }),
      tabIndent: run((state: EditorState) => {
        const blocks = blocksInSelection(state);
        const single = blocks.length === 1;
        return (a) => (single && !a.firstLine ? { ...a, firstLine: true } : { ...a, indent: a.indent + 1 });
      }),
      tabOutdent: run(() => (a) => (a.indent > 0 ? { ...a, indent: a.indent - 1 } : { ...a, firstLine: false })),
    };
  },

  addKeyboardShortcuts() {
    const inList = () => this.editor.isActive('listItem');
    return {
      // Returning true even when nothing changes keeps Tab from jumping out of the note.
      Tab: () => (inList() ? false : (this.editor.commands.tabIndent(), true)),
      'Shift-Tab': () => (inList() ? false : (this.editor.commands.tabOutdent(), true)),
      // Backspace at the very start of a paragraph with a first-line indent takes the indent away first.
      Backspace: () => {
        const { $from, empty } = this.editor.state.selection;
        if (!empty || $from.parentOffset !== 0 || !$from.parent.attrs.firstLine) return false;
        return this.editor.commands.updateAttributes($from.parent.type.name, { firstLine: false });
      },
    };
  },
});
