import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 2026-11-30: PDFs as native documents. Two failure modes are guarded here,
 * the same asymmetric pair the image tests were written for.
 *
 * On the Anthropic side the new canonical block makes the adapter's fallthrough
 * a COMPILE error until a real branch exists. On the OpenAI side it does not —
 * that adapter guards each block with an explicit `b.type === ...`, so a
 * document would fall through and be silently dropped. Every test below that
 * touches the OpenAI path exists because the compiler is not watching it.
 */
const H = vi.hoisted(() => ({ create: vi.fn(), stream: vi.fn() }));

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: H.create, stream: H.stream };
  },
}));

import { AnthropicNativeProvider } from '../src/providers/anthropic-native.js';
import { createProvider } from '../src/providers/registry.js';
import {
  DOCUMENTS_UNSUPPORTED_SENTENCE,
  DocumentsUnsupportedError,
  isDocumentsUnsupported,
  providerFailure,
  toProviderError,
} from '../src/providers/errors.js';
import {
  DEFAULT_MAX_IMAGE_BYTES,
  MAX_MESSAGE_ATTACH_BYTES,
  MAX_MESSAGE_ATTACH_FILES,
  MAX_PDF_BYTES,
  MAX_TEXT_ATTACH_BYTES,
  MAX_TEXT_INCLUDE_CHARS,
  textCutNote,
} from '../src/runtime/attachments.js';
import { DOCUMENT_TOKENS } from '../src/runtime/context.js';
import { historyTokens, planRequest, type LogRow } from '../src/runtime/chatlog.js';
import { runAgentLoop } from '../src/runtime/loop.js';
import { AgentBus } from '../src/runtime/bus.js';
import { TranscriptWriter } from '../src/runtime/transcript.js';
import type {
  CanonicalMessage,
  ChatProvider,
  DocumentAttachment,
  TurnRequest,
  TurnResponse,
} from '../src/providers/types.js';

/** A recognisable stand-in for base64 PDF data. */
const B64 = 'JVBERi0xLjQKJSVFT0YKc3RhbmQtaW4tZm9yLWEtcGRm';
const DOC: DocumentAttachment = { mime: 'application/pdf', data: B64, name: 'spec.pdf' };

const anthropicTurn = (messages: CanonicalMessage[]): TurnRequest => ({
  model: 'anthropic:claude-sonnet-4-5',
  system: 'SYS',
  messages,
  tools: [],
  maxTokens: 100,
});

const REPLY = {
  content: [{ type: 'text', text: 'I read the PDF.' }],
  usage: { input_tokens: 10, output_tokens: 5 },
  stop_reason: 'end_turn',
};

const userWithPdf = (): CanonicalMessage[] => [
  {
    role: 'user',
    content: [
      { type: 'document', mime: 'application/pdf', data: B64, name: 'spec.pdf' },
      { type: 'text', text: 'what does the spec say?' },
    ],
  },
];

describe('Anthropic PDF mapping (2026-11-30)', () => {
  beforeEach(() => {
    H.create.mockReset();
    H.create.mockResolvedValue(REPLY);
  });

  it('maps a document block to a base64 PDF source, before the text', async () => {
    const p = new AnthropicNativeProvider('sk-test');
    await p.completeTurn(anthropicTurn(userWithPdf()));
    const body = H.create.mock.calls[0]![0] as {
      messages: { role: string; content: Record<string, unknown>[] }[];
    };
    expect(body.messages[0]!.content[0]).toEqual({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: B64 },
    });
    expect(body.messages[0]!.content[1]).toEqual({
      type: 'text',
      text: 'what does the spec say?',
    });
  });

  /**
   * The plain sentence, not the API's words. A provider without document
   * support refuses the block; the person attached a report and needs to know
   * what to do, so the adapter recognises the rejection.
   */
  it('turns a document rejection into the clean sentence', async () => {
    H.create.mockRejectedValue(
      Object.assign(
        new Error("messages.0.content.0: Input tag 'document' found using 'type'"),
        { status: 400 },
      ),
    );
    const p = new AnthropicNativeProvider('sk-test');
    const err = await p.completeTurn(anthropicTurn(userWithPdf())).catch((e) => e);
    expect(isDocumentsUnsupported(err)).toBe(true);
    expect((err as Error).message).toBe(DOCUMENTS_UNSUPPORTED_SENTENCE);
  });

  it('keeps the provider’s own message for a 400 that carried no PDF', async () => {
    H.create.mockRejectedValue(
      Object.assign(new Error("messages.0.content.0: unexpected 'document' text"), {
        status: 400,
      }),
    );
    const p = new AnthropicNativeProvider('sk-test');
    const err = await p
      .completeTurn(
        anthropicTurn([
          { role: 'user', content: [{ type: 'text', text: 'hi' }] },
        ]),
      )
      .catch((e) => e);
    expect(isDocumentsUnsupported(err)).toBe(false);
    expect((err as Error).message).toContain('anthropic HTTP 400');
  });
});

