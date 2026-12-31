import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConfigError,
  DEFAULT_CONFIG,
  loadConfig,
  saveConfig,
  validateConfig,
} from '../src/config.js';
import { configPath } from '../src/paths.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'plato-cli-config-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('config', () => {
  it('returns the defaults when the file does not exist', () => {
    const env = { PLATO_CONFIG_DIR: tempDir() };
    const config = loadConfig(env);
    expect(config.connections).toEqual([]);
    expect(config.model).toBe(DEFAULT_CONFIG.model);
    expect(config.mode).toBe('edit');
    expect(config.team).toBe('solo');
    expect(config.memoryMode).toBe('full');
  });

  it('round-trips a saved config', () => {
    const env = { PLATO_CONFIG_DIR: tempDir() };
    saveConfig(
      {
        connections: [{ id: 'litellm', kind: 'openai', baseUrl: 'http://localhost:4000/v1' }],
        model: 'litellm:gpt-4o',
        team: 'duo',
        mode: 'auto',
        reasoning: 'high',
        memoryMode: 'full',
        compactionThreshold: 0.7,
        respectGitignore: false,
        compactionIdle: true,
        readOutsideProject: true,
        writeOutsideProject: false,
      },
      env,
    );
    expect(loadConfig(env)).toEqual({
      connections: [{ id: 'litellm', kind: 'openai', baseUrl: 'http://localhost:4000/v1' }],
      model: 'litellm:gpt-4o',
      team: 'duo',
      mode: 'auto',
      reasoning: 'high',
      memoryMode: 'full',
      compactionThreshold: 0.7,
      respectGitignore: false,
      compactionIdle: true,
      readOutsideProject: true,
      writeOutsideProject: false,
    });
  });

  it('names the file and the position of a JSON error', () => {
    const env = { PLATO_CONFIG_DIR: tempDir() };
    writeFileSync(configPath(env), '{ "connections": [ }');
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(/not valid JSON/);
  });

  it('accepts one leading UTF-8 BOM', () => {
    // PowerShell 5.1 writes this with `Set-Content -Encoding utf8`.
    const env = { PLATO_CONFIG_DIR: tempDir() };
    writeFileSync(configPath(env), '﻿{ "model": "stub:test", "mode": "auto" }');
    const config = loadConfig(env);
    expect(config.model).toBe('stub:test');
    expect(config.mode).toBe('auto');
  });

  it('still rejects a BOM anywhere but the start', () => {
    const env = { PLATO_CONFIG_DIR: tempDir() };
    writeFileSync(configPath(env), '{﻿ "model": "stub:test" }');
    expect(() => loadConfig(env)).toThrow(/not valid JSON/);
  });

  it('rejects a connection with an unknown kind, naming the field', () => {
    expect(() =>
      validateConfig({ connections: [{ id: 'x', kind: 'google' }] }, 'config.json'),
    ).toThrow(/connections\[0\]\.kind/);
  });

  it('rejects duplicate connection ids', () => {
    expect(() =>
      validateConfig(
        {
          connections: [
            { id: 'same', kind: 'openai' },
            { id: 'same', kind: 'anthropic' },
          ],
        },
        'config.json',
      ),
    ).toThrow(/twice/);
  });

  it('rejects a compaction threshold outside 0.5 to 0.95', () => {
    expect(() => validateConfig({ compactionThreshold: 0.3 })).toThrow(/compactionThreshold/);
    expect(() => validateConfig({ compactionThreshold: 1 })).toThrow(/compactionThreshold/);
  });

  it('rejects a base URL that is not http or https', () => {
    expect(() =>
      validateConfig({ connections: [{ id: 'x', kind: 'openai', baseUrl: 'file:///etc/passwd' }] }),
    ).toThrow(/http or https/);
  });

  it('fills absent fields with defaults', () => {
    const config = validateConfig({ connections: [{ id: 'x', kind: 'anthropic' }] });
    expect(config.model).toBe(DEFAULT_CONFIG.model);
    expect(config.reasoning).toBe('off');
    expect(config.memoryMode).toBe('full');
    expect(config.compactionThreshold).toBe(0.8);
  });

  it('rejects a memory mode that is neither short nor full, and ignores a stored short (D49kp)', () => {
    expect(() => validateConfig({ memoryMode: 'long' })).toThrow(/memoryMode/);
    expect(() => validateConfig({ memoryMode: true })).toThrow(/memoryMode/);
    expect(validateConfig({ memoryMode: 'full' }).memoryMode).toBe('full');
    expect(validateConfig({ memoryMode: 'short' }).memoryMode).toBe('full');

    const env = { PLATO_CONFIG_DIR: tempDir() };
    writeFileSync(configPath(env), '{ "memoryMode": "short" }');
    expect(loadConfig(env).memoryMode).toBe('full');
  });

  it('keeps both outside-project settings off unless the file turns them on', () => {
    const env = { PLATO_CONFIG_DIR: tempDir() };
    const fresh = loadConfig(env);
    expect(fresh.readOutsideProject).toBe(false);
    expect(fresh.writeOutsideProject).toBe(false);

    expect(validateConfig({}).readOutsideProject).toBe(false);
    expect(validateConfig({}).writeOutsideProject).toBe(false);
    expect(validateConfig({ readOutsideProject: true }).readOutsideProject).toBe(true);
    expect(validateConfig({ writeOutsideProject: true }).writeOutsideProject).toBe(true);
  });

  it('rejects a non-boolean outside-project setting, naming the field', () => {
    expect(() => validateConfig({ readOutsideProject: 'yes' })).toThrow(
      /readOutsideProject must be true or false/,
    );
    expect(() => validateConfig({ writeOutsideProject: 1 })).toThrow(
      /writeOutsideProject must be true or false/,
    );
  });
});
