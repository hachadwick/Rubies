import { Extension } from '@tiptap/core';
import { isBibleQuote } from './quote';

/** How many steps a paragraph can be indented. Each step is 2em (see `.prose [data-indent]` in styles.css). */
export const MAX_INDENT = 6;

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    indent: {
      /** Indents the paragraphs (and headings) in the selection one step. */
      indent: () => ReturnType;
      /** Moves them back one step. */
      outdent: () => ReturnType;
    };
  }
}

const TYPES = ['paragraph', 'heading'];

/**
 * Indenting paragraphs: Tab and Shift+Tab, or the toolbar buttons. In a bulleted or numbered list, Tab keeps its
 * usual job of making a sub-point. Saved as data-indent="n" on the paragraph.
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
        },
      },
    ];
  },

  addCommands() {
    const shift =
      (by: number) =>
      () =>
      ({ state, tr, dispatch }: { state: import('@tiptap/pm/state').EditorState; tr: import('@tiptap/pm/state').Transaction; dispatch?: unknown }) => {
        const { from, to } = state.selection;
        let changed = false;
        state.doc.nodesBetween(from, to, (node, pos) => {
          // Scripture stays as it was added.
          if (isBibleQuote(node)) return false;
          if (!TYPES.includes(node.type.name)) return true;
          const indent = Math.max(0, Math.min(MAX_INDENT, (node.attrs.indent ?? 0) + by));
          if (indent !== node.attrs.indent) {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent });
            changed = true;
          }
          return false;
        });
        if (changed && dispatch) (dispatch as (t: typeof tr) => void)(tr);
        return changed;
      };
    return { indent: shift(1), outdent: shift(-1) };
  },

  addKeyboardShortcuts() {
    const inList = () => this.editor.isActive('listItem');
    return {
      // Returning true even when nothing changes keeps Tab from jumping out of the note.
      Tab: () => (inList() ? false : (this.editor.commands.indent(), true)),
      'Shift-Tab': () => (inList() ? false : (this.editor.commands.outdent(), true)),
    };
  },
});
