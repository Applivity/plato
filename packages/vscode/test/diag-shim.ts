/**
 * The `vscode` module for the diagnostics-notice tests (D49ke).
 *
 * Everything behaves as the Visual Studio shim does, except the editor's
 * language diagnostics. The test seeds `globalThis.__diag = { clean: string[],
 * errors: string[] }` with path suffixes:
 *   - a file ending with an `errors` suffix publishes ONE error when it is
 *     SHOWN in an editor (as a language server would);
 *   - a file ending with a `clean` suffix publishes an EMPTY list when shown;
 *   - anything else never publishes, so the editor honestly reports it as
 *     "not checked".
 * This lets a host test see all three diagnostics results — found, clean and
 * not-analysed — through the real run.
 *
 * This file is bundled by esbuild, never compiled by `tsc`: it exists only for
 * the tests.
 */
import * as shim from '../../vs/host/shim/vscode';

export * from '../../vs/host/shim/vscode';

interface DiagRules {
  clean?: string[];
  errors?: string[];
}

const published = new Set<string>();
const listeners = new Set<(e: { uris: shim.Uri[] }) => void>();

function rules(): Required<DiagRules> {
  const s = (globalThis as unknown as { __diag?: DiagRules }).__diag;
  return { clean: s?.clean ?? [], errors: s?.errors ?? [] };
}

function suffixMatch(file: string, list: string[]): boolean {
  return list.some((suf) => suf.length > 0 && file.endsWith(suf));
}

function publish(file: string): void {
  const r = rules();
  if (!suffixMatch(file, r.clean) && !suffixMatch(file, r.errors)) return;
  published.add(file);
  const e = { uris: [shim.Uri.file(file)] };
  for (const cb of listeners) cb(e);
}

export const window = Object.create(shim.window) as shim.WindowApi;

window.showTextDocument = async (documentOrUri: unknown): Promise<unknown> => {
  const anyDoc = documentOrUri as { uri?: shim.Uri; fsPath?: string };
  const file =
    anyDoc?.uri?.fsPath ?? anyDoc?.fsPath ?? (typeof documentOrUri === 'string' ? documentOrUri : '');
  if (file.length > 0) publish(file);
  return await shim.window.showTextDocument(documentOrUri);
};

export const languages: shim.LanguagesApi = {
  getDiagnostics(uri?: shim.Uri): shim.Diagnostic[] {
    if (uri === undefined) return [];
    const file = uri.fsPath;
    if (!published.has(file)) return [];
    if (!suffixMatch(file, rules().errors)) return [];
    return [
      {
        message: 'deliberate diag error',
        severity: shim.DiagnosticSeverity.Error,
        source: 'diag-shim',
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 1 },
        },
      },
    ];
  },
  onDidChangeDiagnostics(cb: (e: { uris: shim.Uri[] }) => void): shim.Disposable {
    listeners.add(cb);
    return new shim.Disposable(() => listeners.delete(cb));
  },
  createDiagnosticCollection(): unknown {
    return { set() {}, delete() {}, clear() {}, dispose() {} };
  },
};