describe('OpenAI-compatible PDF mapping (2026-11-30)', () => {
  const mockFetch = (payload: unknown, status = 200) =>
    vi.fn(
      async () =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
    ) as unknown as typeof fetch;

  const ask = async (messages: CanonicalMessage[]) => {
    const f = mockFetch({ choices: [{ message: { content: 'ok' } }], usage: {} });
    const p = createProvider('openai', {
      apiKey: 'k',
      baseUrl: 'https://router.example/v1/',
      fetchImpl: f,
    });
    await p.completeTurn({
      model: 'openai:gpt-4o',
      system: 'SYS',
      messages,
      tools: [],
      maxTokens: 100,
    });
    const init = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1] as RequestInit;
    return (JSON.parse(String(init.body)) as { messages: Record<string, unknown>[] })
      .messages;
  };

  it('sends a file part with a data URL and the filename', async () => {
    const messages = await ask(userWithPdf());
    expect(messages[1]).toEqual({
      role: 'user',
      content: [
        {
          type: 'file',
          file: {
            filename: 'spec.pdf',
            file_data: `data:application/pdf;base64,${B64}`,
          },
        },
        { type: 'text', text: 'what does the spec say?' },
      ],
    });
  });

  it('keeps a text-only turn as a bare string', async () => {
    const messages = await ask([
      { role: 'user', content: [{ type: 'text', text: 'plain' }] },
    ]);
    expect(messages[1]).toEqual({ role: 'user', content: 'plain' });
  });

  it('turns a document rejection into the clean sentence', async () => {
    const f = mockFetch(
      { error: { message: 'Invalid content type: file is not supported' } },
      400,
    );
    const p = createProvider('openai', {
      apiKey: 'k',
      baseUrl: 'https://router.example/v1/',
      fetchImpl: f,
    });
    const err = await p
      .completeTurn({
        model: 'openai:gpt-4o',
        system: 'SYS',
        messages: userWithPdf(),
        tools: [],
        maxTokens: 100,
      })
      .catch((e) => e);
    expect(isDocumentsUnsupported(err)).toBe(true);
    expect((err as Error).message).toBe(DOCUMENTS_UNSUPPORTED_SENTENCE);
  });
});

describe('the error mapping itself (2026-11-30)', () => {
  it('only names PDFs when the request carried one', () => {
    expect(providerFailure(400, 'Invalid content type: file', 'openai', null, false))
      .not.toBeInstanceOf(DocumentsUnsupportedError);
    expect(providerFailure(400, 'Invalid content type: file', 'openai', null, true))
      .toBeInstanceOf(DocumentsUnsupportedError);
  });

  it('leaves an unrelated 400 alone even with a PDF present', () => {
    expect(providerFailure(400, 'max_tokens: 200000 > 8192', 'openai', null, true))
      .not.toBeInstanceOf(DocumentsUnsupportedError);
  });

  it('does not treat a 429 or 500 as a document rejection', () => {
    expect(providerFailure(429, 'document rate limit', 'openai', null, true))
      .not.toBeInstanceOf(DocumentsUnsupportedError);
    expect(providerFailure(500, 'document backend error', 'openai', null, true))
      .not.toBeInstanceOf(DocumentsUnsupportedError);
  });

  it('wraps a thrown SDK error the same way', () => {
    const e = toProviderError(
      Object.assign(new Error('unknown variant `document`'), { status: 422 }),
      'anthropic',
      { documents: true },
    );
    expect(isDocumentsUnsupported(e)).toBe(true);
  });
});

describe('the limits have one home (2026-11-30, amended 2026-12-01)', () => {
  it('exports the three numbers; the image number is now the SOURCE cap', () => {
    // The image round made 20 MB the source cap: images are normalised before
    // they are sent, so this number no longer limits the wire.
    expect(DEFAULT_MAX_IMAGE_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_PDF_BYTES).toBe(8 * 1024 * 1024);
    expect(MAX_MESSAGE_ATTACH_BYTES).toBe(10 * 1024 * 1024);
  });

  // 2026-12-01, founder: text attachments grew to 1 MB per file, and one
  // message includes at most 400,000 characters of them. The host truncates;
  // these are the only home for the numbers.
  it('exports the text caps', () => {
    expect(MAX_TEXT_ATTACH_BYTES).toBe(1024 * 1024);
    expect(MAX_TEXT_INCLUDE_CHARS).toBe(400_000);
  });

  // The count cap had two homes (CLI and host); this is the one they import.
  it('exports the per-message file count', () => {
    expect(MAX_MESSAGE_ATTACH_FILES).toBe(20);
  });

  // One sentence, one home: the hosts and the CLI call this rather than
  // retyping it, and case 48 asserts the same words on the wire.
  it('produces the cut note verbatim', () => {
    expect(textCutNote('notes/spec.txt')).toBe(
      '[attachment: notes/spec.txt — first 400,000 characters shown; the file is at notes/spec.txt]',
    );
  });
});

