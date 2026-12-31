/**
 * D49jw: the C# shell's wiring for restored Plato tool windows.
 *
 * The founder reported two restored Visual Studio tool windows ("Plato 1"
 * and "Plato 5") blank after reopening a solution. Visual Studio restores
 * tool-window frames before the solution finishes loading, so at restore
 * time the root is null: the frame got a provisional state id, no sidecar
 * started, and nothing retried when the solution opened.
 *
 * The behaviour itself is witnessed in the live Windows run (real Visual
 * Studio 2026). This test pins the source wiring that makes it work, so a
 * later edit cannot quietly drop it: the package listens for the solution
 * root, binds a restored frame's saved state id and number to its mapping,
 * adopts that state id in the sidecar before start, and opens the chat.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src', 'Plato.Vs');

let failure = null;
try {
  const pkg = readFileSync(join(SRC, 'PlatoPackage.cs'), 'utf8');
  assert.ok(
    pkg.includes('Solutions.RootChanged += OnSolutionRootChanged;') &&
      pkg.includes('Solutions.RootChanged -= OnSolutionRootChanged;'),
    'the package listens for the solution root and unsubscribes on dispose',
  );
  assert.ok(
    pkg.includes('private void OnSolutionRootChanged()') &&
      pkg.includes('private void RecoverRestoredWindow(PlatoToolWindow window, string root)'),
    'the package has the root-arrival recovery path',
  );
  const recover = pkg.slice(pkg.indexOf('private void RecoverRestoredWindow'));
  assert.ok(
    recover.includes('if (slot.InstanceId < 0)') &&
      recover.includes('if (window.Sidecar.IsRunning)'),
    'recovery only touches restored frames whose sidecar has not started',
  );
  assert.ok(
    recover.includes('if (string.Equals(slot.Root, root, StringComparison.OrdinalIgnoreCase))') &&
      recover.includes('ForgetWindow(slot)'),
    'a frame already bound to this root is left to the ordinary path; a stale root binding is forgotten',
  );
  assert.ok(
    recover.includes('slot.StateId = record.StateId;') &&
      recover.includes('slot.Number = record.Number;') &&
      recover.includes('window.RefreshCaption();') &&
      recover.includes('window.Sidecar.AdoptStateId(record.StateId);'),
    'the saved state id and number are adopted before the chat opens',
  );
  assert.ok(
    recover.indexOf('AdoptStateId(record.StateId)') <
      recover.indexOf('window.WebViewControl.OpenChatGuardedAsync()'),
    'the sidecar adopts the saved state id before the open-chat path starts it',
  );
  assert.ok(
    recover.includes('slot.Root = root;') && recover.includes('RememberWindow(slot);'),
    'the frame is bound to the new root and remembered in its mapping',
  );

  const restore = pkg.slice(
    pkg.indexOf('private WindowSlot RestoreWindowSlot(int id)'),
    pkg.indexOf('internal WindowSlot ClaimWindowSlot()'),
  );
  assert.ok(
    !pkg.includes('WorkspaceStateHasChat') &&
      restore.includes('skipAutoOpen: false)') &&
      !restore.slice(restore.indexOf('if (record != null)')).includes('skipAutoOpen: true'),
    'a restored pane with a known root opens its chat (saved conversation or a live page), never blank',
  );
  assert.ok(
    pkg.includes('skipAutoOpen: string.IsNullOrEmpty(root));'),
    'a pane constructed without a pending slot opens too when a root is known',
  );

  const window = readFileSync(join(SRC, 'PlatoToolWindow.cs'), 'utf8');
  assert.ok(
    window.includes('rootPending: Slot.Root == null && Slot.InstanceId >= 0') &&
      window.includes('internal void RefreshCaption()'),
    'the restored frame tells the control its root is pending and refreshes its caption',
  );

  const sidecar = readFileSync(join(SRC, 'Bridge', 'SidecarHost.cs'), 'utf8');
  assert.ok(
    sidecar.includes('internal void AdoptStateId(string stateId)') &&
      sidecar.includes('WorkspaceStateFile(root, _windowId)'),
    'the sidecar adopts the saved state id and uses it for the workspace state file',
  );
  assert.ok(
    !sidecar.includes('private readonly string _windowId;'),
    'the sidecar window id is no longer readonly',
  );

  const control = readFileSync(join(SRC, 'PlatoWebViewControl.xaml.cs'), 'utf8');
  assert.ok(
    control.includes('restored pane is waiting for its solution root') &&
      control.includes('internal async Task OpenChatGuardedAsync()'),
    'the control names the pending-root state in its log and exposes the guarded open',
  );

  const slot = readFileSync(join(SRC, 'WindowSlot.cs'), 'utf8');
  assert.ok(
    slot.includes('public string StateId { get; internal set; }') &&
      slot.includes('public int Number { get; internal set; }'),
    'the slot can adopt the saved state id and number',
  );

  console.log(
    'PASS vs restored window: the C# shell recovers a restored frame when its solution root arrives',
  );
} catch (error) {
  failure = error;
}

if (failure !== null) {
  console.error('FAIL vs restored window');
  console.error(failure instanceof Error ? failure.stack : failure);
  process.exitCode = 1;
}
