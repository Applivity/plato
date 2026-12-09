/**
 * The line a person gets when a folder-dependent action runs with no folder
 * open (2026-12-09).
 *
 * It is a NOTICE, not an error: nothing failed — the window simply has no
 * workspace folder, and the way forward is one menu item away. The action is
 * named so the sentence says what to do next, never "try again" in the
 * abstract.
 */
export function noFolderNotice(host: string, action: string): string {
  if (host === 'vs') {
    return (
      'Plato works inside a solution or folder. Open one, then ' + action + '.'
    );
  }
  return (
    'Plato works inside a folder. Open one with File → Open Folder, then ' +
    action +
    '.'
  );
}