describe('context accounting for PDFs (2026-11-30)', () => {
  it('counts a flat guess per document, never the base64 length', () => {
    const plain: LogRow[] = [{ k: 'msg', cls: 'you', text: 'hi' }];
    const attached: LogRow[] = [
      { k: 'msg', cls: 'you', text: 'hi', documents: [DOC] },
    ];
    expect(historyTokens(attached) - historyTokens(plain)).toBe(DOCUMENT_TOKENS);
  });

  it('hands a message row’s documents to its turn', () => {
    const rows: LogRow[] = [
      { k: 'msg', cls: 'you', text: 'what does it say?', documents: [DOC] },
      { k: 'msg', cls: 'bot', text: 'a spec' },
    ];
    const turns = planRequest(rows).turns;
    expect(turns[0]).toEqual({
      role: 'user',
      text: 'what does it say?',
      sourceRow: 0,
      documents: [DOC],
    });
    // A row with no attachment still has no attachment key.
    expect(turns[1]).toEqual({ role: 'assistant', text: 'a spec', sourceRow: 1 });
  });
});

describe('PDFs reach the model but never the record (2026-11-30)', () => {
  const capture = async (opts: {
    history?: {
      role: 'user' | 'assistant';
      text: string;
      documents?: DocumentAttachment[];
      images?: { mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; data: string }[];
    }[];
    documents?: DocumentAttachment[];
    bus?: AgentBus;
  }): Promise<TurnRequest> => {
    let first: TurnRequest | undefined;
    const p: ChatProvider = {
      id: 'anthropic',
      async completeTurn(req: TurnRequest): Promise<TurnResponse> {
        first ??= structuredClone(req);
        return {
          content: [{ type: 'text', text: 'ok' }],
          usage: { inputTokens: 1, outputTokens: 1 },
          stopReason: 'stop',
        };
      },
    };
    await runAgentLoop({
      root: process.cwd(),
      task: 'follow-up question',
      getMode: () => 'edit' as const,
      approve: () => Promise.resolve(true),
      model: 'anthropic:claude-3-5-haiku-latest',
      provider: p,
      ...(opts.bus ? { bus: opts.bus } : {}),
      ...(opts.history ? { history: opts.history } : {}),
      ...(opts.documents ? { documents: opts.documents } : {}),
    });
    return first!;
  };

  it('puts a PDF in the opening turn, before the task text', async () => {
    const req = await capture({ documents: [DOC] });
    expect(req.messages[0]).toEqual({
      role: 'user',
      content: [
        { type: 'document', mime: 'application/pdf', data: B64, name: 'spec.pdf' },
        { type: 'text', text: 'follow-up question' },
      ],
    });
  });

  it('carries a history turn’s PDF before its text', async () => {
    const req = await capture({
      history: [
        { role: 'user', text: 'what does the spec say?', documents: [DOC] },
        { role: 'assistant', text: 'It sets out the limits.' },
      ],
    });
    expect(req.messages[0]).toEqual({
      role: 'user',
      content: [
        { type: 'document', mime: 'application/pdf', data: B64, name: 'spec.pdf' },
        { type: 'text', text: 'what does the spec say?' },
      ],
    });
    expect(req.messages[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'text', text: 'It sets out the limits.' }],
    });
  });

  it('puts images, then PDFs, then the text', async () => {
    const req = await capture({
      history: [
        {
          role: 'user',
          text: 'both attachments',
          images: [{ mime: 'image/png', data: 'iVBORw0KGgo=' }],
          documents: [DOC],
        },
      ],
    });
    const kinds = req.messages[0]!.content.map((b) => b.type);
    expect(kinds).toEqual(['image', 'document', 'text']);
  });

  it('builds exactly today’s messages for turns without attachments', async () => {
    const req = await capture({
      history: [
        { role: 'user', text: 'earlier question' },
        { role: 'user', text: 'a second user turn' },
        { role: 'assistant', text: 'earlier answer' },
      ],
    });
    expect(req.messages).toEqual([
      {
        role: 'user',
        content: [{ type: 'text', text: 'earlier question\n\na second user turn' }],
      },
      { role: 'assistant', content: [{ type: 'text', text: 'earlier answer' }] },
      { role: 'user', content: [{ type: 'text', text: 'follow-up question' }] },
    ]);
  });

  it('writes no base64 into the run transcript', async () => {
    const runsDir = mkdtempSync(join(tmpdir(), 'plato-pdf-runs-'));
    const bus = new AgentBus();
    const writer = new TranscriptWriter(runsDir, { task: 't', root: '/x' });
    writer.attach(bus);
    await capture({
      bus,
      documents: [DOC],
      history: [{ role: 'user', text: 'what is this?', documents: [DOC] }],
    });
    writer.close();

    const files = readdirSync(runsDir);
    expect(files).toHaveLength(1);
    const jsonl = readFileSync(join(runsDir, files[0]!), 'utf8');
    expect(jsonl).not.toContain(B64);
    expect(jsonl).toContain('follow-up question');
  });
});
