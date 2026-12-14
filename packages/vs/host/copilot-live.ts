/**
 * Live tool callbacks for Copilot requests in flight (Visual Studio shim,
 * 2026-12-14). The C# bridge invokes a tool by sending `copilot.tool.invoke`
 * with the requestId of the `copilot.send` that declared it; the callback is
 * the shared provider's `__platoInvokeTool` and its answer becomes the string
 * the model receives as the tool result.
 */
export type LiveToolInvoke = (
  name: string,
  args: unknown,
) => Promise<{ ok: boolean; output: string }>;

const callbacks = new Map<string, LiveToolInvoke>();

export function registerToolCallback(
  requestId: string,
  invoke: LiveToolInvoke,
): void {
  callbacks.set(requestId, invoke);
}

export function unregisterToolCallback(requestId: string): void {
  callbacks.delete(requestId);
}

/**
 * The tool result string for the model: `ok` passes the output through, a
 * refusal carries the "Tool error: " prefix Plato uses for a tool-result part
 * (plato-0c's provider and this module agreed it on 2026-12-14).
 */
export async function invokeToolCallback(
  requestId: string,
  name: string,
  args: unknown,
): Promise<{ output: string }> {
  const invoke = callbacks.get(requestId);
  if (invoke === undefined) {
    return { output: `Tool error: no live tool callback for request ${requestId}` };
  }
  const result = await invoke(name, args);
  const output =
    typeof result?.output === 'string'
      ? result.output
      : String(result?.output ?? '');
  return { output: result?.ok === true ? output : 'Tool error: ' + output };
}
