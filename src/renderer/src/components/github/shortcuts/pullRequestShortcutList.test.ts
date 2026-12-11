import { describe, expect, it } from 'vitest';

import { shortcutBarItems, shortcutDialogSections, shortcutKeyLabel } from './pullRequestShortcutList';

const labels = (items: ReturnType<typeof shortcutBarItems>) => items.map((item) => item.label);
const workspaceLabels = ['switch PR', 'switch tabs', 'search', 'sidebar', 'copy PR link'];

describe('shortcut bar', () => {
  it('shows the workspace keys on every tab', () => {
    expect(labels(shortcutBarItems('overview'))).toEqual(workspaceLabels);
    expect(labels(shortcutBarItems('conversation'))).toEqual(workspaceLabels);
  });

  it('adds the diff keys on Code and the step keys on Tour', () => {
    expect(labels(shortcutBarItems('code'))).toEqual([...workspaceLabels, 'files', 'viewed', 'lines', 'comment']);
    // Blocks walks blocks; the line cursor and C belong to the files view.
    expect(labels(shortcutBarItems('blocks'))).toEqual([...workspaceLabels, 'blocks', 'viewed']);
    expect(labels(shortcutBarItems('tour'))).toEqual([...workspaceLabels, 'steps', 'reviewed', 'files', 'viewed', 'lines', 'comment']);
  });

  it('drops the step and diff keys on a Tour without a usable tour', () => {
    expect(labels(shortcutBarItems('tour', true, false))).toEqual(workspaceLabels);
    expect(labels(shortcutBarItems('code', true, false))).toContain('viewed');
  });

  it('keeps only modified shortcuts when single-key shortcuts are off', () => {
    expect(labels(shortcutBarItems('code', false))).toEqual(['sidebar', 'copy PR link']);
  });
});

describe('shortcuts dialog', () => {
  it('lists every shortcut once, by area', () => {
    const sections = shortcutDialogSections();
    expect(sections.map((section) => section.area)).toEqual(['Pull requests', 'Tabs', 'Tour', 'Diff']);
    expect(sections.flatMap((section) => section.shortcuts).some((shortcut) => shortcut.keys.includes('?'))).toBe(true);
  });

  it('leaves out keys that do nothing without a usable tour', () => {
    const areas = (tab: 'tour' | 'code') => shortcutDialogSections({ tab, tourUsable: false }).map((section) => section.area);
    expect(areas('code')).toEqual(['Pull requests', 'Tabs', 'Diff']);
    expect(areas('tour')).toEqual(['Pull requests', 'Tabs']);
  });

  it('shows Mod as ⌘ on macOS and Ctrl elsewhere', () => {
    expect(shortcutKeyLabel('Mod', true)).toBe('⌘');
    expect(shortcutKeyLabel('Mod', false)).toBe('Ctrl');
    expect(shortcutKeyLabel('J', false)).toBe('J');
  });
});
